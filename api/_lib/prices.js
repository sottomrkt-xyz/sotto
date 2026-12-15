// Reference prices from Robinhood's public stock-token endpoints, read-only.
// Guards must use tokenBid/tokenAsk (per whole token, multiplier included),
// never the per-share bid/ask. The asset list is also checked against the
// pinned contract addresses: a mismatch makes that market unavailable
// rather than pricing a different contract. Nothing is invented on failure.
const L = require('../../lib.js');

const PRICES_URL = process.env.SOTTO_RHJ_PRICES_URL || 'https://api.robinhood.com/rhj/prices/';
const ASSETS_URL = process.env.SOTTO_RHJ_ASSETS_URL || 'https://api.robinhood.com/rhj/assets';
const QUOTE_CACHE_MS = 15000;
const ASSET_CACHE_MS = 10 * 60 * 1000;
const SESSION_SCHEDULE = 'Sunday 20:00 to Friday 20:00 America/New_York';

const quoteCache = new Map();
let assetCache = null; // { at, bySymbol }
let cooldownUntil = 0; // an upstream 429 stops every later call, not just one ticker

function sessionAt(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', weekday: 'short',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((p) => [p.type, p.value])
  );
  const minutes = (Number(parts.hour) % 24) * 60 + Number(parts.minute);
  const marketOpen =
    (parts.weekday === 'Sun' && minutes >= 20 * 60) ||
    ['Mon', 'Tue', 'Wed', 'Thu'].includes(parts.weekday) ||
    (parts.weekday === 'Fri' && minutes < 20 * 60);
  return {
    marketOpen, schedule: SESSION_SCHEDULE,
    basis: 'regular session schedule only; exchange holidays are not in this calendar, and generatedAt is server time, not quote time',
  };
}

async function getJson(fetchImpl, url) {
  if (Date.now() < cooldownUntil) { const e = new Error('upstream rate limited'); e.status = 429; throw e; }
  let r;
  try {
    r = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch { const e = new Error('upstream unreachable or timed out'); e.status = 502; throw e; }
  if (r.status === 429) {
    cooldownUntil = Date.now() + 60000;
    const e = new Error('upstream rate limited'); e.status = 429; throw e;
  }
  if (!r.ok) { const e = new Error('upstream returned ' + r.status); e.status = r.status; throw e; }
  try { return await r.json(); }
  catch { const e = new Error('upstream sent unreadable data'); e.status = 502; throw e; }
}

async function assets(fetchImpl) {
  if (assetCache && Date.now() - assetCache.at < ASSET_CACHE_MS) return assetCache.bySymbol;
  const j = await getJson(fetchImpl, ASSETS_URL);
  const list = Array.isArray(j) ? j : (j.assets || j.results || []);
  const bySymbol = new Map();
  for (const a of list) {
    const sym = a.tokenSymbol || a.symbol || a.ticker;
    if (sym) bySymbol.set(sym, a);
  }
  assetCache = { at: Date.now(), bySymbol };
  return bySymbol;
}

function deploymentAddress(a) {
  const ds = (a && a.deployments) || [];
  const d = ds.find((x) => Number(x.chainId) === L.CHAIN_ID) || ds[0];
  return d && d.contractAddress;
}

async function quote(fetchImpl, symbol) {
  const hit = quoteCache.get(symbol);
  if (hit && Date.now() - hit.at < QUOTE_CACHE_MS) return hit.value;
  const j = await getJson(fetchImpl, PRICES_URL + encodeURIComponent(symbol));
  const quotes = Array.isArray(j.quotes) ? j.quotes : [];
  const q = quotes.find((x) => x && x.tokenSymbol === symbol) || quotes[0];
  if (!q || q.tokenBid == null || q.tokenAsk == null) throw new Error('no tokenBid/tokenAsk for ' + symbol);
  L.midPrice(String(q.tokenBid), String(q.tokenAsk)); // validates shape and ordering
  const value = {
    tokenBid: String(q.tokenBid), tokenAsk: String(q.tokenAsk),
    isTradingHalt: Boolean(q.isTradingHalt), generatedAt: q.generatedAt || null,
    deployment: deploymentAddress(q) || null, fetchedAt: new Date().toISOString(),
  };
  quoteCache.set(symbol, { at: Date.now(), value });
  return value;
}

async function latest(fetchImpl = fetch) {
  const session = sessionAt();
  let bySymbol = new Map(), assetError = null;
  try { bySymbol = await assets(fetchImpl); } catch (e) { assetError = e; }
  // Modest concurrency: firing all fourteen quote requests at once made the
  // upstream drop some of them. Failures are reported, never retried blind.
  const settled = [];
  for (let i = 0; i < L.TOKENS.length; i += 5) {
    settled.push(...await Promise.all(L.TOKENS.slice(i, i + 5).map(async (t) => {
      try { return { t, q: await quote(fetchImpl, t.symbol) }; }
      catch (e) { return { t, error: e }; }
    })));
  }
  const markets = [], unavailable = [];
  let rateLimited = false;
  for (const s of settled) {
    if (s.error) {
      if (s.error.status === 429) rateLimited = true;
      unavailable.push({ symbol: s.t.symbol, reason: 'reference quote unavailable' });
      continue;
    }
    const a = bySymbol.get(s.t.symbol);
    const listed = deploymentAddress(a) || s.q.deployment;
    if (listed && listed.toLowerCase() !== s.t.address.toLowerCase()) {
      unavailable.push({ symbol: s.t.symbol, reason: 'listed contract does not match the pinned address' });
      continue;
    }
    const mid = L.midPrice(s.q.tokenBid, s.q.tokenAsk);
    markets.push({
      symbol: s.t.symbol, name: s.t.name, address: s.t.address, decimals: s.t.decimals,
      capUsdg: s.t.capUsdg, quoteCurrency: 'USD per whole token (tokenBid/tokenAsk, multiplier included)',
      tokenBid: s.q.tokenBid, tokenAsk: s.q.tokenAsk,
      mid: L.formatUnits(mid, L.PRICE_SCALE),
      multiplier: a && a.currentMultiplier != null ? String(a.currentMultiplier) : null,
      isTradingHalt: s.q.isTradingHalt, marketOpen: session.marketOpen,
      generatedAt: s.q.generatedAt, fetchedAt: s.q.fetchedAt,
      priceStatus: s.q.isTradingHalt ? 'trading halt reported by Robinhood'
        : session.marketOpen ? 'session open; quote cached up to 15s'
        : 'market closed; frozen last quote',
      source: 'api.robinhood.com/rhj',
    });
  }
  if (!markets.length) {
    const e = new Error(rateLimited ? 'reference price upstream is rate limited' : 'reference prices unavailable');
    e.status = rateLimited ? 429 : 502;
    throw e;
  }
  return {
    chainId: L.CHAIN_ID, session, markets, unavailable, serverTime: new Date().toISOString(),
    assetList: assetError ? 'unavailable this request; multiplier may be missing' : 'checked against pinned addresses',
    note: 'Reference quotes only. Pool prices come from live Uniswap v3 quotes and can differ.',
  };
}

module.exports = { latest, sessionAt, _clearCaches: () => { quoteCache.clear(); assetCache = null; cooldownUntil = 0; } };

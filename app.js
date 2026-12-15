// Sotto mainnet spot interface. Reads go through /api/prices and the
// read-only /api/rpc proxy; the only transactions are ones the connected
// wallet signs after an explicit review: an exact-amount approval when
// needed, then the Uniswap v3 swap that just passed a pre-flight eth_call
// from the user's own address.
'use strict';
const L = window.SottoLib;
const $ = (id) => document.getElementById(id);
const EXPLORER = 'https://robinhoodchain.blockscout.com';
const CHAIN_PARAMS = {
  chainId: L.CHAIN_ID_HEX, chainName: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: ['https://robinhood.rpc.pinax.network'],
  blockExplorerUrls: [EXPLORER],
};

const state = {
  prices: new Map(), session: null, unavailable: [],
  side: 'buy', symbol: 'TSLA', account: null,
  balances: new Map(), quote: null, review: null, busy: false,
  access: 'checking', pricesReceivedAt: 0, pricesServerTime: null,
};
const ATTEST_KEY = 'sotto.attestation';
const token = () => L.TOKENS.find((t) => t.symbol === state.symbol);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (s) => '$' + Number(s).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);

function setMsg(id, kind, text) {
  const el = $(id);
  el.className = 'msg' + (text ? ' show ' + kind : '');
  el.textContent = text || '';
}

// ---- availability gate ----
// The server decides: country at the edge, fail closed, plus the current
// attestation version on every market-data and chain-read request. This
// page only mirrors that state; hiding the panel is not the gate.
function storedAttestation() {
  try {
    const j = JSON.parse(localStorage.getItem(ATTEST_KEY) || 'null');
    return j && j.version === L.TERMS_VERSION ? j : null;
  } catch { return null; }
}
function showGate(kind, title, text) {
  state.access = kind;
  $('gateBox').hidden = kind === 'allowed';
  $('tradeGrid').hidden = kind !== 'allowed';
  $('liqCard').hidden = kind !== 'allowed';
  $('attestBox').hidden = kind !== 'attest';
  $('walletBtn').disabled = kind !== 'allowed';
  if (title) $('gateTitle').textContent = title;
  if (text) $('gateText').textContent = text;
  if (kind === 'blocked') $('sessionPill').textContent = 'Not available here';
  if (kind === 'attest') $('sessionPill').textContent = 'Eligibility statement required';
}
async function apiFetch(url, opts) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 20000);
  try { return await fetch(url, Object.assign({ cache: 'no-store', signal: c.signal }, opts)); }
  catch (e) { throw new Error(e && e.name === 'AbortError' ? 'request timed out; nothing was sent' : 'network request failed; nothing was sent'); }
  finally { clearTimeout(t); }
}
async function checkEligibility() {
  let j;
  try {
    const r = await apiFetch('/api/eligibility');
    j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('availability check failed');
  } catch {
    showGate('blocked', 'Markets are not available right now.',
      'Availability could not be verified, so no markets or quotes are served. The Security & terms page remains readable.');
    return;
  }
  if (!j.eligible || j.termsVersion !== L.TERMS_VERSION) {
    showGate('blocked', 'These markets are not available here.',
      j.code === 'geo_unknown'
        ? 'Your location could not be verified, so no markets or quotes are served. The Security & terms page remains readable.'
        : 'Stock tokens are restricted products and are not served to your location. The Security & terms page names the restrictions and links the issuer documents.');
    return;
  }
  if (storedAttestation()) return allow();
  showGate('attest', 'Before you see any market', 'Confirm every statement. If any of them is untrue for you, do not continue.');
}
async function allow() {
  showGate('allowed');
  $('sessionPill').textContent = 'Loading reference prices…';
  loadLiquidity(); // independent read; it renders its own unavailable state
  try { await loadPrices(); }
  catch (e) {
    $('marketRows').innerHTML = '<tr><td colspan="4" class="empty">Reference prices unavailable right now. Markets are not priced from anywhere else.</td></tr>';
    $('sessionPill').textContent = 'Prices unavailable';
    setMsg('panelMsg', 'err', e.message);
  }
}
function requireAllowed() {
  if (state.access !== 'allowed') throw new Error('markets are not available until availability and the eligibility statement pass');
}
const gateHeaders = () => ({ 'x-sotto-attestation': L.TERMS_VERSION });

// ---- read-only API ----
async function rpc(list) {
  requireAllowed();
  const r = await apiFetch('/api/rpc', {
    method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, gateHeaders()),
    body: JSON.stringify(list),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('chain reads failed (' + r.status + ')'));
  return j.results;
}
const call = (to, data, from) => ({ method: 'eth_call', params: [Object.assign({ to, data }, from ? { from } : {}), 'latest'] });

async function loadPrices() {
  requireAllowed();
  const r = await apiFetch('/api/prices', { headers: gateHeaders() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.code && j.code.startsWith('geo_')) showGate('blocked', 'These markets are not available here.', 'The server refused market data for this location. The Security & terms page remains readable.');
    throw new Error(j.error || 'reference prices unavailable');
  }
  state.session = j.session; state.unavailable = j.unavailable || [];
  state.prices = new Map(j.markets.map((m) => [m.symbol, m]));
  state.pricesReceivedAt = Date.now(); state.pricesServerTime = j.serverTime || null;
  renderMarkets(); renderPortfolio(); updatePanel();
}

function renderMarkets() {
  const pill = $('sessionPill');
  if (state.session) {
    pill.textContent = state.session.marketOpen ? 'Stock session open' : 'Stock market closed · frozen reference';
    pill.className = 'pill' + (state.session.marketOpen ? ' open' : '');
  }
  $('marketRows').innerHTML = L.TOKENS.map((t) => {
    const p = state.prices.get(t.symbol);
    const status = !p ? '<span class="pill halt">Unavailable</span>'
      : p.isTradingHalt ? '<span class="pill halt">Halted</span>'
      : p.marketOpen ? '<span class="pill open">Open</span>' : '<span class="pill">Closed</span>';
    return '<tr data-sym="' + t.symbol + '" class="' + (t.symbol === state.symbol ? 'sel' : '') + '" tabindex="0">' +
      '<td><span class="sym">' + t.symbol + '</span><span class="co">' + esc(t.name) + ' · cap ' + t.capUsdg + ' USDG</span></td>' +
      '<td>' + (p ? '<span class="px">' + usd(p.mid) + '</span><span class="ba">' + usd(p.tokenBid) + ' / ' + usd(p.tokenAsk) + '</span>' : '—') + '</td>' +
      '<td class="m">' + (p && p.multiplier ? Number(p.multiplier).toFixed(6) : '—') + '</td>' +
      '<td>' + status + '</td></tr>';
  }).join('');
  document.querySelectorAll('#marketRows tr[data-sym]').forEach((row) => {
    const pick = () => { selectToken(row.dataset.sym); $('tradePanel').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    row.addEventListener('click', pick);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  });
  $('marketNote').textContent = state.unavailable.length
    ? 'Unavailable right now: ' + state.unavailable.map((u) => u.symbol + ' (' + u.reason + ')').join(', ') + '.'
    : 'MSTR is not listed: its only usable pool charges 1% and priced well away from the reference when checked.';
}

// ---- pool balances ----
// Exactly what the chain returned: raw pool balances summed per pair,
// rounded only for display. No dollar value, no TVL, and a failed read
// shows unavailable instead of an older number.
function fmtRaw(raw, decimals) {
  const v = BigInt(raw), drop = 10n ** BigInt(decimals - 2);
  const cents = (v + drop / 2n) / drop; // round half up to two decimals
  return (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
}
async function loadLiquidity() {
  try {
    requireAllowed();
    const r = await apiFetch('/api/liquidity', { headers: gateHeaders() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.code && j.code.startsWith('geo_')) showGate('blocked', 'These markets are not available here.', 'The server refused market data for this location. The Security & terms page remains readable.');
      throw new Error(j.error || 'pool balances unavailable');
    }
    const bySym = new Map((j.markets || []).map((m) => [m.symbol, m]));
    $('liqRows').innerHTML = L.TOKENS.map((t) => {
      const m = bySym.get(t.symbol);
      if (!m) return '<tr><td><span class="sym">' + t.symbol + '</span></td><td colspan="3" class="liqna">Unavailable</td></tr>';
      return '<tr><td><span class="sym">' + t.symbol + '</span><span class="co">' + esc(t.name) + '</span></td>' +
        '<td class="m">' + fmtRaw(m.usdgRaw, j.usdgDecimals) + '</td>' +
        '<td class="m">' + fmtRaw(m.tokenRaw, t.decimals) + '</td>' +
        '<td class="m">' + m.poolCount + '</td></tr>';
    }).join('');
    $('liqNote').textContent = 'Balances held by each pair\'s existing Uniswap v3 pools across the fee tiers Sotto quotes, read at block ' +
      Number(j.blockNumber).toLocaleString('en-US') + ' (' + String(j.readAt || '').replace('T', ' ').slice(0, 19) +
      ' UTC). Pool balances include out-of-range liquidity and uncollected fees, so they are not TVL and not the amount available to trade at the current price.';
  } catch {
    if (state.access !== 'allowed') return;
    $('liqRows').innerHTML = '<tr><td colspan="4" class="empty">Pool balances unavailable right now. Nothing is shown in their place.</td></tr>';
    $('liqNote').textContent = '';
  }
}

// ---- wallet ----
async function ensureChain(p) {
  if ((await p.request({ method: 'eth_chainId' })) === L.CHAIN_ID_HEX) return;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: L.CHAIN_ID_HEX }] });
  } catch (e) {
    if (e && (e.code === 4902 || /unrecognized|not.*added/i.test(e.message || '')))
      await p.request({ method: 'wallet_addEthereumChain', params: [CHAIN_PARAMS] });
    else throw e;
  }
  if ((await p.request({ method: 'eth_chainId' })) !== L.CHAIN_ID_HEX)
    throw new Error('wallet is not on Robinhood Chain (4663)');
}
async function connect() {
  if (state.access !== 'allowed') { $('gateBox').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const p = window.ethereum;
  if (!p) { setMsg('panelMsg', 'err', 'No injected wallet found. Open this page in a wallet browser or install a wallet extension.'); return; }
  try {
    const accounts = await p.request({ method: 'eth_requestAccounts' });
    if (!accounts || !accounts[0]) throw new Error('no account returned by the wallet');
    await ensureChain(p);
    state.account = accounts[0];
    $('walletBtn').textContent = short(state.account);
    setMsg('panelMsg', '', '');
    await loadBalances();
  } catch (e) {
    setMsg('panelMsg', 'err', e.message || 'wallet connection failed');
  }
}
async function loadBalances() {
  if (!state.account) return;
  const all = [L.USDG].concat(L.TOKENS);
  const rows = await rpc(all.map((t) => call(t.address, L.encodeBalanceOf(state.account))));
  state.balances = new Map(all.map((t, i) => [t.symbol, rows[i].result ? L.decodeUint(rows[i].result) : null]));
  updatePanel(); renderPortfolio();
}
function renderPortfolio() {
  if (!state.account) return;
  const rows = [L.USDG].concat(L.TOKENS).map((t) => {
    const b = state.balances.get(t.symbol);
    if (b == null || (b === 0n && t.symbol !== 'USDG')) return '';
    const p = state.prices.get(t.symbol);
    const value = t.symbol === 'USDG' ? L.formatUnits(b, 6, 2)
      : p ? L.formatUnits((b * L.parsePrice(p.mid)) / 10n ** 24n, 6, 2) : null;
    return '<tr><td><span class="sym">' + t.symbol + '</span><span class="co">' + esc(t.name) + '</span></td>' +
      '<td class="px">' + L.formatUnits(b, t.decimals, t.decimals === 6 ? 6 : 8) + '</td>' +
      '<td class="px">' + (value == null ? '—' : usd(value)) + '</td></tr>';
  }).join('');
  $('portfolioBody').innerHTML =
    '<p class="note">Wallet <span class="addr">' + esc(state.account) + '</span> · Robinhood Chain 4663</p>' +
    '<table aria-label="Portfolio balances"><thead><tr><th>Token</th><th>Balance</th><th>Reference value</th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="3" class="empty">No listed balances.</td></tr>') + '</tbody></table>';
}

// ---- order preparation (reads only) ----
async function prepare() {
  requireAllowed();
  const t = token();
  const ageOf = () => { const q = state.prices.get(t.symbol);
    return q ? L.referenceAgeMs(Date.now(), state.pricesReceivedAt, state.pricesServerTime, q.fetchedAt) : null; };
  // A quote is never priced off a reference held longer than 30 seconds:
  // refresh once, then refuse rather than guard against a stale number.
  if (ageOf() == null || ageOf() > L.REFERENCE_MAX_AGE_MS) await loadPrices();
  const referenceAgeMs = ageOf();
  if (state.prices.get(t.symbol) && (referenceAgeMs == null || referenceAgeMs > L.REFERENCE_MAX_AGE_MS))
    throw new Error('reference price for ' + t.symbol + ' is stale; try again in a moment');
  const p = state.prices.get(t.symbol);
  if (!p) throw new Error('no reference price for ' + t.symbol + ' right now; orders need one');
  if (p.isTradingHalt) throw new Error(t.symbol + ' is reported halted by Robinhood; orders are refused while halted');
  const buy = state.side === 'buy';
  const amountIn = L.parseUnits($('amountIn').value, buy ? 6 : 18);
  if (amountIn <= 0n) throw new Error('enter an amount above zero');
  const mid = L.midPrice(p.tokenBid, p.tokenAsk);
  L.checkCap(t, state.side, amountIn, mid);
  const tokenIn = buy ? L.USDG : t, tokenOut = buy ? t : L.USDG;
  const rows = await rpc(
    L.FEE_TIERS.map((fee) => call(L.QUOTER_V2, L.encodeQuote(tokenIn.address, tokenOut.address, amountIn, fee)))
      .concat([
        call(t.address, L.SEL.paused), call(t.address, L.SEL.tokenPaused), call(L.USDG.address, L.SEL.paused),
      ]));
  const [paused, tokenPaused, usdgPaused] = rows.slice(4);
  if (!paused.result || !tokenPaused.result || !usdgPaused.result)
    throw new Error('pause state could not be read on-chain; refusing to quote blind');
  if (L.decodeBool(paused.result) || L.decodeBool(tokenPaused.result)) throw new Error(t.symbol + ' is paused by its issuer');
  if (L.decodeBool(usdgPaused.result)) throw new Error('USDG is paused by its issuer');
  const quotes = L.FEE_TIERS.map((fee, i) => ({ fee, amountOut: rows[i].result ? L.decodeUint(rows[i].result) : null }));
  const best = L.pickQuote(quotes, state.side, amountIn, mid);
  const slippageBps = Number($('slipSel').value);
  return {
    t, p, side: state.side, amountIn, mid, tokenIn, tokenOut, slippageBps,
    fee: best.fee, amountOut: best.amountOut, implied: best.implied,
    deviationBps: best.deviationBps, minimum: L.minOut(best.amountOut, slippageBps),
    tiersQuoted: quotes.filter((q) => q.amountOut).length, at: new Date(), referenceAgeMs,
  };
}
const amt = (v, t) => L.formatUnits(v, t.decimals, t.decimals === 6 ? 6 : 8) + ' ' + t.symbol;
function quoteRows(o) {
  return [
    ['You pay', amt(o.amountIn, o.tokenIn)],
    ['Quoted to receive', amt(o.amountOut, o.tokenOut)],
    ['Minimum received', amt(o.minimum, o.tokenOut)],
    ['Pool fee tier', (o.fee / 10000) + '% · best of ' + o.tiersQuoted + ' quoting tiers'],
    ['Implied price', usd(L.formatUnits(o.implied, 12)) + ' per ' + o.t.symbol],
    ['Reference mid', usd(o.p.mid) + ' (' + (o.deviationBps >= 0 ? '+' : '') + (o.deviationBps / 100).toFixed(2) + '% deviation)'],
    ['Slippage tolerance', (o.slippageBps / 100).toFixed(2) + '%'],
    ['Reference fetched', Math.round(o.referenceAgeMs / 1000) + 's ago (limit 30s)'],
    ['Stock session', o.p.marketOpen ? 'Open' : 'Closed · frozen reference, next open can gap'],
  ].map(([k, v]) => '<div class="kv"><span>' + k + '</span><span>' + esc(v) + '</span></div>').join('');
}

// ---- panel ----
function selectToken(sym) { state.symbol = sym; $('tokenSel').value = sym; invalidate(); renderMarkets(); updatePanel(); }
function invalidate() { state.quote = null; $('quoteBox').hidden = true; $('reviewBtn').disabled = true; setMsg('panelMsg', '', ''); }
function updatePanel() {
  const t = token(), buy = state.side === 'buy';
  $('panelTitle').textContent = (buy ? 'Buy ' : 'Sell ') + t.symbol;
  $('amountLabel').textContent = 'You pay · ' + (buy ? 'USDG' : t.symbol) + ' · cap ' + t.capUsdg + ' USDG notional';
  $('buyBtn').setAttribute('aria-pressed', String(buy));
  $('sellBtn').setAttribute('aria-pressed', String(!buy));
  const usdg = state.balances.get('USDG'), bal = state.balances.get(t.symbol);
  $('balanceLine').textContent = !state.account ? 'Connect a wallet to see balances.'
    : 'USDG ' + (usdg == null ? '—' : L.formatUnits(usdg, 6, 6)) + ' · ' + t.symbol + ' ' + (bal == null ? '—' : L.formatUnits(bal, 18, 8));
  $('maxBtn').hidden = !state.account;
}
async function onQuote() {
  if (state.busy) return; state.busy = true; $('quoteBtn').disabled = true;
  try {
    const o = await prepare();
    state.quote = o;
    $('quoteBox').innerHTML = quoteRows(o);
    $('quoteBox').hidden = false;
    $('reviewBtn').disabled = false;
    setMsg('panelMsg', state.session && !state.session.marketOpen ? 'warn' : '',
      state.session && !state.session.marketOpen
        ? 'Stock market closed: the reference is the frozen last quote and the next open can gap away from this pool price.'
        : '');
  } catch (e) { invalidate(); setMsg('panelMsg', 'err', e.message); }
  state.busy = false; $('quoteBtn').disabled = false;
}

// ---- review, approval, pre-flight, confirm ----
function modal(html, actions) {
  $('modalBody').innerHTML = html;
  $('modalActions').innerHTML = '';
  actions.forEach(([label, cls, fn, disabled]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn wide ' + (cls || ''); b.textContent = label; b.disabled = Boolean(disabled);
    b.addEventListener('click', fn); $('modalActions').appendChild(b);
  });
  $('modalBack').classList.add('show');
}
const closeModal = () => { $('modalBack').classList.remove('show'); state.review = null; setMsg('modalMsg', '', ''); };

async function waitReceipt(p, hash) {
  for (let i = 0; i < 90; i++) {
    const r = await p.request({ method: 'eth_getTransactionReceipt', params: [hash] });
    if (r) {
      if (r.status === '0x0') throw new Error('transaction reverted on-chain: ' + hash);
      return r;
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('still waiting for confirmation; check the explorer before retrying: ' + hash);
}

async function openReview() {
  if (!state.account) { await connect(); if (!state.account) return; }
  const p = window.ethereum;
  $('modalTitle').textContent = 'Review order';
  $('modalSub').textContent = 'Re-quoting live and checking your wallet…';
  setMsg('modalMsg', '', '');
  modal('', [['Cancel', 'lt', closeModal]]);
  try {
    await ensureChain(p);
    const o = await prepare(); // fresh quote right before signing, never the panel copy
    const [balRow, allowRow] = await rpc([
      call(o.tokenIn.address, L.encodeBalanceOf(state.account)),
      call(o.tokenIn.address, L.encodeAllowance(state.account, L.SWAP_ROUTER_02)),
    ]);
    if (!balRow.result || !allowRow.result) throw new Error('balance or allowance could not be read');
    const balance = L.decodeUint(balRow.result), allowance = L.decodeUint(allowRow.result);
    if (balance < o.amountIn)
      throw new Error('insufficient ' + o.tokenIn.symbol + ': wallet holds ' + amt(balance, o.tokenIn) + ', order needs ' + amt(o.amountIn, o.tokenIn));
    state.review = Object.assign(o, { allowance });
    $('modalSub').textContent = (o.side === 'buy' ? 'Buy ' : 'Sell ') + o.t.symbol + ' · Robinhood Chain 4663 · quoted ' + o.at.toLocaleTimeString('en-GB');
    const extra =
      '<div class="kv"><span>Router</span><span>Uniswap v3 SwapRouter02<br><a href="' + EXPLORER + '/address/' + L.SWAP_ROUTER_02 + '" target="_blank" rel="noopener">' + L.SWAP_ROUTER_02 + '</a></span></div>' +
      '<div class="kv"><span>Recipient</span><span>' + esc(state.account) + '</span></div>' +
      '<div class="kv"><span>Sotto fee</span><span>none</span></div>';
    if (allowance !== o.amountIn) {
      const reset = allowance > 0n;
      modal(quoteRows(o) + extra, [
        [reset ? 'Step 1 · reset old approval to zero' : 'Approve exact amount · ' + amt(o.amountIn, o.tokenIn), '', () => approveStep(reset)],
        ['Cancel', 'lt', closeModal],
      ]);
      setMsg('modalMsg', 'warn', reset
        ? 'An existing approval for a different amount exists. It is reset to zero first, then the exact order amount is approved. Never unlimited. The order is re-quoted after approval.'
        : 'Approval is for this exact amount to SwapRouter02 only, never unlimited. The order is re-quoted after approval, and nothing is sent until you confirm the final screen.');
      return;
    }
    await preflight(o, extra);
  } catch (e) {
    $('modalSub').textContent = '';
    modal('', [['Close', 'lt', closeModal]]);
    setMsg('modalMsg', 'err', e.message);
  }
}

async function approveStep(reset) {
  const o = state.review, p = window.ethereum;
  try {
    setMsg('modalMsg', 'warn', 'Waiting for your wallet…');
    const hash = await p.request({
      method: 'eth_sendTransaction',
      params: [{ from: state.account, to: o.tokenIn.address, value: '0x0',
        data: L.encodeApprove(L.SWAP_ROUTER_02, reset ? 0n : o.amountIn) }],
    });
    setMsg('modalMsg', 'warn', 'Approval sent, waiting for confirmation… ' + hash);
    await waitReceipt(p, hash);
    await openReview(); // re-quote and re-check allowance before any confirm
  } catch (e) { setMsg('modalMsg', 'err', e.message || 'approval failed'); }
}

async function preflight(o, extra) {
  const deadline = Math.floor(Date.now() / 1000) + L.DEADLINE_SECONDS;
  const data = L.encodeMulticall(deadline, [L.encodeExactInputSingle({
    tokenIn: o.tokenIn.address, tokenOut: o.tokenOut.address, fee: o.fee,
    recipient: state.account, amountIn: o.amountIn, amountOutMinimum: o.minimum,
  })]);
  const [check, gas] = await rpc([
    call(L.SWAP_ROUTER_02, data, state.account),
    { method: 'eth_estimateGas', params: [{ from: state.account, to: L.SWAP_ROUTER_02, data, value: '0x0' }] },
  ]);
  o.deadline = deadline; o.data = data;
  const rows = quoteRows(o) + extra +
    '<div class="kv"><span>Deadline</span><span>' + new Date(deadline * 1000).toLocaleTimeString('en-GB') + ' (5 minutes)</span></div>' +
    '<div class="kv"><span>Estimated gas</span><span>' + (gas.result ? BigInt(gas.result).toLocaleString('en-US') + ' units' : 'unavailable') + '</span></div>';
  if (!check.result || check.result === '0x') {
    modal(rows, [['Re-quote', '', openReview], ['Cancel', 'lt', closeModal]]);
    setMsg('modalMsg', 'err', 'Pre-flight check failed (' + ((check.error && check.error.message) || 'call reverted') + '). Nothing was sent. Re-quote or reduce the amount.');
    return;
  }
  modal(rows, [
    ['Confirm in wallet', '', confirmSwap],
    ['Cancel', 'lt', closeModal],
  ]);
  setMsg('modalMsg', 'ok', 'Pre-flight check passed from your address. Confirming opens your wallet with exactly this order; the contract enforces the minimum received and deadline.');
}

async function confirmSwap() {
  const o = state.review, p = window.ethereum;
  try {
    if (!o || !o.data) throw new Error('no reviewed order');
    if (o.deadline - Math.floor(Date.now() / 1000) < 45) { await openReview(); return; }
    await ensureChain(p);
    const accounts = await p.request({ method: 'eth_accounts' });
    if (!accounts || !accounts[0] || accounts[0].toLowerCase() !== state.account.toLowerCase())
      throw new Error('wallet account changed; review the order again');
    setMsg('modalMsg', 'warn', 'Waiting for your wallet…');
    const hash = await p.request({
      method: 'eth_sendTransaction',
      params: [{ from: state.account, to: L.SWAP_ROUTER_02, value: '0x0', data: o.data }],
    });
    $('modalBody').innerHTML = '<p class="note">Transaction <a href="' + EXPLORER + '/tx/' + esc(hash) + '" target="_blank" rel="noopener"><span class="addr">' + esc(hash) + '</span></a></p>';
    $('modalActions').innerHTML = '';
    setMsg('modalMsg', 'warn', 'Sent. Waiting for confirmation…');
    await waitReceipt(p, hash);
    setMsg('modalMsg', 'ok', 'Confirmed on Robinhood Chain.');
    modal($('modalBody').innerHTML, [['Done', '', closeModal]]);
    invalidate();
    await loadBalances();
  } catch (e) { setMsg('modalMsg', 'err', e.message || 'transaction failed'); }
}

// ---- wire up ----
$('tokenSel').innerHTML = L.TOKENS.map((t) => '<option value="' + t.symbol + '">' + t.symbol + ' · ' + esc(t.name) + '</option>').join('');
$('tokenSel').addEventListener('change', (e) => selectToken(e.target.value));
$('buyBtn').addEventListener('click', () => { state.side = 'buy'; invalidate(); updatePanel(); });
$('sellBtn').addEventListener('click', () => { state.side = 'sell'; invalidate(); updatePanel(); });
$('amountIn').addEventListener('input', invalidate);
$('slipSel').addEventListener('change', invalidate);
$('quoteBtn').addEventListener('click', onQuote);
$('reviewBtn').addEventListener('click', openReview);
$('walletBtn').addEventListener('click', connect);
$('attestCheck').addEventListener('change', (e) => { $('attestBtn').disabled = !e.target.checked; });
$('attestBtn').addEventListener('click', () => {
  if (!$('attestCheck').checked || state.access !== 'attest') return;
  try { localStorage.setItem(ATTEST_KEY, JSON.stringify({ version: L.TERMS_VERSION, acceptedAt: new Date().toISOString() })); } catch {}
  allow();
});
$('modalBack').addEventListener('click', (e) => { if (e.target === $('modalBack')) closeModal(); });
$('maxBtn').addEventListener('click', () => {
  const t = token(), p = state.prices.get(t.symbol);
  if (state.side === 'buy') {
    const b = state.balances.get('USDG'); if (b == null) return;
    const cap = BigInt(t.capUsdg) * 10n ** 6n;
    $('amountIn').value = L.formatUnits(b < cap ? b : cap, 6);
  } else {
    const b = state.balances.get(t.symbol); if (b == null || !p) return;
    const capTokens = (BigInt(t.capUsdg) * 10n ** 6n * 10n ** 24n) / L.midPrice(p.tokenBid, p.tokenAsk);
    $('amountIn').value = L.formatUnits(b < capTokens ? b : capTokens, 18);
  }
  invalidate();
});
if (window.ethereum && window.ethereum.on) {
  window.ethereum.on('accountsChanged', (a) => {
    state.account = a && a[0] ? a[0] : null; state.balances.clear(); closeModal();
    $('walletBtn').textContent = state.account ? short(state.account) : 'Connect wallet';
    if (state.account) loadBalances().catch(() => {}); else updatePanel();
  });
  window.ethereum.on('chainChanged', () => closeModal());
}
updatePanel();
checkEligibility();
setInterval(() => { if (!document.hidden && state.access === 'allowed') loadPrices().catch(() => {}); }, 30000);

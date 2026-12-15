// Pool balances read straight from chain, nothing derived or invented.
// For each listed market the Uniswap v3 factory is asked which pools exist
// for the pair across the four fee tiers Sotto quotes, then each pool's
// USDG and stock-token balanceOf is read. Every eth_call is pinned to one
// block, so the numbers are a single-block snapshot, and they are reported
// as raw token units. They are pool balances, not TVL: a v3 pool also holds
// out-of-range liquidity and uncollected fees, so a balance is not the
// amount available to trade at the current price, and no dollar value is
// computed here. A market whose reads do not all succeed is reported
// unavailable rather than summed in part. Reads go through the guarded RPC
// proxy, so its chain check and 429 cooldown apply; a failed refresh throws
// instead of serving an older snapshot as if it were current.
const L = require('../../lib.js');
const { handle } = require('./rpc.js');

// UniswapV3Factory on 4663, verified 2026-12-15 and re-checked on every
// refresh against SwapRouter02.factory(), so the pools read here are the
// pools orders actually route through.
const FACTORY = '0x1f7d7550b1b028f7571e69a784071f0205fd2efa';
const SEL_FACTORY = '0xc45a0155'; // factory()
const SEL_GET_POOL = '0x1698ee82'; // getPool(address,address,uint24)
const ZERO = '0x0000000000000000000000000000000000000000';
const CACHE_MS = 60000;
const BATCH = 24; // the RPC proxy cap

let cache = null; // { at, value }
let inflight = null;

const call = (to, data) => ({ method: 'eth_call', params: [{ to, data }] });

async function readAll(list, fetchImpl, blockTag) {
  const out = [];
  for (let i = 0; i < list.length; i += BATCH)
    out.push(...await handle(list.slice(i, i + BATCH), fetchImpl, blockTag));
  return out;
}

function decodeAddress(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hex)) throw new Error('bad address result');
  return '0x' + hex.slice(-40).toLowerCase();
}

async function snapshot(fetchImpl) {
  const [head] = await handle([{ method: 'eth_blockNumber', params: [] }], fetchImpl);
  if (!head || head.error || !/^0x[0-9a-fA-F]+$/.test(head.result || ''))
    throw new Error('chain head unavailable');
  const blockTag = head.result;
  const readAt = new Date().toISOString();

  const tiers = [];
  for (const t of L.TOKENS) for (const fee of L.FEE_TIERS) tiers.push({ t, fee });
  const found = await readAll(
    [call(L.SWAP_ROUTER_02, SEL_FACTORY)].concat(tiers.map(({ t, fee }) =>
      call(FACTORY, SEL_GET_POOL + L.word(t.address) + L.word(L.USDG.address) + L.word(fee)))),
    fetchImpl, blockTag);
  if (found[0].error || decodeAddress(found[0].result) !== FACTORY)
    throw new Error('router factory does not match the pinned Uniswap v3 factory');

  const failed = new Set();
  const pools = [];
  tiers.forEach(({ t, fee }, i) => {
    const r = found[i + 1];
    if (r.error) { failed.add(t.symbol); return; }
    let address;
    try { address = decodeAddress(r.result); } catch { failed.add(t.symbol); return; }
    if (address !== ZERO) pools.push({ t, fee, address });
  });

  const balances = await readAll(pools.flatMap((p) => [
    call(L.USDG.address, L.encodeBalanceOf(p.address)),
    call(p.t.address, L.encodeBalanceOf(p.address)),
  ]), fetchImpl, blockTag);
  pools.forEach((p, i) => {
    const [u, k] = [balances[i * 2], balances[i * 2 + 1]];
    if (u.error || k.error) { failed.add(p.t.symbol); return; }
    try { p.usdg = L.decodeUint(u.result); p.token = L.decodeUint(k.result); }
    catch { failed.add(p.t.symbol); }
  });

  const markets = [], unavailable = [];
  for (const t of L.TOKENS) {
    if (failed.has(t.symbol)) { unavailable.push({ symbol: t.symbol, reason: 'pool reads did not all succeed' }); continue; }
    const mine = pools.filter((p) => p.t.symbol === t.symbol);
    markets.push({
      symbol: t.symbol,
      poolCount: mine.length,
      usdgRaw: mine.reduce((a, p) => a + p.usdg, 0n).toString(),
      tokenRaw: mine.reduce((a, p) => a + p.token, 0n).toString(),
      pools: mine.map((p) => ({ fee: p.fee, address: p.address, usdgRaw: p.usdg.toString(), tokenRaw: p.token.toString() })),
    });
  }
  if (!markets.length) throw new Error('pool balances unavailable');
  return {
    chainId: L.CHAIN_ID, blockNumber: Number(BigInt(blockTag)), readAt,
    factory: FACTORY, usdgDecimals: L.USDG.decimals, markets, unavailable,
    note: 'USDG and stock-token balances held by each pair\'s Uniswap v3 pools, summed across the fee tiers Sotto quotes, read at one block. Pool balances include out-of-range liquidity and uncollected fees; they are not TVL and not the amount available to trade at the current price. Cached up to 60 seconds with the block and time of the read.',
  };
}

async function latest(fetchImpl = fetch) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  if (!inflight) {
    inflight = snapshot(fetchImpl)
      .then((value) => { cache = { at: Date.now(), value }; return value; })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

module.exports = { latest, FACTORY, _clearCaches: () => { cache = null; inflight = null; } };

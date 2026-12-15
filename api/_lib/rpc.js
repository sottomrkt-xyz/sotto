// Guarded read-only JSON-RPC proxy for Robinhood Chain 4663.
// Only five read methods pass. There is no path here that can broadcast a
// transaction: signed transactions go through the user's own wallet.
// The upstream chain id is verified before use, requests time out, batches
// are capped, and an upstream 429 stops further calls for a cooldown
// instead of retrying into the limit.
const L = require('../../lib.js');

const UPSTREAM = process.env.SOTTO_RPC_URL || 'https://robinhood.rpc.pinax.network';
const ALLOWED = new Set(['eth_call', 'eth_chainId', 'eth_blockNumber', 'eth_gasPrice', 'eth_estimateGas']);
const MAX_BATCH = 24;
const TIMEOUT_MS = 8000;
const COOLDOWN_MS = 60000;
const CHAIN_CHECK_MS = 5 * 60 * 1000;

let cooldownUntil = 0;
let chainVerifiedAt = 0;

class RpcError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function validateCallObject(o, method) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new RpcError(400, method + ' needs a call object');
  if (!L.isAddress(o.to)) throw new RpcError(400, method + ' needs a valid to address');
  if (o.from !== undefined && !L.isAddress(o.from)) throw new RpcError(400, 'invalid from address');
  if (typeof o.data !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(o.data) || o.data.length > 8194)
    throw new RpcError(400, 'invalid calldata');
  if (o.value !== undefined && o.value !== '0x0') throw new RpcError(400, 'only zero-value reads are proxied');
  const clean = { to: o.to, data: o.data };
  if (o.from) clean.from = o.from;
  if (o.value) clean.value = '0x0';
  return clean;
}

function validateOne(req, i, blockTag) {
  if (!req || typeof req !== 'object') throw new RpcError(400, 'request ' + i + ' is not an object');
  if (!ALLOWED.has(req.method)) throw new RpcError(403, 'method not allowed: ' + String(req.method).slice(0, 64));
  const params = Array.isArray(req.params) ? req.params : [];
  let cleanParams;
  if (req.method === 'eth_call') cleanParams = [validateCallObject(params[0], 'eth_call'), blockTag];
  else if (req.method === 'eth_estimateGas') cleanParams = [validateCallObject(params[0], 'eth_estimateGas')];
  else cleanParams = [];
  return { jsonrpc: '2.0', id: i, method: req.method, params: cleanParams };
}

async function upstream(fetchImpl, payload) {
  if (Date.now() < cooldownUntil) throw new RpcError(429, 'RPC upstream is rate limited; paused, try again shortly');
  let r;
  try {
    r = await fetchImpl(UPSTREAM, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new RpcError(502, 'RPC upstream unreachable or timed out');
  }
  if (r.status === 429) {
    cooldownUntil = Date.now() + COOLDOWN_MS;
    throw new RpcError(429, 'RPC upstream is rate limited; paused, try again shortly');
  }
  if (!r.ok) throw new RpcError(502, 'RPC upstream returned ' + r.status);
  try { return await r.json(); } catch { throw new RpcError(502, 'RPC upstream sent unreadable data'); }
}

async function verifyChain(fetchImpl) {
  if (Date.now() - chainVerifiedAt < CHAIN_CHECK_MS) return;
  const j = await upstream(fetchImpl, { jsonrpc: '2.0', id: 'chain', method: 'eth_chainId', params: [] });
  if (!j || parseInt(j.result, 16) !== L.CHAIN_ID) throw new RpcError(502, 'RPC upstream is not chain 4663');
  chainVerifiedAt = Date.now();
}

// body: one {method, params} or an array of them. Returns results in order:
// [{result} | {error:{code,message}}]. A reverting eth_call is a normal
// per-item error (thin pools revert), not a proxy failure. blockTag is
// server-internal only (the /api/rpc route never passes it): it lets a
// server read pin every eth_call to one block, so a set of balances is a
// single-block snapshot instead of reads smeared across blocks.
async function handle(body, fetchImpl = fetch, blockTag = 'latest') {
  if (blockTag !== 'latest' && !/^0x[0-9a-fA-F]+$/.test(blockTag)) throw new RpcError(400, 'bad block tag');
  const list = Array.isArray(body) ? body : [body];
  if (!list.length || list.length > MAX_BATCH) throw new RpcError(400, 'batch must hold 1-' + MAX_BATCH + ' reads');
  const payload = list.map((req, i) => validateOne(req, i, blockTag));
  await verifyChain(fetchImpl);
  const j = await upstream(fetchImpl, payload.length === 1 ? payload[0] : payload);
  const rows = Array.isArray(j) ? j : [j];
  const byId = new Map(rows.map((r) => [r && r.id, r]));
  return payload.map((p) => {
    const r = byId.get(p.id);
    if (!r) return { error: { code: -32000, message: 'no upstream response for this read' } };
    if (r.error) return { error: { code: r.error.code || -32000, message: String(r.error.message || 'RPC error').slice(0, 300) } };
    return { result: r.result };
  });
}

module.exports = { handle, RpcError, ALLOWED, _reset: () => { cooldownUntil = 0; chainVerifiedAt = 0; } };

// GET /api/liquidity — Uniswap v3 pool balances per listed market, read
// from chain at one block (see _lib/liquidity.js). Same server-side gate as
// prices and chain reads, and never shared-cached: a public cache could
// hand one country's response to a restricted one. The in-memory snapshot
// carries its block and read time and is at most 60 seconds old.
const { latest } = require('./_lib/liquidity.js');
const { requireAccess } = require('./_lib/eligibility.js');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  res.setHeader('cache-control', 'no-store');
  try {
    requireAccess(req);
    return res.status(200).json(await latest());
  } catch (e) {
    return res.status(e.status || 502).json({ error: e.message || 'pool balances unavailable', code: e.code || null });
  }
};

// GET /api/prices — reference tokenBid/tokenAsk for the listed markets.
// Gated server-side (country + current attestation) and never shared-cached:
// a public cache could hand one country\'s response to a restricted one.
const { latest } = require('./_lib/prices.js');
const { requireAccess } = require('./_lib/eligibility.js');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  res.setHeader('cache-control', 'no-store');
  try {
    requireAccess(req);
    return res.status(200).json(await latest());
  } catch (e) {
    return res.status(e.status || 502).json({ error: e.message || 'reference prices unavailable', code: e.code || null });
  }
};

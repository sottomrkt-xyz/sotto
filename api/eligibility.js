// GET /api/eligibility — country gate status only. No market data, no
// quotes, nothing to trade with. Blocked and unknown both answer plainly so
// the page can show the restricted state and the terms.
const { evaluate } = require('./_lib/eligibility.js');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  res.setHeader('cache-control', 'no-store');
  const g = evaluate(req);
  return res.status(200).json({
    eligible: g.eligible, code: g.code, termsVersion: g.termsVersion,
    attestationRequired: true,
    note: 'Country is read at the edge. This check is not identity verification or legal advice.',
  });
};

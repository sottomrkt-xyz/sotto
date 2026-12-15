// POST /api/rpc — guarded read-only JSON-RPC (see _lib/rpc.js).
const { handle } = require('./_lib/rpc.js');
const { requireAccess } = require('./_lib/eligibility.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'body must be JSON' }); }
  }
  res.setHeader('cache-control', 'no-store');
  try {
    requireAccess(req); // chain reads are the quoting path; same gate as prices
    const results = await handle(body);
    return res.status(200).json({ results });
  } catch (e) {
    return res.status(e.status || 502).json({ error: e.message || 'RPC proxy error', code: e.code || null });
  }
};

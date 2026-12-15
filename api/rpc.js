// Read-only Solana RPC relay for "Check my bag". Public RPCs block these calls from browsers,
// so the page sends them here. Only two read methods are forwarded.
const UPSTREAMS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const METHODS = new Set(['getTokenAccountsByOwner', 'getMultipleAccounts']);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {};
  if (!METHODS.has(body.method) || !Array.isArray(body.params)) return res.status(400).json({ error: 'Method not allowed' });
  const payload = JSON.stringify({ jsonrpc: '2.0', id: 1, method: body.method, params: body.params });
  let last = 'unreachable';
  for (const url of UPSTREAMS) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload });
      const j = await r.json();
      if (r.ok && !j.error) return res.status(200).json(j);
      last = j.error?.message ?? `HTTP ${r.status}`;
    } catch (e) { last = e.message; }
  }
  return res.status(502).json({ error: last });
}

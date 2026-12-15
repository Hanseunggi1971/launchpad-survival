// Read-only Coingecko proxy for the "Check my bag" feature. Adds the key on the server.
// Only the two token lookups the page needs are forwarded.
import { cg } from '../lib/cg.js';

const B58 = '[1-9A-HJ-NP-Za-km-z]';
const ALLOWED = [
  new RegExp(`^onchain/networks/solana/tokens/multi/${B58}{32,44}(,${B58}{32,44}){0,29}$`),
  new RegExp(`^onchain/networks/solana/tokens/${B58}{32,44}/info$`),
  new RegExp(`^onchain/wallets/${B58}{32,44}/balances$`),
];
const ALLOWED_PARAMS = new Set(['include', 'networks']);

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  const path = String(req.query.path ?? '').replace(/^\/+/, '');
  if (!ALLOWED.some((re) => re.test(path))) return res.status(404).json({ error: 'Not an allowed endpoint' });
  const params = {};
  for (const [k, v] of Object.entries(req.query)) if (ALLOWED_PARAMS.has(k)) params[k] = String(v).slice(0, 100);
  try {
    const data = await cg(path, params, 2);
    res.setHeader('cache-control', 'public, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json(data);
  } catch (e) {
    res.setHeader('cache-control', 'no-store');
    return res.status(e.status ?? 502).json({ error: 'Upstream error' });
  }
}

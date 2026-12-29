// Free preview: verdict and score only. The full report (all checks, reasons, facts) is the paid /api/risk.
import { tokenBundle } from '../lib/gt.js';
import { assess } from '../lib/risk.js';

export default async function handler(req, res) {
  const mint = String(req.query.mint ?? '');
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return res.status(400).json({ error: 'Pass ?mint=<Solana token mint address>' });
  try {
    const b = await tokenBundle(mint);
    if (!b) return res.status(404).json({ mint, error: 'Token not found' });
    const a = assess(b);
    res.setHeader('cache-control', 'public, s-maxage=300');
    return res.json({
      mint, verdict: a.verdict, score: a.score, symbol: a.facts.symbol,
      full_report: 'GET /api/risk?mint=... ($0.01 USDC on Solana via x402)',
    });
  } catch (e) {
    return res.status(502).json({ error: String(e.message ?? e) });
  }
}

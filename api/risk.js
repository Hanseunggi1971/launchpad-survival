// Ebada Token Risk Check — a pay-per-call API for AI agents (x402, USDC on Solana).
// GET /api/risk?mint=<solana token mint>   -> $0.01 USDC per call, full report
// GET /api/risk-preview?mint=...           -> free, verdict only (see api/risk-preview.js)
import express from 'express';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { ExactSvmScheme } from '@x402/svm/exact/server';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { declareDiscoveryExtension } from '@x402/extensions/bazaar';
import { tokenBundle } from '../lib/gt.js';
import { assess } from '../lib/risk.js';
import { memo } from '../lib/cache.js';

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const PAY_TO = process.env.PAY_TO ?? 'FzF87Q6vGZDvY4fupQsF3Py6H2n2MSbt1iGZrb3QKxNB';
const FACILITATOR = process.env.FACILITATOR_URL ?? 'https://facilitator.payai.network';
const isMint = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s ?? '');

const EXAMPLE = {
  mint: 'So11111111111111111111111111111111111111112',
  verdict: 'CAUTION', score: 62, reasons: ['price_24h'],
  checks: [{ id: 'liquidity', level: 'good', detail: '$12.3M across pools.' }],
  facts: { symbol: 'SOL', liquidity_usd: 12300000, oldest_pool_age_hours: 9000, launch_dex: 'raydium' },
};

// Reports are reused for a minute. Only the handler below reads this, and it runs after payment is verified.
// Never move this to a CDN or shared HTTP cache: that would hand the paid report to callers who did not pay.
const report = memo(async (mint) => {
  const b = await tokenBundle(mint);
  return b && { mint, ...assess(b), source: 'GeckoTerminal on-chain data', checked_at: new Date().toISOString() };
}, { ttlMs: 60_000 });

const app = express();
// Vercel ends TLS in front of the function; trust x-forwarded-proto so the 402 resource url is https.
app.set('trust proxy', true);
app.use(
  paymentMiddleware(
    {
      'GET /api/risk': {
        accepts: [{ scheme: 'exact', price: '$0.01', network: SOLANA, payTo: PAY_TO }],
        description:
          'Solana token risk check before you buy: 10+ on-chain checks (mint/freeze authority, honeypot, liquidity, pool age, holder concentration, sell pressure, 24h crash, wash trading, trust score) -> verdict HIGH_RISK / CAUTION / LOWER_RISK with reasons.',
        mimeType: 'application/json',
        extensions: {
          ...declareDiscoveryExtension({
            input: { mint: EXAMPLE.mint },
            inputSchema: {
              properties: { mint: { type: 'string', description: 'Solana token mint address (base58)' } },
              required: ['mint'],
            },
            output: { example: EXAMPLE },
          }),
        },
      },
    },
    new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR })).register(SOLANA, new ExactSvmScheme()),
  ),
);

app.get('/api/risk', async (req, res) => {
  const mint = String(req.query.mint ?? '');
  if (!isMint(mint)) return res.status(400).json({ error: 'Pass ?mint=<Solana token mint address>' });
  try {
    const r = await report(mint);
    if (!r) return res.status(404).json({ mint, error: 'Token not found on Solana DEXes' });
    res.setHeader('cache-control', 'no-store');
    return res.json(r);
  } catch (e) {
    return res.status(502).json({ error: String(e.message ?? e) });
  }
});

export default app;

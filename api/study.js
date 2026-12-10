// GET /api/study -> the latest Launchpad Survival dataset.
// Computed on the server with the Coingecko key, then cached on Vercel's CDN, so every visitor
// shares one computation (and no key ever reaches the browser).
import { runStudy } from '../lib/study.js';

let memo = null; // warm-instance cache
const TTL = 3 * 60 * 60 * 1000;

export default async function handler(req, res) {
  try {
    if (!memo || Date.now() - memo.t > TTL) memo = { t: Date.now(), data: await runStudy() };
    res.setHeader('cache-control', 'public, s-maxage=10800, stale-while-revalidate=86400');
    return res.status(200).json(memo.data);
  } catch (e) {
    res.setHeader('cache-control', 'no-store');
    return res.status(502).json({ error: String(e.message ?? e) });
  }
}

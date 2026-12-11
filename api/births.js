// GET /api/births -> a sample of launches from 1-2 hours ago on each tracked launchpad.
import { births } from '../lib/births.js';
export default async function handler(req, res) {
  try {
    const data = await births(10);
    res.setHeader('cache-control', 'public, s-maxage=900');
    return res.status(200).json({ at: new Date().toISOString(), births: data });
  } catch (e) {
    res.setHeader('cache-control', 'no-store');
    return res.status(502).json({ error: String(e.message ?? e) });
  }
}

// Server-side Coingecko client. The API key lives only in the Vercel env var COINGECKO_API_KEY.
const UPSTREAM = 'https://pro-api.coingecko.com/api/v3';

export function apiKey() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error('COINGECKO_API_KEY is not set');
  return key;
}

export async function cg(path, params = {}, tries = 3) {
  const qs = new URLSearchParams(params);
  const url = `${UPSTREAM}/${path}${qs.size ? `?${qs}` : ''}`;
  for (let i = 1; ; i++) {
    const r = await fetch(url, { headers: { accept: 'application/json', 'x-cg-pro-api-key': apiKey() } });
    if (r.ok) return r.json();
    // 429 / 5xx: back off and retry. 4xx: give up (bad dex id, empty window, ...).
    if (i >= tries || (r.status < 500 && r.status !== 429)) {
      const err = new Error(`Coingecko ${r.status} for ${path}`);
      err.status = r.status;
      throw err;
    }
    await new Promise((res) => setTimeout(res, 600 * i));
  }
}

// Run async jobs with a concurrency cap.
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: String(e.message ?? e) }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

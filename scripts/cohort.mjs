// Forward cohort tracker, run hourly by GitHub Actions.
// 1) Adds the newest launches (from /api/births) to data/cohort.json.
// 2) Every run, re-checks tokens that have reached a milestone age (6h, 24h, 48h, 72h, 96h, 120h)
//    and records their liquidity and 24h volume at that age. A token Coingecko no longer returns
//    is recorded as 0 ("delisted"), so dead tokens are never silently dropped.
// The site reads data/cohort.json from the `data` branch. No API key is used here: all calls go
// through the deployed Vercel functions, which hold the key.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const BASE = process.env.SITE ?? 'https://launchpad-survival-bay.vercel.app';
const FILE = process.argv[2] ?? 'cohort.json';
export const MILESTONES = [6, 24, 48, 72, 96, 120];

const get = async (url, tries = 3) => {
  for (let i = 1; ; i++) {
    const r = await fetch(url);
    if (r.ok) return r.json();
    if (i >= tries) throw new Error(`${r.status} ${url}`);
    await new Promise((s) => setTimeout(s, 2000 * i));
  }
};

const db = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { started: new Date().toISOString(), tokens: {} };
const now = Date.now();

// 1) births
let added = 0;
try {
  const { births } = await get(`${BASE}/api/births`);
  for (const b of births) {
    if (db.tokens[b.t]) continue;
    db.tokens[b.t] = { lp: b.lp, at: b.at, name: b.name, l0: b.l0, m: {} };
    added++;
  }
} catch (e) { console.error('births failed:', e.message); }

// 2) milestone checks
const due = new Map(); // token -> milestone
for (const [t, r] of Object.entries(db.tokens)) {
  const age = (now - Date.parse(r.at)) / 36e5;
  const m = MILESTONES.filter((h) => age >= h && r.m[h] === undefined).pop();
  if (m !== undefined) due.set(t, m);
}
const list = [...due.keys()];
let checked = 0;
for (let i = 0; i < list.length; i += 30) {
  const batch = list.slice(i, i + 30);
  let res;
  try { res = await get(`${BASE}/api/v3/onchain/networks/solana/tokens/multi/${batch.join(',')}`); }
  catch (e) { console.error('multi failed:', e.message); continue; }
  const seen = new Map((res.data ?? []).map((d) => [d.attributes.address, d.attributes]));
  for (const t of batch) {
    const a = seen.get(t);
    const rec = db.tokens[t];
    const m = due.get(t);
    // Skipped milestones (e.g. the tracker was down) are filled with the same reading.
    for (const h of MILESTONES) if (h <= m && rec.m[h] === undefined) {
      rec.m[h] = a ? [Math.round(Number(a.total_reserve_in_usd) || 0), Math.round(Number(a.volume_usd?.h24) || 0)] : 0;
    }
    if (a?.symbol) rec.sym = a.symbol;
    checked++;
  }
  await new Promise((s) => setTimeout(s, 300));
}

db.updated = new Date().toISOString();
db.milestones = MILESTONES;
writeFileSync(FILE, JSON.stringify(db));
console.log(`added ${added}, checked ${checked}, tracked ${Object.keys(db.tokens).length}`);

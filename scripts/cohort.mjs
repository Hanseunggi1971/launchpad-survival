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

// 2) milestone checks. A reading only counts for milestone h if it is taken close to h
// (within max(6h, 25% of h)); a milestone that was missed is marked -1 and skipped in the stats.
const due = new Map(); // token -> milestone
for (const [t, r] of Object.entries(db.tokens)) {
  const age = (now - Date.parse(r.at)) / 36e5;
  for (const h of MILESTONES) {
    if (r.m[h] !== undefined || age < h) continue;
    if (age <= h + Math.max(6, h * 0.25)) due.set(t, h);
    else r.m[h] = -1;
  }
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
    const age = Math.round((now - Date.parse(rec.at)) / 36e5);
    rec.m[m] = a ? [Math.round(Number(a.total_reserve_in_usd) || 0), Math.round(Number(a.volume_usd?.h24) || 0), age] : 0;
    if (a?.symbol) rec.sym = a.symbol;
    checked++;
  }
  await new Promise((s) => setTimeout(s, 300));
}

db.updated = new Date().toISOString();
db.milestones = MILESTONES;
writeFileSync(FILE, JSON.stringify(db));
console.log(`added ${added}, checked ${checked}, tracked ${Object.keys(db.tokens).length}`);

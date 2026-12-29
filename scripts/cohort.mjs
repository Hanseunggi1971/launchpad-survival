// Forward cohort tracker, run hourly by GitHub Actions. Needs no API key: it reads the public
// GeckoTerminal API directly. One run lasts about 50 minutes (see PLAN) and does two things:
// 1) Births. Every few minutes it reads the newest Solana pools and collects the ones born on a
//    tracked launchpad; at the end of the hour it records up to 20 per launchpad.
// 2) Milestones. It re-checks tokens that have reached a milestone age and records their
//    liquidity, 24h volume, age in hours and whether they graduated. A token the index no longer
//    returns is recorded as 0 ("delisted"), so dead tokens are never silently dropped.
// The site reads cohort.json from the `data` branch and computes every number from it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = process.env.GT_BASE ?? 'https://api.geckoterminal.com/api/v2';
const FILE = process.argv[2] ?? 'cohort.json';
const SPEED = Number(process.env.SPEED ?? 1); // tests run the same schedule faster

const LAUNCHPADS = ['pump-fun', 'letsbonk-fun', 'raydium-launchlab', 'meteora-dbc', 'bags-fm', 'boop-fun', 'moonit', 'heaven'];
const MILESTONES = [6, 24, 48, 72, 96, 120, 168, 336, 720];
const PER_LAUNCHPAD = 20;
// The documented keyless limit is about 5 calls a minute, so calls are spaced 12.5 s apart.
const PLAN = { polls: 6, everyMs: 9 * 60e3, pages: 10, checksPerPoll: 7, gapMs: 12500 };
const QUOTES = new Set([
  'So11111111111111111111111111111111111111112', // wSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

const sleep = (ms) => new Promise((s) => setTimeout(s, Math.max(0, ms) / SPEED));
const stats = { calls: 0, limited: 0, failed: 0 };
let nextCall = 0;

async function get(path, tries = 4) {
  for (let i = 1; ; i++) {
    await sleep((nextCall - Date.now()) * SPEED);
    nextCall = Date.now() + PLAN.gapMs / SPEED;
    stats.calls++;
    let why;
    try {
      const r = await fetch(`${API}/${path}`, {
        headers: { accept: 'application/json;version=20230302' },
        signal: AbortSignal.timeout(30e3),
      });
      if (r.ok) return await r.json();
      why = `HTTP ${r.status}`;
      if (r.status === 429) stats.limited++;
      else if (r.status < 500) i = tries;
    } catch (e) { why = e.message; }
    if (i >= tries) { stats.failed++; throw new Error(`${why} for ${path.slice(0, 60)}`); }
    await sleep(15e3 * 2 ** (i - 1)); // 15 s, 30 s, 60 s
  }
}

const idOf = (rel) => rel?.data?.id?.replace(/^solana_/, '');
const db = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { started: new Date().toISOString(), tokens: {} };
const ageHours = (r) => (Date.now() - Date.parse(r.at)) / 36e5;

// ---------- births ----------
const born = new Map(); // token -> launch
let seenPools = new Set();

async function pollBirths() {
  const seenNow = new Set();
  for (let page = 1; page <= PLAN.pages; page++) {
    const { data = [] } = await get(`networks/solana/new_pools?page=${page}`);
    let known = 0;
    for (const p of data) {
      seenNow.add(p.id);
      if (seenPools.has(p.id)) known++;
      const lp = p.relationships?.dex?.data?.id;
      if (!LAUNCHPADS.includes(lp)) continue;
      const base = idOf(p.relationships?.base_token);
      const quote = idOf(p.relationships?.quote_token);
      const t = QUOTES.has(base) && quote && !QUOTES.has(quote) ? quote : base;
      if (!t || QUOTES.has(t) || born.has(t) || db.tokens[t]) continue;
      const a = p.attributes ?? {};
      if (!Number.isFinite(Date.parse(a.pool_created_at))) continue;
      born.set(t, { lp, at: a.pool_created_at, name: a.name, l0: Math.round(Number(a.reserve_in_usd) || 0), m: {} });
    }
    if (!data.length || known === data.length) break; // caught up with the previous poll
  }
  seenPools = seenNow;
}

// Up to PER_LAUNCHPAD launches each, spread evenly over everything seen this hour.
function recordBirths() {
  let added = 0;
  for (const lp of LAUNCHPADS) {
    const list = [...born].filter(([, r]) => r.lp === lp).sort((a, b) => Date.parse(a[1].at) - Date.parse(b[1].at));
    const n = Math.min(PER_LAUNCHPAD, list.length);
    for (let k = 0; k < n; k++) {
      const [t, r] = list[Math.floor((k * list.length) / n)];
      db.tokens[t] = r;
      added++;
    }
  }
  return added;
}

// ---------- milestones ----------
// A reading only counts for milestone h if it is taken close to h (within max(6h, 25% of h)).
// A milestone that was missed is marked -1 and skipped in the stats.
const deadline = (h) => h + Math.max(6, h * 0.25);

function dueTokens() {
  const due = [];
  for (const [t, r] of Object.entries(db.tokens)) {
    const age = ageHours(r);
    for (const h of MILESTONES) {
      if (r.m[h] !== undefined || age < h) continue;
      if (age <= deadline(h)) due.push({ t, h, left: deadline(h) - age });
      else r.m[h] = -1;
    }
  }
  return due.sort((a, b) => a.left - b.left); // the ones about to expire first
}

let checked = 0;
async function checkBatch() {
  const batch = dueTokens().slice(0, 30);
  if (!batch.length) return false;
  const res = await get(`networks/solana/tokens/multi/${batch.map((d) => d.t).join(',')}?include=top_pools`);
  // Without a well-formed answer nothing is recorded: an outage must not look like deaths.
  if (!Array.isArray(res.data) || !res.data.length) throw new Error('empty tokens/multi answer');
  const dexOf = new Map((res.included ?? []).filter((x) => x.type === 'pool').map((p) => [p.id, p.relationships?.dex?.data?.id]));
  const found = new Map(res.data.map((d) => [d.attributes.address, d]));
  for (const { t, h } of batch) {
    const rec = db.tokens[t];
    const d = found.get(t);
    if (!d) { rec.m[h] = 0; checked++; continue; }
    const a = d.attributes;
    const dexes = (d.relationships?.top_pools?.data ?? []).map((p) => dexOf.get(p.id)).filter(Boolean);
    // Graduated = the token trades on a pool outside the launchpad it was born on.
    const grad = dexes.some((x) => x !== rec.lp) ? 1 : 0;
    rec.m[h] = [Math.round(Number(a.total_reserve_in_usd) || 0), Math.round(Number(a.volume_usd?.h24) || 0), Math.round(ageHours(rec)), grad];
    if (a.symbol) rec.sym = a.symbol;
    checked++;
  }
  return true;
}

// ---------- the hour ----------
const t0 = Date.now();
for (let p = 0; p < PLAN.polls; p++) {
  await sleep((t0 - Date.now()) * SPEED + p * PLAN.everyMs);
  try { await pollBirths(); } catch (e) { console.error('births failed:', e.message); }
  try {
    for (let k = 0; k < PLAN.checksPerPoll; k++) if (!(await checkBatch())) break;
  } catch (e) { console.error('check failed:', e.message); }
}
const seen = born.size;
const added = recordBirths();
const waiting = dueTokens().length;

db.updated = new Date().toISOString();
db.milestones = MILESTONES;
writeFileSync(FILE, JSON.stringify(db));
console.log(`seen ${seen}, added ${added}, checked ${checked}, still waiting ${waiting}, tracked ${Object.keys(db.tokens).length}, calls ${stats.calls} (429: ${stats.limited}, failed: ${stats.failed})`);

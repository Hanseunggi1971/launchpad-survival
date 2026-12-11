// Launchpad Survival study.
// For each Solana launchpad and each cohort age (1, 3, 7, 14, 30 days), sample the tokens whose
// launch pool was created in that 24h window (Coingecko megafilter, sliced into 6h windows so the
// sample is spread across the day), then look up where each token stands *today* across all of its
// pools (Coingecko tokens/multi with top_pools). "Alive" is decided in the browser, so the reader
// can move the thresholds.
import { cg, pool } from './cg.js';

export const LAUNCHPADS = [
  { id: 'pump-fun', name: 'pump.fun' },
  { id: 'letsbonk-fun', name: 'LetsBonk.fun' },
  { id: 'raydium-launchlab', name: 'Raydium LaunchLab' },
  { id: 'meteora-dbc', name: 'Meteora DBC' },
  { id: 'bags-fm', name: 'Bags' },
  { id: 'boop-fun', name: 'boop.fun' },
  { id: 'moonit', name: 'Moonit' },
  { id: 'heaven', name: 'Heaven' },
];
export const AGES = [1, 3, 7, 14, 30];
const SLICE_HOURS = 6;
const QUOTES = new Set([
  'So11111111111111111111111111111111111111112', // wSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

const addr = (rel) => rel?.data?.id?.replace(/^solana_/, '');
const num = (v) => (v == null || v === '' ? null : Number(v));

export async function runStudy() {
  // 1) Sample launch pools: launchpad x age x 6h slice.
  const jobs = [];
  for (const lp of LAUNCHPADS)
    for (const age of AGES)
      for (let h = 0; h < 24; h += SLICE_HOURS)
        jobs.push({ lp: lp.id, age, min: age * 24 + h, max: age * 24 + h + SLICE_HOURS });

  const pages = await pool(jobs, 12, (j) =>
    cg('onchain/pools/megafilter', {
      networks: 'solana',
      dexes: j.lp,
      pool_created_hour_min: j.min,
      pool_created_hour_max: j.max,
      sort: 'pool_created_at_desc',
      page: 1,
    }),
  );

  const launches = new Map(); // token -> launch record (first seen wins)
  // Listing density: how many launch pools per hour the index still lists for each cohort.
  // A full page (20) spans a short time, so density = pools / span; a short page covers the
  // whole slice, so density = pools / slice length.
  const dens = {};
  pages.forEach((p, i) => {
    if (!p?.data) return;
    const j = jobs[i];
    const d = p.data;
    let perHour = d.length / SLICE_HOURS;
    if (d.length >= 20) {
      const ts = d.map((x) => Date.parse(x.attributes?.pool_created_at)).filter(Boolean);
      const span = (Math.max(...ts) - Math.min(...ts)) / 36e5;
      perHour = span > 0 ? (d.length - 1) / span : d.length / SLICE_HOURS;
    }
    ((dens[j.lp] ??= {})[j.age] ??= []).push(perHour);
    for (const pl of p.data) {
      const a = pl.attributes ?? {};
      const base = addr(pl.relationships?.base_token);
      const quote = addr(pl.relationships?.quote_token);
      const token = QUOTES.has(base) && quote && !QUOTES.has(quote) ? quote : base;
      if (!token || QUOTES.has(token) || launches.has(token)) continue;
      launches.set(token, {
        t: token,
        lp: j.lp,
        age: j.age,
        at: a.pool_created_at,
        pool: a.address,
        name: a.name,
        lliq: num(a.reserve_in_usd), // launch pool liquidity now
      });
    }
  });

  // 2) Where does each token stand today, across all of its pools?
  const tokens = [...launches.keys()];
  const batches = [];
  for (let i = 0; i < tokens.length; i += 50) batches.push(tokens.slice(i, i + 50));
  const multi = await pool(batches, 8, (b) =>
    cg(`onchain/networks/solana/tokens/multi/${b.join(',')}`, { include: 'top_pools' }),
  );

  const poolDex = new Map();
  for (const m of multi) {
    for (const inc of m?.included ?? []) {
      if (inc.type === 'pool') poolDex.set(inc.attributes?.address, inc.relationships?.dex?.data?.id);
    }
  }

  for (const m of multi) {
    for (const tk of m?.data ?? []) {
      const a = tk.attributes ?? {};
      const rec = launches.get(a.address);
      if (!rec) continue;
      rec.sym = a.symbol;
      rec.liq = num(a.total_reserve_in_usd);
      rec.vol = num(a.volume_usd?.h24);
      rec.fdv = num(a.fdv_usd);
      rec.mc = num(a.market_cap_usd);
      rec.img = a.image_url && a.image_url !== 'missing.png' ? a.image_url : undefined;
      const dexes = (tk.relationships?.top_pools?.data ?? [])
        .map((p) => poolDex.get(p.id.replace(/^solana_/, '')))
        .filter(Boolean);
      // Graduated = the token trades on a pool outside the launchpad it was born on.
      rec.grad = dexes.some((d) => d !== rec.lp);
      rec.seen = true;
    }
  }

  const rows = [...launches.values()].filter((r) => r.seen).map(({ seen, ...r }) => r);
  return {
    generated_at: new Date().toISOString(),
    launchpads: LAUNCHPADS,
    ages: AGES,
    sample: { jobs: jobs.length, failed: pages.filter((p) => p?.error).length, launches: launches.size },
    density: Object.fromEntries(Object.entries(dens).map(([lp, by]) => [lp,
      Object.fromEntries(Object.entries(by).map(([a, v]) => [a, +(v.reduce((x, y) => x + y, 0) / v.length).toFixed(2)]))])),
    rows,
  };
}

// Newest launches per launchpad: pools created 1-2 hours ago (old enough to have settled,
// young enough that no index has dropped them yet). Used by the hourly cohort tracker.
import { cg, pool } from './cg.js';
import { LAUNCHPADS } from './study.js';

const QUOTES = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);
const addr = (rel) => rel?.data?.id?.replace(/^solana_/, '');

export async function births(perLaunchpad = 10) {
  const pages = await pool(LAUNCHPADS, 8, (lp) =>
    cg('onchain/pools/megafilter', {
      networks: 'solana', dexes: lp.id, pool_created_hour_min: 1, pool_created_hour_max: 2,
      sort: 'pool_created_at_desc', page: 1,
    }),
  );
  const out = [];
  pages.forEach((p, i) => {
    const lp = LAUNCHPADS[i].id;
    const d = p?.data ?? [];
    // Spread the pick across the page instead of taking only the newest few.
    const step = Math.max(1, Math.floor(d.length / perLaunchpad));
    for (let k = 0; k < d.length && out.filter((o) => o.lp === lp).length < perLaunchpad; k += step) {
      const pl = d[k];
      const base = addr(pl.relationships?.base_token);
      const quote = addr(pl.relationships?.quote_token);
      const t = QUOTES.has(base) && quote && !QUOTES.has(quote) ? quote : base;
      if (!t || QUOTES.has(t)) continue;
      out.push({ t, lp, at: pl.attributes?.pool_created_at, l0: Math.round(Number(pl.attributes?.reserve_in_usd) || 0), name: pl.attributes?.name });
    }
  });
  return out;
}

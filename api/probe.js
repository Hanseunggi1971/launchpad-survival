// Temporary diagnostics: fixed megafilter queries, returns only counts. Removed after the check.
import { cg } from '../lib/cg.js';
const Q = [
  ['pf30 default', { dexes: 'pump-fun', pool_created_hour_min: 720, pool_created_hour_max: 726 }],
  ['pf30 p2', { dexes: 'pump-fun', pool_created_hour_min: 720, pool_created_hour_max: 726, page: 2 }],
  ['pf30 p10', { dexes: 'pump-fun', pool_created_hour_min: 720, pool_created_hour_max: 726, page: 10 }],
  ['pf30 tx<=0', { dexes: 'pump-fun', pool_created_hour_min: 720, pool_created_hour_max: 726, tx_count_max: 0 }],
  ['pf30 vol<=1', { dexes: 'pump-fun', pool_created_hour_min: 720, pool_created_hour_max: 726, h24_volume_usd_max: 1 }],
  ['pf30 liq<=500', { dexes: 'pump-fun', pool_created_hour_min: 720, pool_created_hour_max: 726, reserve_in_usd_max: 500 }],
  ['pf1 default', { dexes: 'pump-fun', pool_created_hour_min: 24, pool_created_hour_max: 30 }],
  ['pf1 tx<=0', { dexes: 'pump-fun', pool_created_hour_min: 24, pool_created_hour_max: 30, tx_count_max: 0 }],
  ['rl30 default', { dexes: 'raydium-launchlab', pool_created_hour_min: 720, pool_created_hour_max: 744 }],
  ['rl30 tx<=0', { dexes: 'raydium-launchlab', pool_created_hour_min: 720, pool_created_hour_max: 744, tx_count_max: 0 }],
  ['rl1 p5', { dexes: 'raydium-launchlab', pool_created_hour_min: 24, pool_created_hour_max: 48, page: 5 }],
  ['dbc30 default', { dexes: 'meteora-dbc', pool_created_hour_min: 720, pool_created_hour_max: 744 }],
];
export default async function handler(req, res) {
  const out = {};
  for (const [k, p] of Q) {
    try {
      const j = await cg('onchain/pools/megafilter', { networks: 'solana', sort: 'pool_created_at_desc', ...p });
      const d = j.data ?? [];
      out[k] = { n: d.length, liq: d.map((x) => Math.round(Number(x.attributes.reserve_in_usd))).slice(0, 8), tx: d.slice(0, 5).map((x) => x.attributes.transactions?.h24) , first: d[0]?.attributes.pool_created_at, last: d.at(-1)?.attributes.pool_created_at };
    } catch (e) { out[k] = String(e.message); }
  }
  res.setHeader('cache-control', 'no-store');
  res.status(200).json(out);
}

// Token risk engine (ported from ScanSafe). Turns raw on-chain data into plain-language checks.
// Every number comes from the data source; missing data is reported as "unknown", never guessed.
export const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const pct = (n) => `${n.toFixed(1)}%`;
const usd = (n) => (n === null || n === undefined ? 'n/a'
  : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M`
  : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toPrecision(3)}`);

export function assess({ info, market, pools }) {
  const checks = [];
  const add = (c) => checks.push(c);

  const mint = String(info.mint_authority ?? '').toLowerCase();
  if (mint === 'no') add({ id: 'mint_authority', level: 'good', weight: 2, detail: 'Mint authority revoked; supply is fixed.' });
  else if (mint) add({ id: 'mint_authority', level: 'bad', weight: 3, detail: 'Mint authority active; new tokens can be printed.' });
  else add({ id: 'mint_authority', level: 'unknown', weight: 1, detail: 'Not reported.' });

  const freeze = String(info.freeze_authority ?? '').toLowerCase();
  if (freeze === 'no') add({ id: 'freeze_authority', level: 'good', weight: 2, detail: 'Freeze authority revoked.' });
  else if (freeze) add({ id: 'freeze_authority', level: 'bad', weight: 3, detail: 'Freeze authority active; holders can be blocked from selling.' });
  else add({ id: 'freeze_authority', level: 'unknown', weight: 1, detail: 'Not reported.' });

  if (info.is_honeypot === true) add({ id: 'honeypot', level: 'bad', weight: 5, detail: 'Flagged as a possible honeypot.' });
  else if (info.is_honeypot === false) add({ id: 'honeypot', level: 'good', weight: 1, detail: 'No honeypot flag.' });

  const liq = num(market.total_reserve_in_usd);
  if (liq === null) add({ id: 'liquidity', level: 'unknown', weight: 2, detail: 'No pool liquidity reported.' });
  else if (liq < 10_000) add({ id: 'liquidity', level: 'bad', weight: 3, detail: `Only ${usd(liq)} across pools.` });
  else if (liq < 100_000) add({ id: 'liquidity', level: 'warn', weight: 2, detail: `${usd(liq)} across pools.` });
  else add({ id: 'liquidity', level: 'good', weight: 2, detail: `${usd(liq)} across pools.` });

  const created = pools.map((p) => Date.parse(p.pool_created_at)).filter(Number.isFinite);
  let ageHours = null;
  if (created.length) {
    ageHours = (Date.now() - Math.min(...created)) / 3.6e6;
    const t = ageHours < 48 ? `${ageHours.toFixed(0)}h` : `${(ageHours / 24).toFixed(0)}d`;
    if (ageHours < 24) add({ id: 'pool_age', level: 'bad', weight: 2, detail: `Oldest pool is ${t} old.` });
    else if (ageHours < 168) add({ id: 'pool_age', level: 'warn', weight: 1, detail: `Oldest pool is ${t} old.` });
    else add({ id: 'pool_age', level: 'good', weight: 1, detail: `Oldest pool is ${t} old.` });
  }

  const top10 = num(info.holders?.distribution_percentage?.top_10);
  if (top10 === null) add({ id: 'holder_concentration', level: 'unknown', weight: 1, detail: 'Not available.' });
  else if (top10 > 50) add({ id: 'holder_concentration', level: 'bad', weight: 3, detail: `Top 10 wallets hold ${pct(top10)}.` });
  else if (top10 > 30) add({ id: 'holder_concentration', level: 'warn', weight: 2, detail: `Top 10 wallets hold ${pct(top10)}.` });
  else add({ id: 'holder_concentration', level: 'good', weight: 2, detail: `Top 10 wallets hold ${pct(top10)}.` });

  let buys = 0, sells = 0;
  for (const p of pools) { buys += p.transactions?.h24?.buys ?? 0; sells += p.transactions?.h24?.sells ?? 0; }
  if (buys + sells > 0) {
    const s = (sells / (buys + sells)) * 100;
    if (s > 65) add({ id: 'sell_pressure', level: 'bad', weight: 2, detail: `${pct(s)} of 24h trades were sells.` });
    else if (s > 55) add({ id: 'sell_pressure', level: 'warn', weight: 1, detail: `${pct(s)} of 24h trades were sells.` });
    else add({ id: 'sell_pressure', level: 'good', weight: 1, detail: `${buys} buys / ${sells} sells in 24h.` });
  } else add({ id: 'activity', level: 'bad', weight: 2, detail: 'No trades in the last 24h.' });

  const main = [...pools].sort((a, b) => (num(b.reserve_in_usd) ?? 0) - (num(a.reserve_in_usd) ?? 0))[0];
  const ch = num(main?.price_change_percentage?.h24);
  if (ch !== null) {
    if (ch <= -30) add({ id: 'price_24h', level: 'bad', weight: 3, detail: `Down ${Math.abs(ch).toFixed(1)}% in 24h.` });
    else if (ch >= 200) add({ id: 'price_24h', level: 'warn', weight: 2, detail: `Up ${ch.toFixed(0)}% in 24h (parabolic).` });
    else if (Math.abs(ch) >= 15) add({ id: 'price_24h', level: 'warn', weight: 1, detail: `${ch > 0 ? '+' : ''}${ch.toFixed(1)}% in 24h.` });
    else add({ id: 'price_24h', level: 'good', weight: 1, detail: `${ch > 0 ? '+' : ''}${ch.toFixed(1)}% in 24h.` });
  }

  const vol = num(market.volume_usd?.h24);
  if (vol !== null && liq) {
    const turn = vol / liq;
    if (turn > 20) add({ id: 'wash_trading', level: 'bad', weight: 2, detail: `24h volume is ${turn.toFixed(0)}x liquidity.` });
    else if (turn > 5) add({ id: 'wash_trading', level: 'warn', weight: 1, detail: `24h volume is ${turn.toFixed(1)}x liquidity.` });
  }

  const gts = num(info.gt_score);
  if (gts !== null) {
    if (gts < 30) add({ id: 'gt_score', level: 'bad', weight: 2, detail: `GT Score ${gts.toFixed(0)}/100.` });
    else if (gts < 60) add({ id: 'gt_score', level: 'warn', weight: 1, detail: `GT Score ${gts.toFixed(0)}/100.` });
    else add({ id: 'gt_score', level: 'good', weight: 2, detail: `GT Score ${gts.toFixed(0)}/100.` });
  }

  const known = checks.filter((c) => c.level !== 'unknown');
  const total = known.reduce((s, c) => s + c.weight, 0);
  const got = known.reduce((s, c) => s + (c.level === 'good' ? c.weight : c.level === 'warn' ? c.weight / 2 : 0), 0);
  let score = total ? Math.round((got / total) * 100) : 0;
  const isBad = (id) => checks.some((c) => c.id === id && c.level === 'bad');
  const warnOrBad = (id) => checks.some((c) => c.id === id && c.level !== 'good' && c.level !== 'unknown');
  const badCount = checks.filter((c) => c.level === 'bad').length;
  const hardFail = isBad('honeypot') || isBad('freeze_authority') || (isBad('liquidity') && isBad('pool_age'));
  const verdict = hardFail || score < 45 || badCount >= 2 ? 'HIGH_RISK'
    : score < 75 || badCount > 0 || warnOrBad('liquidity') || warnOrBad('pool_age') ? 'CAUTION' : 'LOWER_RISK';
  if (verdict === 'HIGH_RISK' && score > 44) score = 44;
  if (verdict === 'CAUTION' && score > 74) score = 74;
  const order = { bad: 0, warn: 1, good: 2, unknown: 3 };
  checks.sort((a, b) => order[a.level] - order[b.level]);
  return {
    verdict, score,
    reasons: checks.filter((c) => c.level === 'bad').map((c) => c.id),
    checks: checks.map(({ weight, ...c }) => c),
    facts: {
      symbol: market.symbol ?? null, name: market.name ?? null, price_usd: num(market.price_usd),
      liquidity_usd: liq, volume_24h_usd: vol, fdv_usd: num(market.fdv_usd),
      oldest_pool_age_hours: ageHours === null ? null : Math.round(ageHours),
      launch_dex: [...pools].sort((a, b) => Date.parse(a.pool_created_at) - Date.parse(b.pool_created_at))[0]?.dex ?? null,
    },
  };
}

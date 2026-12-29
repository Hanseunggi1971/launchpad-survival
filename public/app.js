// Launchpad Survival — browser side.
// The hourly tracker (scripts/cohort.mjs) writes cohort.json; every number on the page is computed
// here from it, so changing the "alive" thresholds re-runs the whole study instantly.

const $ = (id) => document.getElementById(id);
const COLORS = ['#ffd166', '#3ddc97', '#5ec8ff', '#ff7ab6', '#b892ff', '#ff9f5a', '#7ee0e0', '#c3e86b'];
const API = '/api';
const GT = 'https://api.geckoterminal.com/api/v2'; // keyless, called from the visitor's browser
const COHORT_URL = 'https://raw.githubusercontent.com/Hanseunggi1971/launchpad-survival/data/cohort.json';
const RPCS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const SUFFIX = { pump: 'pump-fun', bonk: 'letsbonk-fun', BAGS: 'bags-fm', boop: 'boop-fun' };
const COHORT_FOR_HEADLINE = 1; // snapshot day 1: the most complete cohort
const TRACK_HEADLINE_H = 24;
const TRACK_MIN = 150;
const MIN_N = 15; // cells with fewer tokens are shown but not ranked

const LAUNCHPADS = [
  { id: 'pump-fun', name: 'pump.fun' },
  { id: 'letsbonk-fun', name: 'LetsBonk.fun' },
  { id: 'raydium-launchlab', name: 'Raydium LaunchLab' },
  { id: 'meteora-dbc', name: 'Meteora DBC' },
  { id: 'bags-fm', name: 'Bags' },
  { id: 'boop-fun', name: 'boop.fun' },
  { id: 'moonit', name: 'Moonit' },
  { id: 'heaven', name: 'Heaven' },
];
const AGES = [1, 3, 7, 14, 30];
const SNAPSHOT_DAYS = 7; // the snapshot uses readings from the last 7 days

let study = null;
let archive = null;
let cohort = null;
let chart = null;
let headlineCache = null;
let lpById = {};

// ---------- formatting ----------
const usd = (v) => {
  if (v == null || Number.isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
};
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
function heat(x) {
  if (x == null) return 'transparent';
  const g = Math.min(1, x / 0.3); // 30%+ is fully green
  return `rgba(${Math.round(255 - 194 * g)}, ${Math.round(93 + 127 * g)}, ${Math.round(93 + 58 * g)}, 0.22)`;
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => (t.hidden = true), 2600);
}

// ---------- thresholds (kept in the URL so a shared link shows the same view) ----------
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('liq')) $('liq').value = h.get('liq');
  if (h.get('vol')) $('vol').value = h.get('vol');
}
function writeHash() {
  history.replaceState(null, '', `#liq=${$('liq').value}&vol=${$('vol').value}`);
}
const th = () => ({ liq: Number($('liq').value), vol: Number($('vol').value) });
const isAlive = (r, t) => (r.liq ?? 0) >= t.liq && (r.vol ?? 0) >= t.vol;

// ---------- the study ----------
// Snapshot rows: for each age, the tracked tokens that reached it in the last SNAPSHOT_DAYS days.
function buildStudy(c) {
  const at = Date.parse(c.updated);
  const rows = [];
  for (const [t, r] of Object.entries(c.tokens)) {
    const days = (at - Date.parse(r.at)) / 864e5;
    for (const age of AGES) {
      const v = r.m?.[age * 24];
      if (v === undefined || v === -1 || days - age > SNAPSHOT_DAYS) continue;
      rows.push({ t, lp: r.lp, age, name: r.name, sym: r.sym, liq: v ? v[0] : 0, vol: v ? v[1] : 0, grad: v ? v[3] : undefined });
    }
  }
  return { generated_at: c.updated, launchpads: LAUNCHPADS, ages: AGES, rows };
}

function compute(t) {
  const cells = {}; // lp -> age -> {n, alive, grad}
  const all = {}; // age -> {n, alive}
  for (const lp of study.launchpads) cells[lp.id] = Object.fromEntries(study.ages.map((a) => [a, { n: 0, alive: 0, grad: 0, gradN: 0 }]));
  for (const a of study.ages) all[a] = { n: 0, alive: 0 };
  for (const r of study.rows) {
    const c = cells[r.lp]?.[r.age];
    if (!c) continue;
    c.n++;
    all[r.age].n++;
    if (r.grad !== undefined) { c.gradN++; c.grad += r.grad; } // readings before the switch have no graduation flag
    if (isAlive(r, t)) { c.alive++; all[r.age].alive++; }
  }
  const rate = (c) => (c.n ? c.alive / c.n : null);
  return { cells, all, rate };
}

function render() {
  const t = th();
  const { cells, all, rate } = compute(t);
  const ages = study.ages;
  const H = COHORT_FOR_HEADLINE;

  // Headline: the tracked cohort when it is big enough, otherwise yesterday's launches.
  const tr = trackStats(t);
  const tH = tr?.all[TRACK_HEADLINE_H];
  let overall, base, when;
  if (tH && tH.n >= TRACK_MIN) { overall = tH.alive / tH.n; base = tH; when = `${TRACK_HEADLINE_H} hours`; }
  else { overall = rate(all[H]); base = all[H]; when = `${H} day`; }
  const ranked = study.launchpads
    .filter((lp) => cells[lp.id][H].n >= MIN_N)
    .map((lp) => ({ lp, r: rate(cells[lp.id][H]), n: cells[lp.id][H].n }))
    .sort((a, b) => b.r - a.r);
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const dead = overall == null ? null : 1 - overall;
  headlineCache = { dead, when };
  $('headline').innerHTML = overall == null
    ? 'Not enough data yet.'
    : `<span class="big">${pct(dead)}</span> of Solana launchpad tokens are dead ${when} after launch.`;
  $('subline').innerHTML = overall == null ? '' :
    `Of ${base.n.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} sampled launches, only ${base.alive.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} still have ≥ ${usd(t.liq)} liquidity and ≥ ${usd(t.vol)} of trading in the last 24 hours.` +
    (best && worst && best !== worst
      ? ` Best day-1 odds: <b>${esc(best.lp.name)}</b> (${pct(best.r)} alive). Worst: <b>${esc(worst.lp.name)}</b> (${pct(worst.r)}).`
      : '');
  $('stamp').textContent = `Last update ${new Date(study.generated_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} · ${study.rows.length.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} readings from the last ${SNAPSHOT_DAYS} days`;
  renderTracked(t);
  renderAmnesia();

  // Curve
  const datasets = study.launchpads
    .map((lp, i) => ({
      label: lp.name,
      data: ages.map((a) => (cells[lp.id][a].n >= 5 ? +(rate(cells[lp.id][a]) * 100).toFixed(1) : null)),
      borderColor: COLORS[i % COLORS.length],
      backgroundColor: COLORS[i % COLORS.length],
      tension: 0.25,
      spanGaps: true,
      pointRadius: 4,
    }))
    .filter((d) => d.data.some((v) => v != null));
  datasets.unshift({
    label: 'All launchpads',
    data: ages.map((a) => (all[a].n ? +(rate(all[a]) * 100).toFixed(1) : null)),
    borderColor: '#ffffff',
    backgroundColor: '#ffffff',
    borderWidth: 3,
    borderDash: [6, 4],
    tension: 0.25,
    pointRadius: 4,
  });
  if (window.Chart) {
    const cfg = {
      type: 'line',
      data: { labels: ages.map((a) => `day ${a}`), datasets },
      options: {
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          y: { min: 0, ticks: { callback: (v) => `${v}%`, color: '#9aa1ab' }, grid: { color: '#23272f' }, title: { display: true, text: '% still alive', color: '#9aa1ab' } },
          x: { ticks: { color: '#9aa1ab' }, grid: { color: '#1a1d23' }, title: { display: true, text: 'days since launch', color: '#9aa1ab' } },
        },
        plugins: {
          legend: { labels: { color: '#e8eaed', boxWidth: 12 } },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.parsed.y ?? '—'}%` } },
        },
      },
    };
    if (chart) { chart.data = cfg.data; chart.update(); } else chart = new Chart($('chart'), cfg);
  }

  // Leaderboard
  const order = [...study.launchpads].sort((a, b) => {
    const ra = cells[a.id][H].n >= MIN_N ? rate(cells[a.id][H]) : -1;
    const rb = cells[b.id][H].n >= MIN_N ? rate(cells[b.id][H]) : -1;
    return rb - ra;
  });
  let html = `<thead><tr><th>Launchpad</th>${ages.map((a) => `<th>day ${a}</th>`).join('')}<th>Graduated</th><th>Tokens</th></tr></thead><tbody>`;
  for (const lp of order) {
    const row = cells[lp.id];
    const n = ages.reduce((s, a) => s + row[a].n, 0);
    if (!n) continue;
    const g = ages.reduce((s, a) => s + row[a].grad, 0);
    const gn = ages.reduce((s, a) => s + row[a].gradN, 0);
    const i = study.launchpads.indexOf(lp);
    html += `<tr><td><span class="swatch" style="background:${COLORS[i % COLORS.length]}"></span>${esc(lp.name)}</td>`;
    for (const a of ages) {
      const c = row[a];
      const r = rate(c);
      html += `<td>${c.n ? `<span class="pct" style="background:${heat(r)}">${pct(r)}</span><span class="n">n=${c.n}</span>` : '<span class="n">no data</span>'}</td>`;
    }
    html += `<td>${pct(gn ? g / gn : null)}</td><td>${n.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>`;
  }
  const tot = ages.reduce((s, a) => s + all[a].n, 0);
  const known = study.rows.filter((r) => r.grad !== undefined);
  html += `<tr><td><b>All launchpads</b></td>${ages.map((a) => `<td><b>${pct(rate(all[a]))}</b><span class="n">n=${all[a].n}</span></td>`).join('')}<td>${pct(known.length ? known.filter((r) => r.grad).length / known.length : null)}</td><td>${tot.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</td></tr></tbody>`;
  $('board').innerHTML = html;

  // Liquidity buckets for the 7-day cohort
  const week = study.rows.filter((r) => r.age === H);
  const B = [
    ['under $100', (v) => v < 100, '#ff5d5d'],
    ['$100 – $1k', (v) => v >= 100 && v < 1e3, '#ff9f5a'],
    ['$1k – $10k', (v) => v >= 1e3 && v < 1e4, '#ffd166'],
    ['$10k – $100k', (v) => v >= 1e4 && v < 1e5, '#8fd694'],
    ['$100k +', (v) => v >= 1e5, '#3ddc97'],
  ];
  $('buckets').innerHTML = B.map(([label, f, col]) => {
    const k = week.filter((r) => f(r.liq ?? 0)).length;
    const p = week.length ? k / week.length : 0;
    return `<div class="bucket"><span>${label}</span><div class="bar"><i style="width:${(p * 100).toFixed(1)}%;background:${col}"></i></div><b>${pct(p)}</b></div>`;
  }).join('') + `<p class="hint">${week.length.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} tokens, read ${H} day after launch. Liquidity summed over all of each token's pools.</p>`;

  // 30-day survivors
  const month = study.rows
    .filter((r) => r.age === Math.max(...ages) && isAlive(r, t))
    .sort((a, b) => (b.liq ?? 0) - (a.liq ?? 0))
    .slice(0, 8);
  $('survivors').innerHTML = month.length
    ? month.map((r) => `<li><a href="https://www.geckoterminal.com/solana/tokens/${esc(r.t)}" target="_blank" rel="noopener"><b>${esc(r.sym ?? r.name ?? short(r.t))}</b></a> <span class="meta">· ${esc(lpById[r.lp]?.name ?? r.lp)} · liquidity ${usd(r.liq)} · 24h vol ${usd(r.vol)}</span></li>`).join('')
    : '<li class="meta">No tracked token has reached day 30 above these thresholds yet.</li>';
}

// ---------- tracked cohort ----------
function trackStats(t) {
  if (!cohort) return null;
  const hs = cohort.milestones ?? [6, 24, 48, 72, 96, 120];
  const cells = {};
  const all = Object.fromEntries(hs.map((h) => [h, { n: 0, alive: 0, gone: 0 }]));
  for (const r of Object.values(cohort.tokens)) {
    for (const h of hs) {
      const v = r.m?.[h];
      if (v === undefined || v === -1) continue;
      const c = ((cells[r.lp] ??= {})[h] ??= { n: 0, alive: 0, gone: 0 });
      c.n++; all[h].n++;
      if (v === 0) { c.gone++; all[h].gone++; }
      else if (v[0] >= t.liq && v[1] >= t.vol) { c.alive++; all[h].alive++; }
    }
  }
  return { hs, cells, all };
}

function renderTracked(t) {
  if (!cohort) { $('trackNote').textContent = 'The tracker log could not be loaded right now.'; return; }
  const { hs, cells, all } = trackStats(t);
  const total = Object.keys(cohort.tokens).length;
  $('trackStart').textContent = new Date(cohort.started).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const shown = hs.filter((h) => all[h].n > 0);
  if (!shown.length) {
    $('trackBoard').innerHTML = '';
    $('trackNote').textContent = `${total} launches recorded so far; the first re-check happens when they turn 6 hours old.`;
    return;
  }
  const lab = (h) => (h < 24 ? `${h}h` : `day ${h / 24}`);
  let html = `<thead><tr><th>Launchpad</th>${shown.map((h) => `<th>${lab(h)}</th>`).join('')}</tr></thead><tbody>`;
  for (const lp of study.launchpads) {
    if (!cells[lp.id]) continue;
    html += `<tr><td>${esc(lp.name)}</td>${shown.map((h) => {
      const c = cells[lp.id][h];
      if (!c) return '<td><span class="n">—</span></td>';
      const r = c.alive / c.n;
      return `<td><span class="pct" style="background:${heat(r)}">${pct(r)}</span><span class="n">n=${c.n}</span></td>`;
    }).join('')}</tr>`;
  }
  html += `<tr><td><b>All launchpads</b></td>${shown.map((h) => `<td><b>${pct(all[h].alive / all[h].n)}</b><span class="n">n=${all[h].n}</span></td>`).join('')}</tr>`;
  html += `<tr><td class="n">delisted by the index</td>${shown.map((h) => `<td class="n">${pct(all[h].gone / all[h].n)}</td>`).join('')}</tr></tbody>`;
  $('trackBoard').innerHTML = html;
  $('trackNote').textContent = `${total.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} launches tracked · last update ${new Date(cohort.updated).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}. Each cell counts the tokens that have reached that age so far.`;
}

// ---------- index amnesia ----------
function renderAmnesia() {
  // A closed measurement: it needed CoinGecko's paid pool filter, so the last result is kept as is.
  const d = archive?.density;
  if (!d) { $('amnesiaOut').innerHTML = '<p class="hint">The archived measurement could not be loaded.</p>'; return; }
  const ages = AGES.filter((a) => a !== 1);
  let html = `<div class="table-wrap"><table><thead><tr><th>Launchpad</th><th>day 1 (pools/hour listed)</th>${ages.map((a) => `<th>day ${a}</th>`).join('')}</tr></thead><tbody>`;
  for (const lp of study.launchpads) {
    const row = d[lp.id];
    if (!row?.[1]) continue;
    html += `<tr><td>${esc(lp.name)}</td><td>${row[1].toFixed(1)}</td>${ages.map((a) => {
      const v = row[a];
      if (v == null) return '<td><span class="n">—</span></td>';
      const r = v / row[1];
      return `<td><span class="pct" style="background:${heat(r)}">${pct(Math.min(1, r))}</span></td>`;
    }).join('')}</tr>`;
  }
  html += '</tbody></table></div><p class="hint">Percent = pools per hour still listed for that cohort ÷ pools per hour for yesterday\'s launches. A small number means most launches from that day are no longer listed at all. Measured ' + new Date(archive.generated_at).toLocaleDateString('en-US', { dateStyle: 'medium' }) + ', not updated since.</p>';
  $('amnesiaOut').innerHTML = html;
}

// ---------- share ----------
async function share() {
  const t = th();
  if (!headlineCache?.dead && headlineCache?.dead !== 0) return;
  const text = `${pct(headlineCache.dead)} of Solana launchpad tokens are dead ${headlineCache.when} after launch (alive = ≥${usd(t.liq)} liquidity & ≥${usd(t.vol)} 24h volume). Live study, data from GeckoTerminal:`;
  const url = location.href;
  if (navigator.share) {
    try { await navigator.share({ title: 'Launchpad Survival', text, url }); return; } catch { /* fall through */ }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Copied — opening X to post'); } catch { /* ignore */ }
  window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener');
}

// ---------- Check my bag (Solana) ----------
async function rpc(method, params) {
  // Through our server relay first (public RPCs block these calls from browsers), then direct.
  const tries = [
    () => fetch(`${API}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) }),
    ...RPCS.map((url) => () => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })),
  ];
  let last;
  for (const go of tries) {
    try {
      const j = await (await go()).json();
      if (j.error) throw new Error(j.error.message ?? j.error);
      return j.result;
    } catch (e) { last = e; }
  }
  throw last;
}
const isAddr = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

async function connectWallet() {
  const provider = window.phantom?.solana ?? (window.solana?.isPhantom ? window.solana : null);
  if (!provider) {
    if (/Android|iPhone|iPad/i.test(navigator.userAgent)) {
      location.href = `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`;
    } else {
      toast('Phantom not found — paste an address instead');
      window.open('https://phantom.com/download', '_blank', 'noopener');
    }
    return;
  }
  try {
    const { publicKey } = await provider.connect();
    $('addr').value = publicKey.toString();
    $('connect').textContent = `Connected ${short(publicKey.toString())}`;
    checkBag(publicKey.toString());
  } catch { toast('Connection cancelled'); }
}

async function checkBag(owner) {
  if (!isAddr(owner)) return toast('That does not look like a Solana address');
  if (!study) return toast('The study is still loading');
  const status = $('bagStatus');
  const out = $('bagOut');
  out.innerHTML = '';
  status.textContent = 'Reading token balances from Solana…';
  try {
    const held = new Map();
    try {
      const lists = await Promise.all(TOKEN_PROGRAMS.map((programId) =>
        rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }])));
      for (const l of lists) for (const acc of l?.value ?? []) {
        const info = acc.account.data.parsed.info;
        const amt = Number(info.tokenAmount.uiAmount ?? 0);
        if (amt > 0) held.set(info.mint, (held.get(info.mint) ?? 0) + amt);
      }
    } catch { throw new Error('Solana RPC is busy'); }
    if (!held.size) { status.textContent = 'This wallet holds no SPL tokens.'; return; }
    // Big wallets: look at likely launchpad tokens (pump / bonk / BAGS / boop mints) first.
    const likely = (m) => Object.keys(SUFFIX).some((x) => m.endsWith(x));
    const mints = [...held.keys()].sort((a, b) => likely(b) - likely(a)).slice(0, 90);
    status.textContent = `Found ${held.size} tokens. Looking them up on GeckoTerminal…`;

    const batches = [];
    for (let i = 0; i < mints.length; i += 30) batches.push(mints.slice(i, i + 30));
    const [multi, accounts] = await Promise.all([
      Promise.all(batches.map((b) => fetch(`${GT}/networks/solana/tokens/multi/${b.join(',')}?include=top_pools`).then((r) => (r.ok ? r.json() : null)).catch(() => null))),
      Promise.all(batches.map((b) => rpc('getMultipleAccounts', [b, { encoding: 'jsonParsed' }]).catch(() => null))),
    ]);
    const auth = new Map();
    accounts.forEach((res, bi) => (res?.value ?? []).forEach((acc, i) => {
      const info = acc?.data?.parsed?.info;
      if (info) auth.set(batches[bi][i], { mint: info.mintAuthority, freeze: info.freezeAuthority });
    }));

    if (multi.every((m) => !m)) throw new Error('GeckoTerminal is rate-limiting this connection');
    const { cells, rate } = compute(th());
    const rows = [];
    for (const m of multi) {
      const pools = new Map();
      for (const inc of m?.included ?? []) if (inc.type === 'pool') pools.set(inc.id, inc);
      for (const tk of m?.data ?? []) {
        const a = tk.attributes;
        const tp = (tk.relationships?.top_pools?.data ?? []).map((p) => pools.get(p.id)).filter(Boolean);
        let launch = tp.find((p) => lpById[p.relationships?.dex?.data?.id]);
        let lp = launch?.relationships.dex.data.id;
        let how = 'launch pool';
        if (!lp) {
          const suf = Object.keys(SUFFIX).find((s) => a.address.endsWith(s));
          if (suf) { lp = SUFFIX[suf]; how = 'mint suffix'; }
        }
        if (!lp) continue;
        const born = launch?.attributes?.pool_created_at
          ?? tp.map((p) => p.attributes?.pool_created_at).filter(Boolean).sort()[0];
        const ageDays = born ? (Date.now() - Date.parse(born)) / 864e5 : null;
        const cohort = ageDays == null ? null : study.ages.reduce((b, x) => (Math.abs(x - ageDays) < Math.abs(b - ageDays) ? x : b), study.ages[0]);
        const cell = cohort ? cells[lp]?.[cohort] : null;
        rows.push({
          a, lp, how, ageDays, cohort, odds: cell && cell.n >= 5 ? rate(cell) : null, n: cell?.n ?? 0,
          value: (Number(a.price_usd) || 0) * held.get(a.address),
          auth: auth.get(a.address),
          alive: isAlive({ liq: Number(a.total_reserve_in_usd), vol: Number(a.volume_usd?.h24) }, th()),
        });
      }
    }
    rows.sort((x, y) => y.value - x.value);
    if (!rows.length) {
      status.textContent = `None of the ${held.size} tokens in this wallet came from the tracked launchpads.`;
      return;
    }
    const missed = multi.filter((m) => !m).length * 30;
    status.textContent = `${rows.length} of ${held.size} tokens in this wallet came from a tracked launchpad.` +
      (missed ? ` Up to ${missed} tokens could not be looked up; try again in a minute.` : '');
    out.innerHTML = `<div class="bag-row"><span class="head">Token</span><span class="head">Launchpad · age</span><span class="head">How tokens like it fared</span><span class="head">On-chain</span></div>` +
      rows.map((r) => {
        const au = r.auth;
        const tags = au ? `${au.mint ? '<span class="tag bad">mint authority ON</span>' : '<span class="tag ok">mint revoked</span>'}${au.freeze ? '<span class="tag bad">freeze authority ON</span>' : '<span class="tag ok">no freeze</span>'}` : '<span class="tag">unknown</span>';
        const odds = r.odds == null ? 'not enough data' : `${pct(r.odds)} of ${esc(lpById[r.lp].name)} tokens are alive ${r.ageDays > 45 ? 'at day 30 — this one beat those odds' : `around day ${r.cohort}`} (n=${r.n})`;
        return `<div class="bag-row">
          <span><b>${esc(r.a.symbol)}</b> <span class="n">${usd(r.value)}</span><br><span class="tag ${r.alive ? 'ok' : 'bad'}">${r.alive ? 'alive' : 'below thresholds'}</span></span>
          <span>${esc(lpById[r.lp].name)}<br><span class="n">${r.ageDays == null ? 'age unknown' : `${r.ageDays.toFixed(1)} days old`} · by ${r.how}</span></span>
          <span>${odds}</span>
          <span>${tags}</span>
        </div>`;
      }).join('');
  } catch (e) {
    status.textContent = `Could not read this wallet (${e.message ?? e}). Try again in a moment.`;
  }
}

// ---------- boot ----------
async function boot() {
  readHash();
  for (const id of ['liq', 'vol']) $(id).addEventListener('change', () => { writeHash(); if (study) render(); });
  $('share').addEventListener('click', share);
  $('connect').addEventListener('click', connectWallet);
  $('check').addEventListener('click', () => checkBag($('addr').value.trim()));
  $('addr').addEventListener('keydown', (e) => e.key === 'Enter' && checkBag($('addr').value.trim()));
  try {
    const load = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    [cohort, archive] = await Promise.all([load(`${COHORT_URL}?t=${Math.floor(Date.now() / 3e5)}`), load('amnesia.json')]);
    if (!cohort) throw new Error('tracker log unavailable');
    study = buildStudy(cohort);
    lpById = Object.fromEntries(study.launchpads.map((l) => [l.id, l]));
    render();
  } catch (e) {
    $('headline').textContent = 'The study could not be loaded right now.';
    $('subline').textContent = `Please refresh in a minute. (${e.message ?? e})`;
  }
}
boot();

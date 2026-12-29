// Offline tests for the paid API: a fake facilitator and fake GeckoTerminal, no real payment.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const MINTS = {
  a: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  b: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  c: 'So11111111111111111111111111111111111111112',
  d: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
};
const listen = (h) => new Promise((ok) => { const s = http.createServer(h).listen(0, '127.0.0.1', () => ok(s)); });
const url = (s) => `http://127.0.0.1:${s.address().port}`;

let verifyOk = true, settleOk = true, settles = 0, upstream = 0, upstreamStatus = 200;
const facilitator = await listen((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url.endsWith('/supported')) {
    return res.end(JSON.stringify({ kinds: [{ x402Version: 2, scheme: 'exact', network: SOLANA, extra: { feePayer: MINTS.a } }], extensions: [], signers: {} }));
  }
  if (req.url.endsWith('/verify')) return res.end(JSON.stringify(verifyOk ? { isValid: true, payer: MINTS.b } : { isValid: false, invalidReason: 'bad' }));
  settles++;
  return res.end(JSON.stringify({ success: settleOk, transaction: settleOk ? 'tx' : '', network: SOLANA, payer: MINTS.b, ...(settleOk ? {} : { errorReason: 'bad' }) }));
});
process.env.FACILITATOR_URL = url(facilitator);

const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  if (!String(u).startsWith('https://api.geckoterminal.com')) return realFetch(u, o);
  upstream++;
  if (upstreamStatus !== 200) return new Response('', { status: upstreamStatus });
  return Response.json({ data: { attributes: { symbol: 'TEST', total_reserve_in_usd: '500000' } }, included: [] });
};

const { default: app } = await import('../api/risk.js');
const server = await listen(app);
test.after(() => { server.close(); facilitator.close(); server.closeAllConnections(); facilitator.closeAllConnections(); });

const get = (path, headers = {}, method = 'GET') => fetch(url(server) + path, { method, headers: { 'x-forwarded-proto': 'https', ...headers } });
const challenge = (r) => JSON.parse(Buffer.from(r.headers.get('payment-required'), 'base64'));
async function pay(mint) {
  const c = challenge(await get(`/api/risk?mint=${mint}`));
  const payload = { x402Version: 2, resource: c.resource, accepted: c.accepts[0], payload: { transaction: 'AA==' }, extensions: c.extensions };
  return get(`/api/risk?mint=${mint}`, { 'payment-signature': Buffer.from(JSON.stringify(payload)).toString('base64') });
}
const assertNoReport = async (r) => assert.doesNotMatch(await r.text(), /"verdict":"[A-Z_]+","score":\d+,"reasons":\[[^\]]*\],"checks".*checked_at/);

test('402 resource url is https and keeps the query', async () => {
  const r = await get(`/api/risk?mint=${MINTS.a}`);
  assert.equal(r.status, 402);
  const u = new URL(challenge(r).resource.url);
  assert.equal(u.protocol, 'https:');
  assert.equal(u.search, `?mint=${MINTS.a}`);
});

test('repeat paid requests reuse the report; unpaid ones never get it', async () => {
  upstream = 0;
  const [one, two] = await Promise.all([pay(MINTS.a), pay(MINTS.a)]);
  assert.equal(one.status, 200);
  assert.match(one.headers.get('cache-control'), /no-store/);
  const body = await one.json();
  assert.equal(body.facts.symbol, 'TEST');
  assert.deepEqual(await two.json(), body);
  assert.deepEqual(await (await pay(MINTS.a)).json(), body);
  assert.equal(upstream, 2, 'one bundle is two upstream calls');

  for (const path of ['/api/risk', '/api/risk/', '/api/RISK', '/api//risk', '/api/ris%6B', '/api/risk%2F']) {
    const r = await get(`${path}?mint=${MINTS.a}`);
    assert.notEqual(r.status, 200, path);
    await assertNoReport(r);
  }
  const head = await get(`/api/risk?mint=${MINTS.a}`, {}, 'HEAD');
  assert.notEqual(head.status, 200, 'HEAD');
});

test('rejected or unsettled payment gets no cached report', async () => {
  await pay(MINTS.b);
  verifyOk = false;
  let r = await pay(MINTS.b);
  assert.equal(r.status, 402); await assertNoReport(r);
  verifyOk = true; settleOk = false;
  r = await pay(MINTS.b);
  assert.equal(r.status, 402); await assertNoReport(r);
  settleOk = true;
});

test('failures are not cached, and entries expire', async (t) => {
  upstreamStatus = 403;
  assert.equal((await pay(MINTS.c)).status, 502);
  upstreamStatus = 200;
  assert.equal((await pay(MINTS.c)).status, 200);
  await pay(MINTS.d);
  upstream = 0;
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 61_000);
  await pay(MINTS.d);
  assert.equal(upstream, 2);
});

test('buyer is not charged when the data source is rate limited or has no such token', async () => {
  settles = 0;
  for (const [status, expected] of [[429, 502], [404, 404]]) {
    upstreamStatus = status;
    assert.equal((await pay('4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R')).status, expected);
  }
  upstreamStatus = 200;
  assert.equal(settles, 0);
  assert.equal((await pay('4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R')).status, 200);
  assert.equal(settles, 1);
});

test('discovery document points at the paid endpoint', async () => {
  const doc = JSON.parse(await readFile(new URL('../public/.well-known/x402.json', import.meta.url)));
  assert.equal(doc.version, 1);
  for (const r of doc.resources) {
    assert.match(r, /^https:/);
    assert.equal((await get(new URL(r).pathname)).status, 402);
  }
});

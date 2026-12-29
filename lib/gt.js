// Keyless GeckoTerminal public API client (on-chain DEX data, ~30 calls/min shared).
const GT = 'https://api.geckoterminal.com/api/v2';

export async function gt(path, tries = 3) {
  for (let i = 1; ; i++) {
    const r = await fetch(`${GT}/${path}`, { headers: { accept: 'application/json;version=20230302' } });
    if (r.ok) return r.json();
    if (r.status === 404) return null;
    if (i >= tries || (r.status < 500 && r.status !== 429)) throw new Error(`GeckoTerminal ${r.status}`);
    await new Promise((s) => setTimeout(s, 900 * i));
  }
}

export async function tokenBundle(mint) {
  const [info, tok] = await Promise.all([
    gt(`networks/solana/tokens/${mint}/info`),
    gt(`networks/solana/tokens/${mint}?include=top_pools`),
  ]);
  if (!tok?.data) return null;
  const pools = (tok.included ?? []).filter((x) => x.type === 'pool').map((p) => ({
    ...p.attributes,
    dex: p.relationships?.dex?.data?.id,
  }));
  return { info: info?.data?.attributes ?? {}, market: tok.data.attributes ?? {}, pools };
}

// Small in-memory cache for one warm server instance.
// Simultaneous requests for the same key share one load. Failures and empty results are not kept.
export function memo(load, { ttlMs, max = 500 }) {
  const entries = new Map();
  return (key) => {
    const hit = entries.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    entries.delete(key);
    while (entries.size >= max) entries.delete(entries.keys().next().value);
    const entry = { expires: Infinity, value: null };
    const drop = () => { if (entries.get(key) === entry) entries.delete(key); };
    entry.value = Promise.resolve().then(() => load(key)).then(
      (v) => { if (v == null) drop(); else entry.expires = Date.now() + ttlMs; return v; },
      (e) => { drop(); throw e; },
    );
    entries.set(key, entry);
    return entry.value;
  };
}

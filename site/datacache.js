// The big data files (news, videos) are kept on this device between visits. data.json, a few bytes written by
// each update run, says which of them have changed; only those are downloaded again. Without data.json (or
// without Cache Storage) everything is fetched fresh, as before.
window.DataCache = (() => {
  const CACHE = "margin-data-v1";
  const manifest = fetch(`data.json?t=${Date.now()}`, { cache: "no-store" })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  const open = () => ("caches" in window ? caches.open(CACHE).catch(() => null) : Promise.resolve(null));

  async function load(name) {
    const [m, cache] = await Promise.all([manifest, open()]);
    const hash = m && m[name];
    const saved = cache ? await cache.match(name).catch(() => null) : null;
    if (saved && hash && saved.headers.get("x-hash") === hash) {
      try { return await saved.json(); } catch (e) { /* fall through to a fresh copy */ }
    }
    try {
      const res = await fetch(hash ? `${name}?h=${hash}` : `${name}?t=${Date.now()}`, { cache: hash ? "default" : "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const text = await res.text();
      const data = JSON.parse(text);
      if (cache && hash) cache.put(name, new Response(text, { headers: { "Content-Type": "application/json", "x-hash": hash } })).catch(() => {});
      return data;
    } catch (e) {
      if (saved) return saved.json();   // offline: the last copy is better than nothing
      throw e;
    }
  }
  return { load };
})();

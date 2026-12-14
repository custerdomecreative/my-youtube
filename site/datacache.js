// The big data files (news, videos) are kept on this device between visits. data.json, a few bytes written by
// each update run, says which of them have changed; only those are downloaded again. Without data.json (or
// without Cache Storage) everything is fetched fresh, as before.
//
// A page never waits long for the network: if data.json hasn't arrived within WAIT_MS and there is a copy on
// the device, that copy is shown at once (and offline it is all there is). If data.json then turns out to say
// the file has changed, the new copy is downloaded in the background and a "margin:data" event tells
// updater.js, which shows it when nothing is being watched or read.
window.DataCache = (() => {
  const CACHE = "margin-data-v1";
  const WAIT_MS = 700;
  const manifest = fetch(`data.json?t=${Date.now()}`, { cache: "no-store" })
    .then(r => (r.ok ? r.json() : null)).catch(() => null);
  const open = () => ("caches" in window ? caches.open(CACHE).catch(() => null) : Promise.resolve(null));
  const timeout = ms => new Promise(r => setTimeout(() => r(undefined), ms));

  async function fetchFresh(name, hash, cache) {
    const res = await fetch(hash ? `${name}?h=${hash}` : `${name}?t=${Date.now()}`, { cache: hash ? "default" : "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const text = await res.text();
    const data = JSON.parse(text);
    if (cache && hash) await cache.put(name, new Response(text, { headers: { "Content-Type": "application/json", "x-hash": hash } })).catch(() => {});
    return data;
  }

  async function load(name) {
    const cache = await open();
    const saved = cache ? await cache.match(name).catch(() => null) : null;
    // With a copy on the device, give data.json only a moment; otherwise wait for it.
    let m = saved ? await Promise.race([manifest, timeout(WAIT_MS)]) : await manifest;
    if (m === undefined) {
      const copy = await saved.clone().json().catch(() => null);
      if (copy) {
        // Shown the copy; check in the background whether it was still current.
        manifest.then(async late => {
          const hash = late && late[name];
          if (!hash || saved.headers.get("x-hash") === hash) return;
          await fetchFresh(name, hash, cache);
          window.dispatchEvent(new CustomEvent("margin:data", { detail: { name } }));
        }).catch(() => {});
        return copy;
      }
      m = await manifest;
    }
    const hash = m && m[name];
    if (saved && hash && saved.headers.get("x-hash") === hash) {
      try { return await saved.clone().json(); } catch (e) { /* fall through to a fresh copy */ }
    }
    try {
      return await fetchFresh(name, hash, cache);
    } catch (e) {
      if (saved) return saved.json();   // offline: the last copy is better than nothing
      throw e;
    }
  }
  return { load };
})();

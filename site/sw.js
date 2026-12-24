// The Margin's service worker: keeps the app itself (pages, styles, scripts,
// fonts) on this device so it opens and switches sections without waiting for
// the network, and still opens offline.
//
//  - Pages are served from this device straight away, and a fresh copy is
//    fetched in the background for next time ("stale while revalidate").
//    toolbar.js notices a new version and reloads once it has arrived.
//  - Styles and scripts carry ?v=<build> (see update.yml), so a copy kept on
//    the device never goes out of date: kept forever, pruned when no page
//    uses it any more.
//  - Everything else (data files, GitHub, YouTube) is left to the network;
//    datacache.js keeps the data files.
//
// Nothing here touches localStorage, so ticks, tokens and notes are never at risk.
// To switch it off: change OFF to true and publish; every device then drops
// these caches and goes back to plain web pages on its next visit.
const OFF = false;
const PAGE_CACHE = "margin-pages-v1";
const ASSET_CACHE = "margin-assets-v2";
const SCOPE = new URL("./", self.location).href;
const PAGES = ["./", "commonplace.html", "writing.html", "news.html", "listen.html", "games.html", "watch.html", "settings.html", "find.html"].map(p => new URL(p, SCOPE).href);
const ALIASES = { "index.html": "./" };
const ASSET_RE = /(?:src|href)="([^"]+\?v=[^"]+)"/g;
const STATIC = ["icon.png", "icon-192.png", "fonts/alegreya-latin-wght-normal.woff2", "fonts/alegreya-latin-wght-italic.woff2",
  "fonts/alegreya-latin-ext-wght-normal.woff2", "fonts/alegreya-sc-latin-700-normal.woff2", "fonts/alegreya-sc-latin-ext-700-normal.woff2"].map(p => new URL(p, SCOPE).href);

// One URL per page, whatever its ?query or #hash.
function pageKey(url) {
  const u = new URL(url);
  const name = u.pathname.slice(new URL(SCOPE).pathname.length);
  return new URL(ALIASES[name] || name || "./", SCOPE).href;
}

// Safari refuses a page served from a redirected response, so store a clean copy.
async function clean(res) {
  if (!res.redirected) return res;
  const body = await res.blob();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function fetchPage(key) {
  const res = await fetch(key, { cache: "no-cache", credentials: "same-origin" });
  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) return null;
  const copy = await clean(res);
  const html = await copy.clone().text();
  return { res: copy, html };
}

// Keep a page's styles and scripts (the ?v= ones) on the device.
async function cacheAssets(html, base) {
  const cache = await caches.open(ASSET_CACHE);
  const urls = [...html.matchAll(ASSET_RE)].map(m => new URL(m[1].replace(/&amp;/g, "&"), base).href);
  await Promise.all([...new Set(urls)].map(async u => {
    if (await cache.match(u)) return;
    try { const r = await fetch(u); if (r.ok) await cache.put(u, r); } catch (e) { /* next time */ }
  }));
  return urls;
}

async function refreshPage(key) {
  const got = await fetchPage(key);
  if (!got) return null;
  // Styles and scripts first, so a stored page never points at code that isn't here yet.
  await cacheAssets(got.html, key);
  await (await caches.open(PAGE_CACHE)).put(key, got.res);
  return got.html;
}

const buildOf = html => (html.match(/<meta name="build" content="([^"]*)"/) || [])[1] || "";

// Fetch every page afresh, then drop styles and scripts no page uses any more.
let refreshing = null, lastAll = 0;
function refreshAll() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const htmls = await Promise.all(PAGES.map(k => refreshPage(k).catch(() => null)));
    const statics = await caches.open(ASSET_CACHE);
    await Promise.all(STATIC.map(async u => {
      if (await statics.match(u)) return;
      try { const r = await fetch(u); if (r.ok) await statics.put(u, r); } catch (e) {}
    }));
    if (htmls.every(Boolean)) {
      const pages = await caches.open(PAGE_CACHE);
      const used = new Set(STATIC);
      for (const key of await pages.keys()) {
        const res = await pages.match(key);
        const html = res ? await res.text() : "";
        for (const m of html.matchAll(ASSET_RE)) used.add(new URL(m[1].replace(/&amp;/g, "&"), key.url).href);
      }
      for (const req of await statics.keys()) if (!used.has(req.url)) await statics.delete(req);
    }
    lastAll = Date.now();
    const build = htmls.find(Boolean);
    return build ? buildOf(build) : null;
  })().finally(() => { refreshing = null; });
  return refreshing;
}

self.addEventListener("install", event => {
  self.skipWaiting();
  if (OFF) return;
  event.waitUntil(refreshAll().catch(() => {}));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keep = OFF ? [] : [PAGE_CACHE, ASSET_CACHE];
    for (const name of await caches.keys()) {
      if (name.startsWith("margin-") && name !== "margin-data-v1" && !keep.includes(name)) await caches.delete(name);
    }
    await self.clients.claim();
    if (OFF) await self.registration.unregister();
  })());
});

self.addEventListener("fetch", event => {
  if (OFF) return;
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (!url.href.startsWith(SCOPE)) return;

  if (req.mode === "navigate") {
    const key = pageKey(url);
    if (!PAGES.includes(key)) return;            // redirect pages and anything new: straight to the network
    if (url.searchParams.has("r")) {             // "Reload app": network first
      event.respondWith((async () => {
        await refreshPage(key).catch(() => null);
        return (await caches.match(key, { cacheName: PAGE_CACHE })) || fetch(req);
      })());
      return;
    }
    event.respondWith((async () => {
      const cached = await caches.match(key, { cacheName: PAGE_CACHE });
      const fresh = refreshPage(key).catch(() => null);
      if (cached) { event.waitUntil(fresh); return cached; }
      await fresh;
      return (await caches.match(key, { cacheName: PAGE_CACHE })) || fetch(req);
    })());
    return;
  }

  const isAsset = url.searchParams.has("v") || STATIC.includes(url.origin + url.pathname);
  if (!isAsset) return;
  const key = url.searchParams.has("v") ? url.href : url.origin + url.pathname;
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    const hit = await cache.match(key);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === "basic") cache.put(key, res.clone()).catch(() => {});
    return res;
  })());
});

// From toolbar.js: "refresh" (fetch every page now, reply with the newest build)
// and "warm" (the same, at most every ten minutes).
self.addEventListener("message", event => {
  const { type } = event.data || {};
  const reply = v => event.ports[0] && event.ports[0].postMessage(v);
  if (OFF) return reply({ build: null });
  if (type === "refresh" || (type === "warm" && Date.now() - lastAll > 10 * 60000)) {
    event.waitUntil(refreshAll().then(build => reply({ build })).catch(() => reply({ build: null })));
  } else reply({ build: null });
});

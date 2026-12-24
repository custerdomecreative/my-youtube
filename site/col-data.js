// Collecting: the physical games he wants for the shelf (Games > Collecting), and the ones already on it.
//
//   games/collecting.json         { id: game } merged per game by time (t); a deletion is a game with deleted: true. Copied once
//                                 from his Notion list "List of Games to Buy" (24 Dec 2026), and kept here since then.
//   games/collecting-prices.json  what the shops that allow it charge, and digital prices for the games that aren't on his
//                                 to-play lists; written daily by scripts/collecting.py (its header has the shape)
// Both are in the private state repository. Prices are in euro cents.
//
// A game: { id, title, platforms: [..], priority, n, price, note, links: [url], cover, wiki, slug, digital, got, added, t, deleted }
//   n         its place within its priority (lowest first)
//   price     "your price": what he'd pay for the physical copy
//   links     the pages in shops where it's sold
//   wiki      its Wikipedia article, where the cover comes from when there's no other
//   slug      the same game on his to-play lists, for its digital price (false: a different game has that name)
//   digital   "have": bought digitally to try it; "loved": tried it, and wants the physical copy
//   steam, ps, find   which digital version to price, as in pricelist.json (only for games not on his to-play lists)
//   got       { day, paid }: it's on the shelf
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.COL = api;
})(this, function () {
  "use strict";
  const STATE_REPO = "custerdomecreative/my-youtube-state";
  const FILES = { games: "games/collecting.json", prices: "games/collecting-prices.json" };
  const LS = { games: "col-games-v1", prices: "col-prices-v1", dirty: "col-dirty-v1" };
  const TOKEN_KEY = "gh-token-v1";
  const PRIORITIES = ["Top 20", "High", "Medium", "Low", "No Hardware"];
  const PLATFORMS = ["Switch", "Switch 2", "PS5", "PS4", "PS3", "PS2", "PS1", "Xbox", "SNES", "N64", "GameCube", "Wii", "Wii U", "Game Boy", "GBA", "DS", "3DS", "Mega Drive", "Dreamcast"];
  const NEW = new Set(["Switch", "Switch 2", "PS5", "PS4", "Xbox"]);      // still sold new
  // Shops that deliver in Ireland. `search` is where a tap on the shop's name looks for the game.
  const SHOPS = {
    cex: { name: "CeX", host: "webuy.com", search: "https://ie.webuy.com/search?stext=" },
    smyths: { name: "Smyths", host: "smythstoys.com", search: "https://www.smythstoys.com/ie/en-ie/search?text=", fresh: true },
    amazon: { name: "Amazon", host: "amazon.ie", search: "https://www.amazon.ie/s?k=", fresh: true },
    currys: { name: "Currys", host: "currys.ie", search: "https://www.currys.ie/search?q=", fresh: true },
    fangamer: { name: "Fangamer", host: "fangamer.eu", search: "https://www.fangamer.eu/search?q=", fresh: true },
    enter: { name: "Gameshop Enter", host: "gameshopenter.com" },      // Nintendo and some PlayStation, posted from the Netherlands
    ebay: { name: "eBay", host: "ebay.ie", search: "https://www.ebay.ie/sch/i.html?_nkw=" },
  };

  // ---------- pure helpers (tested in tests/col-data.test.js) ----------
  function merge(a = {}, b = {}) {
    const out = { ...a };
    for (const [id, g] of Object.entries(b)) if (!out[id] || (g.t || 0) > (out[id].t || 0)) out[id] = g;
    return out;
  }
  const norm = s => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f™®©'’]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  // The shop a link goes to: { key, name }.
  function shopOf(url) {
    let host = "";
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return null; }
    const hit = Object.entries(SHOPS).find(([, s]) => host === s.host || host.endsWith("." + s.host));
    return hit ? { key: hit[0], name: hit[1].name } : { key: host, name: host };
  }
  const isLink = s => /^https?:\/\/[^\s/]+\.[^\s]+$/i.test(String(s).trim());
  // Where else to look: retro games are only sold second hand.
  function searches(g) {
    const fresh = !(g.platforms || []).length || g.platforms.some(p => NEW.has(p));
    const have = new Set((g.links || []).map(u => (shopOf(u) || {}).key));
    const q = encodeURIComponent([g.title, (g.platforms || [])[0]].filter(Boolean).join(" "));
    // PlayStation's own store can't be searched automatically, so its digital price is a tap away instead.
    const ps = (g.platforms || []).some(p => p === "PS5" || p === "PS4") ? [{ name: "PlayStation Store", url: "https://store.playstation.com/en-ie/search/" + encodeURIComponent(g.title) }] : [];
    return Object.entries(SHOPS).filter(([k, s]) => s.search && (fresh || !s.fresh) && !have.has(k)).map(([, s]) => ({ name: s.name, url: s.search + q })).concat(ps);
  }

  // Every game with what it costs today. digitalGames: PW.games(), his to-play lists with their digital prices.
  function view(games, prices, digitalGames) {
    const info = (prices && prices.games) || {}, bySlug = new Map(), byName = new Map();
    for (const d of digitalGames || []) { bySlug.set(d.slug, d); byName.set(norm(d.title), d); }
    return Object.values(games || {}).filter(g => !g.deleted).map(g => {
      const p = info[g.id] || {};
      const links = (g.links || []).map(url => {
        const shop = shopOf(url) || { key: "", name: "Shop" }, o = (p.shops || {})[shop.key];
        return { url, shop: shop.key, label: shop.name, ...(o && o.price != null ? { price: o.price, stock: o.stock !== false, at: o.at } : {}) };
      });
      // Shops that were searched for it have their own page for it; what it costs is the price with the postage.
      const linked = new Set(links.map(l => l.shop));
      for (const [k, o] of Object.entries(p.shops || {})) {
        if (o.url && o.price != null && !linked.has(k)) links.push({ url: o.url, shop: k, label: (SHOPS[k] || {}).name || k, price: o.price, delivery: o.delivery || 0, detail: o.detail || "", stock: o.stock !== false, at: o.at });
      }
      const total = l => l.price + (l.delivery || 0);
      const best = links.filter(l => l.price != null && l.stock).sort((a, b) => total(a) - total(b))[0] || null;
      const listed = g.slug === false ? null : bySlug.get(g.slug) || byName.get(norm(g.title));
      const offers = [...((listed && listed.offers) || []), ...Object.entries(p.digital || {}).filter(([, o]) => o.price != null)
        .map(([store, o]) => ({ store, label: { steam: "Steam", fanatical: "Fanatical", ps: "PlayStation", nintendo: "Switch" }[store] || store, ...o,
          as: o.edition || (g.find && g.find[store] && norm(g.find[store]) !== norm(g.title)) ? o.name : "" }))].sort((a, b) => a.price - b.price);
      return { ...g, links, best, online: offers[0] || null, hit: !!best && g.price != null && total(best) <= g.price };
    });
  }
  // The tab's sections, in order. A game in stock at his price comes first; one he's trying digitally waits for his verdict.
  function groups(games) {
    const out = { hit: [], trying: [], want: PRIORITIES.map(p => [p, []]), shelf: [] };
    const want = new Map(out.want);
    for (const g of games) {
      if (g.got) out.shelf.push(g);
      else if (g.digital === "have") out.trying.push(g);
      else if (g.hit) out.hit.push(g);
      else (want.get(g.priority) || want.get("Medium")).push(g);
    }
    const rank = g => { const i = PRIORITIES.indexOf(g.priority); return i < 0 ? 2 : i; };
    const order = (a, b) => rank(a) - rank(b) || (a.n || 0) - (b.n || 0) || a.title.localeCompare(b.title);
    out.hit.sort(order); out.trying.sort(order); out.want.forEach(([, l]) => l.sort(order));
    out.shelf.sort((a, b) => (a.got.day < b.got.day ? 1 : a.got.day > b.got.day ? -1 : a.title.localeCompare(b.title)));
    return out;
  }
  const spent = shelf => shelf.reduce((sum, g) => sum + (g.got.paid || 0), 0);
  // What the prices were looked up for; the same as key() in scripts/collecting.py.
  const keyOf = g => [g.title, ...(g.platforms || [])].join("|");
  const looked = (g, prices) => (((prices && prices.games) || {})[g.id] || {}).key === keyOf(g);
  // Wikipedia's answer to a search -> the video games in it, best match first: [{ title, wiki, about, cover }]
  function wikiGames(data) {
    return ((data && data.query && data.query.pages) || []).filter(p => /\bgame\b/i.test(p.description || "") && !/series|franchise|character/i.test(p.description))
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .map(p => ({ title: p.title.replace(/ \((?:\d{4} )?(?:video )?game\)$/, ""), wiki: p.title, about: p.description, cover: (p.thumbnail && p.thumbnail.source) || "" }));
  }

  const pure = { PRIORITIES, PLATFORMS, SHOPS, merge, norm, shopOf, isLink, searches, view, groups, spent, keyOf, looked, wikiGames };
  if (typeof window === "undefined") return pure;

  // ---------- browser part ----------
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const token = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
  let games = lsGet(LS.games, null), prices = lsGet(LS.prices, null), dirty = lsGet(LS.dirty, false), loaded = false, problem = "";
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(); } catch (e) {} });
  const gh = (path, opts = {}) => fetch(`https://api.github.com/repos/${STATE_REPO}/contents/${path}`, {
    cache: "no-store", ...opts, headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token()}`, ...(opts.headers || {}) },
  });
  const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
  const toB64 = s => { let out = ""; for (const b of new TextEncoder().encode(s)) out += String.fromCharCode(b); return btoa(out); };
  async function read(path) {      // { data, sha }, or null if the file isn't there
    const res = await gh(path);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(String(res.status));
    const j = await res.json();
    return { data: JSON.parse(fromB64(j.content)), sha: j.sha };
  }
  const keep = () => { lsSet(LS.games, games); lsSet(LS.dirty, dirty); };
  async function save() {
    for (let attempt = 0; dirty && attempt < 3; attempt++) {
      const now = await read(FILES.games);
      if (now) games = merge(games || {}, now.data);
      const text = JSON.stringify(games, null, 1);
      const res = await gh(FILES.games, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Collecting", content: toB64(text), ...(now ? { sha: now.sha } : {}) }) });
      if (res.status === 409 || res.status === 422) continue;      // another device wrote first: merge and try again
      if (!res.ok) throw new Error(String(res.status));
      if (JSON.stringify(games, null, 1) === text) dirty = false;
      keep();
    }
  }
  let saving = Promise.resolve(), timer = null;
  const queueSave = () => { clearTimeout(timer); timer = setTimeout(() => { saving = saving.then(save).catch(() => { /* kept on this device; tried again at the next load */ }); }, 800); };

  let loading = null;
  function load() {
    if (!token()) { loaded = true; emit(); return Promise.resolve(); }
    if (!loading) loading = (async () => {
      const [g, p] = await Promise.allSettled([read(FILES.games), read(FILES.prices)]);
      if (g.status === "fulfilled" && g.value) { games = merge(games || {}, g.value.data); keep(); }
      if (p.status === "fulfilled" && p.value) lsSet(LS.prices, prices = p.value.data);
      problem = g.status === "rejected" ? "Couldn't reach your list just now, so this is the last copy on this device." : "";
      loaded = true;
      if (dirty) queueSave();
      emit();
      fillCovers();
    })().finally(() => { loading = null; });
    return loading;
  }
  function put(id, change) {
    const old = (games || {})[id] || { id };
    games = { ...games, [id]: { ...old, ...change, t: Math.max(Date.now(), (old.t || 0) + 1) } };
    dirty = true; keep(); emit();
    if (token()) queueSave();
  }
  function add(fields) {
    const id = "c-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const n = Math.max(0, ...Object.values(games || {}).filter(g => g.priority === fields.priority).map(g => g.n || 0)) + 1;
    put(id, { title: "", platforms: [], price: null, note: "", links: [], cover: "", ...fields, n, added: today() });
    return id;
  }

  // Look up a new game's prices now: save the list, have GitHub run collecting.yml, and wait for its answer (about a
  // minute). The token is the Update button's (Settings). If it can't be done, the daily check finds them.
  const checking = new Map();      // id -> "looking" | "later" | "done"
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function check(id) {
    const g = games && games[id];
    if (!g || !token() || checking.get(id) === "looking" || looked(g, prices)) return;
    const say = s => { checking.set(id, s); emit(); };
    say("looking");
    try {
      clearTimeout(timer);
      await (saving = saving.then(save));
      const res = await fetch("https://api.github.com/repos/custerdomecreative/my-youtube/actions/workflows/collecting.yml/dispatches", { method: "POST",
        headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${localStorage.getItem("gh-actions-token-v1") || token()}` }, body: JSON.stringify({ ref: "main", inputs: { new: "true" } }) });
      if (!res.ok) throw new Error(String(res.status));
      for (const until = Date.now() + 5 * 60000; Date.now() < until;) {
        await sleep(8000);
        const p = await read(FILES.prices).catch(() => null);
        if (!p) continue;
        lsSet(LS.prices, prices = p.data);
        if (!games[id] || games[id].deleted || looked(games[id], prices)) return say("done");
      }
    } catch (e) { saving = Promise.resolve(); if (dirty) queueSave(); }
    say("later");
  }

  // Covers and search come from Wikipedia, whose main picture for a game is its box art. It's rarely freely
  // licensed, so Wikipedia only names it when asked for pictures under any licence.
  const wiki = params => fetch("https://en.wikipedia.org/w/api.php?" + new URLSearchParams({ action: "query", prop: "pageimages|description", piprop: "thumbnail",
    pithumbsize: "330", pilicense: "any", pilimit: "50", redirects: "1", format: "json", formatversion: "2", origin: "*", ...params })).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
  const find = async text => wikiGames(await wiki({ generator: "search", gsrsearch: `${text} video game`, gsrlimit: "10" })).slice(0, 5);
  let filled = false;
  async function fillCovers() {
    const need = Object.values(games || {}).filter(g => !g.deleted && !g.cover && g.wiki);
    if (filled || !need.length) return;
    filled = true;
    try {
      const data = await wiki({ titles: [...new Set(need.map(g => g.wiki))].slice(0, 50).join("|") });
      const moved = new Map([...(data.query.normalized || []), ...(data.query.redirects || [])].map(m => [m.from, m.to]));
      const follow = t => { for (let i = 0; i < 3 && moved.has(t); i++) t = moved.get(t); return t; };
      const art = new Map(data.query.pages.map(p => [p.title, p.thumbnail && p.thumbnail.source]));
      for (const g of need) { const src = art.get(follow(g.wiki)); if (src && games[g.id] && !games[g.id].cover) put(g.id, { cover: src }); }
    } catch (e) { filled = false; }
  }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  return {
    ...pure, load, put, add, find, check, checking: id => checking.get(id) || "", today, onChange: f => { listeners.add(f); return () => listeners.delete(f); },
    games: digital => view(games, prices, digital), prices: () => prices, hasList: () => !!games && Object.keys(games).length > 0,
    isLoaded: () => loaded, hasToken: () => !!token(), problem: () => problem,
  };
});

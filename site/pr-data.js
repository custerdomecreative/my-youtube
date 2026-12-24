// Price watch data: the games on his two Backloggd to-play lists, what they cost today and when the unreleased ones come out.
//
//   games/pricelist.json     Classics To Play and Modern Games to Play, written weekly by the scheduled Claude task (Backloggd turns
//                            GitHub's servers away): { updated, games: [{ slug, title, cover, url, year, lists, platforms, as, note, status }] }
//   games/prices.json        prices, sales, release dates and what changed, written daily by scripts/prices.py
//                            (its header has the shape). Prices are in euro cents, for Ireland.
//   games/prices-mine.json   set in the app, per game: { slug: { price, have, t } } merged by time (t). price is "your
//                            price" (null: taken off); have means he owns it, so it's left out of everything here
// All three are in the private state repository.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PW = api;
})(this, function () {
  "use strict";
  const STATE_REPO = "custerdomecreative/my-youtube-state";
  const FILES = { list: "games/pricelist.json", prices: "games/prices.json", mine: "games/prices-mine.json" };
  const LS = { list: "pw-list-v1", prices: "pw-prices-v1", mine: "pw-mine-v1", dirty: "pw-mine-dirty-v1" };
  const TOKEN_KEY = "gh-token-v1";
  const STORES = { steam: "Steam", fanatical: "Fanatical", ps: "PlayStation", nintendo: "Switch" };
  const DAY = 86400000;

  // ---------- pure helpers (tested in tests/pr-data.test.js) ----------
  const euro = cents => (cents === 0 ? "Free" : cents % 100 ? `€${(cents / 100).toFixed(2)}` : `€${cents / 100}`);
  // "20", "€19.99", "19,99" -> cents, or null.
  function parseEuro(text) {
    const m = String(text).trim().match(/^€?\s*(\d{1,4})(?:[.,](\d{1,2}))?$/);
    return m ? Number(m[1]) * 100 + Number((m[2] || "0").padEnd(2, "0")) : null;
  }
  const daysBetween = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / DAY);
  const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || "");

  function mergeMine(a = {}, b = {}) {
    const out = { ...a };
    for (const [slug, v] of Object.entries(b)) if (!out[slug] || (v.t || 0) > (out[slug].t || 0)) out[slug] = v;
    return out;
  }

  // Every game with its offers (cheapest first), best offer, release, and how the price compares with what's been
  // seen since the daily check began. `store` narrows it to one store's prices.
  function view(list, prices, mine, store) {
    const info = (prices && prices.games) || {};
    return ((list && list.games) || []).map(g => {
      const p = info[g.slug] || {};
      const offers = Object.entries(p.stores || {}).filter(([s, o]) => o.price != null && (!store || s === store))
        .map(([s, o]) => ({ store: s, label: STORES[s] || s, ...o, as: (g.as || {})[s] || (o.edition && o.name) || "" })).sort((a, b) => a.price - b.price);
      const best = offers[0] || null;
      const history = (p.history || []).filter(h => !store || h[1] === store);
      const tracked = history.length && prices.checked ? daysBetween(history[0][0], prices.checked) : 0;
      const target = mine && mine[g.slug] && mine[g.slug].price != null ? mine[g.slug].price : null;
      return { ...g, offers, best, release: p.release || null, target, have: !!(mine && mine[g.slug] && mine[g.slug].have), hit: !!best && target != null && best.price <= target,
        lowest: !!best && tracked >= 14 && history.some(h => h[2] > best.price) && best.price <= Math.min(...history.map(h => h[2])) ? tracked : 0 };
    });
  }
  const SORTS = {
    cut: (a, b) => b.best.cut - a.best.cut || a.best.price - b.best.price,
    price: (a, b) => a.best.price - b.best.price || b.best.cut - a.best.cut,
    title: (a, b) => a.title.localeCompare(b.title),
  };
  // "2027" goes after every day in 2027; no date at all goes last.
  const when = g => (g.release.date || "9999").padEnd(10, "-99") + g.title;
  // The tab's sections. A game at his price comes first, whether or not the store calls it a sale.
  function groups(games, sort) {
    const by = SORTS[sort] || SORTS.cut;
    const out = { hit: [], coming: [], sale: [], full: [], none: [], have: [] };
    for (const g of games) {
      if (g.have) out.have.push(g);
      else if (g.release) out.coming.push(g);
      else if (g.hit) out.hit.push(g);
      else if (g.best) (g.best.cut > 0 ? out.sale : out.full).push(g);
      else out.none.push(g);
    }
    out.hit.sort(by); out.sale.sort(by);
    out.full.sort(sort === "price" ? SORTS.price : SORTS.title);
    out.coming.sort((a, b) => (when(a) < when(b) ? -1 : 1));
    out.none.sort(SORTS.title); out.have.sort(SORTS.title);
    return out;
  }
  // "Out in 12 days", "Out tomorrow", "Out 4 March 2027", "Aiming for 2028".
  function releaseText(rel, today) {
    if (!rel) return "";
    if (!isDay(rel.date)) return rel.text || (rel.date ? `Expected ${rel.date}` : "No date yet");
    const n = daysBetween(today, rel.date);
    const day = new Date(rel.date + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    if (n <= 0) return `Out ${day}`;
    return n === 1 ? "Out tomorrow" : n <= 60 ? `Out in ${n} days, ${day}` : `Out ${day}`;
  }

  // One game on sale to put forward today, the same on every device: one at his price if there is one, else a good
  // discount. Saying he has it brings up the next.
  function deal(games, day) {
    const on = games.filter(g => !g.have && !g.release && g.best && g.best.cut > 0);
    const mix = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; return h >>> 0; };
    const tier = g => (g.hit ? 0 : g.best.cut >= 50 ? 1 : 2);
    return on.sort((a, b) => tier(a) - tier(b) || mix(day + a.slug) - mix(day + b.slug))[0] || null;
  }

  // What's worth a line on Today: from the last three days, a price drop, a release date set or moved, a game
  // that has come out; and a game coming out within a week. Games at his price first; one line per game.
  function news(games, prices, today) {
    if (!prices) return [];
    const bySlug = new Map(games.filter(g => !g.have).map(g => [g.slug, g])), out = new Map();
    const add = (g, rank, text) => { const had = out.get(g.slug); if (!had || rank < had.rank) out.set(g.slug, { game: g, rank, text }); };
    for (const e of prices.events || []) {
      const g = bySlug.get(e.slug), age = daysBetween(e.day, today);
      if (!g || age < 0 || age > 2) continue;
      if (e.type === "drop") {
        if (!g.best || g.best.price > e.to) continue;      // gone back up since
        add(g, g.hit ? 0 : 3, `${g.hit ? `At your price: ${euro(g.best.price)}` : `Down to ${euro(g.best.price)} from ${euro(e.from)}`} on ${g.best.label}`);
      } else if (e.type === "out") add(g, 1, g.best ? `Out now, ${euro(g.best.price)} on ${g.best.label}` : "Out now");
      else if (e.type === "date" && g.release) add(g, 2, `${isDay(e.from) ? "Date moved" : "Release date set"}: ${releaseText(g.release, today).replace(/^Out/, "out")}`);
    }
    for (const g of games) {
      if (!g.have && g.release && isDay(g.release.date)) { const n = daysBetween(today, g.release.date); if (n >= 0 && n <= 7) add(g, 1, n ? releaseText(g.release, today) : "Out today"); }
    }
    return [...out.values()].sort((a, b) => a.rank - b.rank || (b.game.best ? b.game.best.cut : 0) - (a.game.best ? a.game.best.cut : 0));
  }

  const pure = { STORES, euro, parseEuro, mergeMine, view, groups, releaseText, isDay, deal, news };
  if (typeof window === "undefined") return pure;

  // ---------- browser part ----------
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const token = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
  let list = lsGet(LS.list, null), prices = lsGet(LS.prices, null), mine = lsGet(LS.mine, {}), dirty = lsGet(LS.dirty, false);
  let loaded = false, problem = "";
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(); } catch (e) {} });
  const gh = (path, opts = {}) => fetch(`https://api.github.com/repos/${STATE_REPO}/contents/${path}`, {
    cache: "no-store", ...opts, headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token()}`, ...(opts.headers || {}) },
  });
  const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
  const toB64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  async function read(path) {      // { data, sha }, or null if the file isn't there
    const res = await gh(path);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(String(res.status));
    const j = await res.json();
    return { data: JSON.parse(fromB64(j.content)), sha: j.sha };
  }

  async function saveMine() {
    for (let attempt = 0; dirty && attempt < 3; attempt++) {
      const now = await read(FILES.mine);
      if (now) mine = mergeMine(mine, now.data);
      const text = JSON.stringify(mine);
      const res = await gh(FILES.mine, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Prices: yours", content: toB64(text), ...(now ? { sha: now.sha } : {}) }) });
      if (res.status === 409 || res.status === 422) continue;      // another device wrote first: merge and try again
      if (!res.ok) throw new Error(String(res.status));
      if (JSON.stringify(mine) === text) dirty = false;
      lsSet(LS.mine, mine); lsSet(LS.dirty, dirty);
    }
  }
  let saving = Promise.resolve();
  const queueSave = () => (saving = saving.then(saveMine).catch(() => { /* kept on this device; tried again at the next load */ }));

  let loading = null;
  function load() {
    if (!token()) { loaded = true; emit(); return Promise.resolve(); }
    if (!loading) loading = (async () => {
      const got = await Promise.allSettled([read(FILES.list), read(FILES.prices), read(FILES.mine)]);
      const val = i => (got[i].status === "fulfilled" && got[i].value ? got[i].value.data : null);
      if (val(0)) lsSet(LS.list, list = val(0));
      if (val(1)) lsSet(LS.prices, prices = val(1));
      if (val(2)) lsSet(LS.mine, mine = mergeMine(mine, val(2)));
      problem = got.slice(0, 2).some(r => r.status === "rejected") ? "Couldn't reach your prices just now, so this is the last copy on this device." : "";
      loaded = true;
      if (dirty) queueSave();
      emit();
    })().finally(() => { loading = null; });
    return loading;
  }
  function set(slug, change) {
    mine = { ...mine, [slug]: { price: null, ...mine[slug], ...change, t: Date.now() } };
    dirty = true;
    lsSet(LS.mine, mine); lsSet(LS.dirty, dirty);
    emit();
    if (token()) queueSave();
  }
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  return {
    ...pure, load, setTarget: (slug, price) => set(slug, { price }), setHave: (slug, have) => set(slug, { have }), today, onChange: f => { listeners.add(f); return () => listeners.delete(f); },
    games: store => view(list, prices, mine, store), prices: () => prices, hasList: () => !!list, isLoaded: () => loaded,
    hasToken: () => !!token(), problem: () => problem, news: () => news(view(list, prices, mine), prices, today()), deal: games => deal(games || view(list, prices, mine), today()),
  };
});

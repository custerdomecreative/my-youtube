// Search everything (find.html): highlights, play journal notes, games, stories, podcasts and videos, in one list per kind.
// It looks through what the app already has on this device or fetches for its own pages; nothing typed here is sent
// anywhere. The pure part (matching, snippets, one entry per game) is tested in tests/find.test.js.
const Find = (() => {
  "use strict";
  // Accents, case, quote styles and punctuation don't matter: "pokemon" finds "Pokémon", "its" finds "it's".
  const fold = s => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f'‘’]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const termsOf = q => [...new Set(fold(q).split(" ").filter(Boolean))];

  // An item: { title, text, sub, href, at, ... }. Every word has to be in it somewhere, at the start of a word.
  // 0: no match; more when the words are in the title, and most when the title starts with them. Something without a
  // title (a highlight, a note) goes by its own words, ahead of ones found only by a tag or the book's name.
  function score(item, terms) {
    if (!terms.length) return 0;
    const title = ` ${fold(item.title || item.text)}`, all = item.hay || (item.hay = ` ${fold([item.title, item.text, item.sub, item.also].join(" "))}`);
    if (!terms.every(t => all.includes(` ${t}`))) return 0;
    const inTitle = terms.filter(t => title.includes(` ${t}`)).length;
    return 1 + inTitle + (inTitle === terms.length ? 2 : 0) + (title.startsWith(` ${terms.join(" ")}`) ? 2 : 0);
  }
  function search(items, q) {
    const terms = termsOf(q);
    return items.map(item => ({ item, n: score(item, terms) })).filter(x => x.n)
      .sort((a, b) => b.n - a.n || (String(a.item.at || "") < String(b.item.at || "") ? 1 : -1)).map(x => x.item);
  }

  // Text cut into pieces, [text, isMatch], so the words searched for can be marked.
  function marked(text, terms) {
    const out = [], add = (t, hit) => { const last = out[out.length - 1]; if (last && last[1] === hit) last[0] += t; else out.push([t, hit]); };
    for (const piece of String(text || "").match(/[\p{L}\p{N}\p{M}'’]+|[^\p{L}\p{N}\p{M}'’]+/gu) || []) add(piece, terms.some(t => fold(piece).startsWith(t)));
    return out;
  }
  // The part of a long text around the first word found.
  function snippet(text, terms, size = 170) {
    const s = String(text || "").replace(/\s+/g, " ").trim();
    if (s.length <= size) return s;
    let at = 0, i = 0;
    for (const [piece, hit] of marked(s, terms)) { if (hit) { at = i; break; } i += piece.length; }
    let from = Math.max(0, at - 50);
    if (from) from = s.indexOf(" ", from) + 1;
    let to = Math.min(s.length, from + size);
    if (to < s.length) to = Math.max(s.lastIndexOf(" ", to), at + 20);
    return (from ? "… " : "") + s.slice(from, to) + (to < s.length ? " …" : "");
  }

  // One entry per game, however many lists it's on. Earlier lists decide where a tap goes.
  function games(lists) {
    const out = new Map();
    for (const { label, list, href } of lists) for (const g of list || []) {
      const key = fold(g.title);
      if (!key) continue;
      const have = out.get(key);
      const says = typeof label === "function" ? label(g) : label;
      if (!have) out.set(key, { title: g.title, cover: g.cover || "", text: g.why || g.note || "", tags: [says], href: href(g) });
      else { if (!have.tags.includes(says)) have.tags.push(says); have.cover = have.cover || g.cover || ""; have.text = have.text || g.why || g.note || ""; }
    }
    return [...out.values()].map(g => ({ ...g, sub: g.tags.filter(Boolean).join(" · ") }));
  }
  const pure = { fold, termsOf, score, search, marked, snippet, games };
  if (typeof document === "undefined") return pure;

  // ---------- the page ----------
  const { load, ago, el } = NewsCore;
  const $ = id => document.getElementById(id);
  const input = $("find-q"), found = $("found"), count = $("find-count");
  const SOME = 5;
  const open = new Set();              // groups showing everything
  const stories = {}, videos = {};     // file -> what's in it
  const waiting = new Set();           // what hasn't arrived yet, so "Nothing found" isn't said too soon
  const enc = encodeURIComponent;
  const plain = text => (Array.isArray(text) ? text : [text]).map(p => (typeof p === "string" ? p : Array.isArray(p) ? p.map(run => (Array.isArray(run) ? run[0] : "")).join("") : "")).join(" ");

  // Built once, and again only when something it's made from changes.
  let groups = null;
  function build() {
    const highlights = CP.allHighlights().map(({ src, h }) => ({ title: "", text: h.text, also: `${h.note || ""} ${h.tags.join(" ")} ${src.author || ""}`, note: h.note, sub: src.title, at: h.created, href: `commonplace.html#library/${enc(src.id)}?show=${enc(h.id)}` }));
    const books = CP.allSources().filter(s => s.highlights.length && s.kind !== "thoughts").map(s => ({ title: s.title, sub: [s.author, `${s.highlights.length} highlight${s.highlights.length === 1 ? "" : "s"}`].filter(Boolean).join(" · "), cover: s.cover, at: s.updated, href: `commonplace.html#library/${enc(s.id)}` }));
    const notes = GM.games().flatMap(g => GM.entries(g.slug)).concat(GM.unfiled()).map(e => ({ title: "", text: e.text || e.raw, sub: [e.title || "Which game?", ago(e.at)].join(" · "), at: e.at, href: "games.html#playing" }));
    const price = g => (g.release ? PW.releaseText(g.release, PW.today()) : g.best ? `${PW.euro(g.best.price)} on ${g.best.label}` : "");
    const collecting = COL.games(PW.games());
    const all = games([
      { label: "Playing now", list: GM.playing(), href: () => "games.html#playing" },
      { label: g => (g.got ? "On your shelf" : "Collecting"), list: collecting, href: g => `games.html?find=${enc(g.id)}#collecting` },
      { label: g => (g.have ? "You have it" : price(g) || (g.extra ? "Tracked in Upcoming" : "On your to-play lists")), list: PW.games(), href: g => `games.html?find=${enc(g.slug)}#prices` },
      { label: "Up next", list: GM.upNext(), href: () => "./#wish" },
      { label: "In your journal", list: GM.games(), href: () => "games.html#playing" },
    ]);
    const from = (page, key, laterKeys, pick = () => true) => {
      const seen = new Map();
      for (const s of [...((stories[key] || {}).stories || []), ...laterKeys.flatMap(k => load(k, []))]) if (s && s.id && pick(s) && !seen.has(s.id)) seen.set(s.id, s);
      return [...seen.values()].map(s => ({ title: s.title, text: `${s.summary || ""} ${plain(s.text || "")}`.trim(), sub: [s.source, ago(s.published)].filter(Boolean).join(" · "), at: s.published,
        href: s.text || !s.link ? `${page}?story=${enc(s.id)}` : s.link, out: !s.text && !!s.link }));
    };
    const vids = new Map();
    for (const v of [...load("later-v1", []), ...load("games-later-v1", []), ...load("favourites-v1", []), ...load("queue-v1", []), ...(videos["videos.json"] || []), ...(videos["games-videos.json"] || [])]) if (v && v.id && !vids.has(v.id)) vids.set(v.id, v);
    const kept = new Set([...load("later-v1", []), ...load("games-later-v1", [])].map(v => v.id)), watched = new Set(load("watched-v1", [])), gamesIds = new Set((videos["games-videos.json"] || []).map(v => v.id));
    groups = [
      ["Books", books], ["Highlights", highlights], ["Play journal", notes], ["Games", all],
      ["News", from("news.html", "news.enc.json", ["news-later-v1"])], ["Games news", from("games.html", "games-news.enc.json", ["games-news-later-v1"])],
      ["Podcasts and newsletters", [...from("listen.html", "listen-news.enc.json", ["listen-later-v1"]), ...from("games.html", "gamepods-news.enc.json", [])]],
      ["Videos", [...vids.values()].map(v => ({ title: v.title, sub: [v.channel, kept.has(v.id) ? "On your watch list" : "", watched.has(v.id) ? "Watched" : ago(v.published)].filter(Boolean).join(" · "), at: v.published, thumb: v.thumbnail,
        href: `${v.section === "games" || gamesIds.has(v.id) ? "games.html" : "watch.html"}?v=${enc(v.id)}` }))],
    ];
  }

  const text = (cls, s, terms) => el("span", { className: cls }, marked(s, terms).map(([t, hit]) => (hit ? el("mark", { textContent: t }) : t)));
  function hitEl(x, terms) {
    const kids = [];
    if (x.cover || x.thumb) { const img = el("img", { src: x.cover || x.thumb, alt: "", loading: "lazy", referrerPolicy: "no-referrer", className: x.thumb ? "wide" : "" }); img.addEventListener("error", () => img.remove()); kids.push(img); }
    const body = el("span");
    if (x.title) body.append(el("b", {}, marked(x.title, terms).map(([t, hit]) => (hit ? el("mark", { textContent: t }) : t))));
    if (x.text) body.append(text("bit", snippet(x.text, terms), terms));
    if (x.note) body.append(text("bit sub", `Your note: ${snippet(x.note, terms, 120)}`, terms));
    if (x.sub) body.append(text("sub", x.sub, terms));
    return el("a", { className: "find-hit", href: x.href, ...(x.out ? { target: "_blank", rel: "noopener" } : {}) }, [...kids, body]);
  }
  function render() {
    const q = input.value, terms = termsOf(q);
    if (!terms.length) { found.replaceChildren(); count.textContent = "Everything you've saved, and what's in the app today."; return; }
    if (!groups) build();
    let total = 0;
    const sections = [];
    for (const [name, items] of groups) {
      const hits = search(items, q);
      total += hits.length;
      if (!hits.length) continue;
      const shown = open.has(name) ? hits : hits.slice(0, SOME);
      const box = el("section", {}, [el("h2", { className: "section-label" }, [name, el("span", { className: "count", textContent: String(hits.length) })]), ...shown.map(x => hitEl(x, terms))]);
      if (shown.length < hits.length) {
        const more = el("button", { type: "button", className: "tick", textContent: `Show all ${hits.length}` });
        more.addEventListener("click", () => { open.add(name); render(); });
        box.append(more);
      }
      sections.push(box);
    }
    found.replaceChildren(...sections);
    const channels = el("a", { href: "watch.html#channels", textContent: "Channels" });
    if (total) count.textContent = `${total} result${total === 1 ? "" : "s"}${waiting.size ? ", still looking…" : ""}`;
    else if (waiting.size) count.textContent = "Looking…";
    else count.replaceChildren("Nothing found. Older videos are in ", channels, ", which has its own search.");
  }
  let soon = null;
  const changed = () => { groups = null; clearTimeout(soon); soon = setTimeout(render, 120); };

  // The search is kept in the address, so Back from a result returns to it.
  function typed() {
    open.clear();
    const u = new URL(location.href);
    if (input.value.trim()) u.searchParams.set("q", input.value.trim()); else u.searchParams.delete("q");
    history.replaceState(history.state, "", u);
    clearTimeout(soon); soon = setTimeout(render, 80);
  }
  input.addEventListener("input", typed);
  $("find-form").addEventListener("submit", e => { e.preventDefault(); input.blur(); });

  const arrive = (name, work) => { waiting.add(name); return Promise.resolve(work).catch(() => {}).then(() => { waiting.delete(name); changed(); }); };
  input.value = new URLSearchParams(location.search).get("q") || "";
  render();
  if (!input.value) input.focus();
  for (const f of ["news.enc.json", "games-news.enc.json", "listen-news.enc.json", "gamepods-news.enc.json"]) arrive(f, NewsCore.savedKey().then(async key => { if (key) stories[f] = await NewsCore.decrypt(await DataCache.load(f), key); }));
  for (const f of ["videos.json", "games-videos.json"]) arrive(f, DataCache.load(f).then(d => { videos[f] = d.videos || []; }));
  CP.onChange(changed); GM.onChange(changed); PW.onChange(changed); COL.onChange(changed);
  arrive("highlights", CP.init()); arrive("journal", GM.sync()); arrive("playing", GM.loadPlaying()); arrive("lists", GM.loadLists());
  arrive("prices", PW.load()); arrive("collecting", COL.load());
  window.onStateSynced = changed;      // another device changed something: redraw instead of reloading
  return pure;
})();
if (typeof module === "object" && module.exports) module.exports = Find;

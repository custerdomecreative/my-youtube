// Games desk data: what Aaron is playing (from Backloggd, via playing.json) and his play journal.
//
// The play journal is notes about the games he's playing, spoken or typed. A "Game note" Shortcut on the
// phone (a copy of the Commonplace voice note Shortcut with another folder) saves dictation as a small text
// file in the private repository; this file picks those up, files each one on the game it's about, and has
// Claude tidy it into a short note in his voice (the words as spoken are kept too).
//
// Which game a note is about: the only game being played, else the game it names, else Claude's pick from
// the games being played, else it waits under "Which game?" for a tap. Nothing is filed on a guess.
//
//   games/inbox/*.txt     written by the Shortcut, removed here once copied into journal.json
//   games/journal.json    { id: entry } merged per entry by time (t); a deletion is an entry with deleted: true
//   games/upnext.json     the Backloggd "Up Next" list (private there, so kept in the private repo), written
//                         weekly by the scheduled Claude task: { updated, games: [{ slug, title, cover, url, hoursToFinish, averageHours }] }
//   games/backlog.json    his Backloggd to-play lists, for the Backlog spotlight on Today, written by the same task:
//                         { updated, lists: [{ name, games: [{ slug, title, cover, url, year, hoursToFinish, averageHours, why }] }] }
//                         (why: one line Claude wrote on why it's worth playing)
//
// An entry: { id, at, game: slug | null, title, cover, raw, text, tidied, src: "voice" | "typed", t, deleted }
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GM = api;
})(this, function () {
  "use strict";
  const STATE_REPO = "custerdomecreative/my-youtube-state";
  const ROOT = "games", JOURNAL = "games/journal.json", INBOX = "games/inbox", UPNEXT = "games/upnext.json", BACKLOG = "games/backlog.json";
  const TOKEN_KEY = "gh-token-v1", AI_KEY = "cp-anthropic-key-v1";
  const LS = { journal: "gm-journal-v1", sha: "gm-journal-sha-v1", dirty: "gm-journal-dirty-v1", playing: "gm-playing-v1", upnext: "gm-upnext-v1", backlog: "gm-backlog-v1", otd: "gm-otd-v2" };
  const MODEL = "claude-haiku-5-5";   // tidying a few spoken sentences: the cheap model is plenty

  // ---------- pure helpers (tested in tests/gm-data.test.js) ----------
  const later = (a, b) => (!a ? b : !b ? a : (b.t || 0) > (a.t || 0) ? b : (a.t || 0) > (b.t || 0) ? a : JSON.stringify(b) > JSON.stringify(a) ? b : a);
  function mergeRecords(a = {}, b = {}) {
    const out = {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) out[id] = later(a[id], b[id]);
    return out;
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // "20261211-094215+0000.txt" (the Shortcut's format), or ISO-like names -> ISO time, or null.
  function parseInboxName(name) {
    const m = String(name).match(/(\d{4})-?(\d{2})-?(\d{2})[T_ -]?(\d{2})[-:.]?(\d{2})[-:.]?(\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}[-:]?\d{2})?/);
    if (!m) return null;
    const [, y, mo, d, h, mi, s, zone] = m;
    let iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
    if (zone) iso += zone === "Z" ? "Z" : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
    const t = new Date(iso);
    return Number.isNaN(t.getTime()) ? null : t.toISOString();
  }
  // The inbox file's name is the note's id, so a file is never taken in twice.
  const inboxId = name => "v-" + String(name).replace(/\.txt$/i, "").replace(/[^A-Za-z0-9+_-]/g, "_");

  // Words that say which game, from its title: "Dragon Quest XI S: Echoes of..." -> dragon quest, xi, echoes...
  const STOP = new Set(["the", "of", "and", "a", "an", "edition", "definitive", "remastered", "remake", "deluxe", "complete", "game", "in", "on", "to", "for", "hd", "s"]);
  const norm = t => String(t || "").toLowerCase().replace(/[‘’']s\b/g, "").replace(/[‘’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  function nameKeys(title) {
    const main = norm(title.split(/[:\-–—(]/)[0]).split(" ").filter(w => w && !STOP.has(w));
    const all = norm(title).split(" ").filter(w => w && !STOP.has(w));
    const keys = new Set();
    if (main.length >= 2) keys.add(main.slice(0, 2).join(" "));   // "dragon quest"
    for (const w of all) if (w.length >= 5) keys.add(w);          // "spyro", "dragon", "echoes", "elusive"
    return [...keys];
  }
  // The game a note is about, when that's plain: the only game being played, or the only one it names.
  function guessGame(raw, playing) {
    if (!playing || !playing.length) return null;
    if (playing.length === 1) return playing[0].slug;
    const said = " " + norm(raw) + " ";
    // A word two of the games share ("dragon" in Spyro the Dragon and Dragon Quest) tells them apart from nothing.
    const keys = playing.map(g => nameKeys(g.title)), count = new Map();
    keys.flat().forEach(k => count.set(k, (count.get(k) || 0) + 1));
    const hits = playing.filter((g, i) => keys[i].some(k => count.get(k) === 1 && said.includes(" " + k + " ")));
    return hits.length === 1 ? hits[0].slug : null;
  }

  // Entries for one game (or the unfiled ones with slug null), newest first.
  function entriesFor(journal, slug) {
    return Object.values(journal).filter(e => !e.deleted && (e.game || null) === (slug || null)).sort((a, b) => (a.at < b.at ? 1 : -1));
  }
  // Every game with notes, most recently written first: [{ slug, title, cover, count, last }].
  function gamesWithNotes(journal) {
    const map = new Map();
    for (const e of Object.values(journal)) {
      if (e.deleted || !e.game) continue;
      const g = map.get(e.game) || { slug: e.game, title: e.title, cover: e.cover, count: 0, last: "" };
      g.count++;
      if (e.at > g.last) { g.last = e.at; if (e.title) g.title = e.title; if (e.cover) g.cover = e.cover; }
      map.set(e.game, g);
    }
    return [...map.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
  }

  // One older journal note a day, the same on every device: notes written at least 3 days before `day`
  // (YYYY-MM-DD), picked by a hash of the day. null if there are none yet.
  function dailyNote(journal, day) {
    const cutoff = new Date(new Date(day + "T00:00:00").getTime() - 3 * 86400000).toISOString();
    const list = Object.values(journal).filter(e => !e.deleted && e.game && (e.text || e.raw) && e.at < cutoff).sort((a, b) => (a.id < b.id ? -1 : 1));
    if (!list.length) return null;
    let h = 2166136261;
    for (const c of "journal:" + day) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;   // mix, so the low bits vary too
    return list[(h >>> 0) % list.length];
  }

  // ---------- Backlog spotlight ----------
  // One game a day from the to-play lists in games/backlog.json, the same on every device. The games are put in a
  // fixed shuffled order (by a hash of their slug) and the day steps through it, so nothing comes round again until
  // every game has had its day. Games already being played or on Up Next are left out.
  const mix = str => {
    let h = 2166136261;
    for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return h >>> 0;
  };
  function backlogPick(backlog, day, exclude) {
    const skip = new Set(exclude || []), seen = new Set(), all = [];
    for (const list of (backlog && backlog.lists) || []) {
      for (const g of list.games || []) {
        if (!g || !g.slug || skip.has(g.slug) || seen.has(g.slug)) continue;
        seen.add(g.slug); all.push({ ...g, list: list.name });
      }
    }
    if (!all.length) return null;
    all.sort((a, b) => mix("backlog:" + a.slug) - mix("backlog:" + b.slug) || (a.slug < b.slug ? -1 : 1));
    const n = Math.floor(Date.parse(day + "T12:00:00Z") / 86400000);
    return all[((n % all.length) + all.length) % all.length];
  }

  const pure = { mergeRecords, parseInboxName, inboxId, nameKeys, guessGame, entriesFor, gamesWithNotes, dailyNote, backlogPick };
  if (typeof window === "undefined") return pure;

  // ---------- browser part ----------
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const token = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
  const aiKey = () => { try { return localStorage.getItem(AI_KEY) || ""; } catch (e) { return ""; } };
  const newId = () => "t-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  let journal = lsGet(LS.journal, {}), sha = lsGet(LS.sha, null), dirty = lsGet(LS.dirty, false);
  let playing = lsGet(LS.playing, null);   // last playing.json seen: { updated, games, error }
  let upnext = lsGet(LS.upnext, null);     // last games/upnext.json seen
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(); } catch (e) {} });
  function persist() { lsSet(LS.journal, journal); lsSet(LS.sha, sha); lsSet(LS.dirty, dirty); }
  function change() { dirty = true; persist(); emit(); scheduleSync(1500); }
  const gameInfo = slug => ((playing && playing.games) || []).find(g => g.slug === slug) || gamesWithNotes(journal).find(g => g.slug === slug) || null;

  // ---------- what's being played ----------
  async function loadPlaying() {
    try {
      const data = window.DataCache ? await DataCache.load("playing.json")
        : await fetch(`playing.json?t=${Date.now()}`, { cache: "no-store" }).then(r => r.json());
      if (data && Array.isArray(data.games)) { playing = data; lsSet(LS.playing, data); emit(); }
    } catch (e) { /* keep the copy on this device */ }
    return playing;
  }

  // ---------- Up Next (from the private repo) ----------
  async function loadUpNext() {
    if (!token()) return upnext;
    try {
      const res = await gh(UPNEXT, {}, true);
      if (res.ok) { const d = JSON.parse(await res.text()); if (d && Array.isArray(d.games) && !same(d, upnext)) { upnext = d; lsSet(LS.upnext, d); emit(); } }
    } catch (e) { /* keep the copy on this device */ }
    return upnext;
  }

  // ---------- Backlog spotlight (from the private repo) ----------
  let backlog = lsGet(LS.backlog, null);
  async function loadBacklog() {
    if (!token()) return backlog;
    try {
      const res = await gh(BACKLOG, {}, true);
      if (res.ok) { const d = JSON.parse(await res.text()); if (d && Array.isArray(d.lists) && !same(d, backlog)) { backlog = d; lsSet(LS.backlog, d); emit(); } }
    } catch (e) { /* keep the copy on this device */ }
    return backlog;
  }
  const spotlight = day => backlogPick(backlog, day, [...((playing && playing.games) || []), ...((upnext && upnext.games) || [])].map(g => g.slug));

  // ---------- On this day (onthisday/MM.json, built from Wikidata; summary and picture from Wikipedia) ----------
  // The day's game is the best known one released on this date at least 10 years ago. Kept on the device for the day.
  let otd = lsGet(LS.otd, null), otdLoading = null;
  function loadOnThisDay(day) {
    if (otd && otd.day === day) return Promise.resolve(otd);
    if (!otdLoading) otdLoading = fetchOnThisDay(day).finally(() => { otdLoading = null; });
    return otdLoading;
  }
  // The article's main picture, which for a game is nearly always its box art. Box art isn't freely licensed, so
  // Wikipedia only names it when asked for pictures under any licence (pilicense=any).
  async function boxArt(wiki) {
    try {
      const q = new URLSearchParams({ action: "query", prop: "pageimages", piprop: "thumbnail", pithumbsize: "500", pilicense: "any",
        redirects: "1", titles: wiki, format: "json", formatversion: "2", origin: "*" });
      const r = await fetch("https://en.wikipedia.org/w/api.php?" + q);
      const page = r.ok && ((await r.json()).query || {}).pages[0];
      return (page && page.thumbnail && page.thumbnail.source) || "";
    } catch (e) { return ""; }
  }
  async function fetchOnThisDay(day) {
    try {
      const [y, m, d] = day.split("-").map(Number);
      const month = window.DataCache ? await DataCache.load(`onthisday/${String(m).padStart(2, "0")}.json`)
        : await fetch(`onthisday/${String(m).padStart(2, "0")}.json`).then(r => r.json());
      const games = ((month && month[String(d)]) || []).filter(g => g.year <= y - 10);
      if (!games.length) { otd = { day, game: null, also: [] }; lsSet(LS.otd, otd); return otd; }
      const game = { ...games[0] };
      try {
        const r = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(game.wiki));
        if (r.ok) { const j = await r.json(); game.summary = j.extract || ""; game.image = (j.thumbnail && j.thumbnail.source) || ""; }
      } catch (e) { /* the title alone will do */ }
      game.image = await boxArt(game.wiki) || game.image || "";
      otd = { day, game, also: games.slice(1, 4) };
      lsSet(LS.otd, otd); emit();
    } catch (e) { /* nothing today */ }
    return otd;
  }

  // ---------- the journal ----------
  function addTyped(slug, text) {
    const g = gameInfo(slug);
    const at = new Date().toISOString();
    const e = { id: newId(), at, game: slug, title: g ? g.title : "", cover: g ? g.cover : "", raw: "", text: String(text).trim(), tidied: true, src: "typed", t: Date.now(), deleted: false };
    if (!e.text) return null;
    journal[e.id] = e;
    change();
    return e;
  }
  function update(id, fields) {
    const e = journal[id];
    if (!e) return;
    if ("game" in fields) { const g = gameInfo(fields.game); Object.assign(fields, { title: g ? g.title : "", cover: g ? g.cover : "" }); }
    journal[id] = { ...e, ...fields, t: Date.now() };
    change();
  }
  const setText = (id, text) => update(id, { text: String(text).trim(), tidied: true });
  const setGame = (id, slug) => update(id, { game: slug });
  const remove = id => update(id, { deleted: true });
  const restore = id => update(id, { deleted: false });

  // ---------- Claude: tidy spoken notes, and say which game when the note doesn't ----------
  const SYSTEM = `Aaron plays video games and speaks quick thoughts about them into his phone as he plays. You get his dictated notes (raw speech-to-text: rambling, false starts, filler, the odd misheard word) and the games he's playing right now.

For each note:
1. text: rewrite it as a short, clear journal note in his own voice, first person. Keep every observation and opinion he gave and his wording where it works; cut filler ("um", "so yeah"), repetition and false starts; fix misheard words from context (names of games, characters, places and mechanics especially). Don't add ideas or explain the game, and don't soften or formalise. Usually one to three sentences; longer only if he made several distinct points.
2. game: the index of the game the note is about, only if you're sure from what he said; otherwise null.
Call record_notes once with every note's index. If you can't use the tool, reply with only the JSON {"notes": [{"i": 0, "text": "...", "game": null}]} and nothing else.`;
  async function askClaude(batch, games) {
    const body = {
      model: MODEL, max_tokens: 4096, system: SYSTEM,
      tools: [{ name: "record_notes", description: "Record each note's tidied text and game.", input_schema: { type: "object", required: ["notes"], properties: { notes: { type: "array", items: {
        type: "object", required: ["i", "text"], properties: { i: { type: "integer" }, text: { type: "string" }, game: { type: ["integer", "null"] } } } } } } }],
      messages: [{ role: "user", content: "Games he's playing (JSON):\n" + JSON.stringify(games.map((g, p) => ({ p, title: g.title }))) +
        "\n\nNotes (JSON):\n" + JSON.stringify(batch.map((e, i) => ({ i, spoken: e.raw.slice(0, 3000), ...(e.game && gameInfo(e.game) ? { filed_on: gameInfo(e.game).title } : {}) }))) }],
    };
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", "x-api-key": aiKey(), "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "Anthropic didn't accept the API key." : `Anthropic returned an error (${res.status}).`);
    const data = await res.json();
    const call = (data.content || []).find(c => c.type === "tool_use" && c.name === "record_notes");
    let list = call && call.input && call.input.notes;
    if (!Array.isArray(list)) {
      const text = (data.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
      try { list = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).notes; } catch (e) { list = null; }
    }
    if (!Array.isArray(list)) throw new Error("Claude's reply couldn't be read.");
    return list;
  }
  let tidyError = null;
  async function tidyPending() {
    const todo = Object.values(journal).filter(e => !e.deleted && e.src === "voice" && !e.tidied && e.raw);
    if (!todo.length || !aiKey()) return false;
    const games = (playing && playing.games) || [];
    let changed = false;
    for (let i = 0; i < todo.length; i += 10) {
      const batch = todo.slice(i, i + 10);
      let list;
      try { list = await askClaude(batch, games); tidyError = null; } catch (e) { tidyError = e.message; break; }
      for (const r of list) {
        const e = batch[r.i];
        if (!e || typeof r.text !== "string" || !r.text.trim()) continue;
        const fields = { text: r.text.trim(), tidied: true };
        const g = Number.isInteger(r.game) ? games[r.game] : null;
        if (!e.game && g) Object.assign(fields, { game: g.slug, title: g.title, cover: g.cover, how: "Claude" });
        journal[e.id] = { ...journal[e.id], ...fields, t: Date.now() };
        changed = true;
      }
    }
    if (changed) { dirty = true; persist(); emit(); }
    return changed;
  }

  // ---------- sync with the private repository ----------
  const enc = p => p.split("/").map(encodeURIComponent).join("/");
  const toB64 = s => { const bytes = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(out); };
  const gh = (path, opts = {}, raw = false) => fetch(`https://api.github.com/repos/${STATE_REPO}/contents/${enc(path)}`, {
    cache: "no-store", ...opts,
    headers: { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", Authorization: `Bearer ${token()}`, ...(opts.headers || {}) },
  });
  const fail = res => { throw new Error(res.status === 401 || res.status === 403 ? "setup" : "http"); };
  async function listDir(path) {
    const res = await gh(path);
    if (res.status === 404) return new Map();
    if (!res.ok) fail(res);
    const list = await res.json();
    return new Map((Array.isArray(list) ? list : []).filter(e => e.type === "file").map(e => [e.name, e.sha]));
  }
  async function getText(path) { const res = await gh(path, {}, true); if (!res.ok) fail(res); return res.text(); }
  async function put(text, base) {
    const res = await gh(JOURNAL, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "Play journal", content: toB64(text), ...(base ? { sha: base } : {}) }) });
    if (res.status === 409 || res.status === 422) return null;
    if (!res.ok) fail(res);
    return (await res.json()).content.sha;
  }

  let status = { state: "idle", text: "" };
  function setStatus(state, text) { status = { state, text }; emit(); }
  let busy = false, again = false, timer = null;
  function scheduleSync(ms) { clearTimeout(timer); timer = setTimeout(() => sync(), ms); }

  // Pull journal.json, take in new notes from the inbox, tidy, save, then clear the inbox. Safe to call any time.
  async function sync() {
    clearTimeout(timer);
    if (!token()) return setStatus("setup", "Needs sync set up");
    if (busy) { again = true; return; }
    busy = true;
    try {
      setStatus("syncing", "Syncing…");
      if (!playing) await loadPlaying();
      const [rootDir, inbox] = await Promise.all([listDir(ROOT), listDir(INBOX)]);
      const remoteSha = rootDir.get("journal.json") || null;
      if (remoteSha && remoteSha !== sha) {
        const remote = JSON.parse(await getText(JOURNAL) || "{}");
        const merged = mergeRecords(journal, remote);
        if (!same(merged, mergeRecords({}, remote))) dirty = true;   // ours has something theirs hasn't
        if (!same(merged, journal)) { journal = merged; emit(); }
        sha = remoteSha; persist();
      }
      // New notes from the Shortcut.
      const taken = [];
      for (const [name, fsha] of inbox) {
        if (!/\.txt$/i.test(name)) continue;
        const id = inboxId(name);
        if (!journal[id]) {
          const raw = String(await getText(`${INBOX}/${name}`)).replace(/^\uFEFF/, "").trim();
          const at = parseInboxName(name) || new Date().toISOString();
          const slug = guessGame(raw, (playing && playing.games) || []), g = slug ? gameInfo(slug) : null;
          journal[id] = { id, at, game: slug, title: g ? g.title : "", cover: g ? g.cover : "", raw, text: "", tidied: !raw, src: "voice", t: Date.now(), deleted: !raw };
          dirty = true; persist(); emit();
        }
        taken.push([name, fsha]);
      }
      await tidyPending();
      // Save (merging if another device wrote in the meantime).
      for (let attempt = 0; dirty && attempt < 3; attempt++) {
        const snapshot = JSON.stringify(journal);
        const next = await put(snapshot, sha);
        if (next) { sha = next; if (JSON.stringify(journal) === snapshot) dirty = false; persist(); break; }
        const now = (await listDir(ROOT)).get("journal.json");
        if (now) { journal = mergeRecords(journal, JSON.parse(await getText(JOURNAL) || "{}")); sha = now; persist(); emit(); } else sha = null;
      }
      if (dirty) throw new Error("http");
      // The journal holds the notes now: clear their inbox files.
      for (const [name, fsha] of taken) {
        await gh(`${INBOX}/${name}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "Game note filed", sha: fsha }) });
      }
      setStatus("synced", tidyError ? `Synced ✓ · couldn't tidy notes: ${tidyError}` : "Synced ✓");
    } catch (e) {
      if (e.message === "setup") setStatus("setup", "Sync needs setup");
      else if (!navigator.onLine || e instanceof TypeError) setStatus("offline", dirty ? "Offline: saved on this device, will sync" : "Offline");
      else setStatus("error", "Sync failed: will retry");
    } finally {
      busy = false;
      if (again) { again = false; scheduleSync(1500); }
    }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && token()) sync(); else if (document.hidden && dirty) sync(); });
  window.addEventListener("online", () => sync());

  return {
    ...pure, MODEL,
    sync, loadPlaying, onChange: f => { listeners.add(f); return () => listeners.delete(f); },
    getStatus: () => status, hasToken: () => !!token(), hasKey: () => !!aiKey(),
    playing: () => (playing && playing.games) || [], playingInfo: () => playing,
    loadUpNext, upNext: () => (upnext && upnext.games) || [], loadBacklog, spotlight, loadOnThisDay, onThisDay: day => (otd && otd.day === day ? otd : null), noteOfTheDay: day => dailyNote(journal, day),
    entries: slug => entriesFor(journal, slug), unfiled: () => entriesFor(journal, null), games: () => gamesWithNotes(journal),
    latest: slug => entriesFor(journal, slug)[0] || null, get: id => journal[id],
    addTyped, setText, setGame, remove, restore,
  };
});

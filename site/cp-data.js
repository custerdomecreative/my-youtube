// Commonplace data layer: sources and highlights, review state, covers, and
// syncing with the private repository custerdomecreative/my-youtube-state.
//
// Nothing here is ever sent to the public repository or GitHub Pages. Highlights
// live in this device's localStorage (so the page opens instantly and works
// offline) and are copied to commonplace/ in the private repo with the same
// device-only token that sync.js and the Update button use.
//
//   commonplace/sources/<sourceId>.json   one file per source, with its highlights
//   commonplace/review.json               review state, merged per highlight by time
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CP = factory();
})(this, function () {
  "use strict";

  const STATE_REPO = "custerdomecreative/my-youtube-state";
  const ROOT = "commonplace";
  const REVIEW_PATH = `${ROOT}/review.json`;
  const TOKEN_KEY = "gh-token-v1";
  const K = { sources: "cp-sources-v1", review: "cp-review-v1", shas: "cp-shas-v1", dirty: "cp-dirty-v1", today: "cp-today-v1", goodreads: "cp-goodreads-v1" };
  const DAILY_MAX = 7;
  const THOUGHTS_ID = "src_my-thoughts";
  const TODAY = "_today";   // key in review.json for the day's shared set
  const NOW_READING = "_nowReading";   // key in review.json for the pinned book: { sourceId | null, t, via? }
  const GOODREADS_PATH = `${ROOT}/goodreads.json`;   // the Goodreads currently-reading shelf (scripts/goodreads.py)

  // ---------- small helpers ----------
  const ls = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; } };
  const lsGet = (k, fallback) => { try { const v = ls().getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } };
  let cacheError = false;
  const lsSet = (k, v) => { try { ls().setItem(k, JSON.stringify(v)); cacheError = false; return true; } catch (e) { cacheError = true; return false; } };
  const token = () => { try { return ls().getItem(TOKEN_KEY); } catch (e) { return null; } };
  const nowIso = () => new Date().toISOString();
  const pad = n => String(n).padStart(2, "0");
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => ymd(new Date());
  const addDays = (dateStr, n) => { const [y, m, d] = dateStr.split("-").map(Number); return ymd(new Date(y, m - 1, d + n)); };

  // 53-bit string hash (cyrb53): stable ids from text.
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  }
  // Text compared for "same highlight": spacing, quote styles and case ignored.
  const norm = t => String(t || "").replace(/[‘’‛]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
  const slug = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  function surname(author) {
    const first = String(author || "").split(/;|&| and /)[0].trim();
    if (!first) return "";
    if (first.includes(",")) return first.split(",")[0].trim();
    const parts = first.split(/\s+/);
    return parts[parts.length - 1];
  }
  // Kindle titles often carry file-name and shop clutter: "Jurassic Park_ A Novel - Crichton, Michael",
  // "Small Things Like These: Shortlisted for the Booker Prize 2022 | &lt;b&gt;An exquisite…&lt;/b&gt;".
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  const decode = s => String(s || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m));
  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const BLURB = /(shortlisted|longlisted|winner of|prize|award|bestsell|best-sell|from the (author|bestselling|number one)|now a (major|netflix)|soon to be a|sunday times|new york times|^\s*a novel\s*$)/i;
  function cleanAuthor(author) { return decode(decode(author)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); }
  function cleanTitle(title, author) {
    let t = decode(decode(title)).replace(/<[^>]*>/g, " ");
    t = t.replace(/_\s+/g, ": ").replace(/_/g, " ");
    t = t.split(/\s+\|\s+/)[0];
    const sn = surname(cleanAuthor(author));
    if (sn) t = t.replace(new RegExp(`\\s+-\\s+[^-]*\\b${escapeRe(sn)}\\b[^-]*$`, "i"), "");
    const i = t.indexOf(":");
    if (i > 0 && BLURB.test(t.slice(i + 1))) t = t.slice(0, i);
    t = t.replace(/\s+/g, " ").replace(/[\s:;,|-]+$/, "").trim();
    return t || String(title || "").trim();
  }
  // "The Power Broker" + "Robert A. Caro" -> src_power-broker-caro, so a re-import finds the same book.
  function sourceIdFor(title, author) {
    const t = slug(String(title || "").replace(/^(the|a|an)\s+/i, "")).slice(0, 48).replace(/-+$/, "");
    const a = slug(surname(author)).slice(0, 24).replace(/-+$/, "");
    const body = [t, a].filter(Boolean).join("-");
    return "src_" + (body || hash(String(title || "") + String(author || "")).slice(0, 10));
  }
  const highlightId = (sourceId, text) => "h_" + hash(sourceId + "\u0001" + norm(text));
  const randomId = () => "h_" + hash(Date.now() + ":" + Math.random()).slice(0, 10);
  const normTag = t => String(t || "").trim().replace(/^#+/, "").toLowerCase().replace(/\s+/g, "-");
  // "Loc 1802-1805" -> [1802, 1805]
  function locRange(location) {
    const m = String(location || "").match(/(\d+)(?:\s*-\s*(\d+))?/);
    return m ? [Number(m[1]), Number(m[2] || m[1])] : null;
  }

  // ---------- state ----------
  let sources = lsGet(K.sources, {});   // id -> source
  let review = lsGet(K.review, {});     // highlightId -> { due, interval, state, seen, t, last }
  let shas = lsGet(K.shas, {});         // repo path -> blob sha last seen
  let dirty = lsGet(K.dirty, { sources: [], review: false });
  const listeners = new Set();
  let status = { state: token() ? "idle" : "setup", text: token() ? "" : "Needs sync set up" };

  const emit = () => listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const statusListeners = new Set();
  const onStatus = fn => { statusListeners.add(fn); return () => statusListeners.delete(fn); };
  function setStatus(state, text) { status = { state, text }; statusListeners.forEach(fn => { try { fn(status); } catch (e) {} }); }
  const getStatus = () => status;

  function persist() {
    lsSet(K.sources, sources); lsSet(K.review, review); lsSet(K.shas, shas); lsSet(K.dirty, dirty);
  }

  // ---------- sources and highlights ----------
  const allSources = () => Object.values(sources);
  const getSource = id => sources[id];
  const hasHighlightData = () => allSources().some(s => s.highlights.length);

  function newSource({ id, kind = "book", title, author = "", url = null, cover = null }) {
    return { id: kind === "thoughts" ? THOUGHTS_ID : (id || sourceIdFor(title, author)), kind, title, author, cover, url, added: nowIso(), updated: nowIso(), highlights: [], deleted: {} };
  }
  // The saved source if there is one, else a fresh unsaved one (call saveSource to keep it).
  function ensureSource(spec) {
    if (spec.kind === "thoughts") return sources[THOUGHTS_ID] || newSource({ kind: "thoughts", title: "My thoughts", cover: "" });
    const id = spec.id || sourceIdFor(spec.title, spec.author);
    return sources[id] || newSource(spec);
  }
  function markDirty(id) { if (!dirty.sources.includes(id)) dirty.sources.push(id); }
  function saveSource(src) {
    src.updated = nowIso();
    sources[src.id] = src;
    markDirty(src.id);
    persist();
    emit();
    scheduleFlush(2500);
    return src;
  }
  function makeHighlight(f) {
    const t = nowIso();
    return {
      id: f.id || randomId(), text: f.text, note: f.note || "", tags: (f.tags || []).map(normTag).filter(Boolean),
      location: f.location || null, page: f.page == null ? null : f.page, via: f.via || "manual",
      favourite: !!f.favourite, created: f.created || t, updated: t,
      ...(f.noteOriginal ? { noteOriginal: f.noteOriginal } : {}),   // a Kindle-typed note as typed, before tidying
    };
  }
  function addHighlight(src, fields) {
    const h = makeHighlight(fields);
    if (src.highlights.some(x => x.id === h.id)) return src.highlights.find(x => x.id === h.id);
    src.highlights.push(h);
    delete src.deleted[h.id];
    saveSource(src);
    return h;
  }
  // Change fields of a highlight; `edited` marks text changed by hand so a Kindle re-import leaves it alone.
  function updateHighlight(sourceId, hid, patch) {
    const src = sources[sourceId], h = src && src.highlights.find(x => x.id === hid);
    if (!h) return null;
    if ("text" in patch && patch.text !== h.text) h.edited = true;
    if ("note" in patch && patch.note !== h.note) h.noteEdited = true;   // so a Kindle re-import never refills or replaces it
    Object.assign(h, patch);
    if ("tags" in patch) h.tags = patch.tags.map(normTag).filter(Boolean);
    h.updated = nowIso();
    saveSource(src);
    return h;
  }
  // Swap in a tidied version of a note typed on the Kindle, keeping the original. Not a hand edit, so it isn't marked as one.
  function setTidiedNote(sourceId, hid, note) {
    const src = sources[sourceId], h = src && src.highlights.find(x => x.id === hid);
    if (!h || !h.note || h.noteEdited) return null;
    if (!h.noteOriginal) h.noteOriginal = h.note;
    h.note = note;
    h.updated = nowIso();
    saveSource(src);
    return h;
  }
  // A voice note (from the iPhone Shortcut) attached to a highlight. A note made of nothing but a marker
  // typed on the Kindle ("v") is replaced; a real typed note is kept and the voice note goes under it.
  // It counts as Aaron's own note, so a Kindle re-import never replaces it. Undo puts back what was there.
  const isMarkerNote = t => /^\s*(v|vn|voice|🎤|🎙️?)\s*\.?\s*$/i.test(String(t || ""));
  function attachVoice(sourceId, hid, { noteId, text, raw, at }) {
    const src = sources[sourceId], h = src && src.highlights.find(x => x.id === hid);
    if (!h) return null;
    if (h.voice && h.voice.id === noteId) return h;
    if (h.voice) detachVoice(sourceId, hid, true);
    const prev = { note: h.note || "", ...(h.noteEdited ? { edited: true } : {}) };
    const keep = h.note && !isMarkerNote(h.note) ? h.note : "";
    h.note = keep ? `${keep}\n\n${text}` : text;
    h.noteEdited = true;
    h.voice = { id: noteId, raw: raw || "", at: at || null, prev };
    h.updated = nowIso();
    saveSource(src);
    return h;
  }
  function detachVoice(sourceId, hid, quiet) {
    const src = sources[sourceId], h = src && src.highlights.find(x => x.id === hid);
    if (!h || !h.voice) return null;
    const prev = h.voice.prev || { note: "" };
    h.note = prev.note || "";
    if (prev.edited) h.noteEdited = true; else delete h.noteEdited;
    delete h.voice;
    h.updated = nowIso();
    if (!quiet) saveSource(src);
    return h;
  }
  function deleteHighlight(sourceId, hid) { deleteHighlights([{ sourceId, hid }]); }
  // Several at once (Browse's "Select to delete"): each source is saved once, not once per highlight.
  function deleteHighlights(list) {
    const ts = nowIso(), touched = new Set();
    for (const { sourceId, hid } of list) {
      const src = sources[sourceId], h = src && src.highlights.find(x => x.id === hid);
      if (!h) continue;
      // Remember the deletion (by id and by the text's id) so a Kindle re-import doesn't bring it back.
      src.deleted[hid] = ts; src.deleted[highlightId(src.id, h.text)] = ts;
      src.highlights = src.highlights.filter(x => x.id !== hid);
      delete review[hid];
      touched.add(src);
    }
    if (!touched.size) return;
    dirty.review = true;
    for (const src of touched) { src.updated = nowIso(); sources[src.id] = src; markDirty(src.id); }
    persist();
    emit();
    scheduleFlush(20000);
  }
  // Put back a highlight just deleted (the toast's Undo), with its review state. Its deletion marks are
  // dropped and its time moved on, so a sync that already saw the deletion still keeps it.
  function restoreHighlight(sourceId, h, reviewEntry) { restoreHighlights([{ sourceId, h, review: reviewEntry }]); }
  function restoreHighlights(list) {
    const touched = new Set(), t = nowIso();
    for (const { sourceId, h, review: entry } of list) {
      const src = sources[sourceId];
      if (!src || src.highlights.some(x => x.id === h.id)) continue;
      delete src.deleted[h.id]; delete src.deleted[highlightId(src.id, h.text)];
      src.highlights.push({ ...h, updated: t });
      if (entry) { review[h.id] = { ...entry, t: Date.now() }; dirty.review = true; }
      touched.add(src);
    }
    if (!touched.size) return;
    for (const src of touched) { src.updated = nowIso(); sources[src.id] = src; markDirty(src.id); }
    persist();
    emit();
    scheduleFlush(2500);
  }
  // Title and author are only labels: the id never changes, so Kindle re-imports still find the book.
  function updateSource(sourceId, { title, author }) {
    const src = sources[sourceId];
    if (!src) return;
    const changed = (title && title !== src.title) || (author != null && author !== src.author);
    if (title) src.title = title;
    if (author != null) src.author = author;
    src.titleEdited = true;
    if (changed && src.kind === "book" && !src.cover) src.cover = null;   // look the cover up again
    saveSource(src);
    fillCovers();
  }
  // Tidy titles saved before the clean-up existed (or arriving from another device). Hand-edited ones are left alone.
  function tidyTitles() {
    let n = 0;
    for (const src of allSources()) {
      if (src.kind !== "book" || src.titleEdited) continue;
      const title = cleanTitle(src.title, src.author), author = cleanAuthor(src.author);
      if (title === src.title && author === src.author) continue;
      src.title = title; src.author = author;
      if (src.cover === "") src.cover = null;
      src.updated = nowIso(); markDirty(src.id); n++;
    }
    if (n) { persist(); emit(); scheduleFlush(2500); }
    return n;
  }
  // Add tags to many highlights in one source with a single save (approved tag suggestions).
  function bulkTag(sourceId, map) {
    const src = sources[sourceId];
    if (!src) return 0;
    let n = 0;
    const t = nowIso();
    for (const h of src.highlights) {
      const add = (map[h.id] || []).map(normTag).filter(x => x && !h.tags.includes(x));
      if (add.length) { h.tags = [...h.tags, ...add]; h.updated = t; n++; }
    }
    if (n) saveSource(src);
    return n;
  }
  // Claude's short summary of how Aaron's thinking on a book has developed (cp-book.js): { text, at, model }.
  function setReflection(sourceId, reflection) {
    const src = sources[sourceId];
    if (!src) return;
    if (reflection) src.reflection = reflection; else delete src.reflection;
    saveSource(src);
  }
  function setCover(sourceId, cover) {
    const src = sources[sourceId];
    if (!src) return;
    src.cover = cover;
    saveSource(src);
  }
  function findHighlight(hid) {
    for (const src of allSources()) { const h = src.highlights.find(x => x.id === hid); if (h) return { src, h }; }
    return null;
  }
  function allHighlights() {
    const out = [];
    for (const src of allSources()) for (const h of src.highlights) out.push({ src, h });
    return out;
  }
  function allTags() {
    const counts = new Map();
    for (const { h } of allHighlights()) for (const t of h.tags) counts.set(t, (counts.get(t) || 0) + 1);
    return counts;
  }
  const lastHighlighted = src => src.highlights.reduce((m, h) => (h.created > m ? h.created : m), src.added || "");
  // Reading order: by location, then page, then date added. Thoughts: newest first.
  function sortedHighlights(src) {
    const list = src.highlights.slice();
    if (src.kind === "thoughts") return list.sort((a, b) => (a.created < b.created ? 1 : -1));
    const key = h => { const r = locRange(h.location); return r ? r[0] : (typeof h.page === "number" ? h.page * 1000 : Infinity); };
    return list.sort((a, b) => (key(a) - key(b)) || (a.created < b.created ? -1 : 1));
  }

  // ---------- review ----------
  const getReview = hid => review[hid] || null;
  function nextReview(entry, action, today) {
    const base = (entry && entry.interval) || 3;
    let interval = base, state = "active";
    if (action === "keep") interval = Math.max(7, base * 2);
    else if (action === "sooner") interval = Math.max(2, Math.round(base / 2));
    else if (action === "less") interval = Math.max(30, base * 4);
    else if (action === "discard") state = "discarded";
    interval = Math.min(interval, 730);
    return { due: addDays(today, interval), interval, state, seen: ((entry && entry.seen) || 0) + 1, t: Date.now(), last: today };
  }
  function reviewAction(hid, action) {
    review[hid] = nextReview(review[hid], action, todayStr());
    dirty.review = true;
    persist();
    scheduleFlush(20000);   // a batch after the session, not per tap
  }
  function restoreToReview(hid) {
    const e = review[hid];
    if (!e) return;
    review[hid] = { ...e, state: "active", due: todayStr(), t: Date.now() };
    dirty.review = true; persist(); scheduleFlush(20000); emit();
  }
  // Take back the last review action (the toast's Undo). A never-seen highlight comes back as due now.
  function undoReview(hid, prev) {
    review[hid] = prev ? { ...prev, t: Date.now() } : { due: todayStr(), interval: 3, state: "active", seen: 0, t: Date.now(), last: "" };
    dirty.review = true; persist(); scheduleFlush(20000);
  }
  const reviewedToday = (today = todayStr()) => Object.entries(review).filter(([id, e]) => id !== TODAY && e.last === today).length;

  // Today's picks: due first, then never-seen; favourites weighted up; some randomness,
  // and a nudge against several from the same source in a row.
  // Takeaways from reading chats (via "chat") are his own thinking, not quotes, so they get slots of their
  // own: one a day when any is due, two when several are, so they come back around and aren't lost among
  // hundreds of Kindle highlights. They never take more than those slots. Each sits just after a passage
  // from the same book when today has one, else spread through the set (never first).
  const TAKEAWAY_SLOTS = 2;
  function pickDaily(items, reviewMap, today, quota, rng = Math.random) {
    const scored = scoreDaily(items, reviewMap, today, rng);
    const chat = scored.filter(c => c.chat), rest = scored.filter(c => !c.chat);
    const slots = Math.min(chat.length >= 3 ? TAKEAWAY_SLOTS : 1, chat.length, Math.max(0, quota - 1));
    const takeaways = pickFrom(chat, slots);
    const quotes = pickFrom(rest, quota - takeaways.length);
    // If there aren't enough quotes to fill the day, more takeaways can.
    if (takeaways.length + quotes.length < quota) takeaways.push(...pickFrom(chat, quota - takeaways.length - quotes.length));
    return placeTakeaways(quotes, takeaways).map(c => c.id);
  }
  function scoreDaily(items, reviewMap, today, rng) {
    const pool = [];
    for (const { src, h } of items) {
      const e = reviewMap[h.id];
      let score;
      if (e) {
        if (e.state === "discarded" || e.due > today) continue;
        const overdue = Math.round((new Date(today) - new Date(e.due)) / 86400000);
        score = 1000 + Math.min(overdue, 60) * 4;
      } else score = 500;
      if (h.favourite) score += 150;
      pool.push({ id: h.id, sourceId: src.id, chat: h.via === "chat", score: score + rng() * 300 });
    }
    return pool;
  }
  // Take the best n from a pool (removing them), nudging against several from the same source.
  function pickFrom(pool, n) {
    const picked = [], perSource = {};
    while (picked.length < n && pool.length) {
      let best = 0, bestScore = -Infinity;
      pool.forEach((c, i) => { const s = c.score - (perSource[c.sourceId] || 0) * 90; if (s > bestScore) { bestScore = s; best = i; } });
      const [c] = pool.splice(best, 1);
      picked.push(c); perSource[c.sourceId] = (perSource[c.sourceId] || 0) + 1;
    }
    return picked;
  }
  function placeTakeaways(quotes, takeaways) {
    const out = quotes.slice(), loose = [];
    for (const t of takeaways) {
      let at = -1;
      for (let i = out.length - 1; i >= 0; i--) if (!out[i].chat && out[i].sourceId === t.sourceId) { at = i; break; }
      if (at >= 0) out.splice(at + 1, 0, t); else loose.push(t);
    }
    // Spread the rest out: the first after a couple of passages, the next further on.
    loose.forEach((t, k) => {
      const at = Math.min(out.length, out.length ? Math.max(1, Math.round((out.length * (k + 1)) / (loose.length + 1))) : 0);
      out.splice(at, 0, t);
    });
    return out;
  }
  // Today's cards still to do, plus how many were done today (on any device).
  // Today's set is chosen once and shared through review.json ("_today"), so the phone and the Mac
  // show the same 7 passages. The pick is also seeded by the date, so two devices that pick before
  // they've synced usually agree anyway; if they don't, the first pick of the day wins (see mergeReview).
  function dailyQueue(today = todayStr()) {
    let set = review[TODAY];
    if (!set || set.date !== today) {
      const legacy = lsGet(K.today, null);   // a list this device picked before sets were shared
      const ids = legacy && legacy.date === today ? legacy.ids : pickDaily(allHighlights(), review, today, DAILY_MAX, seeded(today));
      set = review[TODAY] = { date: today, ids, t: Date.now() };
      dirty.review = true; persist(); scheduleFlush(5000);
    }
    const ids = set.ids.filter(id => findHighlight(id));
    const isDone = id => review[id] && review[id].last === today;
    return { ids, pending: ids.filter(id => !isDone(id)), done: ids.filter(isDone).length };
  }
  // ---------- now reading ----------
  // The front page's "Now reading": a pinned book if there is one, else the book whose latest highlight is newest.
  // The pin lives in review.json under a reserved key and merges like any review entry (the later change wins),
  // so it follows you between devices. Unpinning is saved as { sourceId: null } so it syncs too.
  const pinnedSourceId = () => { const p = review[NOW_READING]; return p && p.sourceId && sources[p.sourceId] ? p.sourceId : null; };
  function setPin(sourceId, t = Date.now(), via = null) {
    review[NOW_READING] = { sourceId, t, ...(via ? { via } : {}) };
    dirty.review = true; persist(); scheduleFlush(5000); emit();
  }
  const pinNowReading = sourceId => { if (sources[sourceId]) setPin(sourceId); };
  const unpinNowReading = () => { if (review[NOW_READING]) setPin(null); };
  function nowReading() {
    const pinned = pinnedSourceId();
    if (pinned) return { src: sources[pinned], pinned: true };
    let best = null, bestAt = "";
    for (const src of allSources()) {
      if (src.kind !== "book") continue;
      for (const h of src.highlights) if (h.created > bestAt) { bestAt = h.created; best = src; }
    }
    return best ? { src: best, pinned: false } : null;
  }

  // ---------- Goodreads ----------
  // A GitHub Action copies the Goodreads "currently-reading" shelf to commonplace/goodreads.json, newest first,
  // stamped with when the shelf last changed. Starting a book on Goodreads pins it as now reading, as if it had been
  // pinned by hand at that moment: a later pin or unpin here wins until the shelf changes again. When the shelf
  // empties, a pin that came from Goodreads is taken off (back to "latest highlight").
  // "Chip War: The Fight for…" and "Dominion of Blades (Dominion of Blades, #1)" -> "chip war", "dominion of blades"
  const bookTitleKey = title => norm(cleanTitle(String(title || "").replace(/\s*\([^()]*#\s*[\d.]+\)\s*$/, ""), ""))
    .split(/[:(]/)[0].replace(/^(the|a|an)\s+/, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  // The saved book for a Goodreads title: same title (or one title is the other plus a subtitle) and, where both
  // have one, the same author's surname. Books with highlights first, so an imported Kindle book beats a bare entry.
  function findBook(title, author) {
    const k = bookTitleKey(title), sn = norm(surname(cleanAuthor(author)));
    if (k.length < 2) return null;
    const fits = s => {
      const t = bookTitleKey(s.title), a = norm(surname(s.author));
      return (t === k || (Math.min(t.length, k.length) >= 6 && (t.startsWith(k + " ") || k.startsWith(t + " ")))) && (!a || !sn || a === sn);
    };
    const books = allSources().filter(s => s.kind === "book" && fits(s))
      .sort((a, b) => (b.highlights.length > 0) - (a.highlights.length > 0) || (bookTitleKey(b.title) === k) - (bookTitleKey(a.title) === k));
    return books[0] || null;
  }
  const goodreadsShelf = () => lsGet(K.goodreads, null);
  // Returns true if the pin changed.
  function applyGoodreads(feed = goodreadsShelf()) {
    if (!feed || !Array.isArray(feed.books) || !(feed.changed > 0)) return false;
    const pin = review[NOW_READING];
    const top = feed.books.find(b => b && b.title);
    if (pin && pin.t > feed.changed) return false;   // pinned or unpinned here since the shelf last changed
    if (pin && pin.t === feed.changed) {
      // Already applied. If it pinned a bare entry and the book has since come in from the Kindle under
      // its own title, move the pin there.
      const cur = pin.via === "goodreads" && pin.sourceId && sources[pin.sourceId];
      if (cur && !cur.highlights.length && top) {
        const better = findBook(top.title, top.author);
        if (better && better.id !== cur.id && better.highlights.length) { setPin(better.id, feed.changed + 1, "goodreads"); return true; }
      }
      return false;
    }
    if (!top) {
      if (pin && pin.via === "goodreads" && pin.sourceId) { setPin(null, feed.changed, "goodreads"); return true; }
      return false;
    }
    let src = findBook(top.title, top.author);
    if (!src) {
      const author = cleanAuthor(top.author);
      const title = cleanTitle(String(top.title).replace(/\s*\([^()]*#\s*[\d.]+\)\s*$/, ""), author);
      src = saveSource(ensureSource({ kind: "book", title, author, cover: top.cover || null }));
    }
    setPin(src.id, feed.changed, "goodreads");
    return true;
  }

  // A repeatable random sequence for a given day.
  function seeded(str) {
    let a = parseInt(hash("daily:" + str).slice(-8), 16) >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // ---------- search ----------
  function search(query, tags = []) {
    const terms = norm(query).split(" ").filter(Boolean);
    const out = [];
    for (const { src, h } of allHighlights()) {
      if (tags.length && !tags.every(t => h.tags.includes(t))) continue;
      if (terms.length) {
        const hay = norm([h.text, h.note, src.title, src.author, h.tags.join(" ")].join(" \n "));
        if (!terms.every(t => hay.includes(t))) continue;
      }
      out.push({ src, h });
    }
    return out.sort((a, b) => (a.h.created < b.h.created ? 1 : -1));
  }

  // Browsing: filter and sort a list of { src, h } (from search). Pure, so it can be tested.
  //   opts: { source, via, show: "all"|"favourites"|"noted"|"unnoted"|"discarded", sort }
  const SORTS = {
    newest: (a, b) => (a.h.created < b.h.created ? 1 : a.h.created > b.h.created ? -1 : 0),
    oldest: (a, b) => (a.h.created < b.h.created ? -1 : a.h.created > b.h.created ? 1 : 0),
    changed: (a, b) => (a.h.updated < b.h.updated ? 1 : a.h.updated > b.h.updated ? -1 : 0),
    longest: (a, b) => b.h.text.length - a.h.text.length,
    shortest: (a, b) => a.h.text.length - b.h.text.length,
  };
  function readingKey(h) { const r = locRange(h.location); return r ? r[0] : (typeof h.page === "number" ? h.page * 1000 : Infinity); }
  function browse(items, opts = {}, reviewMap = review) {
    const show = opts.show || "all";
    const out = items.filter(({ src, h }) => {
      if (opts.source && src.id !== opts.source) return false;
      if (opts.via && (h.via || "manual") !== opts.via) return false;
      if (show === "favourites" && !h.favourite) return false;
      if (show === "noted" && !(h.note && !isMarkerNote(h.note))) return false;
      if (show === "unnoted" && h.note && !isMarkerNote(h.note)) return false;
      if (show === "discarded" && !(reviewMap[h.id] && reviewMap[h.id].state === "discarded")) return false;
      return true;
    });
    if (opts.sort === "book") {
      const title = s => norm(s.title).replace(/^(the|a|an) /, "");
      return out.sort((a, b) => (a.src.id === b.src.id
        ? (a.src.kind === "thoughts" ? SORTS.newest(a, b) : (readingKey(a.h) - readingKey(b.h)) || SORTS.oldest(a, b))
        : (a.src.kind === "thoughts") - (b.src.kind === "thoughts") || (title(a.src) < title(b.src) ? -1 : title(a.src) > title(b.src) ? 1 : (a.src.id < b.src.id ? -1 : 1))));
    }
    return out.sort(SORTS[opts.sort] || SORTS.newest);
  }

  // ---------- merging (two devices, or this device and the repo) ----------
  // Fixed key order and sorted lists, so equal data always compares equal.
  function canonSource(s) {
    const hl = s.highlights.map(h => ({
      id: h.id, text: h.text, note: h.note || "", tags: h.tags || [], location: h.location ?? null, page: h.page ?? null,
      via: h.via || "manual", favourite: !!h.favourite, ...(h.edited ? { edited: true } : {}), ...(h.noteEdited ? { noteEdited: true } : {}), ...(h.noteOriginal ? { noteOriginal: h.noteOriginal } : {}), ...(h.voice ? { voice: h.voice } : {}), created: h.created, updated: h.updated,
    })).sort((a, b) => (a.id < b.id ? -1 : 1));
    const deleted = Object.fromEntries(Object.entries(s.deleted || {}).sort(([a], [b]) => (a < b ? -1 : 1)));
    return { id: s.id, kind: s.kind, title: s.title, author: s.author || "", ...(s.titleEdited ? { titleEdited: true } : {}), cover: s.cover ?? null, url: s.url ?? null, ...(s.reflection ? { reflection: s.reflection } : {}), added: s.added, updated: s.updated, highlights: hl, deleted };
  }
  function mergeSource(a, b) {
    const newer = a.updated >= b.updated ? a : b, older = newer === a ? b : a;
    const deleted = { ...(older.deleted || {}) };
    for (const [id, ts] of Object.entries(newer.deleted || {})) if (!deleted[id] || ts > deleted[id]) deleted[id] = ts;
    const byId = new Map();
    for (const h of [...a.highlights, ...b.highlights]) { const cur = byId.get(h.id); if (!cur || h.updated > cur.updated) byId.set(h.id, h); }
    const highlights = [...byId.values()].filter(h => !(deleted[h.id] && deleted[h.id] >= h.updated));
    const cover = newer.cover !== null && newer.cover !== undefined ? newer.cover : older.cover ?? null;
    const rf = [a.reflection, b.reflection].filter(Boolean).sort((x, y) => (x.at < y.at ? 1 : -1))[0];   // Claude's summary on the book page: the latest wins
    return canonSource({ ...newer, cover, reflection: rf, added: a.added < b.added ? a.added : b.added, highlights, deleted });
  }
  // Per highlight, the latest change wins. Today's set: the later day wins; on the same day, the set with
  // more of it already reviewed wins (so progress on one device is never thrown away), then the first pick.
  function mergeReview(a, b) {
    const out = { ...a };
    for (const [id, e] of Object.entries(b || {})) if (id !== TODAY && (!out[id] || e.t > out[id].t)) out[id] = e;
    const x = (a || {})[TODAY], y = (b || {})[TODAY];
    if (x || y) {
      const progress = set => set.ids.filter(id => out[id] && out[id].last === set.date).length;
      out[TODAY] = !x ? y : !y ? x : x.date !== y.date ? (x.date > y.date ? x : y)
        : progress(x) !== progress(y) ? (progress(x) > progress(y) ? x : y) : (x.t <= y.t ? x : y);
    }
    return out;
  }
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

  // ---------- GitHub contents API ----------
  const toB64 = s => { const bytes = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(out); };
  const enc = p => p.split("/").map(encodeURIComponent).join("/");
  const gh = (path, opts = {}, raw = false) => (opts.method && opts.method !== "GET" && (head = null), fetch(`https://api.github.com/repos/${STATE_REPO}/contents/${enc(path)}`, {
    cache: "no-store", ...opts,
    headers: { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", Authorization: `Bearer ${token()}`, ...(opts.headers || {}) },
  }));
  const fail = res => { throw new Error(res.status === 401 || res.status === 403 ? "setup" : "http"); };

  // "Has anything changed?" in one tiny request: the repository's latest commit (a quick 304 when it hasn't
  // moved). A folder listed at that same commit can't have changed since, so an unchanged repository costs
  // one request per sync instead of one per folder (sources, voice inbox, saved quotes). Any write from
  // here forgets the commit, so the next listing asks GitHub again.
  const HEAD_KEY = "cp-head-v1", DIRS_KEY = "cp-dirs-v1";
  let head = null;                       // latest commit, as checked at the start of this sync
  let dirMemo = lsGet(DIRS_KEY, {});     // folder -> { head, entries: [[name, sha]] }
  async function checkHead() {
    head = null;
    try {
      const last = lsGet(HEAD_KEY, null);
      const res = await fetch(`https://api.github.com/repos/${STATE_REPO}/commits/HEAD`, {
        cache: "no-store",
        headers: { Accept: "application/vnd.github.sha", Authorization: `Bearer ${token()}`, ...(last ? { "If-None-Match": `"${last}"` } : {}) },
      });
      if (res.status === 304 && last) head = last;
      else if (res.ok) {
        const sha = (await res.text()).trim();
        if (/^[0-9a-f]{40}$/.test(sha)) { head = sha; lsSet(HEAD_KEY, sha); }
      }
    } catch (e) { /* folders are listed as before */ }
    return head;
  }

  // name -> blob sha for the files in a folder (empty if the folder doesn't exist yet).
  async function listDir(path) {
    const memo = dirMemo[path], at = head;
    if (at && memo && memo.head === at) return new Map(memo.entries);
    const map = await listDirFresh(path);
    if (at && head === at) { dirMemo[path] = { head: at, entries: [...map] }; lsSet(DIRS_KEY, dirMemo); }
    return map;
  }
  async function listDirFresh(path) {
    const res = await gh(path);
    if (res.status === 404) {
      // Missing folder, or no access to the repository: probe the repository itself.
      const repo = await fetch(`https://api.github.com/repos/${STATE_REPO}`, { cache: "no-store", headers: { Authorization: `Bearer ${token()}` } });
      if (!repo.ok) throw new Error("setup");
      return new Map();
    }
    if (!res.ok) fail(res);
    const list = await res.json();
    return new Map((Array.isArray(list) ? list : []).filter(e => e.type === "file").map(e => [e.name, e.sha]));
  }
  // Raw media type: works however large the file grows (the JSON form stops at 1 MB).
  async function getRaw(path) {
    const res = await gh(path, {}, true);
    if (!res.ok) fail(res);
    return JSON.parse(await res.text());
  }

  // Plain files in the private repository (the voice-note inbox and voice.json use these).
  async function getText(path) {
    const res = await gh(path, {}, true);
    if (!res.ok) fail(res);
    return res.text();
  }
  async function putFile(path, text, sha, message) {
    const res = await gh(path, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message || "Commonplace sync", content: toB64(text), ...(sha ? { sha } : {}) }) });
    if (res.status === 409 || res.status === 422) return { conflict: true };
    if (!res.ok) fail(res);
    return { sha: (await res.json()).content.sha };
  }
  async function deleteFile(path, sha, message) {
    const res = await gh(path, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: message || "Commonplace sync", sha }) });
    return res.ok || res.status === 404;
  }

  async function pull() {
    const [rootDir, srcDir] = await Promise.all([listDir(ROOT), listDir(`${ROOT}/sources`)]);
    let changed = false;
    const gsha = rootDir.get("goodreads.json");
    if (gsha && gsha !== shas[GOODREADS_PATH]) {
      const feed = await getRaw(GOODREADS_PATH);
      if (feed && Array.isArray(feed.books)) lsSet(K.goodreads, feed);
      shas[GOODREADS_PATH] = gsha;
    }
    const rsha = rootDir.get("review.json");
    if (rsha && rsha !== shas[REVIEW_PATH]) {
      const remote = await getRaw(REVIEW_PATH);
      const merged = mergeReview(review, remote);
      if (!same(merged, remote)) dirty.review = true;
      if (!same(merged, review)) changed = true;
      review = merged; shas[REVIEW_PATH] = rsha;
    }
    const todo = [...srcDir].filter(([name, sha]) => name.endsWith(".json") && sha !== shas[`${ROOT}/sources/${name}`]);
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const [name, sha] = todo[next++];
        const remote = await getRaw(`${ROOT}/sources/${name}`);
        if (!remote || !remote.id || !Array.isArray(remote.highlights)) continue;
        remote.deleted = remote.deleted || {};
        const local = sources[remote.id];
        const merged = local ? mergeSource(local, remote) : canonSource(remote);
        if (local && !same(merged, canonSource(remote))) markDirty(remote.id);
        if (!local || !same(merged, canonSource(local))) changed = true;
        sources[remote.id] = merged; shas[`${ROOT}/sources/${name}`] = sha;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    persist();
    if (changed) emit();
    tidyTitles();
    applyGoodreads();
  }

  async function pushSource(id, dir) {
    const path = `${ROOT}/sources/${id}.json`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const sha = dir.get(`${id}.json`);
      // Someone else (another device) wrote since we last looked: merge, never overwrite.
      if (sha && sha !== shas[path]) {
        const remote = await getRaw(path);
        remote.deleted = remote.deleted || {};
        sources[id] = mergeSource(sources[id], remote); shas[path] = sha; persist(); emit();
      }
      const stamp = sources[id].updated;
      const res = await gh(path, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Commonplace sync", content: toB64(JSON.stringify(canonSource(sources[id]))), ...(sha ? { sha } : {}) }),
      });
      if (res.ok) {
        const body = await res.json();
        shas[path] = body.content.sha; dir.set(`${id}.json`, body.content.sha);
        if (sources[id].updated === stamp) dirty.sources = dirty.sources.filter(x => x !== id);
        persist();
        return;
      }
      if (res.status === 409 || res.status === 422) { const fresh = await listDir(`${ROOT}/sources`); dir.clear(); fresh.forEach((v, k) => dir.set(k, v)); continue; }
      fail(res);
    }
    throw new Error("http");
  }
  async function pushReview() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const sha = (await listDir(ROOT)).get("review.json");
      if (sha && sha !== shas[REVIEW_PATH]) { review = mergeReview(review, await getRaw(REVIEW_PATH)); shas[REVIEW_PATH] = sha; persist(); }
      const snapshot = JSON.stringify(review);
      const res = await gh(REVIEW_PATH, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Commonplace review", content: toB64(snapshot), ...(sha ? { sha } : {}) }),
      });
      if (res.ok) {
        shas[REVIEW_PATH] = (await res.json()).content.sha;
        if (JSON.stringify(review) === snapshot) dirty.review = false;
        persist();
        return;
      }
      if (res.status === 409 || res.status === 422) continue;
      fail(res);
    }
    throw new Error("http");
  }

  let busy = false, again = false, timer = null;
  function scheduleFlush(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => { sync(); }, ms);
  }
  const pendingCount = () => dirty.sources.length + (dirty.review ? 1 : 0);
  // Pull what other devices wrote, then send what's waiting here. Safe to call any time.
  async function sync() {
    clearTimeout(timer);
    if (!token()) return setStatus("setup", "Needs sync set up");
    if (busy) { again = true; return; }
    busy = true;
    try {
      setStatus("syncing", "Syncing…");
      await checkHead();
      await pull();
      if (dirty.sources.length) {
        const dir = await listDir(`${ROOT}/sources`);
        for (const id of [...dirty.sources]) if (sources[id]) await pushSource(id, dir); else dirty.sources = dirty.sources.filter(x => x !== id);
      }
      if (dirty.review) await pushReview();
      persist();
      setStatus("synced", cacheError ? "Synced (this device is full)" : "Synced ✓");
    } catch (e) {
      if (e.message === "setup") setStatus("setup", "Sync needs setup");
      else if (!navigator.onLine || e instanceof TypeError) setStatus("offline", pendingCount() ? "Offline: saved on this device, will sync" : "Offline");
      else setStatus("error", "Sync failed: will retry");
    } finally {
      busy = false;
      if (again) { again = false; scheduleFlush(1500); }
    }
  }

  // ---------- covers ----------
  let lookupFailed = false;   // a request failed (offline, blocked): "no cover found" isn't certain then
  const getJson = async url => { try { const r = await fetch(url); if (!r.ok) { lookupFailed = true; return null; } return await r.json(); } catch (e) { lookupFailed = true; return null; } };
  const olCover = id => `https://covers.openlibrary.org/b/id/${id}-M.jpg`;
  async function olSearch(title, author, limit) {
    const q = new URLSearchParams({ title, limit: String(limit), fields: "cover_i", lang: "en" });
    if (author) q.set("author", author);
    const data = await getJson(`https://openlibrary.org/search.json?${q}`);
    return ((data && data.docs) || []).filter(d => d.cover_i).map(d => olCover(d.cover_i));
  }
  async function googleCover(title, author) {
    const q = `intitle:${title}` + (author ? `+inauthor:${author}` : "");
    const data = await getJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q).replace(/%2B/g, "+")}&maxResults=1`);
    const link = data && data.items && data.items[0] && data.items[0].volumeInfo && data.items[0].volumeInfo.imageLinks;
    return link && link.thumbnail ? link.thumbnail.replace(/^http:/, "https:") : null;
  }
  // One cover URL for a book: Open Library first, Google Books if that has none.
  // "" means none exists; null means we couldn't check (try again later).
  async function findCover(title, author) {
    lookupFailed = false;
    const short = String(title).split(/[:(]/)[0].trim();
    // Several matches, first one that has a cover: the top match often has none.
    const first = (await olSearch(short || title, author, 10))[0] || (short && short !== title ? (await olSearch(title, author, 10))[0] : null);
    const found = first || (await googleCover(short || title, author));
    return found || (lookupFailed ? null : "");
  }
  async function coverCandidates(title, author) {
    const short = String(title).split(/[:(]/)[0].trim();
    const list = await olSearch(short || title, author, 12);
    return [...new Set(list)].slice(0, 6);
  }
  let coverQueueRunning = false;
  // Look up covers once for books that don't have one yet; the URL is saved on the source.
  async function fillCovers() {
    if (coverQueueRunning) return;
    coverQueueRunning = true;
    try {
      // Once per device: look again for books saved as "no cover" by the old, one-result lookup.
      if (ls() && !ls().getItem("cp-cover-retry-v2")) {
        for (const s of allSources()) if (s.kind === "book" && s.cover === "") s.cover = null;
        ls().setItem("cp-cover-retry-v2", "1");
      }
      // One book failing (Google Books often refuses keyless browser requests) must not hold up the rest:
      // skip it, leave it for next time, and carry on. Stop only when offline or nothing is getting through.
      let failures = 0;
      for (const src of allSources().filter(s => s.kind === "book" && (s.cover === null || s.cover === undefined))) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) break;
        const url = await findCover(src.title, src.author);
        if (url === null) { if (++failures >= 5) break; continue; }
        failures = 0;
        if (sources[src.id] && (sources[src.id].cover === null || sources[src.id].cover === undefined)) setCover(src.id, url);
        await new Promise(r => setTimeout(r, 250));   // be gentle with Open Library
      }
    } finally { coverQueueRunning = false; }
  }

  async function init() {
    tidyTitles();
    if (!token()) return setStatus("setup", "Needs sync set up");
    await sync();
  }

  // Send anything waiting when the page is hidden or the network comes back.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.hidden) { if (pendingCount()) sync(); } else if (token()) sync(); });
    window.addEventListener("online", () => sync());
    window.addEventListener("pagehide", () => { if (pendingCount()) sync(); });
  }

  return {
    THOUGHTS_ID, DAILY_MAX, hasToken: () => !!token(), init, sync, onChange, onStatus, getStatus, pendingCount, isDirty: id => dirty.sources.includes(id),
    // sources and highlights
    allSources, getSource, ensureSource, saveSource, attachVoice, detachVoice, isMarkerNote, updateSource, bulkTag, tidyTitles, cleanTitle, cleanAuthor, makeHighlight, addHighlight, updateHighlight, setTidiedNote, deleteHighlight, deleteHighlights, restoreHighlight, restoreHighlights, setCover, setReflection, findHighlight,
    allHighlights, allTags, lastHighlighted, sortedHighlights, hasHighlightData, search, browse,
    // review
    getReview, reviewAction, undoReview, restoreToReview, dailyQueue, reviewedToday, pickDaily, nextReview,
    // front page
    nowReading, pinnedSourceId, pinNowReading, unpinNowReading, seeded, applyGoodreads, goodreadsShelf, findBook,
    // covers
    findCover, coverCandidates, fillCovers,
    // pure helpers (also used by the Kindle importer and tests)
    repo: { root: ROOT, listDir, getText, putFile, deleteFile },
    sourceIdFor, highlightId, norm, normTag, locRange, mergeSource, mergeReview, canonSource, todayStr, addDays,
    _reset(state) { sources = state.sources || {}; review = state.review || {}; shas = {}; dirty = { sources: [], review: false }; },
  };
});

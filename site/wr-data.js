// Writing data layer: Aaron's fiction (story ideas, stories with their drafts, story notes, editor's notes from
// Claude) and a log of words written per day, for the end-of-March writing review.
//
// Like the Commonplace Book, nothing here goes to the public repository or GitHub Pages. It lives in this device's
// localStorage (opens instantly, works offline) and is copied to writing/ in the private repository
// custerdomecreative/my-youtube-state with the same device-only token that sync.js and Commonplace use.
//
//   writing/ideas.json             story ideas, merged per idea by time
//   writing/log.json               words written per day and story, merged per day
//   writing/stories/<id>.json      one file per story: title, draft, saved versions, notes, editor's notes
//
// Every record carries `t`, the time it last changed, so when two devices disagree the later change wins. A draft
// changed on two devices before either synced keeps the losing text as a saved version, so no writing is lost.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.WR = api;
})(this, function () {
  "use strict";

  const STATE_REPO = "custerdomecreative/my-youtube-state";
  const ROOT = "writing", IDEAS = `${ROOT}/ideas.json`, LOG = `${ROOT}/log.json`, SDIR = `${ROOT}/stories`;
  const TOKEN_KEY = "gh-token-v1";
  const K = { ideas: "wr-ideas-v1", stories: "wr-stories-v1", log: "wr-log-v1", shas: "wr-shas-v1", dirty: "wr-dirty-v1" };
  const REVIEW_DATE = "2027-03-31";        // the end-of-March writing review
  const MAX_VERSIONS = 40;                 // saved versions kept per story (his own saves are never pruned first)
  const NOTE_KINDS = [["character", "Characters"], ["place", "Places"], ["world", "World"], ["idea", "Ideas"], ["other", "Other"]];
  const STATUSES = [["idea", "Idea"], ["drafting", "Drafting"], ["revising", "Revising"], ["resting", "Resting"], ["done", "Finished"]];

  // ---------- small helpers ----------
  const pad = n => String(n).padStart(2, "0");
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dateOf = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = dateOf(s); d.setDate(d.getDate() + n); return ymd(d); };
  const mondayOf = s => { const d = dateOf(s); return addDays(s, -((d.getDay() + 6) % 7)); };
  const daysBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 86400000);
  // Compared with keys in order, so the same records merged in a different order still count as the same.
  const stable = v => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v);
  const same = (x, y) => JSON.stringify(stable(x)) === JSON.stringify(stable(y));
  function hash(str) {   // cyrb53, as in cp-data.js
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  }
  const newId = prefix => prefix + hash(Date.now() + ":" + Math.random()).slice(0, 10);
  // Words as a reader counts them: runs of letters or digits, with apostrophes and hyphens inside a word.
  const words = text => (String(text || "").match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []).length;
  const later = (a, b) => (!a ? b : !b ? a : (b.t || 0) > (a.t || 0) ? b : (a.t || 0) > (b.t || 0) ? a : JSON.stringify(b) > JSON.stringify(a) ? b : a);

  // ---------- merging (pure, tested in tests/wr-data.test.js) ----------
  // id -> record maps: the later change to each record wins (a deletion is a record with deleted: true).
  function mergeRecords(a = {}, b = {}) {
    const out = {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) out[id] = later(a[id], b[id]);
    return out;
  }
  const META = ["title", "logline", "status", "created", "deleted", "t"];
  function blankStory(id) { return { id, title: "", logline: "", status: "idea", created: null, deleted: false, t: 0, draft: { text: "", t: 0 }, versions: {}, notes: {}, feedback: {} }; }
  function canonStory(s) {
    const b = blankStory(s.id), out = { ...b, ...s };
    out.draft = { ...b.draft, ...(s.draft || {}) };
    for (const k of ["versions", "notes", "feedback"]) out[k] = { ...(s[k] || {}) };
    return out;
  }
  // `keepLoser`: this device changed the draft since it last synced, so if the other side changed it too, the
  // older of the two drafts is kept as a version rather than lost.
  function mergeStory(a, b, keepLoser = false) {
    if (!a) return canonStory(b);
    if (!b) return canonStory(a);
    a = canonStory(a); b = canonStory(b);
    const meta = later(pick(a, META), pick(b, META));
    const out = { id: a.id, ...meta };
    const win = later(a.draft, b.draft), lose = win === a.draft ? b.draft : a.draft;
    out.draft = { ...win };
    out.versions = { ...a.versions, ...b.versions };
    if (keepLoser && lose.text && lose.text !== win.text && !Object.values(out.versions).some(v => v.text === lose.text)) {
      const id = "v_" + hash("conflict:" + lose.t + ":" + lose.text).slice(0, 10);
      out.versions[id] = { id, at: new Date(lose.t || Date.now()).toISOString(), words: words(lose.text), text: lose.text, label: "Kept from another device", auto: true };
    }
    out.notes = mergeRecords(a.notes, b.notes);
    out.feedback = { ...a.feedback, ...b.feedback };
    return out;
  }
  function pick(o, keys) { const r = {}; for (const k of keys) r[k] = o[k]; return r; }

  // log: { "2026-12-16": { storyId: { start, end, edits, t0, t } } }. start is the word count before the day's
  // first edit, end the count after the latest one.
  function mergeLog(a = {}, b = {}) {
    const out = {};
    for (const day of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[day] || {}, y = b[day] || {}, d = {};
      for (const sid of new Set([...Object.keys(x), ...Object.keys(y)])) {
        const p = x[sid], q = y[sid];
        if (!p || !q) { d[sid] = { ...(p || q) }; continue; }
        const first = (q.t0 || 0) < (p.t0 || 0) ? q : p, last = (q.t || 0) > (p.t || 0) ? q : p;
        d[sid] = { start: first.start, end: last.end, edits: Math.max(p.edits || 0, q.edits || 0), t0: first.t0, t: last.t };
      }
      out[day] = d;
    }
    return out;
  }
  // Record an edit to a story's draft (before -> after words) on `day`. Returns a new log.
  function logEdit(log, day, sid, before, after, now = Date.now()) {
    const d = { ...(log[day] || {}) };
    const e = d[sid] ? { ...d[sid] } : { start: before, edits: 0, t0: now };
    e.end = after; e.edits = (e.edits || 0) + 1; e.t = now;
    d[sid] = e;
    return { ...log, [day]: d };
  }
  // Net words added that day (a day spent cutting counts as zero, not negative), and whether he wrote at all.
  function dayTotals(log, day, live = null) {
    let added = 0, wrote = false;
    for (const [sid, e] of Object.entries(log[day] || {})) {
      if (live && !live(sid)) continue;
      added += Math.max(0, (e.end || 0) - (e.start || 0));
      if (e.edits) wrote = true;
    }
    return { words: added, wrote };
  }
  // Week by week, Monday first, from `from` to the week of the review.
  function weekly(log, today, { from = null, until = REVIEW_DATE, live = null } = {}) {
    const days = Object.keys(log).sort();
    const start = mondayOf(from || days[0] || today);
    const out = [];
    for (let w = start; w <= until; w = addDays(w, 7)) {
      let wordsW = 0, daysW = 0;
      for (let i = 0; i < 7; i++) { const t = dayTotals(log, addDays(w, i), live); wordsW += t.words; if (t.wrote) daysW++; }
      out.push({ week: w, words: wordsW, days: daysW, current: w === mondayOf(today), future: w > today });
    }
    return out;
  }
  // Days in a row up to today (or up to yesterday, if today hasn't started yet).
  function streak(log, today, live = null) {
    let d = dayTotals(log, today, live).wrote ? today : addDays(today, -1), n = 0;
    while (dayTotals(log, d, live).wrote) { n++; d = addDays(d, -1); }
    return n;
  }
  function progress(log, today, live = null) {
    const weeks = weekly(log, today, { live });
    const done = weeks.filter(w => !w.future);
    const total = done.reduce((s, w) => s + w.words, 0), days = done.reduce((s, w) => s + w.days, 0);
    const thisWeek = weeks.find(w => w.current) || { words: 0, days: 0 };
    return { weeks, total, days, thisWeek, streak: streak(log, today, live), daysLeft: Math.max(0, daysBetween(today, REVIEW_DATE)), reviewDate: REVIEW_DATE };
  }

  // ---------- Claude as editor ----------
  const FOCUS = [
    ["overall", "The whole draft", "the draft as a whole: what it's trying to be and whether it gets there"],
    ["opening", "The opening", "the opening: whether it hooks, orients the reader and starts in the right place"],
    ["structure", "Pacing and structure", "pacing and structure: scene order, where it drags or rushes, what's missing or surplus"],
    ["character", "Character", "character: wants, choices, consistency and whether the people feel alive"],
    ["dialogue", "Dialogue", "dialogue: whether each voice is distinct, what's said versus meant, exposition in speech"],
    ["prose", "Clarity of the prose", "clarity at sentence level: confusing, flat or overwritten passages (point to them; never rewrite them)"],
    ["cut", "What to cut", "what could be cut or compressed without losing anything the story needs"],
  ];
  const EDITOR_SYSTEM = `You are a fiction editor working with Aaron on a story he is writing. Your job is to help him see his own draft clearly and make his own decisions. You never write his story for him.

Hard rules:
- Never write prose, dialogue, scenes, openings, endings or sample sentences for his story, not even "for example", "something like" or "you could try: ...". Never rewrite, polish or "tighten" his sentences, and never offer alternative wording.
- To point at a passage, quote at most a few of his own words, then say what isn't working and why. The fix is his to find.
- Don't decide plot, character or world developments for him. Ask questions that open possibilities, and you may name craft techniques in general terms (for example, starting a scene later, or letting a gesture carry what a line of dialogue states), but the choices and the words stay his.
- If he asks you to write or rewrite something, say in one line that you'll stay his editor, then give him notes instead.

How to give notes:
- Read the draft in light of his story notes and your earlier notes, if any. If he has acted on an earlier note, say so briefly.
- Use three short headings: "What's working" (one or two specifics, no flattery), "Notes" (the three to five that matter most, most important first, each tied to a specific place in the draft) and "Questions" (two or three for him to think about before the next draft).
- Be direct and specific, like a good editor who respects the writer. No preamble, no sign-off, no scores. Under 450 words. Irish/British spelling.
- If the draft is very short or only notes, say what you can see so far and ask the questions that would help him get going.`;
  const cut = (s, n) => (s.length > n ? s.slice(0, n) + " […]" : s);
  function editorPrompt(story, { focus = "overall", ask = "", selection = "" } = {}) {
    const f = FOCUS.find(x => x[0] === focus) || FOCUS[0];
    const lines = [`Story: ${story.title || "Untitled"}`];
    if (story.logline) lines.push(`What it's about (his words): ${story.logline}`);
    lines.push(`Stage: ${(STATUSES.find(s => s[0] === story.status) || STATUSES[0])[1]}. Draft length: ${words(story.draft.text)} words.`);
    const notes = Object.values(story.notes || {}).filter(n => !n.deleted && (n.name || n.text));
    if (notes.length) {
      lines.push("", "His story notes:");
      for (const [k, label] of NOTE_KINDS) for (const n of notes.filter(n => (n.kind || "other") === k)) lines.push(`- ${label.replace(/s$/, "")}: ${n.name ? n.name + ": " : ""}${cut(String(n.text || ""), 600)}`);
    }
    const prev = Object.values(story.feedback || {}).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    if (prev) lines.push("", `Your previous notes (${String(prev.at).slice(0, 10)}, on a draft of ${prev.words} words):`, cut(prev.text, 2500));
    lines.push("", `Focus this time on ${f[2]}.`);
    if (ask.trim()) lines.push(`His question for you: ${ask.trim()}`);
    if (selection.trim()) lines.push("", "He has picked out this part of the draft to look at closely (the whole draft follows for context):", `<passage>\n${selection.trim()}\n</passage>`);
    lines.push("", "<draft>", story.draft.text.trim() || "(empty so far)", "</draft>");
    return lines.join("\n");
  }
  function replyText(data) {
    const text = (data && data.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
    if (!text) throw new Error("Claude's reply was empty. Try again.");
    return text;
  }

  const pure = { words, mergeRecords, mergeStory, mergeLog, logEdit, dayTotals, weekly, streak, progress, editorPrompt, replyText, canonStory,
    EDITOR_SYSTEM, FOCUS, NOTE_KINDS, STATUSES, REVIEW_DATE, ymd, addDays, mondayOf, daysBetween, hash };
  if (typeof localStorage === "undefined" && typeof window === "undefined") return pure;

  // ---------- state ----------
  const lsGet = (k, fallback) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } };
  let full = false;
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); full = false; } catch (e) { full = true; } };
  const token = () => { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } };
  let ideas = lsGet(K.ideas, {}), stories = lsGet(K.stories, {}), log = lsGet(K.log, {}), shas = lsGet(K.shas, {});
  let dirty = lsGet(K.dirty, { ideas: false, log: false, stories: [] });
  const persist = () => { lsSet(K.ideas, ideas); lsSet(K.stories, stories); lsSet(K.log, log); lsSet(K.shas, shas); lsSet(K.dirty, dirty); };
  const listeners = new Set(), statusListeners = new Set();
  const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const emit = () => listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  let status = { state: token() ? "idle" : "setup", text: token() ? "" : "Needs sync set up" };
  const onStatus = fn => { statusListeners.add(fn); return () => statusListeners.delete(fn); };
  function setStatus(state, text) { status = { state, text }; statusListeners.forEach(fn => { try { fn(status); } catch (e) {} }); }
  const today = () => ymd(new Date());
  const markStory = id => { if (!dirty.stories.includes(id)) dirty.stories.push(id); };
  const changed = (what, id) => { if (what === "story") markStory(id); else dirty[what] = true; persist(); emit(); scheduleFlush(15000); };

  // ---------- ideas ----------
  const allIdeas = () => Object.values(ideas).filter(i => !i.deleted).sort((a, b) => (a.created < b.created ? 1 : -1));
  // { text, from: { sid, hid, quote, title, author } | null, via: "typed" | "reading" | "share", created }
  // Returns { idea, added }. The same passage, or the same shared text, is only kept once.
  function addIdea({ text = "", from = null, via = "typed", created = null }) {
    const id = from && from.hid ? "i_" + hash("hl:" + from.hid).slice(0, 10) : via === "share" ? "i_" + hash("share:" + text.trim()).slice(0, 10) : newId("i_");
    if (ideas[id] && !ideas[id].deleted) return { idea: ideas[id], added: false };
    const idea = { id, text: String(text).trim(), from, via, created: created || new Date().toISOString(), story: null, deleted: false, t: Date.now() };
    ideas[id] = idea; changed("ideas");
    return { idea, added: true };
  }
  function updateIdea(id, patch) { if (!ideas[id]) return; ideas[id] = { ...ideas[id], ...patch, t: Date.now() }; changed("ideas"); }
  function deleteIdea(id) { const before = ideas[id]; if (!before) return null; updateIdea(id, { deleted: true }); return before; }
  function restoreIdea(prev) { ideas[prev.id] = { ...prev, deleted: false, t: Date.now() }; changed("ideas"); }

  // ---------- stories ----------
  const allStories = () => Object.values(stories).filter(s => !s.deleted).sort((a, b) => Math.max(b.t, b.draft.t) - Math.max(a.t, a.draft.t));
  const getStory = id => (stories[id] && !stories[id].deleted ? stories[id] : null);
  function newStory({ title = "", logline = "", fromIdea = null } = {}) {
    const id = newId("s_");
    const s = { ...blankStory(id), title: title.trim() || "Untitled story", logline: logline.trim(), created: new Date().toISOString(), t: Date.now() };
    if (fromIdea) {
      const idea = ideas[fromIdea];
      if (idea) {
        const nid = newId("n_");
        s.notes[nid] = { id: nid, kind: "idea", name: "Where it started", text: [idea.text, idea.from && idea.from.quote ? `“${idea.from.quote}” (${idea.from.title})` : ""].filter(Boolean).join("\n\n"), t: Date.now() };
        ideas[fromIdea] = { ...idea, story: id, t: Date.now() }; dirty.ideas = true;
      }
    }
    stories[id] = s; changed("story", id);
    return s;
  }
  function updateStory(id, patch) {
    const s = stories[id]; if (!s) return;
    stories[id] = { ...s, ...pick({ ...s, ...patch }, ["title", "logline", "status", "deleted"]), t: Date.now() };
    changed("story", id);
  }
  function deleteStory(id) { updateStory(id, { deleted: true }); }
  function restoreStory(id) { updateStory(id, { deleted: false }); }
  // Called as he types (debounced by the page). Logs the day's words and keeps yesterday's text as a version
  // the first time he writes on a new day.
  function setDraft(id, text) {
    const s = stories[id]; if (!s || s.draft.text === text) return;
    const day = today(), before = words(s.draft.text), after = words(text);
    const lastDay = s.draft.t ? ymd(new Date(s.draft.t)) : null;
    if (lastDay && lastDay !== day && s.draft.text.trim()) addVersion(s, s.draft.text, `End of ${lastDay}`, true, s.draft.t);
    s.draft = { text, t: Date.now() };
    if (s.status === "idea" && after > 0) { s.status = "drafting"; s.t = Date.now(); }
    log = logEdit(log, day, id, before, after); dirty.log = true;
    changed("story", id);
  }
  function addVersion(s, text, label, auto = false, at = Date.now()) {
    if (Object.values(s.versions).some(v => v.text === text)) return null;
    const id = newId("v_");
    s.versions[id] = { id, at: new Date(at).toISOString(), words: words(text), text, label, auto };
    // Too many: the oldest automatic ones go first, then the oldest of any kind.
    const list = Object.values(s.versions).sort((a, b) => (a.auto === b.auto ? (a.at < b.at ? -1 : 1) : a.auto ? -1 : 1));
    while (list.length > MAX_VERSIONS) delete s.versions[list.shift().id];
    return s.versions[id];
  }
  function saveVersion(id, label) { const s = stories[id]; if (!s || !s.draft.text.trim()) return null; const v = addVersion(s, s.draft.text, label || "Saved by you"); if (v) changed("story", id); return v; }
  function restoreVersion(id, vid) {
    const s = stories[id], v = s && s.versions[vid]; if (!v) return;
    addVersion(s, s.draft.text, "Before restoring an earlier version", true);
    setDraft(id, v.text);
  }
  function deleteVersion(id, vid) { const s = stories[id]; if (!s || !s.versions[vid]) return; delete s.versions[vid]; changed("story", id); }
  function saveNote(id, note) {
    const s = stories[id]; if (!s) return;
    const nid = note.id || newId("n_");
    s.notes[nid] = { id: nid, kind: note.kind || "other", name: String(note.name || "").trim(), text: String(note.text || "").trim(), deleted: !!note.deleted, t: Date.now() };
    changed("story", id);
    return s.notes[nid];
  }
  const liveNotes = s => Object.values(s.notes).filter(n => !n.deleted);
  function addFeedback(id, fb) {
    const s = stories[id]; if (!s) return;
    const fid = newId("f_");
    s.feedback[fid] = { id: fid, at: new Date().toISOString(), ...fb };
    changed("story", id);
  }
  function deleteFeedback(id, fid) { const s = stories[id]; if (!s) return; delete s.feedback[fid]; changed("story", id); }

  // ---------- Claude ----------
  const MODEL = "claude-sonnet-5-5";   // a careful read of a whole draft: the sharper model, a few cents a time
  const KEY = "cp-anthropic-key-v1";   // the same key as the Commonplace Book, kept on this device only
  const hasKey = () => { try { return !!localStorage.getItem(KEY); } catch (e) { return false; } };
  async function editorNotes(id, opts) {
    const s = stories[id];
    if (!s) throw new Error("That story is gone.");
    if (!window.CPSuggest || !hasKey()) throw new Error("No Anthropic key on this device.");
    if (!s.draft.text.trim()) throw new Error("Write something first: the editor reads the draft.");
    const A = CPSuggest.api;
    const data = await A.request(A.key(), { model: MODEL, max_tokens: 1400, system: EDITOR_SYSTEM, messages: [{ role: "user", content: editorPrompt(s, opts) }] });
    const text = replyText(data);
    addVersion(s, s.draft.text, "Sent to the editor", true);
    addFeedback(id, { focus: opts.focus || "overall", ask: (opts.ask || "").trim(), selection: (opts.selection || "").trim().slice(0, 400), words: words(s.draft.text), text, model: MODEL });
    return text;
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
    if (res.status === 404) {
      const repo = await fetch(`https://api.github.com/repos/${STATE_REPO}`, { cache: "no-store", headers: { Authorization: `Bearer ${token()}` } });
      if (!repo.ok) throw new Error("setup");
      return new Map();
    }
    if (!res.ok) fail(res);
    const list = await res.json();
    return new Map((Array.isArray(list) ? list : []).filter(e => e.type === "file").map(e => [e.name, e.sha]));
  }
  async function getJson(path) { const res = await gh(path, {}, true); if (!res.ok) fail(res); return JSON.parse(await res.text()); }
  async function put(path, obj, sha, message) {
    const res = await gh(path, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, content: toB64(JSON.stringify(obj)), ...(sha ? { sha } : {}) }) });
    if (res.status === 409 || res.status === 422) return null;
    if (!res.ok) fail(res);
    return (await res.json()).content.sha;
  }

  // One file: take in what another device wrote (merge), then send ours if it's waiting.
  const FILES = {
    ideas: { path: IDEAS, get: () => ideas, set: v => { ideas = v; }, merge: mergeRecords, msg: "Story ideas" },
    log: { path: LOG, get: () => log, set: v => { log = v; }, merge: mergeLog, msg: "Writing log" },
  };
  async function syncFile(name, dirSha) {
    const f = FILES[name];
    if (dirSha && dirSha !== shas[f.path]) {
      const remote = await getJson(f.path), merged = f.merge(f.get(), remote);
      if (!same(merged, f.get())) { f.set(merged); emit(); }
      if (!same(merged, f.merge({}, remote))) dirty[name] = true;   // ours has something theirs hasn't: send it back
      shas[f.path] = dirSha; persist();
    }
    if (!dirty[name]) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const snapshot = JSON.stringify(f.get());
      const sha = await put(f.path, f.get(), shas[f.path], f.msg);
      if (sha) { shas[f.path] = sha; if (JSON.stringify(f.get()) === snapshot) dirty[name] = false; persist(); return; }
      const now = (await listDir(ROOT)).get(f.path.split("/").pop());   // written elsewhere meanwhile: merge and retry
      if (now) { f.set(f.merge(f.get(), await getJson(f.path))); shas[f.path] = now; persist(); emit(); } else delete shas[f.path];
    }
    throw new Error("http");
  }
  async function syncStory(id, dirSha) {
    const path = `${SDIR}/${id}.json`;
    if (dirSha && dirSha !== shas[path]) {
      const remote = await getJson(path), local = stories[id];
      const merged = mergeStory(local, remote, dirty.stories.includes(id));
      if (!same(merged, canonStory(remote))) markStory(id);
      if (!local || !same(merged, canonStory(local))) { stories[id] = merged; emit(); }
      shas[path] = dirSha; persist();
    }
    if (!dirty.stories.includes(id)) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const stamp = JSON.stringify(stories[id]);
      const sha = await put(path, stories[id], shas[path], "Writing");
      if (sha) { shas[path] = sha; if (JSON.stringify(stories[id]) === stamp) dirty.stories = dirty.stories.filter(x => x !== id); persist(); return; }
      const now = (await listDir(SDIR)).get(`${id}.json`);
      if (now) { stories[id] = mergeStory(stories[id], await getJson(path), true); shas[path] = now; persist(); emit(); } else delete shas[path];
    }
    throw new Error("http");
  }

  let busy = false, again = false, timer = null;
  function scheduleFlush(ms) { clearTimeout(timer); timer = setTimeout(() => sync(), ms); }
  const pendingCount = () => dirty.stories.length + (dirty.ideas ? 1 : 0) + (dirty.log ? 1 : 0);
  async function sync() {
    clearTimeout(timer);
    if (!token()) return setStatus("setup", "Needs sync set up");
    if (busy) { again = true; return; }
    busy = true;
    try {
      setStatus("syncing", "Syncing…");
      const [rootDir, storyDir] = await Promise.all([listDir(ROOT), listDir(SDIR)]);
      await syncFile("ideas", rootDir.get("ideas.json"));
      await syncFile("log", rootDir.get("log.json"));
      const ids = new Set([...dirty.stories, ...[...storyDir.keys()].filter(n => n.endsWith(".json")).map(n => n.slice(0, -5))]);
      for (const id of ids) await syncStory(id, storyDir.get(`${id}.json`));
      persist();
      setStatus("synced", full ? "Synced (this device is full)" : "Synced ✓");
    } catch (e) {
      if (e.message === "setup") setStatus("setup", "Sync needs setup");
      else if (!navigator.onLine || e instanceof TypeError) setStatus("offline", pendingCount() ? "Offline: saved on this device, will sync" : "Offline");
      else setStatus("error", "Sync failed: will retry");
    } finally {
      busy = false;
      if (again) { again = false; scheduleFlush(1500); }
    }
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => { if (document.hidden) { if (pendingCount()) sync(); } else if (token()) sync(); });
    window.addEventListener("online", () => sync());
    window.addEventListener("pagehide", () => { if (pendingCount()) sync(); });
  }

  return { ...pure, sync, onChange, onStatus, getStatus: () => status, pendingCount, isDirty: () => pendingCount() > 0, hasToken: () => !!token(),
    allIdeas, addIdea, updateIdea, deleteIdea, restoreIdea, getIdea: id => ideas[id],
    allStories, getStory, newStory, updateStory, deleteStory, restoreStory, setDraft, saveVersion, restoreVersion, deleteVersion, saveNote, liveNotes, deleteFeedback,
    hasKey, editorNotes, MODEL, myProgress: () => progress(log, today(), sid => !!getStory(sid)), today,
    _reset(st = {}) { ideas = st.ideas || {}; stories = st.stories || {}; log = st.log || {}; shas = {}; dirty = { ideas: false, log: false, stories: [] }; } };
});

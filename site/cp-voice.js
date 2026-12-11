// Commonplace: voice notes spoken while reading on the Kindle.
//
// An iPhone or Apple Watch Shortcut dictates a thought and saves the words as a small text file in the
// private repository (commonplace/inbox/<time>.txt) straight through the GitHub API: no page opens.
// This file picks those up, has Claude tidy each one into a short note in Aaron's voice (the words as
// spoken are kept), and matches it to the Kindle highlight it's about once the highlights are imported.
//
// Matching never guesses silently. A note is attached on its own only when the evidence is plain:
//   - it starts by quoting the passage ("'the general who wins'... I think..."),
//   - the highlight's own Kindle time (My Clippings.txt has one) is a minute or two before the note,
//   - "v" notes typed on the Kindle line up one for one with the voice notes left, in reading order, or
//   - Claude is sure, and the timing and book agree.
// Anything else waits in the Inbox with the two or three likeliest passages to tap.
// Every automatic match is listed under "Matched" with a "Wrong passage" button.
//
//   commonplace/inbox/*.txt     written by the Shortcut, removed here once copied into voice.json
//   commonplace/voice.json      { notes: { id: note } }, merged per note by time (t)
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CPVoice = api;
})(this, function () {
  "use strict";

  // ---------- pure helpers (tested in tests/cp-voice.test.js) ----------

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

  const words = t => String(t || "").toLowerCase().replace(/[‘’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  // How many words, in a row, the start of what was said shares with the passage (0 if fewer than 4).
  // Dictation mangles the odd word, so this looks for the longest run of shared 3-word sequences.
  function quoteRun(spoken, passage) {
    const said = words(spoken).slice(0, 40), text = words(passage);
    if (said.length < 4 || text.length < 4) return 0;
    const grams = new Set();
    for (let i = 0; i + 2 < text.length; i++) grams.add(text[i] + " " + text[i + 1] + " " + text[i + 2]);
    let best = 0, run = 0;
    for (let i = 0; i + 2 < said.length; i++) {
      if (grams.has(said[i] + " " + said[i + 1] + " " + said[i + 2])) { run++; best = Math.max(best, run); }
      else run = 0;
    }
    return best ? best + 2 : 0;
  }

  const minutes = (a, b) => (new Date(a) - new Date(b)) / 60000;
  const pos = h => { const v = locStart(h); return Number.isFinite(v) ? v : -1; };
  const locStart = h => { const m = String(h.location || "").match(/\d+/); return m ? +m[0] : (typeof h.page === "number" ? h.page * 1000 : Infinity); };

  // Every highlight scored for one note, best first. `items` is [{ src, h }]; `isMarker` spots "v" notes.
  function scoreCandidates(note, items, isMarker) {
    const out = [];
    // Where he's got to in the book: notes are about what he just read, so the furthest-along passages of the
    // book he's reading rank a little higher. This matters most for a book imported for the first time, where
    // every passage arrives at once and timing can't tell them apart.
    const along = new Map();
    items.filter(x => note.bookId && x.src.id === note.bookId).map(x => x.h).sort((a, b) => pos(b) - pos(a))
      .slice(0, 40).forEach((h, i) => along.set(h.id, 2 * (1 - i / 40)));
    for (const { src, h } of items) {
      if (src.kind === "thoughts") continue;
      if (h.voice && h.voice.id !== note.id) continue;   // already has its own voice note
      if (note.rejected && note.rejected.includes(h.id)) continue;   // he said it wasn't this one
      let score = 0;
      const why = [];
      const q = quoteRun(note.raw, h.text);
      if (q >= 4) { score += 50 + q; why.push("you quoted it"); }
      if (isMarker(h.note)) { score += 6; why.push("marked “v”"); }
      if (note.bookId && src.id === note.bookId) { score += 5 + (along.get(h.id) || 0); why.push("now reading"); }
      const d = h.created && note.at ? minutes(note.at, h.created) : null;   // minutes from highlight to note
      let near = false;
      if (d != null) {
        if (d >= 0 && d <= 15) { score += 4 + 8 * (1 - d / 15); near = true; why.push(d < 1.5 ? "highlighted just before" : `highlighted ${Math.round(d)} min before`); }
        else if (d < 0 && d > -60 * 24 * 21) score += 3;      // imported after the note: the usual case with the app's export
        else if (d > 15 && d <= 180) score += 1;
        else score -= 3;
      }
      out.push({ sid: src.id, hid: h.id, score, quote: q, near, mins: near ? d : null, marker: isMarker(h.note), sameBook: !!(note.bookId && src.id === note.bookId), why });
    }
    return out.sort((a, b) => b.score - a.score || (a.hid < b.hid ? -1 : 1));
  }

  // "v" marks typed on the Kindle, matched in reading order to the voice notes in time order, per book.
  // Used only when the counts agree exactly, so nothing is ever paired off by position alone.
  function alignMarkers(notes, items, isMarker) {
    const pairs = [];
    const byBook = new Map();
    for (const n of notes) if (n.bookId) { if (!byBook.has(n.bookId)) byBook.set(n.bookId, []); byBook.get(n.bookId).push(n); }
    for (const [bookId, list] of byBook) {
      const earliest = list.reduce((m, n) => (n.at < m ? n.at : m), list[0].at);
      const marks = items.filter(({ src, h }) => src.id === bookId && !h.voice && isMarker(h.note) && (!h.created || minutes(h.created, earliest) > -60))
        .map(x => x.h).sort((a, b) => locStart(a) - locStart(b) || (a.created < b.created ? -1 : 1));
      if (!marks.length || marks.length !== list.length) continue;
      const ordered = list.slice().sort((a, b) => (a.at < b.at ? -1 : 1));
      if (ordered.some((n, i) => n.rejected && n.rejected.includes(marks[i].id))) continue;
      ordered.forEach((n, i) => pairs.push({ note: n, sid: bookId, hid: marks[i].id }));
    }
    return pairs;
  }

  // Whether the local evidence alone is enough to attach: { sid, hid, how } or null.
  function sureLocal(scored) {
    const [a, b] = scored;
    if (!a) return null;
    if (a.quote >= 5 && (!b || b.quote <= a.quote - 2)) return { sid: a.sid, hid: a.hid, how: "You quoted the passage" };
    // The highlight made within 5 minutes before speaking, with no other one within 2 minutes of it.
    const near = scored.filter(c => c.near).sort((x, y) => x.mins - y.mins);
    if (near.length && near[0].mins <= 5 && (!near[1] || near[1].mins - near[0].mins >= 2) && !scored.some(c => c.quote >= 4))
      return { sid: near[0].sid, hid: near[0].hid, how: "Highlighted just before you spoke" };
    return null;
  }

  // ---------- browser part ----------
  if (typeof window === "undefined") return { parseInboxName, quoteRun, scoreCandidates, alignMarkers, sureLocal };

  const PATH = "commonplace/voice.json", INBOX = "commonplace/inbox";
  const K = { notes: "cp-voice-v1", sha: "cp-voice-sha-v1", dirty: "cp-voice-dirty-v1" };
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  let notes = lsGet(K.notes, {}), sha = lsGet(K.sha, null), dirty = lsGet(K.dirty, false);
  const listeners = new Set();
  const emit = () => listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  const persist = () => { lsSet(K.notes, notes); lsSet(K.sha, sha); lsSet(K.dirty, dirty); };
  const touch = n => { n.t = Date.now(); notes[n.id] = n; dirty = true; };
  const merge = (a, b) => { const out = { ...a }; for (const [id, n] of Object.entries(b || {})) if (!out[id] || n.t > out[id].t) out[id] = n; return out; };
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

  const list = status => Object.values(notes).filter(n => !status || n.status === status).sort((a, b) => (a.at < b.at ? 1 : -1));
  const openCount = () => list().filter(n => n.status === "open" || n.status === "new").length;

  // ---------- Claude: tidy, and match by meaning ----------
  const SYSTEM = `Aaron reads on a Kindle and speaks quick thoughts about passages into his phone. You get his dictated notes (raw speech-to-text: rambling, false starts, filler, the odd misheard word) and passages he highlighted in the book around then.

For each note:
1. text: rewrite it as a short, clear note in his own voice, first person, the way he'd write it in the margin. Keep every idea and opinion he gave, and his wording where it works; cut filler ("um", "so yeah", "I guess"), repetition and false starts; fix misheard words from context (names from the book especially). Don't add ideas, don't explain the passage, don't soften or formalise. If he opens by reading out part of the passage, leave that quote out of the note. Usually one to three sentences; longer only if he made several distinct points.
2. matches: the passages this note is most likely about, best first, at most 3, each with confidence:
   - "high": the note plainly responds to this passage (quotes it, names what's in it, or argues with exactly its point) and no other passage fits nearly as well.
   - "medium": a good fit, but another passage could also be it.
   - "low": a guess.
   An empty list is right if no passage fits.
Call record_notes once with every note's index. If you can't use the tool, reply with only the JSON {"notes": [{"i": 0, "text": "...", "matches": [{"p": 0, "confidence": "high"}]}]} and nothing else.`;

  async function askClaude(group, cands) {
    const A = window.CPSuggest && CPSuggest.api;
    const key = A && A.key();
    if (!key) return null;
    const body = {
      model: A.model(), max_tokens: 4096, system: SYSTEM,
      tools: [{ name: "record_notes", description: "Record each note's tidied text and its likely passages.", input_schema: { type: "object", required: ["notes"], properties: { notes: { type: "array", items: {
        type: "object", required: ["i", "text", "matches"], properties: { i: { type: "integer" }, text: { type: "string" },
          matches: { type: "array", maxItems: 3, items: { type: "object", required: ["p", "confidence"], properties: { p: { type: "integer" }, confidence: { type: "string", enum: ["high", "medium", "low"] } } } } } } } } } }],
      messages: [{ role: "user", content:
        "Passages (JSON):\n" + JSON.stringify(cands.map((c, p) => ({ p, book: c.src.title, text: c.h.text.slice(0, 600), ...(c.h.note && !CP.isMarkerNote(c.h.note) ? { his_typed_note: c.h.note.slice(0, 200) } : {}) }))) +
        "\n\nNotes (JSON):\n" + JSON.stringify(group.map((n, i) => ({ i, spoken: n.raw.slice(0, 3000), ...(n.bookId && CP.getSource(n.bookId) ? { reading: CP.getSource(n.bookId).title } : {}) }))) }],
    };
    let list;
    try { list = A.toolList(await A.request(key, body), "record_notes", "notes"); }
    catch (e) { if (!/couldn't be read/.test(e.message)) throw e; list = A.toolList(await A.request(key, body), "record_notes", "notes"); }
    return list;
  }

  // ---------- matching ----------
  function attach(n, sid, hid, how) {
    const h = CP.attachVoice(sid, hid, { noteId: n.id, text: n.text || n.raw, raw: n.raw, at: n.at });
    if (!h) return false;
    Object.assign(n, { status: "matched", sid, hid, how, picks: [] });
    touch(n);
    return true;
  }
  // Put the note's current text on its highlight (after tidying or editing).
  function reattach(n) {
    const f = CP.findHighlight(n.hid);
    if (!f || !f.h.voice || f.h.voice.id !== n.id) return;
    CP.detachVoice(n.sid, n.hid, true);
    CP.attachVoice(n.sid, n.hid, { noteId: n.id, text: n.text || n.raw, raw: n.raw, at: n.at });
  }
  const sigOf = scored => scored.slice(0, 25).map(c => c.hid).sort().join(",");

  async function matchAll({ useClaude = true } = {}) {
    const items = CP.allHighlights();
    let pending = list().filter(n => n.status === "new" || n.status === "open");
    if (!pending.length) return { claudeError: null };
    // 1. A quote, or the Kindle's own time.
    for (const n of pending) { const sure = sureLocal(scoreCandidates(n, items, CP.isMarkerNote)); if (sure) attach(n, sure.sid, sure.hid, sure.how); }
    // 2. "v" marks in reading order, for the notes still left.
    pending = pending.filter(n => n.status !== "matched");
    for (const p of alignMarkers(pending, items, CP.isMarkerNote)) attach(p.note, p.sid, p.hid, "Lined up with your “v” marks");
    pending = pending.filter(n => n.status !== "matched");
    const scoredById = {};
    for (const n of pending) scoredById[n.id] = scoreCandidates(n, items, CP.isMarkerNote);
    // 3. Claude: tidy every note once, and read the rest against the likeliest passages.
    const matchedRaw = list("matched").filter(n => !n.tidied && n.raw);   // matched before Claude saw them: still to tidy
    for (const n of matchedRaw) scoredById[n.id] = [];
    const ask = [...matchedRaw, ...pending.filter(n => !n.tidied || (scoredById[n.id].length && n.sig !== sigOf(scoredById[n.id])))];
    let claudeError = null;
    if (useClaude && ask.length && window.CPSuggest && CPSuggest.api.key()) {
      const groups = new Map();
      for (const n of ask) { const k = n.bookId || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); }
      for (const group of groups.values()) {
        for (let i = 0; i < group.length; i += 8) {
          const batch = group.slice(i, i + 8);
          const pool = new Map();
          for (const n of batch) for (const c of scoredById[n.id].slice(0, 40)) if (!pool.has(c.hid)) pool.set(c.hid, c);
          const cands = [...pool.values()].sort((a, b) => b.score - a.score).slice(0, 60).map(c => ({ ...c, ...CP.findHighlight(c.hid) })).filter(c => c.h);
          let reply;
          try { reply = await askClaude(batch, cands); } catch (e) { claudeError = e.message; break; }
          if (!reply) break;
          for (const r of reply) {
            const n = batch[r.i];
            if (!n) continue;
            if (typeof r.text === "string" && r.text.trim()) { n.text = r.text.trim(); n.tidied = true; }
            if (n.status === "matched") { reattach(n); touch(n); continue; }
            const scored = scoredById[n.id];
            const top3 = new Set(scored.slice(0, 3).map(c => c.hid));
            const picks = (Array.isArray(r.matches) ? r.matches : []).map(m => ({ c: cands[m.p], conf: m.confidence })).filter(m => m.c);
            n.sig = sigOf(scored);
            const best = picks[0];
            const local = best && scored.find(c => c.hid === best.c.hid);
            // Claude alone never decides: the passage must also be one of the likeliest by book and timing.
            if (best && best.conf === "high" && (!picks[1] || picks[1].conf === "low") && local && top3.has(local.hid) && (local.sameBook || local.near || local.marker)) {
              attach(n, best.c.sid, best.c.hid, "Claude: clearly about this passage");
              continue;
            }
            n.claude = picks.map(m => ({ sid: m.c.sid, hid: m.c.hid, conf: m.conf }));
            touch(n);
          }
          if (claudeError) break;
        }
        if (claudeError) break;
      }
    }
    // 4. Whatever's left waits in the Inbox with its likeliest passages: Claude's first, then by book and timing.
    for (const n of list().filter(x => x.status === "new" || x.status === "open")) {
      const scored = scoredById[n.id] || scoreCandidates(n, items, CP.isMarkerNote);
      const seen = new Set(), picks = [];
      for (const c of [...(n.claude || []).map(c => ({ ...c, why: [c.conf === "low" ? "Claude's guess" : "Claude's pick"] })), ...scored.filter(c => c.score > 0)]) {
        if (seen.has(c.hid) || !CP.findHighlight(c.hid) || (CP.findHighlight(c.hid).h.voice && CP.findHighlight(c.hid).h.voice.id !== n.id)) continue;
        seen.add(c.hid); picks.push({ sid: c.sid, hid: c.hid, why: c.why.join(" · ") });
        if (picks.length === 3) break;
      }
      if (n.status !== "open" || !same(picks, n.picks || [])) { n.status = "open"; n.picks = picks; touch(n); }
    }
    return { claudeError };
  }

  // ---------- sync with the private repository ----------
  async function pullVoice(repo) {
    const dir = await repo.listDir(repo.root);
    const remoteSha = dir.get("voice.json");
    if (remoteSha && remoteSha !== sha) {
      const remote = JSON.parse(await repo.getText(PATH));
      const merged = merge(notes, remote.notes || {});
      if (!same(merged, remote.notes || {})) dirty = true;
      notes = merged; sha = remoteSha;
    }
  }
  async function pushVoice(repo) {
    for (let attempt = 0; attempt < 3 && dirty; attempt++) {
      const snapshot = JSON.stringify({ notes });
      const r = await repo.putFile(PATH, snapshot, sha, "Commonplace voice notes");
      if (r.conflict) { sha = (await repo.listDir(repo.root)).get("voice.json") || null; if (sha) { notes = merge(notes, (JSON.parse(await repo.getText(PATH)).notes) || {}); } continue; }
      sha = r.sha;
      if (JSON.stringify({ notes }) === snapshot) dirty = false;
    }
    persist();
  }
  // New files from the Shortcut become notes. The inbox file is removed only after voice.json holds the note.
  async function ingest(repo) {
    const files = await repo.listDir(INBOX);
    const fresh = [], done = [];
    for (const [name, fsha] of files) {
      if (name.startsWith(".")) continue;
      const id = "v_" + name.replace(/\.[a-z]+$/i, "");
      if (notes[id]) { done.push([name, fsha]); continue; }
      const raw = String(await repo.getText(`${INBOX}/${name}`)).replace(/^﻿/, "").trim();
      if (!raw) { done.push([name, fsha]); continue; }
      const reading = CP.nowReading();
      const n = { id, at: parseInboxName(name) || new Date().toISOString(), raw, text: "", tidied: false, bookId: reading ? reading.src.id : null, status: "new", picks: [] };
      touch(n); fresh.push(n); done.push([name, fsha]);
    }
    return { fresh, done };
  }

  let running = null, lastRun = 0, lastError = null;
  const state = () => ({ running: !!running, error: lastError });
  // Pull voice.json, take in new notes, tidy and match, save, then clear the inbox. Safe to call any time.
  function run({ force = false } = {}) {
    if (running) return running;
    if (!force && Date.now() - lastRun < 45000) return Promise.resolve();
    if (!CP.hasToken() || !CP.repo) return Promise.resolve();
    lastRun = Date.now();
    running = (async () => {
      const repo = CP.repo;
      try {
        await pullVoice(repo);
        const { done } = await ingest(repo);
        persist(); emit();
        const { claudeError } = await matchAll();
        lastError = claudeError;
        persist(); emit();
        await pushVoice(repo);
        if (!dirty) for (const [name, fsha] of done) await repo.deleteFile(`${INBOX}/${name}`, fsha, "Voice note filed");
      } catch (e) {
        lastError = e.message === "setup" ? "Sync needs setup" : null;
        persist();
      } finally { running = null; emit(); }
    })();
    return running;
  }
  const save = () => { persist(); emit(); run({ force: true }); };

  // ---------- actions from the Inbox ----------
  function choose(id, sid, hid) {
    const n = notes[id];
    if (!n) return false;
    if (n.status === "matched" && n.hid) CP.detachVoice(n.sid, n.hid);
    if (n.status === "thought" && n.thoughtId) { const f = CP.findHighlight(n.thoughtId); if (f) CP.deleteHighlight(f.src.id, n.thoughtId); }
    const ok = attach(n, sid, hid, "You chose it");
    save();
    return ok;
  }
  function unmatch(id) {
    const n = notes[id];
    if (!n || n.status !== "matched") return;
    CP.detachVoice(n.sid, n.hid);
    // The wrong passage is left out of the suggestions next time.
    Object.assign(n, { status: "open", sid: null, hid: null, how: null, claude: (n.claude || []).filter(c => c.hid !== n.hid), sig: null, rejected: [...(n.rejected || []), n.hid] });
    touch(n); save();
  }
  function keepAsThought(id) {
    const n = notes[id];
    if (!n) return;
    if (n.status === "matched" && n.hid) CP.detachVoice(n.sid, n.hid);
    const src = CP.ensureSource({ kind: "thoughts", title: "My thoughts" });
    const h = CP.addHighlight(src, { text: n.text || n.raw, via: "dictation", created: n.at });
    Object.assign(n, { status: "thought", thoughtId: h.id, sid: null, hid: null });
    touch(n); save();
  }
  function remove(id) {
    const n = notes[id];
    if (!n) return;
    if (n.status === "matched" && n.hid) CP.detachVoice(n.sid, n.hid);
    Object.assign(n, { status: "deleted", raw: "", text: "", picks: [], claude: [] });   // kept as a marker so the inbox file isn't taken in again
    touch(n); save();
  }
  function setText(id, text) { const n = notes[id]; if (!n) return; n.text = text; n.tidied = true; touch(n); if (n.status === "matched") reattach(n); save(); }

  const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  return { parseInboxName, quoteRun, scoreCandidates, alignMarkers, sureLocal, run, list, openCount, onChange, state, choose, unmatch, keepAsThought, remove, setText, get: id => notes[id] };
});

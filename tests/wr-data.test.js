// Writing (site/wr-data.js): word counts, merging between devices, the words log and weekly progress towards the
// March review, and the editor prompt (Claude comments, never writes).
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true }; global.fetch = async () => { throw new TypeError("offline"); };
const SITE = require("path").join(__dirname, "../site/") + "/";
const WR = require(SITE + "wr-data.js");
const CPClips = require(SITE + "cp-clips.js");

// Words: apostrophes and hyphens inside a word, punctuation and dashes between.
assert.strictEqual(WR.words("She didn't look back — not once, not even at the well-lit door."), 12);
assert.strictEqual(WR.words(""), 0);
assert.strictEqual(WR.words("  \n\n "), 0);

// Records: the later change wins, a deletion included.
const m = WR.mergeRecords({ a: { id: "a", text: "old", t: 1 }, b: { id: "b", text: "kept", t: 5 } }, { a: { id: "a", text: "new", t: 2 }, b: { id: "b", deleted: true, t: 4 }, c: { id: "c", t: 1 } });
assert.deepStrictEqual(Object.keys(m).sort(), ["a", "b", "c"]);
assert.strictEqual(m.a.text, "new"); assert.strictEqual(m.b.text, "kept");

// Stories: title from the later change, draft from the later draft; notes merged per note.
const base = { id: "s1", title: "The Well", logline: "", status: "drafting", created: "2026-12-16", deleted: false, t: 10, draft: { text: "One. Two.", t: 100 }, versions: {}, notes: { n1: { id: "n1", kind: "character", name: "Nora", text: "", t: 1 } }, feedback: {} };
const mine = { ...base, title: "The Deep Well", t: 20, draft: { text: "One. Two. Three.", t: 300 } };
const theirs = { ...base, draft: { text: "One. Two. Four.", t: 200 }, notes: { ...base.notes, n2: { id: "n2", kind: "place", name: "Kilkee", text: "", t: 2 } } };
let s = WR.mergeStory(mine, theirs);
assert.strictEqual(s.title, "The Deep Well"); assert.strictEqual(s.draft.text, "One. Two. Three.");
assert.deepStrictEqual(Object.keys(s.notes).sort(), ["n1", "n2"]);
assert.strictEqual(Object.keys(s.versions).length, 0);   // nothing changed here unsynced: nothing to keep
// Both devices changed the draft before syncing: the older text is kept as a version, once.
s = WR.mergeStory(theirs, mine, true);
const kept = Object.values(s.versions);
assert.strictEqual(kept.length, 1); assert.strictEqual(kept[0].text, "One. Two. Four."); assert.strictEqual(kept[0].label, "Kept from another device");
assert.strictEqual(Object.keys(WR.mergeStory(s, mine, true).versions).length, 1);

// Log: words at the day's first edit and after the latest one; a day of cutting is a writing day with no new words.
let log = {};
log = WR.logEdit(log, "2026-12-15", "s1", 100, 160, 1000);
log = WR.logEdit(log, "2026-12-15", "s1", 160, 400, 2000);
log = WR.logEdit(log, "2026-12-16", "s1", 400, 350, 3000);
assert.deepStrictEqual(WR.dayTotals(log, "2026-12-15"), { words: 300, wrote: true });
assert.deepStrictEqual(WR.dayTotals(log, "2026-12-16"), { words: 0, wrote: true });
// Two devices on the same day: first start from the earlier, end from the later.
const other = WR.logEdit({}, "2026-12-15", "s1", 90, 120, 500);
const ml = WR.mergeLog(log, other);
assert.strictEqual(ml["2026-12-15"].s1.start, 90); assert.strictEqual(ml["2026-12-15"].s1.end, 400);
assert.deepStrictEqual(WR.mergeLog(ml, log), ml);

// Weeks run Monday to Sunday up to the review; the current week is marked and later ones are future.
const p = WR.progress(log, "2026-12-16");
assert.strictEqual(p.weeks[0].week, "2026-12-14");
assert.strictEqual(p.weeks[p.weeks.length - 1].week, "2027-03-29");
assert.ok(p.weeks[0].current); assert.ok(p.weeks[1].future);
assert.deepStrictEqual([p.thisWeek.words, p.thisWeek.days, p.total, p.days, p.streak], [300, 2, 300, 2, 2]);
assert.strictEqual(p.daysLeft, 105);
assert.strictEqual(WR.streak(log, "2026-12-18"), 0);
// A deleted story's words leave the totals.
assert.strictEqual(WR.progress(log, "2026-12-16", sid => sid !== "s1").total, 0);

// The editor prompt carries the story, its notes, the last notes, the focus and the draft; the system prompt forbids writing.
const story = { ...s, logline: "A girl hears voices in a well.", notes: { n1: { id: "n1", kind: "character", name: "Nora", text: "Nine, stubborn", t: 1 }, n3: { id: "n3", kind: "world", name: "", text: "gone", deleted: true, t: 1 } },
  feedback: { f1: { id: "f1", at: "2026-12-10T10:00:00.000Z", words: 2, text: "Earlier note text." } } };
const prompt = WR.editorPrompt(story, { focus: "dialogue", ask: "Is Nora too young?", selection: "Three." });
assert.ok(prompt.startsWith("Story: The Deep Well"));
assert.ok(prompt.includes("Character: Nora: Nine, stubborn")); assert.ok(!prompt.includes("gone"));
assert.ok(prompt.includes("Earlier note text.")); assert.ok(prompt.includes("Focus this time on dialogue"));
assert.ok(prompt.includes("His question for you: Is Nora too young?"));
assert.ok(prompt.includes("<passage>\nThree.\n</passage>")); assert.ok(prompt.trim().endsWith("</draft>"));
assert.ok(/Never write prose/.test(WR.EDITOR_SYSTEM) && /never offer alternative wording/.test(WR.EDITOR_SYSTEM));

// In the browser part: adding ideas (one per passage), stories, drafts and the log.
WR._reset();
const a1 = WR.addIdea({ from: { sid: "src_x", hid: "h1", quote: "A passage.", title: "Book" }, via: "reading" });
assert.ok(a1.added); assert.strictEqual(WR.addIdea({ from: { sid: "src_x", hid: "h1", quote: "A passage.", title: "Book" }, via: "reading" }).added, false);
assert.ok(WR.addIdea({ text: "Shared idea", via: "share" }).added); assert.strictEqual(WR.addIdea({ text: "Shared idea ", via: "share" }).added, false);
const st = WR.newStory({ title: "From an idea", fromIdea: a1.idea.id });
assert.strictEqual(WR.getIdea(a1.idea.id).story, st.id);
assert.ok(WR.liveNotes(WR.getStory(st.id))[0].text.includes("A passage."));
WR.setDraft(st.id, "First words here.");
assert.strictEqual(WR.getStory(st.id).status, "drafting");
assert.strictEqual(WR.myProgress().thisWeek.words, 3);
assert.ok(WR.saveVersion(st.id)); assert.strictEqual(WR.saveVersion(st.id), null);   // the same text isn't saved twice
WR.deleteStory(st.id);
assert.strictEqual(WR.getStory(st.id), null); assert.strictEqual(WR.myProgress().thisWeek.words, 0);

// "Story idea" shared to Save quote: parsed before a takeaway or a quote.
assert.deepStrictEqual(CPClips.parseStoryIdea("Story idea\nA lighthouse keeper who can't swim."), { text: "A lighthouse keeper who can't swim." });
assert.deepStrictEqual(CPClips.parseStoryIdea("**Story idea:** two brothers, one boat"), { text: "two brothers, one boat" });
assert.strictEqual(CPClips.parseStoryIdea("Story ideas are cheap."), null);
assert.strictEqual(CPClips.parseStoryIdea("A quote about a story idea"), null);
const clip = CPClips.parseClip(JSON.stringify({ shared: "Story idea · A town that forgets one word a day", clipboard: "old clipboard" }), "2026-12-16T09:00:00.000Z");
assert.deepStrictEqual(clip, { storyIdea: true, text: "A town that forgets one word a day", at: "2026-12-16T09:00:00.000Z" });

console.log("wr-data: all passed");

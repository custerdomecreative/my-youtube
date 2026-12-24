// Games desk (site/gm-data.js): which game a spoken note is about, merging the play journal between devices,
// and the inbox file names from the Shortcut.
const assert = require("assert");
const GM = require(require("path").join(__dirname, "../site/gm-data.js"));

const spyro = { slug: "spyro-the-dragon--1", title: "Spyro the Dragon" };
const dq = { slug: "dq11", title: "Dragon Quest XI S: Echoes of an Elusive Age - Definitive Edition" };
const both = [spyro, dq];

// One game being played: every note is about it.
assert.strictEqual(GM.guessGame("the gem collecting is so satisfying", [spyro]), spyro.slug);
// Nothing being played: wait for a tap.
assert.strictEqual(GM.guessGame("anything", []), null);
// Two games: only a name that's plainly one of them decides it.
assert.strictEqual(GM.guessGame("Spyro's glide feels great on the second world", both), spyro.slug);
assert.strictEqual(GM.guessGame("I love how dragon quest does its towns", both), dq.slug);
assert.strictEqual(GM.guessGame("The Echoes of the past chapter was moving", both), dq.slug);
// "dragon" is in both titles, so it says nothing; a note naming neither waits.
assert.strictEqual(GM.guessGame("the dragon boss was hard", both), null);
assert.strictEqual(GM.guessGame("the music in this one is lovely", both), null);
// Naming both: not plain either.
assert.strictEqual(GM.guessGame("spyro is more fun than dragon quest right now", both), null);

// Merging: the later change to each entry wins, a deletion included.
const a = { x: { id: "x", text: "old", t: 1 }, y: { id: "y", text: "kept", t: 5 } };
const b = { x: { id: "x", text: "new", t: 2 }, y: { id: "y", deleted: true, t: 4 }, z: { id: "z", t: 1 } };
const m = GM.mergeRecords(a, b);
assert.deepStrictEqual(Object.keys(m).sort(), ["x", "y", "z"]);
assert.strictEqual(m.x.text, "new"); assert.strictEqual(m.y.text, "kept");
assert.deepStrictEqual(GM.mergeRecords(a, b), GM.mergeRecords(b, a));

// Inbox names: the Shortcut's time, and a stable id so a file is never taken in twice.
assert.strictEqual(GM.parseInboxName("20261221-094215+0000.txt"), "2026-12-21T09:42:15.000Z");
assert.strictEqual(GM.parseInboxName("note.txt"), null);
assert.strictEqual(GM.inboxId("20261221-094215+0000.txt"), "v-20261221-094215+0000");

// Per game, newest first, deletions left out; games with notes, most recent first.
const j = {
  1: { id: "1", game: spyro.slug, title: spyro.title, at: "2026-12-20T10:00:00Z", text: "a" },
  2: { id: "2", game: spyro.slug, title: spyro.title, at: "2026-12-21T10:00:00Z", text: "b" },
  3: { id: "3", game: dq.slug, title: dq.title, at: "2026-12-19T10:00:00Z", text: "c" },
  4: { id: "4", game: dq.slug, title: dq.title, at: "2026-12-22T10:00:00Z", text: "gone", deleted: true },
  5: { id: "5", game: null, at: "2026-12-18T10:00:00Z", text: "which?" },
};
assert.deepStrictEqual(GM.entriesFor(j, spyro.slug).map(e => e.id), ["2", "1"]);
assert.deepStrictEqual(GM.entriesFor(j, null).map(e => e.id), ["5"]);
assert.deepStrictEqual(GM.gamesWithNotes(j).map(g => [g.slug, g.count]), [[spyro.slug, 2], [dq.slug, 1]]);

// A daily older note: only notes from 3+ days before, the same pick all day, none when there are none.
const day = "2026-12-24";
const pick = GM.dailyNote(j, day);
assert.ok(pick && ["1", "3"].includes(pick.id), "picks a note from 3+ days ago");   // 2 is too recent; 4 deleted; 5 unfiled
assert.strictEqual(GM.dailyNote(j, day).id, pick.id);
assert.strictEqual(GM.dailyNote(j, "2026-12-20"), null);
const seen = new Set(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29"].map(d => GM.dailyNote(j, d).id));
assert.ok(seen.size >= 2, "varies from day to day");

// Backlog spotlight: every game once before any repeats, playing/Up Next left out, the same all day.
const backlog = { lists: [{ name: "Classics", games: ["a", "b", "c", "d"].map(slug => ({ slug, title: slug.toUpperCase() })) },
  { name: "Modern", games: [{ slug: "e", title: "E" }, { slug: "a", title: "A again" }] }] };
const run = [];
for (let i = 0; i < 4; i++) run.push(GM.backlogPick(backlog, `2027-01-0${i + 1}`, ["c"]).slug);
assert.deepStrictEqual([...run].sort(), ["a", "b", "d", "e"], "each game once over a full cycle");
assert.strictEqual(GM.backlogPick(backlog, "2027-01-05", ["c"]).slug, run[0], "then round again");
assert.strictEqual(GM.backlogPick(backlog, "2027-01-01", ["c"]).list, GM.backlogPick(backlog, "2027-01-01", ["c"]).list);
assert.strictEqual(GM.backlogPick({ lists: [] }, day, []), null);
assert.strictEqual(GM.backlogPick(null, day), null);

// The spotlight draws only on the two lists he picked; a game that's also on another list still counts.
const three = { lists: [{ name: "High Priority Games to Play", games: [{ slug: "x" }, { slug: "y" }] }, { name: "Classics to play", games: [{ slug: "y" }] }, { name: "Modern Games to Play", games: [{ slug: "z" }] }] };
const drawn = new Set();
for (let i = 1; i < 9; i++) drawn.add(GM.backlogPick(GM.backlogFrom(three, GM.SPOTLIGHT), `2027-01-0${i}`, []).slug);
assert.deepStrictEqual([...drawn].sort(), ["y", "z"]);
assert.strictEqual(GM.backlogPick(GM.backlogFrom(null, GM.SPOTLIGHT), "2027-01-01", []), null);

console.log("gm-data: ok");

// Upcoming (site/up-data.js): what's tracked or passed on, the calendar's months and days, and the plan.
const assert = require("assert");
const UP = require(require("path").join(__dirname, "../site/up-data.js"));
const today = "2026-12-26";
const releases = { games: [
  { id: 1, title: "Notable", on: { pc: "2027-01-14", switch: "2027-02-01" }, notable: true },
  { id: 2, title: "Small", on: { pc: "2027-01-14" } },
  { id: 3, title: "Listed", on: { ps: "2027-02-17" } },
  { id: 4, title: "Undated", text: "Q3 2027" },
  { id: 5, title: "Port of a listed game", on: { switch: "2027-03-01" }, port: true },
] };
const list = [
  { id: 3, slug: "l", title: "Listed", release: { date: "2027-02-18" } },
  { id: 5, slug: "p", title: "Port of a listed game", release: null },
  { id: 6, slug: "o", title: "Only on the list", platforms: ["Nintendo Switch 2"], release: { date: "2027-01-28" } },
  { id: 7, slug: "y", title: "Some year", platforms: ["Windows PC"], release: { date: "2027" } },
  { id: 8, slug: "old", title: "Out for years", release: null },
  { id: 2, slug: "x", title: "Small", extra: true, release: { date: "2027-01-14" } },
];
const by = (mine, platform) => Object.fromEntries(UP.view(releases, list, mine, platform).map(g => [g.id, g]));

let g = by({});
assert.deepStrictEqual(Object.keys(g), ["1", "2", "3", "4", "5", "6", "7"]);
assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7].map(i => g[i].state), ["", "", "track", "", "", "track", "track"], "unreleased games on his lists start tracked");
assert.deepStrictEqual([g[3].date, g[3].on], ["2027-02-18", { ps: "2027-02-18" }], "the stores' day in Ireland counts over IGDB's");
assert.deepStrictEqual([g[6].platforms, g[7].date, g[7].text], [["switch"], "", "Expected 2027"]);
assert.strictEqual(g[2].listed, false, "tracked in the app isn't the same as on his lists");
g = by({}, "switch");
assert.deepStrictEqual([g[1].date, Object.keys(g)], ["2027-02-01", ["1", "4", "5", "6", "7"]], "one platform has its own days");

// Passing hides a game, from his lists too; tracking keeps one that isn't notable.
g = by({ 1: { s: "pass", t: 1 }, 2: { s: "later", t: 1 }, 3: { s: "", t: 1 }, 6: { s: "pass", t: 1 } });
const ids = l => l.map(x => x.id).join("");
assert.strictEqual(ids(UP.shown(Object.values(g), false)), "2357");
assert.strictEqual(ids(UP.shown(Object.values(g), true)), "23457");
assert.strictEqual(ids(UP.shown(Object.values(by({})), false)), "13567");

assert.deepStrictEqual(UP.months([{ date: "2027-02-01" }, { date: "" }], today), ["2026-12", "2027-01", "2027-02"]);
assert.deepStrictEqual(UP.months([], today), ["2026-12"]);
assert.deepStrictEqual([UP.grid("2027-01").slice(3, 6), UP.grid("2027-01").length, UP.grid("2027-02").length], [[null, "2027-01-01", "2027-01-02"], 35, 28]);
assert.deepStrictEqual(["2026-12-20", today, "2026-12-27", "2027-01-05", "2027-01-28", "2027-04-02"].map(d => UP.inWords(today, d)), ["Out now", "Today", "Tomorrow", "In 10 days", "In 5 weeks", "In 3 months"]);

// The plan: what fits before the first game, nothing beside a new one unless there are three weeks, and busy spells.
const at = (id, date, state = "track") => ({ id, date, state });
const next = [{ slug: "long", averageHours: 32, hoursToFinish: 30 }, { slug: "short", averageHours: 18 }, { slug: "unknown" }, { slug: "completionist", averageHours: 33, hoursToFinish: 233 }];
let p = UP.plan([at(1, "2027-01-28"), at(2, "2027-02-12"), at(3, "2027-02-18"), at(4, "2027-02-23"), at(5, "2027-03-04"), at(6, "2027-04-02"), at(7, "2027-02-19", "later"), at(8, ""), at(9, "2026-12-01")], next, 7, today);
assert.deepStrictEqual(p.steps.map(s => [ids(s.games), s.gap.days, s.gap.hours, ids(s.gap.after), s.gap.fits.map(f => f.slug).join()]),
  [["1", 33, 33, "", "long"], ["2", 15, 15, "1", ""], ["3", 6, 6, "2", ""], ["4", 5, 5, "3", ""], ["5", 9, 9, "4", ""], ["6", 29, 29, "5", "short"]]);
assert.deepStrictEqual(p.busy, { games: 4, days: 20, from: "2027-02-12" });
assert.strictEqual(UP.length(next[3]), 33);
p = UP.plan([at(1, "2027-01-28"), at(2, "2027-02-02")], [], 7, today);
assert.strictEqual(p.busy, null, "two games close together isn't a busy spell");
assert.deepStrictEqual(UP.plan([], next, 7, today), { steps: [], busy: null });
assert.deepStrictEqual([UP.hoursOf({}), UP.hoursOf({ hours: { h: 4, t: 1 } })], [7, 4]);
console.log("up-data: ok");

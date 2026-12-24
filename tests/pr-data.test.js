// The price watch (site/pr-data.js): cheapest offer, sections, release wording and what's news on Today.
const assert = require("assert");
const PW = require(require("path").join(__dirname, "../site/pr-data.js"));

assert.deepStrictEqual([0, 499, 2000, 1450].map(PW.euro), ["Free", "€4.99", "€20", "€14.50"]);
assert.deepStrictEqual(["20", "€19.99", "19,5", " 7 ", "", "abc", "1.234"].map(PW.parseEuro), [2000, 1999, 1950, 700, null, null, null]);

const list = { games: ["a", "b", "c", "d", "e"].map(slug => ({ slug, title: slug.toUpperCase() })) };
const offer = (price, base = price) => ({ price, base, cut: Math.round(100 * (base - price) / base), url: "u" });
const prices = { checked: "2026-12-24", games: {
  a: { stores: { steam: offer(1000, 2000), ps: offer(1500, 3000) }, history: [["2026-12-01", "steam", 2000], ["2026-12-01", "ps", 3000], ["2026-12-23", "steam", 1000], ["2026-12-23", "ps", 1500]] },
  b: { stores: { nintendo: offer(6000) }, history: [["2026-12-01", "nintendo", 6000]] },
  c: { stores: { steam: { price: null } }, history: [], release: { date: "2026-12-30", out: false } },
  d: { stores: {}, history: [] },
  e: { stores: { steam: offer(300, 1000) }, history: [["2026-12-20", "steam", 1000], ["2026-12-22", "steam", 300]] },
}, events: [
  { day: "2026-12-23", slug: "a", type: "drop", store: "steam", from: 2000, to: 1000 },
  { day: "2026-12-22", slug: "e", type: "drop", store: "steam", from: 1000, to: 300 },
  { day: "2026-12-10", slug: "b", type: "drop", store: "nintendo", from: 7000, to: 6000 },
] };
const get = (targets, store) => Object.fromEntries(PW.view(list, prices, targets, store).map(g => [g.slug, g]));

let g = get({ a: { price: 1000, t: 1 }, b: { price: 5000, t: 1 } });
assert.deepStrictEqual([g.a.best.store, g.a.offers.length, g.a.hit, g.b.hit], ["steam", 2, true, false]);
assert.strictEqual(g.a.lowest, 23);                       // cheaper than anything seen in three weeks
assert.strictEqual(g.b.lowest, 0);                        // never been any other price: nothing to say
assert.strictEqual(g.e.lowest, 0);                        // only watched for four days
assert.strictEqual(g.c.best, null);
assert.strictEqual(get({}, "ps").a.best.price, 1500);     // one store's prices only
assert.strictEqual(get({ a: { price: null, t: 2 } }).a.target, null);

const names = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.map(x => x.slug).join("")]));
assert.deepStrictEqual(names(PW.groups(Object.values(get({})), "cut")), { hit: "", coming: "c", sale: "ea", full: "b", none: "d", have: "" });
assert.deepStrictEqual(names(PW.groups(Object.values(g), "price")), { hit: "a", coming: "c", sale: "e", full: "b", none: "d", have: "" });

const today = "2026-12-24";
assert.strictEqual(PW.releaseText({ date: "2028", text: "Aiming for 2028" }, today), "Aiming for 2028");
assert.strictEqual(PW.releaseText({ date: "2026-12-25" }, today), "Out tomorrow");
assert.strictEqual(PW.releaseText({ date: "2026-12-30" }, today), "Out in 6 days, 30 December 2026");
assert.strictEqual(PW.releaseText({ date: "2027-06-01" }, today), "Out 1 June 2027");
assert.strictEqual(PW.releaseText({ text: "" }, today), "No date yet");

// News: his price first, then releases, then drops; old news and a price that went back up are left out.
let n = PW.news(Object.values(g), prices, today);
assert.deepStrictEqual(n.map(x => [x.game.slug, x.text]), [["a", "At your price: €10 on Steam"], ["c", "Out in 6 days, 30 December 2026"], ["e", "Down to €3 from €10 on Steam"]]);
assert.deepStrictEqual(PW.news(Object.values(g), prices, "2026-12-27").map(x => x.game.slug), ["c"]);
const up = JSON.parse(JSON.stringify(prices)); up.games.e.stores.steam.price = 1000;
assert.ok(!PW.news(PW.view(list, up, {}), up, today).some(x => x.game.slug === "e"));
assert.deepStrictEqual(PW.news([], null, today), []);

// Your prices, set on two devices: the later one wins for each game.
assert.deepStrictEqual(PW.mergeMine({ a: { price: 1, t: 1 }, b: { price: 2, t: 5 } }, { a: { price: 3, t: 2 }, b: { price: null, t: 4 } }), { a: { price: 3, t: 2 }, b: { price: 2, t: 5 } });
// "2027" comes after the days in 2027, and no date at all comes last.
const soon = [["x", {}], ["y", { date: "2027" }], ["z", { date: "2027-06-01" }], ["w", { date: "2028" }]].map(([slug, release]) => ({ slug, title: slug, release }));
assert.strictEqual(names(PW.groups(soon, "cut")).coming, "zywx");

// A game he has leaves the sections, the news and the deal of the day; the next one takes its place.
const had = Object.values(get({ a: { price: null, have: true, t: 1 } }));
assert.deepStrictEqual(names(PW.groups(had, "cut")), { hit: "", coming: "c", sale: "e", full: "b", none: "d", have: "a" });
assert.ok(!PW.news(had, prices, today).some(x => x.game.slug === "a"));
const first = PW.deal(Object.values(get({})), today).slug;
assert.ok(["a", "e"].includes(first));
assert.strictEqual(PW.deal(Object.values(get({ [first]: { price: null, have: true, t: 1 } })), today).slug, first === "a" ? "e" : "a");
assert.strictEqual(PW.deal(Object.values(get({ a: { price: 1000, t: 1 } })), today).slug, "a");      // his price goes first
assert.strictEqual(PW.deal(had.filter(g => g.slug !== "e"), today), null);

// An edition's own name shows when it isn't the plain game.
assert.strictEqual(PW.view(list, { games: { a: { stores: { ps: { ...offer(500), name: "A Gold Edition", edition: true } } } } })[0].best.as, "A Gold Edition");
console.log("pr-data: ok");

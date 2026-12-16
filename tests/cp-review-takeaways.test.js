// Daily review (site/cp-data.js pickDaily): reading-chat takeaways get slots of their own and sit beside their book.
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true };
global.fetch = async () => { throw new TypeError("offline"); };
const SITE = require("path").join(__dirname, "../site/") + "/";
const CP = global.CP = require(SITE + "cp-data.js");

const h = (id, via = "kindle", extra = {}) => ({ id, text: id, via, favourite: false, ...extra });
const book = (id, list) => ({ src: { id }, list });
const items = books => books.flatMap(b => b.list.map(x => ({ src: b.src, h: x })));
const rng = seed => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const today = "2026-12-16";
const kind = (ids, all) => ids.map(id => all.find(x => x.h.id === id).h.via === "chat" ? "T" : "q").join("");

// Lots of Kindle highlights and one takeaway: the takeaway is in every day's set, never first.
const many = [];
for (let b = 0; b < 12; b++) many.push(book("b" + b, Array.from({ length: 30 }, (_, i) => h(`b${b}-${i}`))));
const one = items([...many, book("odyssey", [h("tk1", "chat")])]);
for (let s = 1; s < 40; s++) {
  const ids = CP.pickDaily(one, {}, today, 7, rng(s));
  assert.strictEqual(ids.length, 7);
  assert.strictEqual(ids.filter(id => id === "tk1").length, 1);
  assert.notStrictEqual(ids[0], "tk1");
}

// Several takeaways: two a day, no more.
const several = items([...many, book("odyssey", [h("tk1", "chat"), h("tk2", "chat"), h("tk3", "chat"), h("tk4", "chat")])]);
for (let s = 1; s < 40; s++) assert.strictEqual(kind(CP.pickDaily(several, {}, today, 7, rng(s)), several).replace(/q/g, ""), "TT");

// A takeaway that isn't due yet, or was discarded, doesn't come back early.
const later = { tk1: { due: "2027-01-01", interval: 30, state: "active", seen: 1, last: "2026-12-01" } };
assert.ok(!CP.pickDaily(one, later, today, 7, rng(3)).includes("tk1"));
assert.ok(!CP.pickDaily(one, { tk1: { due: today, state: "discarded" } }, today, 7, rng(3)).includes("tk1"));

// It sits right after a passage from its own book when today has one.
const paired = items([book("odyssey", [h("o1"), h("tk1", "chat")]), book("dune", [h("d1"), h("d2")])]);
for (let s = 1; s < 20; s++) {
  const ids = CP.pickDaily(paired, {}, today, 7, rng(s));
  assert.strictEqual(ids[ids.indexOf("tk1") - 1], "o1");
  assert.strictEqual(ids.length, 4);
}

// Only takeaways: they fill the day.
const only = items([book("odyssey", Array.from({ length: 9 }, (_, i) => h("t" + i, "chat")))]);
assert.strictEqual(CP.pickDaily(only, {}, today, 7, rng(5)).length, 7);

// No takeaways: unchanged behaviour (seven quotes, varied sources).
const none = items(many);
const ids = CP.pickDaily(none, {}, today, 7, rng(9));
assert.strictEqual(ids.length, 7);
assert.strictEqual(new Set(ids).size, 7);

console.log("cp-review-takeaways ok");

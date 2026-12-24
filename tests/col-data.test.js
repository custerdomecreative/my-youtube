// Collecting (site/col-data.js): merging, prices from shops, the digital price beside them, sections and searches.
const assert = require("assert");
const COL = require(require("path").join(__dirname, "../site/col-data.js"));

assert.deepStrictEqual(COL.merge({ a: { t: 2, v: 1 }, b: { t: 1 } }, { a: { t: 1, v: 2 }, c: { t: 1 } }), { a: { t: 2, v: 1 }, b: { t: 1 }, c: { t: 1 } });
assert.deepStrictEqual(["https://ie.webuy.com/product-detail?id=1", "https://www.smythstoys.com/ie/x", "https://www.lostincult.co.uk/shop", "nonsense"].map(u => (COL.shopOf(u) || {}).name), ["CeX", "Smyths", "lostincult.co.uk", undefined]);
assert.deepStrictEqual(["https://a.ie/x", "a.ie", "javascript:alert(1)"].map(COL.isLink), [true, false, false]);

const cex = "https://ie.webuy.com/product-detail?id=1";
const games = {
  a: { id: "a", title: "Bloodborne", platforms: ["PS4"], priority: "High", n: 2, price: 3000, links: [cex] },
  b: { id: "b", title: "BioShock", platforms: ["PS3"], priority: "Top 20", n: 1, slug: false, links: [cex] },
  c: { id: "c", title: "Tunic", platforms: ["Switch"], priority: "High", n: 1, links: [] },
  d: { id: "d", title: "Old", priority: "High", deleted: true },
  e: { id: "e", title: "Celeste", platforms: ["Switch"], priority: "Low", got: { day: "2026-12-24", paid: 2500 } },
  f: { id: "f", title: "Hades", platforms: ["Switch"], priority: "Medium", digital: "have" },
};
const prices = { games: { a: { shops: { cex: { price: 2800, stock: true } } }, b: { shops: { cex: { price: 1200, stock: false } } }, c: { digital: { steam: { price: 1449, url: "s" }, nintendo: { price: 1399, url: "n" } } } } };
const digital = [{ slug: "bloodborne", title: "Bloodborne", offers: [{ price: 1999, label: "PlayStation" }] }, { slug: "bioshock--4", title: "BioShock", offers: [{ price: 100 }] }];
const list = COL.view(games, prices, digital), by = Object.fromEntries(list.map(g => [g.id, g]));
assert.strictEqual(list.length, 5);
assert.deepStrictEqual([by.a.best.price, by.a.hit, by.a.online.price], [2800, true, 1999]);
assert.deepStrictEqual([by.b.best, by.b.links[0].stock, by.b.online], [null, false, null]);     // out of stock isn't a price to buy at; the new BioShock isn't his
assert.deepStrictEqual([by.c.online.price, by.c.online.label], [1399, "Switch"]);

// A shop that was searched for the game: its own link, and the postage counts towards his price.
const post = COL.view({ a: { ...games.a, price: 3500 } }, { games: { a: { shops: { enter: { price: 3000, delivery: 875, url: "e", stock: true } } } } }, [])[0];
assert.deepStrictEqual([post.best.label, post.best.url, post.hit, post.links.length], ["Gameshop Enter", "e", false, 2]);
assert.deepStrictEqual([COL.looked(games.a, { games: { a: { key: "Bloodborne|PS4" } } }), COL.looked(games.a, { games: { a: {} } })], [true, false]);

const g = COL.groups(list);
assert.deepStrictEqual(g.hit.map(x => x.id), ["a"]);
assert.deepStrictEqual(g.trying.map(x => x.id), ["f"]);
assert.deepStrictEqual(g.want.map(([p, l]) => [p, l.map(x => x.id)]), [["Top 20", ["b"]], ["High", ["c"]], ["Medium", []], ["Low", []], ["No Hardware", []]]);
assert.strictEqual(COL.spent(g.shelf), 2500);

assert.deepStrictEqual(COL.searches({ title: "Super Metroid", platforms: ["SNES"], links: [cex] }).map(s => s.name), ["eBay"]);     // retro: second hand only
assert.ok(COL.searches({ title: "Tunic & co", platforms: ["Switch"] }).every(s => s.url.endsWith("Tunic%20%26%20co%20Switch")));

assert.deepStrictEqual(COL.wikiGames({ query: { pages: [
  { index: 2, title: "Tunic", description: "Garment" }, { index: 3, title: "Zelda", description: "Video game series" },
  { index: 1, title: "Tunic (video game)", description: "2022 video game", thumbnail: { source: "t.png" } }] } }),
  [{ title: "Tunic", wiki: "Tunic (video game)", about: "2022 video game", cover: "t.png" }]);
console.log("col-data: ok");

// The switch at the top of a page (site/tabs.js): each tab keeps its place, and Back goes to the tab before.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const code = fs.readFileSync(path.join(__dirname, "../site/tabs.js"), "utf8");
const shown = [], pushed = [], on = {};
const ctx = { location: { pathname: "/games.html", search: "", hash: "#prices" }, scrollY: 0,
  URLSearchParams, history: { pushState: (s, t, url) => { pushed.push(url); ctx.location.hash = url.slice(url.indexOf("#")); } },
  addEventListener: (n, f) => { on[n] = f; }, scrollTo: (x, y) => { ctx.scrollY = typeof x === "object" ? x.top : y; } };
ctx.window = ctx;
const link = name => ({ name, addEventListener(n, f) { this.tap = () => f({ preventDefault() {} }); } });
const [prices, news] = [link("prices"), link("news")];
vm.runInNewContext(code + ";this.Tabs = Tabs", ctx);
ctx.Tabs.wire({ links: [prices, news], nameOf: a => a.name, show: n => shown.push(n), urlOf: n => `#${n}`, fromUrl: () => ctx.location.hash.slice(1) });

ctx.scrollY = 6000; news.tap();
assert.deepStrictEqual([shown, pushed, ctx.scrollY], [["news"], ["/games.html#news"], 0], "a new tab opens at the top");
ctx.scrollY = 300; ctx.location.hash = "#prices"; on.popstate();
assert.deepStrictEqual([shown, ctx.scrollY], [["news", "prices"], 6000], "Back returns to where it was left");
prices.tap();
assert.deepStrictEqual([shown.length, pushed.length, ctx.scrollY], [2, 1, 0], "tapping the open tab only goes to the top");
on.popstate();
assert.strictEqual(shown.length, 2, "a step that isn't a tab change (an article closing) leaves the tab alone");
console.log("tabs: ok");

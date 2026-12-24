// What counts as "don't reload now" (site/keep.js), and drafts of typed text.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const site = f => path.join(__dirname, "../site", f);
const code = fs.readFileSync(site("keep.js"), "utf8");
function page({ open = false, boxes = [], stored = {}, answer = true } = {}) {
  const store = Object.assign(Object.create({
    getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; },
  }), stored);
  const asked = [];
  const ctx = { console, JSON, Date, Object, localStorage: store, confirm: t => (asked.push(t), answer),
    document: { querySelector: () => (open ? {} : null), querySelectorAll: () => boxes } };
  ctx.window = ctx;
  vm.runInNewContext(code, ctx);
  return { Keep: ctx.Keep, store, asked };
}
const box = (value, more = {}) => ({ tagName: "TEXTAREA", type: "textarea", value, defaultValue: "", dataset: {}, shown: true, on: {},
  getClientRects() { return this.shown ? [1] : []; }, addEventListener(n, f) { this.on[n] = f; }, ...more });

assert.strictEqual(page().Keep.busy(), false);
assert.strictEqual(page({ open: true }).Keep.busy(), true, "a video or an article");
assert.strictEqual(page({ boxes: [box("half a thought")] }).Keep.busy(), true, "typed text");
assert.strictEqual(page({ boxes: [box("  "), box("x", { defaultValue: "x" }), box("x", { shown: false }), box("on", { tagName: "INPUT", type: "checkbox" })] }).Keep.busy(), false);

// A draft is kept as it's typed, comes back, and goes when it's saved or emptied.
let p = page(), b = p.Keep.draft("journal:spyro", box(""));
b.value = "gems"; b.on.input();
assert.strictEqual(p.Keep.has("journal:spyro"), true);
assert.strictEqual(p.Keep.draft("journal:spyro", box("")).value, "gems");
b.value = ""; b.on.input();
assert.strictEqual(p.Keep.has("journal:spyro"), false);
b.value = "again"; b.on.input(); p.Keep.drop("journal:spyro");
assert.strictEqual(p.Keep.draft("journal:spyro", box("as saved")).value, "as saved");

// Reloading by hand asks only when something typed would really be lost.
p = page({ boxes: [box("a name")], answer: false });
assert.deepStrictEqual([p.Keep.okToReload(), p.asked.length], [false, 1]);
p = page({ boxes: [box("a note", { dataset: { kept: "1" } })], answer: false });
assert.deepStrictEqual([p.Keep.okToReload(), p.asked.length], [true, 0]);

// Old drafts are cleared, recent ones and everything else are left alone.
p = page({ stored: { "typing-v1:old": JSON.stringify({ text: "x", t: 1 }), "typing-v1:new": JSON.stringify({ text: "x", t: Date.now() }), "gh-token-v1": "t" } });
assert.deepStrictEqual(Object.keys(p.store).sort(), ["gh-token-v1", "typing-v1:new"]);

// Every page that can reload itself loads keep.js first.
for (const f of fs.readdirSync(site("")).filter(f => f.endsWith(".html"))) {
  const scripts = [...fs.readFileSync(site(f), "utf8").matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  const first = scripts.findIndex(s => ["sync.js", "toolbar.js", "updater.js"].includes(s));
  if (first >= 0) assert(scripts.includes("keep.js") && scripts.indexOf("keep.js") < first, f);
}
console.log("keep: ok");

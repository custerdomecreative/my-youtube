// Today's paper (site/paper.js): short, varied, and only ever shorter as it's read.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const ctx = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../site/paper.js"), "utf8") + ";this.Paper = Paper", ctx);
const { Paper } = ctx, none = new Set();
const at = h => new Date(Date.now() - h * 3600000).toISOString();
const story = (id, title, source = "NYT", more = {}) => ({ id, title, source, published: at(1 + id / 100), rank: 9, ...more });
const many = (from, n, title, source) => Array.from({ length: n }, (_, i) => story(from + i, `${title} ${i}`, source));
const stories = [story(1, "Top at RTÉ", "RTÉ News", { rank: 0 }), ...many(100, 20, "Trump signs order"), ...many(200, 6, "OpenAI launches"), ...many(300, 6, "Gaza talks"),
  ...many(400, 20, "A bridge opens", "BBC World"), story(500, "Munster rugby win", "BBC Sport"), story(501, "Arsenal win in Premier League", "BBC Sport"), story(600, "Too old", "NYT", { published: at(30) })];
const count = (list, re) => list.filter(s => re.test(s.title)).length;

let p = Paper.todaysPaper(stories, none, none);
assert.strictEqual(p.length, Paper.SIZE);
assert.strictEqual(p[0].id, 1, "a paper's own top story comes first");
assert.deepStrictEqual([/Trump/, /OpenAI/, /Gaza/, /bridge/, /Munster|Arsenal/].map(re => count(p, re)), [5, 3, 3, 2, 1]);

// Reading and saving only ever shorten it.
const read = new Set([1, 100, 500]);
assert.deepStrictEqual(Paper.todaysPaper(stories, read, new Set([200])).map(s => s.id), p.map(s => s.id).filter(id => !read.has(id) && id !== 200));

// A day with only one topic still fills the paper; a quiet day is simply short.
assert.strictEqual(Paper.todaysPaper(many(100, 20, "Trump signs order"), none, none).length, Paper.SIZE);
assert.strictEqual(Paper.todaysPaper(many(400, 4, "A bridge opens"), none, none).length, 4);
console.log("paper: ok");

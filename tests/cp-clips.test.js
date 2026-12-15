// Quotes from web articles (site/cp-clips.js): parsing what the Shortcut sends, and filing it by article.
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true }; global.fetch = async () => { throw new TypeError("offline"); };
store["gh-token-v1"] = "x";
const SITE = require("path").join(__dirname, "../site/") + "/";
const CP = global.CP = require(SITE + "cp-data.js");
const pure = require(SITE + "cp-clips.js");

// Links: tracking and sharing clutter dropped, so one article is one source.
assert.strictEqual(pure.canonUrl("https://www.nytimes.com/2026/12/10/opinion/ai-jobs.html?smid=nytcore-ios-share&referringSource=articleShare#comments"), "https://nytimes.com/2026/12/10/opinion/ai-jobs.html");
assert.strictEqual(pure.canonUrl("https://example.com/post/?utm_source=x&id=7"), "https://example.com/post?id=7");
assert.strictEqual(pure.canonUrl("https://www.bbc.co.uk/news/articles/abc123.amp"), "https://bbc.co.uk/news/articles/abc123.amp");
assert.strictEqual(pure.canonUrl("javascript:alert(1)"), "");
// Titles and sites.
assert.strictEqual(pure.cleanArticleTitle("The Jobs A.I. Can't Do - The New York Times", "The New York Times"), "The Jobs A.I. Can't Do");
assert.strictEqual(pure.cleanArticleTitle("Ireland win in Paris | BBC Sport", "BBC"), "Ireland win in Paris");
assert.strictEqual(pure.siteFor("https://nytimes.com/x", ""), "The New York Times");
assert.strictEqual(pure.siteFor("https://someone.substack.com/p/x", "One Useful Thing"), "One Useful Thing");
assert.strictEqual(pure.siteFor("https://blog.example.org/x", ""), "blog.example.org");
assert.strictEqual(pure.cleanByline("By Ezra Klein"), "Ezra Klein");
assert.strictEqual(pure.cleanQuote("  “The general who wins makes many calculations.”  "), "The general who wins makes many calculations.");
assert.strictEqual(pure.parseClipName("20261211-094215+0000.json"), "2026-12-11T09:42:15.000Z");

// What the Shortcut's script sends.
const sent = JSON.stringify({ text: "Most of what we call progress is maintenance.", url: "https://www.nytimes.com/2026/12/10/opinion/progress.html?smid=url-share", title: "On Progress - The New York Times", site: "", author: "By Jane Doe" });
const c = pure.parseClip(sent, "2026-12-11T09:42:15.000Z");
assert.deepStrictEqual(c, { text: "Most of what we call progress is maintenance.", note: "", url: "https://nytimes.com/2026/12/10/opinion/progress.html", title: "On Progress", author: "Jane Doe · The New York Times", at: "2026-12-11T09:42:15.000Z", titleGuessed: false });
assert.strictEqual(pure.parseClip(JSON.stringify(sent)).title, "On Progress");   // encoded twice
assert.strictEqual(pure.parseClip("just a quote").title, "Saved quotes");   // plain text
assert.strictEqual(pure.parseClip(JSON.stringify({ text: "  ", url: "https://x.com" })), null);
assert.strictEqual(pure.parseClip(""), null);

// Shared from the NYT app: the article's link (and maybe its headline), with the passage on the clipboard.
const nytUrl = "https://www.nytimes.com/2026/12/11/opinion/attention-economy-reading.html?smid=nytcore-ios-share&referringSource=articleShare";
let a = pure.parseClip(JSON.stringify({ shared: nytUrl, clipboard: "Attention is the scarcest thing we own." }), "2026-12-12T00:26:00.000Z");
assert.strictEqual(a.text, "Attention is the scarcest thing we own.");
assert.strictEqual(a.url, "https://nytimes.com/2026/12/11/opinion/attention-economy-reading.html");
assert.strictEqual(a.title, "Attention economy reading"); assert.strictEqual(a.titleGuessed, true);
assert.strictEqual(a.author, "The New York Times");
a = pure.parseClip(JSON.stringify({ shared: "Why We Can't Read Anymore\n" + nytUrl, clipboard: "Attention is the scarcest thing we own." }));
assert.strictEqual(a.title, "Why We Can't Read Anymore"); assert.strictEqual(a.titleGuessed, false);
assert.strictEqual(a.text, "Attention is the scarcest thing we own.");
// The selection itself shared (with or without a link), and an old clipboard that's already saved: the shared text wins.
a = pure.parseClip(JSON.stringify({ shared: "The passage I selected, shared straight from the app. " + nytUrl, clipboard: "Something saved last week." }), null, t => t === "Something saved last week.");
assert.strictEqual(a.text, "The passage I selected, shared straight from the app.");
assert.strictEqual(a.url, "https://nytimes.com/2026/12/11/opinion/attention-economy-reading.html");
// Only a link and nothing copied: nothing to save.
assert.strictEqual(pure.parseClip(JSON.stringify({ shared: nytUrl, clipboard: "" })), null);
assert.strictEqual(pure.parseClip(JSON.stringify({ shared: nytUrl, clipboard: nytUrl })), null);
// What the Shortcut really sent (12 Dec): an image on the clipboard, and a share from the ChatGPT app with no link.
assert.strictEqual(pure.parseClip(JSON.stringify({ clipboard: "Clipboard 12 Dec 2026 at 00.40", shared: nytUrl })), null);
a = pure.parseClip('{"clipboard":"","shared":"Finishing something after the identity behind it has moved on is the skill you\'re missing."}');
assert.strictEqual(a.text, "Finishing something after the identity behind it has moved on is the skill you're missing.");
assert.strictEqual(a.title, "Saved quotes"); assert.strictEqual(a.url, null);
assert.strictEqual(pure.titleFromUrl("https://bbc.co.uk/news/articles/c4g7xk2"), "");

// Takeaways from a reading chat with Claude.
let tk = pure.parseTakeaway("**Takeaway · Dune by Frank Herbert**\n- Fear is about losing control, not pain.\n- Paul's calm is learned, not given.");
assert.deepStrictEqual(tk, { book: "Dune", author: "Frank Herbert", text: "Fear is about losing control, not pain.\nPaul's calm is learned, not given." });
tk = pure.parseTakeaway("Some back and forth first.\n\n## Takeaway — The Count of Monte Cristo\nRevenge costs Dantès the years it was meant to repay.");
assert.strictEqual(tk.book, "The Count of Monte Cristo"); assert.strictEqual(tk.text, "Revenge costs Dantès the years it was meant to repay.");
tk = pure.parseTakeaway("Takeaway · Dune: Patience is a kind of strength.");
assert.deepStrictEqual(tk, { book: "Dune", author: "", text: "Patience is a kind of strength." });
assert.strictEqual(pure.parseTakeaway("Takeaway"), null);                       // a heading with nothing under it
assert.strictEqual(pure.parseTakeaway("My main takeaway is that he lies."), null);   // the word in a sentence isn't a heading
assert.strictEqual(pure.parseTakeaway("The general who wins makes many calculations."), null);
// Shared from Claude's app, with or without an old clipboard; or copied, then shared.
let tc = pure.parseClip(JSON.stringify({ shared: "Takeaway · Dune\nPatience is a kind of strength.", clipboard: "Something unrelated I copied earlier." }), "2026-12-15T23:40:00.000Z");
assert.deepStrictEqual(tc, { takeaway: true, text: "Patience is a kind of strength.", book: "Dune", author: "", at: "2026-12-15T23:40:00.000Z" });
tc = pure.parseClip(JSON.stringify({ shared: "https://claude.ai/chat/abc", clipboard: "Takeaway · Dune\nPatience is a kind of strength." }));
assert.strictEqual(tc.takeaway, true); assert.strictEqual(tc.book, "Dune");
// Matching the book in the library.
const lib = [{ id: "b1", kind: "book", title: "Dune" }, { id: "b2", kind: "book", title: "The Count of Monte Cristo" },
  { id: "b3", kind: "book", title: "Thinking, Fast and Slow" }, { id: "a1", kind: "article", title: "Dune review" }];
assert.strictEqual(pure.bookFor("dune", lib).id, "b1");
assert.strictEqual(pure.bookFor("Count of Monte Cristo", lib).id, "b2");
assert.strictEqual(pure.bookFor("Thinking Fast and Slow", lib).id, "b3");
assert.strictEqual(pure.bookFor("Thinking, Fast and Slow: A Summary", lib).id, "b3");
assert.strictEqual(pure.bookFor("Middlemarch", lib), null);
assert.strictEqual(pure.bookFor("", lib), null);

// In the browser: filing, de-duplicating, and clearing the inbox only once saved.
global.window = global;
delete require.cache[require.resolve(SITE + "cp-clips.js")];
const C = require(SITE + "cp-clips.js");
const files = {};
let dirtyIds = new Set();
CP.repo = { root: "commonplace",
  async listDir(path) { const m = new Map(); for (const f of Object.keys(files)) if (f.startsWith(path + "/") && !f.slice(path.length + 1).includes("/")) m.set(f.slice(path.length + 1), "s" + f); return m; },
  async getText(p) { return files[p]; }, async putFile() { return { sha: "s" }; }, async deleteFile(p) { delete files[p]; return true; } };
CP.sync = async () => {};
const realDirty = CP.isDirty;
CP.isDirty = id => dirtyIds.has(id);

(async () => {
  files["commonplace/clips/20261211-094215+0000.json"] = sent;
  files["commonplace/clips/20261211-094400+0000.json"] = JSON.stringify({ text: "A second line from the same piece, long enough to keep.", url: "https://nytimes.com/2026/12/10/opinion/progress.html", title: "On Progress (updated headline) - The New York Times", author: "By Jane Doe" });
  files["commonplace/clips/20261211-100000+0000.json"] = "";
  files["commonplace/clips/20261211-100100+0000.json"] = JSON.stringify({ something: "unknown" });
  dirtyIds = new Set([C.articleId("https://nytimes.com/2026/12/10/opinion/progress.html")]);
  let saved = [];
  C.onSaved(l => { saved = l; });
  await C.run({ force: true });
  const arts = CP.allSources().filter(s => s.kind === "article");
  assert.strictEqual(arts.length, 1, "both quotes in one article");
  assert.strictEqual(arts[0].highlights.length, 2);
  assert.strictEqual(arts[0].title, "On Progress (updated headline)");
  assert.strictEqual(arts[0].author, "Jane Doe · The New York Times");
  assert.strictEqual(arts[0].url, "https://nytimes.com/2026/12/10/opinion/progress.html");
  assert.strictEqual(arts[0].highlights.find(h => h.created === "2026-12-11T09:42:15.000Z").via, "article");
  assert.strictEqual(saved.length, 2);
  // Not yet in the repository: the two files stay; the empty one goes.
  assert.deepStrictEqual(Object.keys(files).sort(), ["commonplace/clips/20261211-094215+0000.json", "commonplace/clips/20261211-094400+0000.json", "commonplace/clips/20261211-100100+0000.json"]);
  // Next run, once saved: nothing added twice, files cleared.
  dirtyIds = new Set(); saved = [];
  await C.run({ force: true });
  assert.strictEqual(CP.getSource(arts[0].id).highlights.length, 2);
  assert.strictEqual(saved.length, 0);
  assert.deepStrictEqual(Object.keys(files), ["commonplace/clips/20261211-100100+0000.json"], "an unreadable clip is kept, not deleted");
  delete files["commonplace/clips/20261211-100100+0000.json"];
  // Deleted in the app before its file was cleared: not brought back by the Shortcut path, but a fresh save works.
  const h = CP.getSource(arts[0].id).highlights[0];
  CP.deleteHighlight(arts[0].id, h.id);
  files["commonplace/clips/20261211-110000+0000.json"] = JSON.stringify({ text: h.text, url: arts[0].url, title: "On Progress" });
  await C.run({ force: true });
  assert.strictEqual(CP.getSource(arts[0].id).highlights.length, 1);
  assert.strictEqual(C.save(C.parseClip(JSON.stringify({ text: h.text, url: arts[0].url, title: "On Progress" }))).added, true);
  // Takeaways: onto the named book, else the book being read now, else My thoughts. Never twice.
  const dune = CP.ensureSource({ kind: "book", title: "Dune", author: "Frank Herbert" });
  CP.addHighlight(dune, { text: "I must not fear.", via: "kindle", created: "2026-12-01T10:00:00.000Z" });
  const mc = CP.ensureSource({ kind: "book", title: "The Count of Monte Cristo", author: "Alexandre Dumas" });
  CP.addHighlight(mc, { text: "Wait and hope.", via: "kindle", created: "2026-12-14T10:00:00.000Z" });
  CP.pinNowReading(mc.id);   // Set as now reading
  saved = [];
  files["commonplace/clips/20261215-234000+0000.json"] = JSON.stringify({ shared: "**Takeaway · Dune**\nFear is about losing control.", clipboard: "" });
  files["commonplace/clips/20261215-234100+0000.json"] = JSON.stringify({ shared: "Takeaway · Some Book I Never Imported\nRevenge costs the years it repays.", clipboard: "" });
  files["commonplace/clips/20261215-234200+0000.json"] = JSON.stringify({ shared: "Takeaway · Dune\nFear is about losing control.", clipboard: "" });
  await C.run({ force: true });
  const dh = CP.getSource(dune.id).highlights.filter(x => x.via === "chat");
  assert.strictEqual(dh.length, 1, "same takeaway shared twice is saved once");
  assert.strictEqual(dh[0].text, "Fear is about losing control.");
  assert.strictEqual(CP.getSource(mc.id).highlights.filter(x => x.via === "chat").length, 1, "unknown title goes to the book being read now");
  assert.strictEqual(saved.length, 2); assert.ok(saved.every(r => r.takeaway));
  assert.strictEqual(CP.allSources().filter(s => s.kind === "article" && s.title === "Saved quotes").length, 0, "a takeaway is not a saved quote");
  assert.deepStrictEqual(Object.keys(files).filter(f => f.includes("20261215")), [], "files cleared once saved");
  // isDirty is exported from the data layer.
  assert.strictEqual(typeof realDirty, "function");
  console.log("cp-clips: all passed");
})().catch(e => { console.error(e); process.exit(1); });

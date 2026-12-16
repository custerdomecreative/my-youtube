// Goodreads currently-reading -> Now reading (site/cp-data.js applyGoodreads, fed by scripts/goodreads.py).
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true };
global.document = undefined;
store["gh-token-v1"] = "x";

// A tiny fake of the GitHub API (as in cp-sync-head.test.js).
let headSha = "a".repeat(40);
const bump = () => { headSha = headSha.replace(/^./, c => String.fromCharCode(c.charCodeAt(0) + 1)); };
const files = { "commonplace/review.json": "{}" };
const reply = (status, body = "") => ({ status, ok: status >= 200 && status < 300, text: async () => body, json: async () => JSON.parse(body), headers: { get: () => null } });
global.fetch = async (url, opts = {}) => {
  const u = String(url).replace("https://api.github.com/repos/custerdomecreative/my-youtube-state/", "");
  if (u.endsWith("/my-youtube-state")) return reply(200, "{}");   // "can this token see the repository?"
  if (u === "commits/HEAD") return (opts.headers["If-None-Match"] === `"${headSha}"`) ? reply(304) : reply(200, headSha);
  const path = decodeURIComponent(u.replace(/^contents\//, ""));
  if (opts.method === "PUT") {
    files[path] = Buffer.from(JSON.parse(opts.body).content, "base64").toString("utf8"); bump();
    return reply(201, JSON.stringify({ content: { sha: "sha:" + path + files[path].length } }));
  }
  if (path in files) return reply(200, files[path]);
  const kids = Object.keys(files).filter(f => f.startsWith(path + "/") && !f.slice(path.length + 1).includes("/"));
  if (kids.length) return reply(200, JSON.stringify(kids.map(f => ({ type: "file", name: f.slice(path.length + 1), sha: "sha:" + f + files[f].length }))));
  return reply(404);
};
const CP = require(require("path").join(__dirname, "../site/cp-data.js"));
const shelf = (changed, books) => { files["commonplace/goodreads.json"] = JSON.stringify({ shelf: "currently-reading", changed, books }); bump(); };
const pin = () => JSON.parse(store["cp-review-v1"])._nowReading;

(async () => {
  // A Kindle book with highlights, saved under its Kindle title.
  const kindle = CP.ensureSource({ kind: "book", title: "Chip War: The Fight for the World's Most Critical Technology", author: "Miller, Chris" });
  kindle.highlights.push(CP.makeHighlight({ text: "Semiconductors are the new oil.", via: "kindle", created: "2026-12-01T09:00:00.000Z" }));
  CP.saveSource(kindle);
  const older = CP.ensureSource({ kind: "book", title: "The Power Broker", author: "Robert Caro" });
  older.highlights.push(CP.makeHighlight({ text: "Moses built parks.", via: "kindle", created: "2026-12-10T09:00:00.000Z" }));
  CP.saveSource(older);
  assert.strictEqual(CP.nowReading().src.id, older.id, "no pin: latest highlight");

  // Title keys and matching.
  assert.strictEqual(CP.findBook("Chip War", "Chris Miller").id, kindle.id);
  assert.strictEqual(CP.findBook("The Power Broker: Robert Moses and the Fall of New York", "Robert A. Caro").id, older.id);
  assert.strictEqual(CP.findBook("Chip War", "Someone Else"), null, "different author");
  assert.strictEqual(CP.findBook("Chip", "Chris Miller"), null, "too short to be a prefix match");

  // The shelf: newest first. Chip War is pinned, matched to the Kindle book.
  const t1 = Date.now() - 60000;
  shelf(t1, [{ bookId: "60321447", title: "Chip War: The Fight for the World's Most Critical Technology", author: "Chris Miller", cover: "https://i.gr-assets.com/x/60321447.jpg", url: "" },
             { bookId: "57841644", title: "Impact Players", author: "Liz Wiseman", cover: "", url: "" }]);
  await CP.sync();
  assert.deepStrictEqual(pin(), { sourceId: kindle.id, t: t1, via: "goodreads" });
  assert.deepStrictEqual(CP.nowReading(), { src: CP.getSource(kindle.id), pinned: true });
  assert(JSON.parse(files["commonplace/review.json"])._nowReading, "the pin syncs to other devices");

  // Pinned by hand afterwards: that wins, and syncing again doesn't undo it.
  CP.pinNowReading(older.id);
  await CP.sync();
  assert.strictEqual(CP.pinnedSourceId(), older.id);

  // A new book started on Goodreads, not in Commonplace yet: a bare entry is made and pinned.
  const t2 = Date.now() + 1000;
  shelf(t2, [{ bookId: "1", title: "Dominion of Blades (Dominion of Blades, #1)", author: "Matt Dinniman", cover: "https://i.gr-assets.com/x/1.jpg", url: "" },
             { bookId: "60321447", title: "Chip War", author: "Chris Miller", cover: "", url: "" }]);
  await CP.sync();
  const bare = CP.getSource(CP.pinnedSourceId());
  assert.strictEqual(bare.title, "Dominion of Blades");
  assert.strictEqual(bare.author, "Matt Dinniman");
  assert.strictEqual(bare.cover, "https://i.gr-assets.com/x/1.jpg");
  assert.strictEqual(bare.highlights.length, 0);
  assert(files[`commonplace/sources/${bare.id}.json`], "saved to the repo");

  // Then highlights for it arrive from the Kindle under a longer title: the pin moves to that book.
  const fromKindle = CP.ensureSource({ kind: "book", title: "Dominion of Blades: A LitRPG Adventure", author: "Dinniman, Matt" });
  fromKindle.highlights.push(CP.makeHighlight({ text: "A sword.", via: "kindle", created: "2026-12-14T09:00:00.000Z" }));
  CP.saveSource(fromKindle);
  await CP.sync();
  assert.strictEqual(CP.pinnedSourceId(), fromKindle.id);
  assert.strictEqual(pin().t, t2 + 1);

  // Finished everything on Goodreads: a Goodreads pin comes off, back to the latest highlight.
  const t3 = Date.now() + 2000;
  shelf(t3, []);
  await CP.sync();
  assert.strictEqual(CP.pinnedSourceId(), null);
  assert.strictEqual(CP.nowReading().pinned, false);

  // ...but an empty shelf leaves a pin made by hand alone.
  CP.pinNowReading(kindle.id);
  shelf(Date.now() + 3000, []);
  await CP.sync();
  assert.strictEqual(CP.pinnedSourceId(), kindle.id);

  console.log("ok");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

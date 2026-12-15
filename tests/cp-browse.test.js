// Browse (site/cp-data.js): filtering and sorting highlights, and deleting them with Undo.
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true };
global.fetch = async () => { throw new TypeError("offline"); };
store["gh-token-v1"] = "x";
const SITE = require("path").join(__dirname, "../site/") + "/";
const CP = global.CP = require(SITE + "cp-data.js");

const hl = (id, text, extra = {}) => ({ id, text, note: "", tags: [], location: null, page: null, via: "kindle", favourite: false, created: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z", ...extra });
const src = (id, title, kind, highlights) => ({ id, kind, title, author: "", cover: null, url: null, added: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z", highlights, deleted: {} });
CP._reset({
  sources: {
    b1: src("b1", "The Odyssey", "book", [
      hl("a", "Sing to me of the man", { location: "200", created: "2026-03-01T00:00:00Z" }),
      hl("b", "Tell me, Muse", { location: "10", created: "2026-03-05T00:00:00Z", favourite: true, note: "Opening" }),
    ]),
    b2: src("b2", "Antifragile", "book", [
      hl("c", "Wind extinguishes a candle and energizes fire.", { created: "2026-02-01T00:00:00Z", note: "v", updated: "2026-04-01T00:00:00Z" }),
    ]),
    src_my_thoughts: src("src_my-thoughts", "My thoughts", "thoughts", [hl("d", "A thought", { via: "manual", created: "2026-05-01T00:00:00Z" })]),
  },
  review: { c: { due: "2026-01-01", interval: 3, state: "discarded", seen: 1, t: 1, last: "" } },
});
const ids = list => list.map(x => x.h.id).join("");
const all = () => CP.allHighlights();

// Sorting
assert.strictEqual(ids(CP.browse(all(), {})), "dbac");                       // newest first by default
assert.strictEqual(ids(CP.browse(all(), { sort: "oldest" })), "cabd");
assert.strictEqual(ids(CP.browse(all(), { sort: "book" })), "cbad");         // A–Z ignoring "The", reading order within, thoughts last
assert.strictEqual(ids(CP.browse(all(), { sort: "changed" }))[0], "c");
assert.strictEqual(ids(CP.browse(all(), { sort: "longest" }))[0], "c");
assert.strictEqual(ids(CP.browse(all(), { sort: "shortest" }))[0], "d");

// Filtering
assert.strictEqual(ids(CP.browse(all(), { source: "b1" })), "ba");
assert.strictEqual(ids(CP.browse(all(), { via: "manual" })), "d");
assert.strictEqual(ids(CP.browse(all(), { show: "favourites" })), "b");
assert.strictEqual(ids(CP.browse(all(), { show: "noted" })), "b");           // a bare "v" voice marker is not a note
assert.strictEqual(ids(CP.browse(all(), { show: "unnoted" })), "dac");
assert.strictEqual(ids(CP.browse(all(), { show: "discarded" })), "c");
assert.strictEqual(ids(CP.browse(CP.search("muse"), { source: "b1" })), "b");

// Deleting several at once, then Undo
const gone = ["a", "c"].map(id => { const f = CP.findHighlight(id); return { sourceId: f.src.id, h: JSON.parse(JSON.stringify(f.h)), review: CP.getReview(id) }; });
CP.deleteHighlights(gone.map(g => ({ sourceId: g.sourceId, hid: g.h.id })));
assert.strictEqual(CP.findHighlight("a"), null);
assert.strictEqual(CP.findHighlight("c"), null);
assert.ok(CP.getSource("b1").deleted.a);
assert.strictEqual(CP.getReview("c"), null);
CP.restoreHighlights(gone);
assert.ok(CP.findHighlight("a") && CP.findHighlight("c"));
assert.ok(!CP.getSource("b1").deleted.a);
assert.strictEqual(CP.getReview("c").state, "discarded");                    // review state comes back too

// A sync that saw the deletion before the Undo still keeps the restored highlight.
const restored = CP.canonSource(CP.getSource("b1"));
const remoteWithDeletion = { ...restored, highlights: restored.highlights.filter(h => h.id !== "a"), deleted: { a: "2026-06-01T00:00:00Z" }, updated: "2026-06-01T00:00:00Z" };
assert.ok(CP.mergeSource(restored, remoteWithDeletion).highlights.some(h => h.id === "a"));

console.log("cp-browse ok");

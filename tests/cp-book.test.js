// Book pages (site/cp-book.js): Aaron's own thinking gathered in date order, the prompt for Claude's summary,
// and the summary kept through sync (site/cp-data.js).
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true }; global.fetch = async () => { throw new TypeError("offline"); };
const SITE = require("path").join(__dirname, "../site/") + "/";
const CP = global.CP = require(SITE + "cp-data.js");
const B = require(SITE + "cp-book.js");

const hl = (id, text, extra = {}) => ({ id, text, note: "", tags: [], location: null, page: null, via: "kindle", favourite: false, created: "2026-12-01T09:00:00.000Z", updated: "2026-12-01T09:00:00.000Z", ...extra });
const src = {
  id: "src_x", kind: "book", title: "The Power Broker", author: "Robert A. Caro", added: "2026-11-01T00:00:00.000Z", updated: "2026-12-10T00:00:00.000Z", deleted: {},
  highlights: [
    hl("a", "Power doesn't always corrupt. Power always reveals.", { location: "100-102", note: "This is the whole book in a line", created: "2026-12-02T08:00:00.000Z" }),
    hl("b", "He would build a bridge before anyone could stop him.", { location: "300-301", note: "v" }),   // a bare marker: not a note
    hl("c", "Moses was the one man nobody could fire.", { location: "500-502", favourite: true, note: "Feels like the labs now", voice: { id: "n1", raw: "feels like the labs now", at: "2026-12-05T21:00:00.000Z" } }),
    hl("d", "Takeaway text about how Moses used authorities.", { via: "chat", created: "2026-12-07T22:00:00.000Z" }),
    hl("e", "A plain highlight.", { location: "700-701" }),
  ],
};

// Thinking: the note, the voice note and the takeaway, oldest first; the marker and plain highlights left out.
const t = B.thinking(src);
assert.deepStrictEqual(t.map(x => [x.kind, x.hid]), [["note", "a"], ["voice", "c"], ["takeaway", "d"]]);
assert.strictEqual(t[0].passage, "Power doesn't always corrupt. Power always reveals.");
assert.strictEqual(t[0].location, "100-102");
assert.strictEqual(t[1].at, "2026-12-05T21:00:00.000Z");   // a voice note is dated when it was spoken
assert.deepStrictEqual(B.counts(src), { highlights: 4, notes: 1, voice: 1, takeaways: 1 });

// New since the summary: by when each highlight or voice note came in.
assert.strictEqual(B.newSince(src), 0);   // no summary yet
assert.strictEqual(B.newSince({ ...src, reflection: { text: "x", at: "2026-12-04T00:00:00.000Z" } }), 2);
assert.strictEqual(B.newSince({ ...src, reflection: { text: "x", at: "2026-12-08T00:00:00.000Z" } }), 0);

// The prompt: his writing in date order with its passage, then passages (favourites first when cut), no takeaway as a passage.
const p = B.promptFor(src);
assert.ok(p.startsWith("Book: The Power Broker by Robert A. Caro"));
assert.ok(p.indexOf("Note: This is the whole book") < p.indexOf("Voice note: Feels like the labs") && p.indexOf("Voice note:") < p.indexOf("Reading chat: Takeaway text"));
assert.ok(p.includes('(on the passage: "Moses was the one man nobody could fire.")'));
assert.ok(p.includes("in reading order (4 of 4)"));
assert.ok(p.includes('- ★ "Moses was the one man'));
assert.ok(!p.includes('- "Takeaway text'));
const many = { ...src, highlights: Array.from({ length: 90 }, (_, i) => hl("m" + i, "Passage " + i, { favourite: i === 89 })) };
const pm = B.promptFor(many);
assert.ok(pm.includes("(60 of 90)") && pm.includes("★ \"Passage 89\"") && pm.includes("Aaron hasn't written any notes"));
assert.ok(!pm.includes('"Passage 70"'));   // cut: favourite kept, then reading order

// Claude's reply: text blocks joined, a stray heading dropped, an empty reply is an error.
assert.strictEqual(B.replyText({ content: [{ type: "text", text: "# How it moved\n\nYou began with power." }] }), "You began with power.");
assert.throws(() => B.replyText({ content: [] }), /empty/);

// The summary survives the canonical form and a merge: the latest one wins whichever side is newer.
const r1 = { text: "old", at: "2026-12-05T00:00:00.000Z", model: "m" }, r2 = { text: "new", at: "2026-12-09T00:00:00.000Z", model: "m" };
assert.deepStrictEqual(CP.canonSource({ ...src, reflection: r1 }).reflection, r1);
assert.strictEqual(CP.canonSource(src).reflection, undefined);
const older = { ...src, updated: "2026-12-01T00:00:00.000Z", reflection: r2 }, newer = { ...src, updated: "2026-12-12T00:00:00.000Z" };
assert.deepStrictEqual(CP.mergeSource(older, newer).reflection, r2);
assert.deepStrictEqual(CP.mergeSource({ ...older, reflection: r1 }, { ...newer, reflection: r2 }).reflection, r2);

console.log("cp-book tests passed");

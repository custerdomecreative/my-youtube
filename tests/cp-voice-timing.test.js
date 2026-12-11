const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true }; global.fetch = async () => { throw new TypeError("offline"); }; global.window = global;
store["gh-token-v1"] = "x";
const SITE = require("path").join(__dirname, "../site/") + "/";
const CP = global.CP = require(SITE + "cp-data.js"); const V = require(SITE + "cp-voice.js");
const files = {};
CP.repo = { root: "commonplace",
  async listDir(path) { const m = new Map(); for (const f of Object.keys(files)) if (f.startsWith(path + "/") && !f.slice(path.length + 1).includes("/")) m.set(f.slice(path.length + 1), "s" + f); return m; },
  async getText(p) { return files[p]; }, async putFile(p, t) { files[p] = t; return { sha: "s" + t.length }; }, async deleteFile(p) { delete files[p]; return true; } };
// Clippings-style book with real times; plus a first-import book (all same time)
const b = CP.ensureSource({ kind: "book", title: "The Power Broker", author: "Robert Caro" });
for (let i = 0; i < 30; i++) b.highlights.push(CP.makeHighlight({ text: `Moses passage number ${i} about parks and bridges and power`, location: `Loc ${i * 50}`, via: "kindle", created: new Date(Date.parse("2026-12-11T09:00:00Z") + i * 60000 * 3).toISOString() }));
CP.saveSource(b); CP.pinNowReading(b.id);
// note spoken 1 minute after highlight 20 (09:60 = 10:00)
files["commonplace/inbox/20261211-100100+0000.txt"] = "wow he really just steamrolled everyone";
let asked = 0;
global.CPSuggest = { hasKey: () => true, api: { key: () => "k", model: () => "m",
  async request(key, body) { asked++; const notes = JSON.parse(body.messages[0].content.split("Notes (JSON):\n")[1]);
    return { content: [{ type: "tool_use", name: "record_notes", input: { notes: notes.map(n => ({ i: n.i, text: "T", matches: [{ p: 0, confidence: "high" }] })) } }] }; },
  toolList(d, t, f) { return d.content[0].input[f]; } } };
(async () => {
  await V.run({ force: true });
  const n = V.list()[0];
  console.log(n.status, n.how, CP.findHighlight(n.hid).h.text);
  assert.strictEqual(n.how, "Highlighted just before you spoke"); assert.match(CP.findHighlight(n.hid).h.text, /number 20 /);
  assert.strictEqual(CP.findHighlight(n.hid).h.note, "T");
  console.log("ok, claude calls:", asked);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

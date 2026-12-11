const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true };
global.fetch = async () => { throw new TypeError("offline"); };
global.window = global;
store["gh-token-v1"] = "x";
const SITE = require("path").join(__dirname, "../site/") + "/";
const CP = global.CP = require(SITE + "cp-data.js");
const V = require(SITE + "cp-voice.js");

// pure
assert.strictEqual(V.parseInboxName("20261211-094215+0000.txt"), "2026-12-11T09:42:15.000Z");
assert.strictEqual(V.parseInboxName("20260611-094215+0100.txt"), "2026-06-11T08:42:15.000Z");
assert.strictEqual(V.parseInboxName("hello.txt"), null);
assert(V.quoteRun("the general who wins a battle makes many calculations um I think this is about planning", "Now the general who wins a battle makes many calculations in his temple ere the battle is fought.") >= 7);
assert.strictEqual(V.quoteRun("I think this is about planning ahead", "Now the general who wins a battle makes many calculations"), 0);

// fake repo
const files = {};
CP.repo = { root: "commonplace",
  async listDir(path) { const m = new Map(); for (const f of Object.keys(files)) if (f.startsWith(path + "/") && !f.slice(path.length + 1).includes("/")) m.set(f.slice(path.length + 1), "sha" + files[f].length + f); return m; },
  async getText(p) { return files[p]; },
  async putFile(p, t) { files[p] = t; return { sha: "sha" + t.length + p }; },
  async deleteFile(p) { delete files[p]; return true; } };

// library: Chip War imported via HTML export after the notes (created later), plus an older book
const later = "2026-12-11T12:00:00.000Z", old = "2026-11-01T10:00:00.000Z";
const chip = CP.ensureSource({ id: "src_chip-war-miller", kind: "book", title: "Chip War", author: "Chris Miller" });
const P = ["ASML spent decades building EUV lithography machines that no one else could make.",
  "Taiwan's TSMC became the foundry for the whole world by refusing to design its own chips.",
  "The Soviet Union tried to copy American chips and was always a generation behind.",
  "Morris Chang believed that manufacturing excellence was a strategy in itself."];
P.forEach((t, i) => chip.highlights.push(CP.makeHighlight({ text: t, location: `Loc ${1000 + i * 100}`, via: "kindle", created: later, note: i === 1 || i === 3 ? "v" : "" })));
CP.saveSource(chip);
const other = CP.ensureSource({ kind: "book", title: "Meditations", author: "Marcus Aurelius" });
other.highlights.push(CP.makeHighlight({ text: "You have power over your mind, not outside events.", location: "Loc 50", via: "kindle", created: old }));
CP.saveSource(other);
CP.pinNowReading(chip.id);

// three voice notes: two for the v marks, one quoting
files["commonplace/inbox/20261211-094215+0000.txt"] = "so um I think the foundry thing is basically the whole model, like they just serve everyone";
files["commonplace/inbox/20261211-095030+0000.txt"] = "this is a really interesting idea about craft being strategy";
files["commonplace/inbox/20261211-093000+0000.txt"] = "the soviet union tried to copy american chips and that never works because you're always behind";

// Claude stub: tidy only, and a high pick
global.CPSuggest = { hasKey: () => true, api: { key: () => "k", model: () => "m",
  async request(key, body) { const notes = JSON.parse(body.messages[0].content.split("Notes (JSON):\n")[1]);
    return { content: [{ type: "tool_use", name: "record_notes", input: { notes: notes.map(n => ({ i: n.i, text: "Tidy: " + n.spoken.slice(0, 20), matches: [] })) } }] }; },
  toolList(d, t, f) { return d.content[0].input[f]; } } };

(async () => {
  await V.run({ force: true });
  const all = V.list();
  assert.strictEqual(all.length, 3);
  const byRaw = s => all.find(n => n.raw.startsWith(s));
  const soviet = byRaw("the soviet"), foundry = byRaw("so um"), craft = byRaw("this is");
  console.log(all.map(n => [n.raw.slice(0, 12), n.status, n.how, n.hid && CP.findHighlight(n.hid).h.text.slice(0, 20)]));
  assert.strictEqual(soviet.status, "matched"); assert.match(CP.findHighlight(soviet.hid).h.text, /Soviet/);
  assert.strictEqual(foundry.status, "matched"); assert.match(CP.findHighlight(foundry.hid).h.text, /TSMC/);
  assert.strictEqual(craft.status, "matched"); assert.match(CP.findHighlight(craft.hid).h.text, /Morris/);
  // marker replaced, raw kept
  const h = CP.findHighlight(foundry.hid).h;
  assert.strictEqual(h.note, "Tidy: so um I think the fo");
  assert(!/^v$/.test(h.note) && h.voice.raw.startsWith("so um") && h.noteEdited);
  assert.deepStrictEqual(Object.keys(files).filter(f => f.includes("inbox")), []);
  assert(files["commonplace/voice.json"]);
  // Kindle re-import must not overwrite the voice note
  const KP = require(SITE + "cp-kindle.js");
  const plan = KP.planImport([{ id: chip.id, title: "Chip War", author: "Chris Miller", items: [{ text: P[1], note: "v", location: "Loc 1100" }] }], CP);
  assert.strictEqual(plan.books[0].noteFill.length, 0);
  // wrong passage -> back to open, original "v" restored
  V.unmatch(foundry.id);
  assert.strictEqual(CP.findHighlight(h.id).h.note, "v");
  assert.strictEqual(V.get(foundry.id).status, "open");
  await V.run({ force: true });
  assert.strictEqual(V.get(foundry.id).status, "open", "rejected passage must not be re-matched");
  assert(!V.get(foundry.id).picks.some(p => p.hid === h.id));
  // a vague note with no clues stays open with picks
  files["commonplace/inbox/20261211-100000+0000.txt"] = "hmm not sure about that";
  await new Promise(r => setTimeout(r, 10));
  await V.run({ force: true });
  const vague = V.list().find(n => n.raw.startsWith("hmm"));
  console.log(vague.status, vague.picks.length, vague.text);
  assert.strictEqual(vague.status, "open"); assert(vague.picks.length >= 1 && vague.picks.length <= 3);
  V.keepAsThought(vague.id);
  assert(CP.getSource(CP.THOUGHTS_ID).highlights.some(x => x.text.startsWith("Tidy: hmm")));
  console.log("all passed");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

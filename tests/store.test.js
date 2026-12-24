// The shared store (site/store.js): merging before saving, retrying when another device wrote first, fetching a file
// again only when it changed, and what the status line says.
const assert = require("assert");
const ls = {};
let room = true;
global.localStorage = { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { if (!room) throw new Error("full"); ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
Object.defineProperty(global, "navigator", { value: { onLine: true }, configurable: true });
ls["gh-token-v1"] = "x";

// A small fake of the GitHub API that checks shas the way GitHub does.
let n = 0, refuse = 0, before = null;
const files = {}, calls = [];
const write = (path, data) => { files[path] = { text: JSON.stringify(data), sha: `sha${++n}` }; };
const reply = (status, body = "") => ({ status, ok: status < 300, text: async () => body, json: async () => JSON.parse(body) });
global.fetch = async (url, opts = {}) => {
  if (refuse) return reply(refuse);
  const p = decodeURIComponent(String(url).replace(/^https:\/\/api\.github\.com\/repos\/custerdomecreative\/my-youtube-state\/?/, "")), method = opts.method || "GET";
  calls.push(`${method} ${p}`);
  if (p === "") return reply(200, "{}");
  const commit = String(n).padStart(40, "0");
  if (p === "commits/HEAD") return opts.headers["If-None-Match"] === `"${commit}"` ? reply(304) : reply(200, commit);
  const path = p.replace(/^contents\//, "");
  if (method === "PUT") {
    if (before) { const f = before; before = null; f(); }        // another device gets in first
    const body = JSON.parse(opts.body);
    if ((files[path] ? files[path].sha : undefined) !== body.sha) return reply(409);
    write(path, JSON.parse(Buffer.from(body.content, "base64").toString()));
    return reply(200, JSON.stringify({ content: { sha: files[path].sha } }));
  }
  if (files[path]) return reply(200, files[path].text);
  const kids = Object.keys(files).filter(f => f.startsWith(path + "/"));
  return kids.length ? reply(200, JSON.stringify(kids.map(f => ({ type: "file", name: f.slice(path.length + 1), sha: files[f].sha })))) : reply(404);
};
const Store = require(require("path").join(__dirname, "../site/store.js"));

(async () => {
  // Text survives the trip, whatever it contains.
  const text = "Fáilte “quotes” 🎮 " + "é".repeat(40000);
  assert.strictEqual(Store.fromB64(Store.toB64(text)), text);

  // ---------- a file written elsewhere ----------
  write("games/prices.json", { day: 1 });
  const prices = Store.file("games/prices.json", "p");
  await Store.checkHead();
  assert.strictEqual(await prices.load(), true);
  assert.deepStrictEqual(prices.get(), { day: 1 });
  // Opened again with nothing changed: one tiny request, no download.
  calls.length = 0;
  const reopened = Store.file("games/prices.json", "p");
  await Store.checkHead();
  assert.strictEqual(await reopened.load(), false);
  assert.deepStrictEqual(reopened.get(), { day: 1 });
  assert.deepStrictEqual(calls, ["GET commits/HEAD"]);
  // Another file in the folder changed: the folder is listed, this file still isn't fetched.
  write("games/other.json", {});
  calls.length = 0;
  await Store.checkHead();
  assert.strictEqual(await prices.load(), false);
  assert.deepStrictEqual(calls, ["GET commits/HEAD", "GET contents/games"]);
  // It changed, but this device is full: used now, and fetched again next time rather than thought up to date.
  write("games/prices.json", { day: 2 });
  room = false;
  await Store.checkHead();
  assert.strictEqual(await prices.load(), true);
  assert.deepStrictEqual(prices.get(), { day: 2 });
  room = true;
  assert.strictEqual(await Store.file("games/prices.json", "p").load(), true);
  // Not there at all.
  assert.strictEqual(await Store.file("games/none.json", "x").load(), false);

  // ---------- a file written from here too ----------
  let mine = {}, sha = null, dirty = false;
  const f = { path: "games/mine.json", message: "Mine", sha: () => sha, setSha: v => { sha = v; }, text: () => JSON.stringify(mine),
    take: r => { mine = { ...r, ...mine }; }, dirty: () => dirty, clean: () => { dirty = false; }, keep() {} };
  const saved = () => JSON.parse(files["games/mine.json"].text);
  const sync = async () => { await Store.checkHead(); await Store.syncFile(f, await Store.shaOf(f.path)); };
  mine = { a: 1 }; dirty = true;
  await sync();
  assert.deepStrictEqual(saved(), { a: 1 }); assert.strictEqual(dirty, false);
  // Nothing to send: nothing written.
  calls.length = 0; await sync();
  assert(!calls.some(c => c.startsWith("PUT")));
  // Another device wrote since: taken in first, and both changes are saved.
  write("games/mine.json", { a: 1, b: 2 });
  mine.c = 3; dirty = true;
  await sync();
  assert.deepStrictEqual(saved(), { a: 1, b: 2, c: 3 });
  // Another device writes at the same moment: merged and tried again.
  mine.d = 4; dirty = true;
  before = () => write("games/mine.json", { ...saved(), e: 5 });
  await sync();
  assert.deepStrictEqual(saved(), { a: 1, b: 2, c: 3, d: 4, e: 5 }); assert.strictEqual(dirty, false);
  // Changed here while it was being sent: still waiting, for the next sync.
  mine.g = 6; dirty = true;
  before = () => { mine.h = 7; };
  await sync();
  assert.strictEqual(dirty, true); assert.strictEqual(saved().h, undefined);
  await sync();
  assert.strictEqual(saved().h, 7); assert.strictEqual(dirty, false);
  // The file was removed: saved again as a new one.
  delete files["games/mine.json"]; n++;
  mine.i = 8; dirty = true;
  await sync();
  assert.strictEqual(saved().i, 8);

  // ---------- the status line ----------
  const said = [];
  let runs = 0, work = async () => { runs++; };
  const s = Store.syncer({ run: () => work(), pending: () => dirty, onStatus: x => said.push(x.state) });
  await Promise.all([s.sync(), s.sync(), s.sync()]);         // asked three times at once: one run, and one more after
  assert.strictEqual(runs, 1);
  assert.deepStrictEqual(said, ["syncing", "synced"]);
  await new Promise(r => setTimeout(r, 1700));
  assert.strictEqual(runs, 2);
  dirty = true; work = async () => { throw new TypeError("Load failed"); };
  await s.sync(); assert.strictEqual(s.status().text, "Offline: saved on this device, will sync");
  work = () => Store.listDir("games/x"); refuse = 401;
  await s.sync(); assert.strictEqual(s.status().state, "setup");
  refuse = 500;
  await s.sync(); assert.strictEqual(s.status().text, "Sync failed: will retry");
  // No token: nothing is asked of GitHub.
  refuse = 0; delete ls["gh-token-v1"]; calls.length = 0;
  await s.sync(); assert.strictEqual(s.status().state, "setup"); assert.deepStrictEqual(calls, []);
  console.log("store: ok");
})().catch(e => { console.error(e); process.exit(1); });

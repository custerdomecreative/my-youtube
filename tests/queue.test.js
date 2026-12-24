// The video queue (site/player.js): playing one video after another in the same player, and syncing the
// queue between devices (site/sync.js).
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const site = f => fs.readFileSync(path.join(__dirname, "../site", f), "utf8");
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64");

function device(files = {}, stored = {}) {
  class Storage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
  const localStorage = new Storage();
  localStorage.setItem("gh-token-v1", "x");
  for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, JSON.stringify(v));
  const events = {}, changes = [];
  const document = { hidden: false, querySelector: () => null, addEventListener: (n, f) => (events[n] = events[n] || []).push(f) };
  const ctx = { Storage, localStorage, document, console, TextEncoder, TextDecoder, atob, btoa, Date, setTimeout: () => 0, clearTimeout() {}, setInterval() {}, location: { reload() {} } };
  ctx.window = ctx; ctx.addEventListener = () => {}; ctx.Event = class { constructor(type) { this.type = type; } };
  ctx.dispatchEvent = e => changes.push(e.type);
  const reply = (status, body) => ({ status, ok: status < 300, headers: { get: () => null }, json: async () => body });
  ctx.fetch = async (url, opts = {}) => {
    const p = url.split("/contents/")[1];
    if (opts.method === "PUT") { files[p] = JSON.parse(Buffer.from(JSON.parse(opts.body).content, "base64")); return reply(200, { content: { sha: "s2" } }); }
    return p === undefined ? reply(200, {}) : files[p] ? reply(200, { sha: "s", content: b64(files[p]) }) : reply(404);
  };
  vm.createContext(ctx);
  vm.runInContext(site("store.js"), ctx); vm.runInContext(site("sync.js"), ctx);
  vm.runInContext(site("player.js"), ctx);
  const get = k => JSON.parse(localStorage.getItem(k) || "null");
  const sync = async () => { events.DOMContentLoaded.forEach(f => f()); for (let i = 0; i < 50; i++) await new Promise(setImmediate); };
  return { ctx, files, get, sync, changes };
}
const plain = x => JSON.parse(JSON.stringify(x));   // arrays from the page's own realm
const vid = id => ({ id, title: `Video ${id}`, channel: "C", thumbnail: `t/${id}`, published: "" });

(async () => {
  const d = device({}, { "progress-v1": { c: [120, 1000, { t: "Video c" }, 1] } });
  const { toggleQueue, getQueue, switchTo, playNext } = d.ctx, inQueue = id => vm.runInContext(`inQueue(${JSON.stringify(id)})`, d.ctx);
  toggleQueue(vid("a")); toggleQueue(vid("b")); toggleQueue(vid("c"));
  assert.deepStrictEqual(plain(getQueue().map(x => x.id)), ["a", "b", "c"], "oldest added first");
  assert(d.changes.includes("queuechange"), "the page hears about it");
  toggleQueue(vid("b"));
  assert(!inQueue("b"), "tapping again takes it off");
  toggleQueue(vid("b"));

  // A player that has played "a" through to the end moves on to the next in the queue.
  const loads = [];
  const yt = { video: vid("a"), started: true, finished: true, loadVideoById: o => loads.push(o), getCurrentTime: () => 0, getDuration: () => 0 };
  // "a" is still queued, as if it was added while playing: it's skipped.
  playNext(yt);
  assert.deepStrictEqual(plain(loads), [{ videoId: "c", startSeconds: 120 }], "b went to the back when it was re-added; c resumes at its spot");
  assert.strictEqual(yt.video.id, "c");
  assert(!yt.started && !yt.finished && yt.resumePending && yt.resumeAt === 120, "the new video starts fresh, steered to its spot");
  assert.deepStrictEqual(plain(getQueue().map(x => x.id)), ["a", "b"], "the one now playing leaves the queue");

  // Jumping to a queued video mid-way keeps the spot in the one playing.
  Object.assign(yt, { started: true, resumePending: false, getCurrentTime: () => 300, getDuration: () => 900 });
  switchTo(yt, getQueue().find(x => x.id === "b"));
  assert.strictEqual(d.get("progress-v1").c[0], 300, "c keeps its spot");
  assert.deepStrictEqual(plain(loads[1]), { videoId: "b", startSeconds: 0 });
  assert.deepStrictEqual(plain(getQueue().map(x => x.id)), ["a"]);

  // Finishing a video takes it off the queue, like Watch later.
  d.ctx.recordFinish(vid("a"));
  assert.deepStrictEqual(plain(getQueue()), []);
  // Nothing queued: the player just stops.
  playNext(yt);
  assert.strictEqual(loads.length, 2);

  // The queue syncs between devices.
  toggleQueue(vid("x")); toggleQueue(vid("y"));
  await d.sync();
  const other = device({ "state.json": d.files["state.json"] });
  await other.sync();
  assert.deepStrictEqual(other.get("queue-v1").map(x => x.id), ["x", "y"]);
  console.log("queue ok");
})().catch(e => { console.error(e); process.exit(1); });

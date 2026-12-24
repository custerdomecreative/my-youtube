// YouTube watch history: finishing a video in the player (site/player.js), and ticking off videos watched on
// YouTube itself (site/sync.js, from youtube/history.json).
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const site = f => fs.readFileSync(path.join(__dirname, "../site", f), "utf8");
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64");
const DAY = 86400000, now = Date.now();

function device(files = {}, stored = {}) {
  class Storage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
  const localStorage = new Storage();
  localStorage.setItem("gh-token-v1", "x");
  for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, JSON.stringify(v));
  const events = {}, puts = [], timers = [];
  const document = { hidden: false, querySelector: () => null, addEventListener: (n, f) => (events[n] = events[n] || []).push(f) };
  const ctx = { Storage, localStorage, document, console, TextEncoder, TextDecoder, atob, btoa, Date, setTimeout: f => { timers.push(f); return timers.length; }, clearTimeout() {}, setInterval() {}, location: { reload() {} } };
  ctx.window = ctx; ctx.addEventListener = () => {}; ctx.redraws = 0; ctx.onStateSynced = () => { ctx.redraws++; };
  const reply = (status, body) => ({ status, ok: status < 300, headers: { get: () => null }, json: async () => body });
  ctx.fetch = async (url, opts = {}) => {
    const p = url.split("/contents/")[1];
    if (opts.method === "PUT") { puts.push(p); files[p] = JSON.parse(Buffer.from(JSON.parse(opts.body).content, "base64")); return reply(200, { content: { sha: "s2" } }); }
    if (files[p] === "down") throw new Error("offline");
    return p === undefined ? reply(200, {}) : files[p] ? reply(200, { sha: "s", content: b64(files[p]) }) : reply(404);
  };
  vm.createContext(ctx);
  vm.runInContext(site("store.js"), ctx); vm.runInContext(site("sync.js"), ctx);
  const get = k => JSON.parse(localStorage.getItem(k) || "null");
  const sync = async () => { events.DOMContentLoaded.forEach(f => f()); for (let i = 0; i < 50; i++) await new Promise(setImmediate); };
  return { ctx, files, puts, get, sync };
}

(async () => {
  // --- Finishing in the player ---
  const d = device({}, { "later-v1": [{ id: "a" }, { id: "b" }], "watched-v1": ["old"] });
  vm.runInContext(site("player.js"), d.ctx);
  const player = (id, at, extra = {}) => ({ video: { id }, started: true, getCurrentTime: () => at, getDuration: () => 100, ...extra });
  const check = d.ctx.checkFinish;
  check(player("a", 89));
  check(player("a", 95, { started: false }));
  check(player("a", 95, { resumePending: true }));
  check(player("a", 95, { getVideoData: () => ({ isLive: true }) }));
  check(player("a", 0, { getDuration: () => 0 }));
  assert.strictEqual(d.get("finished-v1"), null, "none of those are finishes");
  const p = player("a", 91);
  check(p);
  assert.deepStrictEqual(d.get("finished-v1"), ["a"]);
  assert.deepStrictEqual(d.get("watched-v1"), ["old", "a"]);
  assert.deepStrictEqual(d.get("later-v1").map(x => x.id), ["b"]);
  assert.strictEqual(d.ctx.redraws, 1, "the page re-reads its ticks");
  // Unticked while the video is still playing: stays unticked.
  d.ctx.localStorage.setItem("watched-v1", '["old"]');
  check(p);
  assert.deepStrictEqual(d.get("watched-v1"), ["old"]);
  // A tick by hand isn't a finish.
  d.ctx.localStorage.setItem("watched-v1", '["old","byhand"]');
  await d.sync();
  assert.deepStrictEqual(Object.keys(d.files["state.json"].finished), ["a"]);
  assert(d.files["state.json"].finished.a >= now && d.files["state.json"].watched.byhand > 0);

  // --- Watched on YouTube ---
  const item = id => ({ t: now - 5 * DAY, item: { id } });
  const base = () => ({
    watched: { ticked: now - 9 * DAY, untickedAfter: -(now - DAY), untickedBefore: -(now - 9 * DAY) }, read: {},
    videoLater: { queued: item("queued"), requeued: { t: now - DAY, item: { id: "requeued" } } }, gamesVideoLater: { game: item("game") },
    progress: { fresh: { t: now - 5 * DAY, v: [50, 100, { t: "x" }, 1] } },
  });
  const t = now - 2 * DAY;
  const items = { ticked: t, untickedAfter: t, untickedBefore: t, queued: t, requeued: t, game: t, fresh: t, ancient: now - 29 * DAY };
  const files = { "state.json": base(), "youtube/history.json": { items } };
  const y = device(files);
  await y.sync();
  const s = files["state.json"];
  assert.deepStrictEqual(y.get("watched-v1").sort(), ["fresh", "game", "queued", "ticked", "untickedBefore"]);
  assert.strictEqual(s.watched.ticked, now - 9 * DAY, "an existing tick is left alone");
  assert(s.watched.untickedAfter < 0, "a later untick wins");
  assert.deepStrictEqual(y.get("later-v1").map(x => x.id), ["requeued"], "saving it again later wins");
  assert.deepStrictEqual(y.get("games-later-v1") || [], []);
  assert.strictEqual(s.gamesVideoLater.game.item, null);
  assert.strictEqual(s.progress.fresh.v, null);
  assert.deepStrictEqual(Object.keys(s.finished), [], "watched on YouTube is never sent back to YouTube");
  assert(y.puts.every(x => x === "state.json"), "the app never writes the Mac's file");
  // Syncing again changes nothing.
  y.puts.length = 0; await y.sync();
  assert.deepStrictEqual(y.puts, []);

  // No file yet, or it can't be read: the rest still syncs.
  for (const missing of [undefined, "down"]) {
    const f = { "state.json": base(), "youtube/history.json": missing };
    const z = device(f); await z.sync();
    assert.deepStrictEqual(z.get("watched-v1"), ["ticked"]);
  }
  console.log("youtube-history ok");
})().catch(e => { console.error(e); process.exit(1); });

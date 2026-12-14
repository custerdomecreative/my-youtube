// Sync with the private repository (site/cp-data.js): an unchanged repository costs one request per sync.
const assert = require("assert");
const store = {};
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
global.navigator = { onLine: true };
global.document = undefined;
store["gh-token-v1"] = "x";

// A tiny fake of the GitHub API: one commit sha, folders of files.
let headSha = "a".repeat(40);
const files = { "commonplace/review.json": "{}", "commonplace/sources/src_one.json": JSON.stringify({ id: "src_one", title: "One", highlights: [], deleted: {} }) };
const calls = [];
const reply = (status, body = "") => ({ status, ok: status >= 200 && status < 300, text: async () => body, json: async () => JSON.parse(body), headers: { get: () => null } });
global.fetch = async (url, opts = {}) => {
  const u = String(url).replace("https://api.github.com/repos/custerdomecreative/my-youtube-state/", "");
  calls.push(`${opts.method || "GET"} ${u}`);
  if (u === "commits/HEAD") return (opts.headers["If-None-Match"] === `"${headSha}"`) ? reply(304) : reply(200, headSha);
  const path = decodeURIComponent(u.replace(/^contents\//, ""));
  if (opts.method === "PUT") { files[path] = "x"; headSha = headSha.replace(/^./, c => String.fromCharCode(c.charCodeAt(0) + 1)); return reply(201, JSON.stringify({ content: { sha: "new" + path } })); }
  if (path in files) return reply(200, files[path]);
  const kids = Object.keys(files).filter(f => f.startsWith(path + "/") && !f.slice(path.length + 1).includes("/"));
  if (kids.length) return reply(200, JSON.stringify(kids.map(f => ({ type: "file", name: f.slice(path.length + 1), sha: "sha:" + f + files[f].length }))));
  return reply(404);
};
const CP = require(require("path").join(__dirname, "../site/cp-data.js"));

(async () => {
  await CP.sync();
  const first = calls.length;
  assert(first >= 3, "first sync lists the folders");
  assert(CP.getSource("src_one"), "pulled the source");

  // Nothing changed: one request, and the voice inbox / clips listings reuse it too.
  calls.length = 0;
  await CP.sync();
  assert.deepStrictEqual(calls, ["GET commits/HEAD"]);
  calls.length = 0;
  const dir = await CP.repo.listDir("commonplace");
  assert(dir.has("review.json"));
  assert.deepStrictEqual(calls, []);

  // Another device wrote: the commit moved, so folders are listed again.
  files["commonplace/sources/src_two.json"] = JSON.stringify({ id: "src_two", title: "Two", highlights: [], deleted: {} });
  headSha = "b".repeat(40);
  calls.length = 0;
  await CP.sync();
  assert(calls.includes("GET contents/commonplace/sources"), "listed again after a change");
  assert(CP.getSource("src_two"), "picked up the other device's source");

  // A write from here forgets the commit: the next listing asks GitHub.
  await CP.repo.putFile("commonplace/voice.json", "{}", null);
  calls.length = 0;
  await CP.repo.listDir("commonplace");
  assert.deepStrictEqual(calls, ["GET contents/commonplace"]);
  console.log("cp-sync-head: ok");
})().catch(e => { console.error(e); process.exit(1); });

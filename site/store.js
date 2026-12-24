// The private repository (custerdomecreative/my-youtube-state): one place for reading, merging and saving files there.
// Ticks (sync.js), the Commonplace Book, the play journal, prices, Collecting and Writing all go through this, so a
// new feature needs only its own merge and a fix here reaches every section.
//
//   Store.contents     one call to GitHub's contents API
//   Store.listDir      name -> sha for a folder; costs nothing while the repository hasn't changed
//   Store.file         a file written elsewhere, kept on this device and fetched again only when it changes
//   Store.syncFile     a file written from here too: take in the other devices' changes, then send ours
//   Store.syncer       when to sync (soon after a change, on opening, leaving, coming back online) and its status line
//
// It never writes to the public repository, and the token it uses stays on this device.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Store = api;
})(this, function () {
  "use strict";
  const REPO = "custerdomecreative/my-youtube-state";
  const API = `https://api.github.com/repos/${REPO}`;
  const TOKEN_KEY = "gh-token-v1";

  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const token = () => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const toB64 = s => { const bytes = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(out); };
  const fromB64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));

  // ---------- GitHub contents API ----------
  const enc = p => p.split("/").map(encodeURIComponent).join("/");
  const auth = () => ({ Authorization: `Bearer ${token()}` });
  // raw: the file itself, however large it grows (the JSON form stops at 1 MB).
  function contents(path, opts = {}, raw = false) {
    if (opts.method && opts.method !== "GET") forget();
    return fetch(`${API}/contents/${enc(path)}`, {
      cache: "no-store", ...opts,
      headers: { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", ...auth(), ...(opts.headers || {}) },
    });
  }
  // "setup": the token is missing, refused, or for the wrong repository. Anything else is worth another try.
  const fail = res => { throw new Error(res.status === 401 || res.status === 403 ? "setup" : "http"); };
  // GitHub answers 404 both for a missing file and for a token without access: ask for the repository itself.
  async function probe() {
    const repo = await fetch(API, { cache: "no-store", headers: auth() });
    if (!repo.ok) throw new Error("setup");
  }

  // "Has anything changed?" in one tiny request: the repository's latest commit (a quick 304 when it hasn't
  // moved). A folder listed at that same commit can't have changed since, so an unchanged repository costs
  // one request per sync instead of one per folder. Any write from here forgets the commit, so the next
  // listing asks GitHub again.
  const HEAD_KEY = "cp-head-v1", DIRS_KEY = "cp-dirs-v1";
  let head = null, writes = 0, checking = null;
  let dirs = lsGet(DIRS_KEY, {});        // folder -> { head, entries: [[name, sha]] }
  function forget() { head = null; writes++; }
  // Sections opening together share one check.
  function checkHead() {
    if (!checking) checking = askHead().finally(() => { checking = null; });
    return checking;
  }
  async function askHead() {
    head = null;
    const at = writes;
    try {
      const last = lsGet(HEAD_KEY, null);
      const res = await fetch(`${API}/commits/HEAD`, {
        cache: "no-store", headers: { Accept: "application/vnd.github.sha", ...auth(), ...(last ? { "If-None-Match": `"${last}"` } : {}) },
      });
      const sha = res.status === 304 ? last : res.ok ? (await res.text()).trim() : "";
      if (/^[0-9a-f]{40}$/.test(sha || "") && at === writes) { head = sha; if (sha !== last) lsSet(HEAD_KEY, sha); }
    } catch (e) { /* folders are listed as before */ }
    return head;
  }

  // name -> blob sha for the files in a folder (empty if the folder doesn't exist yet).
  const listing = new Map();             // folder -> the request on its way, for sections asking at once
  function listDir(path) {
    const memo = dirs[path], at = head;
    if (at && memo && memo.head === at) return Promise.resolve(new Map(memo.entries));
    const key = `${path}@${writes}`;
    if (!listing.has(key)) listing.set(key, listFresh(path).then(map => {
      if (at && head === at) { dirs[path] = { head: at, entries: [...map] }; lsSet(DIRS_KEY, dirs); }
      return map;
    }).finally(() => listing.delete(key)));
    return listing.get(key).then(map => new Map(map));
  }
  async function listFresh(path) {
    const res = await contents(path);
    if (res.status === 404) { await probe(); return new Map(); }
    if (!res.ok) fail(res);
    const list = await res.json();
    return new Map((Array.isArray(list) ? list : []).filter(e => e.type === "file").map(e => [e.name, e.sha]));
  }
  const split = path => { const i = path.lastIndexOf("/"); return [path.slice(0, i), path.slice(i + 1)]; };
  const shaOf = async path => { const [dir, name] = split(path); return (await listDir(dir)).get(name) || null; };

  async function getText(path) { const res = await contents(path, {}, true); if (!res.ok) fail(res); return res.text(); }
  const getJson = async path => JSON.parse(await getText(path) || "{}");
  // { sha } once saved, or { conflict: true } if the file isn't the version we last saw.
  async function putFile(path, text, sha, message) {
    const res = await contents(path, { method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message || "Sync", content: toB64(text), ...(sha ? { sha } : {}) }) });
    if (res.status === 409 || res.status === 422) return { conflict: true };
    if (!res.ok) fail(res);
    return { sha: (await res.json()).content.sha };
  }
  async function deleteFile(path, sha, message) {
    const res = await contents(path, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: message || "Sync", sha }) });
    return res.ok || res.status === 404;
  }

  // ---------- a file written elsewhere ----------
  // Kept in localStorage under `key`. load() fetches it only when its sha has changed, and says whether it did.
  function file(path, key, ok = d => !!d) {
    const SHA = `${key}:sha`;
    let data = lsGet(key, null);
    return {
      get: () => data,
      async load() {
        const sha = await shaOf(path);
        if (!sha || (data && sha === lsGet(SHA, null))) return false;
        const next = await getJson(path);
        if (!ok(next)) return false;
        const changed = !same(next, data);
        data = next;
        // Without room for the file its sha isn't kept either, so it's fetched again next time.
        if (lsSet(key, data)) lsSet(SHA, sha); else try { localStorage.removeItem(SHA); } catch (e) {}
        return changed;
      },
    };
  }

  // ---------- a file written from here too ----------
  // f: { path, message, sha(), setSha(sha), text(), take(remote), dirty(), clean(), keep() }
  //   take(remote)  merge the other devices' copy into ours; mark ours dirty if it has something theirs hasn't
  //   text()        what to save;  keep()  store ours, its sha and whether it's dirty on this device
  // dirSha is the file's sha in the folder's latest listing. Another device's change is always merged, never overwritten.
  async function syncFile(f, dirSha) {
    if (!dirSha) f.setSha(null);
    else if (dirSha !== f.sha()) { f.take(await getJson(f.path)); f.setSha(dirSha); f.keep(); }
    for (let attempt = 0; f.dirty(); attempt++) {
      if (attempt === 3) throw new Error("http");
      const sent = f.text();
      const res = await putFile(f.path, sent, f.sha(), f.message);
      if (res.sha) { f.setSha(res.sha); if (f.text() === sent) f.clean(); f.keep(); return; }   // changed while sending: the next sync has it
      const now = await shaOf(f.path);
      if (now) f.take(await getJson(f.path));
      f.setSha(now); f.keep();
    }
  }

  // ---------- when to sync ----------
  // run() does the work; pending() says whether something here is waiting to be sent; done() is the status once synced.
  function syncer({ run, pending, done = () => "Synced ✓", onStatus = () => {} }) {
    let status = token() ? { state: "idle", text: "" } : { state: "setup", text: "Needs sync set up" };
    let running = null, again = false, timer = null;
    const say = (state, text) => { status = { state, text }; onStatus(status); };
    const soon = ms => { clearTimeout(timer); timer = setTimeout(sync, ms); };
    function sync() {
      clearTimeout(timer);
      if (!token()) { say("setup", "Needs sync set up"); return Promise.resolve(); }
      if (running) { again = true; return running; }
      return (running = go().finally(() => { running = null; if (again) { again = false; soon(1500); } }));
    }
    async function go() {
      say("syncing", "Syncing…");
      try {
        await checkHead();
        await run();
        say("synced", done());
      } catch (e) {
        if (e.message === "setup") say("setup", "Sync needs setup");
        else if (!navigator.onLine || e instanceof TypeError) say("offline", pending() ? "Offline: saved on this device, will sync" : "Offline");
        else say("error", "Sync failed: will retry");
      }
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => { if (document.hidden ? pending() : token()) sync(); });
      window.addEventListener("online", () => sync());
      window.addEventListener("pagehide", () => { if (pending()) sync(); });
    }
    return { sync, soon, status: () => status };
  }

  return { REPO, token, toB64, fromB64, contents, probe, checkHead, listDir, shaOf, getText, getJson, putFile, deleteFile, file, syncFile, syncer };
});

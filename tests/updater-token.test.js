// The Update now button (site/updater.js) when GitHub refuses the saved token: offer to replace it, and
// never lose a token that may still be what keeps sync working.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const code = fs.readFileSync(path.join(__dirname, "../site/updater.js"), "utf8");

// answers: token -> [status, message]; prompts: what's typed, in order (null is Cancel)
async function press(answers, prompts, { stale = false, update } = {}) {
  const store = new Map([["gh-token-v1", "old"], ...(update ? [["gh-actions-token-v1", update]] : [])]), asked = [], alerts = [], tried = [];
  const el = () => ({ classList: { add() {} }, append() {}, replaceWith() {}, addEventListener(n, f) { this[n] = f; } });
  const btn = el(), made = [btn, el()];
  const ctx = {
    Keep: { busy: () => false, okToReload: () => true },
    console, Date, Math, JSON, setInterval() {}, location: { reload() {} },
    setTimeout: (f, ms) => { if (ms < 1000) setImmediate(f); },   // the wait for a started run never ends here
    clearTimeout() {}, addEventListener() {},
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    document: { hidden: false, querySelector: s => s === "header" ? {} : null, getElementById: el, createElement: () => made.shift(), addEventListener() {} },
    alert: t => alerts.push(t), prompt: t => { asked.push(t); return prompts.shift() ?? null; },
    fetch: async (url, opts = {}) => {
      if (url.startsWith("videos.json")) return { json: async () => ({ updated: new Date(stale ? 0 : Date.now()).toISOString() }) };
      if (!url.endsWith("/dispatches")) return { ok: true, status: 200, json: async () => ({ workflow_runs: [] }) };
      const token = opts.headers.Authorization.replace("Bearer ", "");
      tried.push(token);
      const [status, message] = answers[token];
      return { status, ok: status < 300, json: async () => { if (!message) throw new Error("no body"); return { message }; } };
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const settle = async () => { for (let i = 0; i < 50; i++) await new Promise(setImmediate); };
  await settle();
  if (!stale) { await btn.click(); await settle(); }
  return { token: store.get("gh-token-v1"), update: store.get("gh-actions-token-v1"), started: store.has("update-last-v1"), asked, alerts, tried };
}
const refused = [403, "Resource not accessible by personal access token"];

(async () => {
  let r = await press({ old: refused, good: [204] }, [" good "]);
  assert.deepStrictEqual([r.token, r.update, r.started, r.tried], ["old", "good", true, ["old", "good"]], "a token for updates is saved beside the other and used straight away");
  assert(r.asked[0].includes(refused[1]), "GitHub's own reason is shown");

  r = await press({ old: refused }, [null]);
  assert.deepStrictEqual([r.token, r.update, r.started, r.asked.length], ["old", undefined, false, 1], "Cancel changes nothing");

  r = await press({ old: refused, bad: refused }, ["bad", null]);
  assert.deepStrictEqual([r.token, r.update, r.asked.length], ["old", undefined, 2], "a refused one isn't kept");

  r = await press({ old: refused, typo: [401, "Bad credentials"], good: [204] }, ["typo", "good"]);
  assert.deepStrictEqual([r.token, r.update, r.started], ["old", "good", true], "a mistyped one can be tried again");

  r = await press({ mine: [401, "Bad credentials"] }, [], { update: "mine" });
  assert.deepStrictEqual([r.token, r.update, r.alerts.length], ["old", undefined, 1], "an expired update token goes; the one that saves his data stays");

  r = await press({ old: [403, "You have exceeded a secondary rate limit."] }, []);
  assert.deepStrictEqual([r.token, r.asked.length, r.alerts.length], ["old", 0, 1], "a rate limit isn't blamed on the token");

  r = await press({ old: refused }, [], { stale: true });
  assert.deepStrictEqual([r.tried, r.asked, r.alerts], [["old"], [], []], "updates the page starts itself stay silent");

  r = await press({ old: [204] }, []);
  assert.deepStrictEqual([r.started, r.asked.length], [true, 0], "a working token just updates");
  console.log("updater token: ok");
})().catch(e => { console.error(e); process.exit(1); });

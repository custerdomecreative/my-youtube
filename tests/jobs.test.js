// Which automatic jobs count as stopped (site/jobs.js).
const assert = require("assert"), Jobs = require("../site/jobs.js");
const HOUR = 3600000, now = Date.now(), job = id => Jobs.JOBS.find(j => j.id === id);
const judge = (id, fact) => Jobs.judge(job(id), fact, now);
assert.strictEqual(judge("prices", { at: now - 25 * HOUR }), "ok", "a day and a bit is a schedule running late, not a job that has stopped");
assert.strictEqual(judge("prices", { at: now - 49 * HOUR }), "late");
assert.strictEqual(judge("prices", { at: now - 3 * HOUR, failed: now - HOUR }), "failed", "the last run failed");
assert.strictEqual(judge("prices", { at: now - HOUR, failed: now - 3 * HOUR }), "ok", "it has worked since");
assert.strictEqual(judge("backloggd", { at: now - 8 * 24 * HOUR }), "ok");
assert.deepStrictEqual([judge("goodreads", null), judge("goodreads", { at: 0 })], ["unknown", "unknown"], "couldn't look: never called stopped");
console.log("jobs: ok");

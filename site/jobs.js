// When each automatic job last ran, and whether it's late. Shown in Settings; Today also checks twice a day
// so the Menu can say when something has stopped, instead of the app quietly showing old data.
(function (root, make) {
  if (typeof module !== "undefined") module.exports = make(); else root.Jobs = make();
})(this, () => {
  "use strict";
  const HOUR = 3600000, DAY = 24 * HOUR;
  // late: how long after its last run a job counts as stopped, with room for GitHub running schedules late.
  const JOBS = [
    { id: "update", name: "News and videos", when: "Every half hour from 6am to 1am, and when you open the app", workflow: "update.yml", late: 14 * HOUR },
    { id: "upcoming", name: "Upcoming games", when: "Every afternoon", workflow: "upcoming.yml", late: 36 * HOUR },
    { id: "prices", name: "Game prices", when: "Every evening", workflow: "prices.yml", late: 36 * HOUR },
    { id: "collecting", name: "Shelf prices", when: "Every evening", workflow: "collecting.yml", late: 36 * HOUR },
    { id: "goodreads", name: "Goodreads, now reading", when: "Every few hours", workflow: "goodreads.yml", late: 26 * HOUR },
    { id: "backloggd", name: "Backloggd lists", when: "Every Sunday evening, by Claude", late: 9 * DAY },
    { id: "youtube", name: "YouTube history", when: "Weekly, on your Mac", late: 16 * DAY },
  ];
  // fact: { at: when it last worked (ms), failed: when it last failed (ms) }, or null if that couldn't be found out.
  function judge(job, fact, now) {
    if (!fact || !fact.at && !fact.failed) return "unknown";
    if ((fact.failed || 0) > (fact.at || 0)) return "failed";
    return now - fact.at > job.late ? "late" : "ok";
  }
  const pure = { JOBS, judge };
  if (typeof window === "undefined") return pure;

  const KEY = "jobs-trouble-v1", REPO = "custerdomecreative/my-youtube";
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const api = async path => {
    const token = get("gh-actions-token-v1") || get("gh-token-v1");
    const res = await fetch(`https://api.github.com/repos/${path}`, { cache: "no-store", headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  };
  const time = iso => (iso ? new Date(iso).getTime() : 0);
  async function fact(job) {
    if (job.workflow) {
      const runs = (await api(`${REPO}/actions/workflows/${job.workflow}/runs?per_page=15&status=completed`)).workflow_runs || [];
      const last = how => time((runs.find(r => r.conclusion === how) || {}).updated_at);
      return { at: last("success"), failed: last("failure") };
    }
    if (job.id === "backloggd") return { at: time((await fetch(`playing.json?t=${Date.now()}`, { cache: "no-store" }).then(r => r.json())).updated) };
    // The Mac job's own commits: read with the token that saves his data, as the repository is private.
    const token = get("gh-token-v1");
    if (!token) return null;
    const res = await fetch(`https://api.github.com/repos/${REPO}-state/commits?path=youtube/history.json&per_page=1`, { cache: "no-store", headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` } });
    return { at: res.ok ? time(((await res.json())[0] || { commit: { committer: {} } }).commit.committer.date) : 0 };
  }
  async function check() {
    const now = Date.now();
    const rows = await Promise.all(JOBS.map(async job => { const f = await fact(job).catch(() => null); return { ...job, ...f, state: judge(job, f, now) }; }));
    try { localStorage.setItem(KEY, JSON.stringify({ t: now, names: rows.filter(r => r.state === "late" || r.state === "failed").map(r => r.name) })); } catch (e) {}
    window.dispatchEvent(new Event("jobschecked"));
    return rows;
  }
  // From Today: at most every 12 hours, once the page has settled.
  function checkSoon() {
    let last = 0;
    try { last = JSON.parse(get(KEY)).t || 0; } catch (e) {}
    if (get("gh-token-v1") && Date.now() - last > 12 * HOUR) setTimeout(() => check().catch(() => {}), 6000);
  }
  return { ...pure, check, checkSoon };
});

// Games > Upcoming data: the games coming out over the next year, which ones he's tracking or has passed on, and a
// plan of what fits between them.
//
//   games/releases.json        written daily by scripts/upcoming.py from IGDB (its header has the shape)
//   games/upcoming-mine.json   set in the app: { [IGDB id]: { s, t }, hours: { h, t } } merged by time (t).
//                              s: "track" (playing it at launch), "later" (wants it, not at launch), "pass" (not
//                              interested, so it's hidden) or "" (none of these). hours: how much he plays a week
// Both are in the private state repository. Unreleased games on his Backloggd to-play lists (pr-data.js) start out
// tracked; scripts/prices.py also prices the tracked ones, so they're in Buy once they're on sale.
(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? require("./pr-data.js") : root.PW);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.UP = api;
})(this, function (PW) {
  "use strict";
  const FILES = { releases: "games/releases.json", mine: "games/upcoming-mine.json" };
  const LS = { releases: "up-releases-v1", mine: "up-mine-v1", sha: "up-mine-sha-v1", dirty: "up-mine-dirty-v1" };
  const PLATFORMS = { pc: "PC", ps: "PlayStation", switch: "Switch" };
  const HOURS = 7, DAY = 86400000;

  // ---------- pure helpers (tested in tests/up-data.test.js) ----------
  const { isDay, mergeMine } = PW;
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
  const platformsOf = names => Object.keys(PLATFORMS).filter(p => (names || []).some(n => (p === "pc" ? /PC|Mac|Linux/ : p === "ps" ? /PlayStation/ : /Switch/).test(n)));
  const hoursOf = mine => (mine && mine.hours && mine.hours.h) || HOURS;

  // Every upcoming game, with its day (on `platform`, if one is given), where it's coming out and what he's said about it.
  // `list`: his to-play lists, from PW.games(). A day the stores give in Ireland counts over IGDB's.
  function view(releases, list, mine, platform) {
    const his = new Map((list || []).filter(g => g.id && !g.extra).map(g => [String(g.id), g])), out = new Map();
    for (const r of (releases && releases.games) || []) out.set(String(r.id), { ...r, on: r.on || {} });
    for (const [id, g] of his) {
      if (!g.release || g.status === "cancelled") continue;
      const r = out.get(id) || { id: g.id, slug: g.slug, title: g.title, cover: g.cover, url: g.url, about: "", on: {} };
      if (isDay(g.release.date)) {
        if (!Object.values(r.on).includes(g.release.date)) { const on = Object.keys(r.on); r.on = Object.fromEntries((on.length ? on : platformsOf(g.platforms)).map(p => [p, g.release.date])); }
        r.date = g.release.date;
      } else if (!Object.keys(r.on).length) r.text = g.release.text || (g.release.date ? `Expected ${g.release.date}` : r.text);
      out.set(id, r);
    }
    return [...out].map(([id, r]) => {
      const g = his.get(id), said = mine && mine[id], first = Object.values(r.on).sort()[0] || r.date || "";
      return { ...r, id, listed: !!g, date: platform ? r.on[platform] || "" : first, platforms: Object.keys(PLATFORMS).filter(p => r.on[p]),
        state: said ? said.s : g && !g.have && !r.port ? "track" : "" };
    }).filter(r => !platform || r.date || !r.platforms.length);
  }
  const wanted = g => g.state === "track" || g.state === "later";
  // What the calendar shows: his own always, the rest only if they're notable (or everything's asked for).
  const shown = (games, all) => games.filter(g => g.state !== "pass" && (all || g.notable || g.listed || wanted(g)));

  // "2027-01" -> the months from there to the last one with a game in it.
  function months(games, today) {
    const last = games.reduce((m, g) => (g.date && g.date.slice(0, 7) > m ? g.date.slice(0, 7) : m), today.slice(0, 7)), out = [];
    for (let [y, m] = today.split("-").map(Number); out.length < 24; m === 12 ? (y++, m = 1) : m++) {
      out.push(`${y}-${String(m).padStart(2, "0")}`);
      if (out[out.length - 1] >= last) break;
    }
    return out;
  }
  // The days of a month for a grid that starts on Monday: null before the 1st.
  function grid(month) {
    const [y, m] = month.split("-").map(Number), pad = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, n = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return [...Array(pad).fill(null), ...Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  }
  function inWords(today, day) {
    const n = days(today, day);
    return n < 0 ? "Out now" : n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 14 ? `In ${n} days` : n < 60 ? `In ${Math.round(n / 7)} weeks` : `In ${Math.round(n / 30.4)} months`;
  }

  // How long a game takes, as on the Play tab: his time to finish it, unless that's a completionist's figure.
  const length = g => { const f = g.hoursToFinish, a = g.averageHours; return (f && (!a || f <= 2 * a) ? f : a || f) || 0; };
  // The games he'll play at launch in order, with the time before each and what from Up next fits in it.
  //   steps: [{ day, games, gap: { days, hours, after: [games out before it], fits: [Up next games] } }]
  //   busy: { games, days, from } when three or more release days come less than two weeks apart
  // A gap of under three weeks is for the game that has just come out, so nothing else is put in it.
  function plan(games, upNext, hours, today) {
    const launch = games.filter(g => g.state === "track" && g.date > today), dates = [...new Set(launch.map(g => g.date))].sort();
    const on = d => launch.filter(g => g.date === d);
    let left = (upNext || []).filter(length), run = [], best = [];
    const steps = dates.map((day, i) => {
      const n = days(i ? dates[i - 1] : today, day), time = Math.round(n / 7 * hours), fits = [];
      let room = !i || n >= 21 ? time : 0;
      for (const g of left) if (length(g) <= room && fits.length < (i ? 1 : 2)) { fits.push(g); room -= length(g); }
      left = left.filter(g => !fits.includes(g));
      run = i && n < 14 ? [...run, day] : [day];
      if (run.length > best.length) best = run;
      return { day, games: on(day), gap: { days: n, hours: time, after: i ? on(dates[i - 1]) : [], fits } };
    });
    return { steps, busy: best.length > 2 ? { games: best.flatMap(on).length, days: days(best[0], best[best.length - 1]), from: best[0] } : null };
  }

  const pure = { PLATFORMS, HOURS, view, shown, wanted, months, grid, inWords, plan, length, hoursOf, days };
  if (typeof window === "undefined") return pure;

  // ---------- browser part ----------
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const { token } = Store;
  const releases = Store.file(FILES.releases, LS.releases, d => d && Array.isArray(d.games));
  let mine = lsGet(LS.mine, {}), sha = lsGet(LS.sha, null), dirty = lsGet(LS.dirty, false), loaded = false, problem = "";
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(); } catch (e) {} });
  const keep = () => { lsSet(LS.mine, mine); lsSet(LS.sha, sha); lsSet(LS.dirty, dirty); };
  const mineFile = {
    path: FILES.mine, message: "Upcoming: yours", sha: () => sha, setSha: v => { sha = v; }, text: () => JSON.stringify(mine),
    take: remote => { mine = mergeMine(mine, remote); }, dirty: () => dirty, clean: () => { dirty = false; }, keep,
  };
  const syncer = Store.syncer({
    pending: () => dirty,
    async run() {
      const before = JSON.stringify(mine);
      let changed = false;
      try { changed = await releases.load(); problem = ""; } catch (e) { problem = "Couldn't reach the calendar just now, so this is the last copy on this device."; }
      try { await Store.syncFile(mineFile, await Store.shaOf(FILES.mine)); }
      finally { if (!loaded || problem || changed || JSON.stringify(mine) !== before) { loaded = true; emit(); } }
    },
  });
  const load = () => (token() ? syncer.sync() : (loaded = true, emit(), Promise.resolve()));
  function put(key, value) {
    mine = { ...mine, [key]: { ...value, t: Date.now() } };
    dirty = true;
    keep();
    emit();
    if (token()) syncer.soon(3000);   // a few taps in a row are saved together
  }
  return {
    ...pure, load, onChange: f => { listeners.add(f); return () => listeners.delete(f); },
    games: platform => view(releases.get(), PW.games(), mine, platform), has: () => !!releases.get(), updated: () => (releases.get() || {}).updated || "",
    set: (id, s) => put(id, { s }), hours: () => hoursOf(mine), setHours: h => put("hours", { h: Math.max(1, Math.min(60, h)) }), isLoaded: () => loaded, problem: () => problem,
  };
});

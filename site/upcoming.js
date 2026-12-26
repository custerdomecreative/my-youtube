// Games > Upcoming: a calendar of what's coming out, to track or pass on, and a plan of what to play around it (up-data.js).
(() => {
  "use strict";
  const box = document.getElementById("up-cal"), planBox = document.getElementById("up-plan");
  if (!box || !window.UP) return;
  const { load, store } = NewsCore;
  const K = { platform: "up-platform-v1", all: "up-all-v1" };
  const LATER = "later";
  let platform = load(K.platform, ""), all = load(K.all, false), month = "", day = "", view = "", undo = null, undoTimer = null;
  const node = (tag, props, ...kids) => el(tag, props || {}, kids.flat().filter(k => k != null && k !== false && k !== "").map(k => (typeof k === "string" ? document.createTextNode(k) : k)));
  const button = (text, cls, onclick, props) => { const b = node("button", { type: "button", className: cls, ...props }, text); b.addEventListener("click", onclick); return b; };
  const press = (b, on) => { b.setAttribute("aria-pressed", String(!!on)); return b; };
  const say = (iso, opts) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
  const link = g => (g.url ? node("a", { href: g.url, target: "_blank", rel: "noopener" }, g.title) : g.title);
  const and = names => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

  function cover(g) {
    const blank = () => node("div", { className: "cover" });
    if (!g.cover) return blank();
    const img = node("img", { className: "cover", src: g.cover, alt: "", loading: "lazy", referrerPolicy: "no-referrer" });
    img.addEventListener("error", () => img.replaceWith(blank()));
    return img;
  }
  // The page is redrawn after each tap, so whoever's on a keyboard is put back where they were.
  function draw(target, kids) {
    const key = target.contains(document.activeElement) && document.activeElement.dataset.key;
    target.replaceChildren(...kids.filter(Boolean));
    const again = key && target.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (again) again.focus({ preventScroll: true });
  }
  function pass(g) {
    const before = g.state;
    UP.set(g.id, "pass");
    offerUndo(`Passed on ${g.title}.`, () => UP.set(g.id, before));
  }
  function offerUndo(text, back) {
    if (undo) undo.remove();
    clearTimeout(undoTimer);
    undo = node("div", { className: "col-undo", role: "status" }, node("span", {}, text), button("Undo", "tick", () => { undo.remove(); back(); }));
    document.body.append(undo);
    undoTimer = setTimeout(() => undo.remove(), 8000);
  }

  // ---------- Calendar ----------
  const about = g => [g.platforms.map(p => UP.PLATFORMS[p]).join(", "), g.port ? "already out elsewhere or in early access" : "", g.listed ? "on your list" : ""].filter(Boolean).join(" · ");
  function row(g) {
    const on = UP.wanted(g);
    const track = press(button(on ? "Tracking" : "Track", "up-track", () => UP.set(g.id, on ? "" : "track"), { ariaLabel: `Track ${g.title}` }), on);
    track.dataset.key = `track-${g.id}`;
    return node("article", { className: "wl-game up-game" }, cover(g), node("div", { className: "wl-text" }, node("h3", {}, link(g)),
      g.about ? node("p", {}, g.about) : null, node("div", { className: "sub" }, [g.date ? "" : g.text || "No date yet", about(g)].filter(Boolean).join(" · "))),
    node("div", { className: "up-acts" }, track, on ? null : button("Pass", "wl-link", () => pass(g), { ariaLabel: `Pass on ${g.title}` })));
  }
  function gridEl(games, today) {
    const cells = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => node("div", { className: "up-wd", ariaHidden: "true" }, d.slice(0, 1)));
    for (const d of UP.grid(month)) {
      if (!d) { cells.push(node("span")); continue; }
      const out = games.filter(g => g.date === d), mine = out.find(UP.wanted), n = node("i", {}, String(Number(d.slice(8)))), now = d === today ? " now" : "";
      if (!out.length) { cells.push(node("div", { className: `up-day${now}` }, n)); continue; }
      const b = press(button("", `up-day${mine ? " mine" : ""}${now}`, () => { day = day === d ? "" : d; render(); }, { ariaLabel: `${say(d, { day: "numeric", month: "long" })}, ${out.length} ${out.length === 1 ? "game" : "games"}${mine ? `, including ${mine.title}` : ""}` }), day === d);
      b.dataset.key = `day-${d}`;
      if (mine && mine.cover) { const img = node("img", { src: mine.cover, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }); img.addEventListener("error", () => img.remove()); b.append(img); }
      b.append(n);
      if (!mine) b.append(node("span", {}, String(out.length))); else if (out.length > 1) b.append(node("b", {}, `+${out.length - 1}`));
      cells.push(b);
    }
    return node("div", { className: "up-grid" }, cells);
  }
  function empty() {
    const [head, text] = !PW.hasToken() ? ["Sync isn't set up on this device.", "Set it up in Settings (in the Menu) and the calendar shows up here."]
      : UP.isLoaded() ? ["Nothing coming out yet.", UP.problem() || "The calendar fills up once a day."] : ["Loading…", ""];
    return node("div", { className: "empty" }, node("strong", {}, head), text);
  }
  function calendar() {
    const today = PW.today(), every = UP.games(platform), games = UP.shown(every, all);
    if (!UP.games().length) return [empty()];
    const list = UP.months(games, today), stops = [...list, LATER];
    if (!stops.includes(month)) month = list.find(m => games.some(g => g.date >= today && g.date.startsWith(m))) || list[0];
    const at = stops.indexOf(month), later = month === LATER;
    const move = by => { month = stops[at + by]; day = ""; render(); };
    const step = (by, sign, label) => { const b = button(sign, "up-step", () => move(by), { ariaLabel: label, disabled: !stops[at + by] }); b.dataset.key = `step${by}`; return b; };
    const here = games.filter(g => (later ? !g.date : g.date.startsWith(month))), some = day ? here.filter(g => g.date === day) : here;
    const pick = node("select", { className: "channel-filter", ariaLabel: "Platform" }, [["", "All platforms"], ...Object.entries(UP.PLATFORMS)].map(([v, t]) => node("option", { value: v }, t)));
    pick.value = platform;
    pick.dataset.key = "platform";
    pick.addEventListener("change", () => { platform = pick.value; store(K.platform, platform); day = ""; render(); });
    const many = (value, text) => { const b = press(button(text, "", () => { all = value; store(K.all, all); day = ""; render(); }), all === value); b.dataset.key = `all-${value}`; return b; };
    const kids = [];
    if (later) kids.push(...here.sort((a, b) => UP.wanted(b) - UP.wanted(a)).map(row));
    else for (const d of [...new Set(some.map(g => g.date))].sort()) {
      kids.push(node("h2", { className: "section-label up-date" }, say(d, { weekday: "long", day: "numeric", month: "long" }), node("span", {}, UP.inWords(today, d))),
        ...some.filter(g => g.date === d).sort((a, b) => b.listed - a.listed).map(row));
    }
    if (!some.length) kids.push(node("p", { className: "hint up-none" }, later ? "Nothing without a date." : all ? "Nothing this month." : "Nothing notable this month. Everything shows the smaller games too."));
    const passed = every.filter(g => g.state === "pass");
    let gone = null;
    if (passed.length) {
      gone = node("details", { className: "wl-none up-passed" }, node("summary", {}, `Passed (${passed.length})`), passed.map(g => node("div", { className: "wl-had" }, link(g), button("Bring back", "wl-link", () => { if (undo) undo.remove(); UP.set(g.id, ""); }, { ariaLabel: `Bring back ${g.title}` }))));
      gone.open = !!(box.querySelector(".up-passed") || {}).open;
    }
    return [UP.problem() ? node("div", { className: "warn" }, UP.problem()) : null,
      node("div", { className: "up-month" }, step(-1, "‹", "Previous month"), node("h2", { ariaLive: "polite" }, later ? "No date yet" : say(month + "-01", { month: "long", year: "numeric" })), step(1, "›", stops[at + 1] === LATER ? "Games with no date yet" : "Next month")),
      later ? null : gridEl(here, today),
      node("div", { className: "up-bar" }, pick, node("div", { className: "up-seg", role: "group", ariaLabel: "Which games" }, many(false, "Notable"), many(true, "Everything"))),
      ...kids, gone,
      node("p", { className: "hint" }, UP.has() ? `Release dates from IGDB, updated ${ago(UP.updated())}. Notable means among the month's most wanted there.` : "Only the games on your own lists so far. New releases join them once the IGDB key is set up.")];
  }

  // ---------- My plan ----------
  function choice(g) {
    const one = (s, text) => { const b = press(button(text, "", () => UP.set(g.id, s)), g.state === s); b.dataset.key = `${s}-${g.id}`; return b; };
    return node("article", { className: "wl-game up-game" }, cover(g), node("div", { className: "wl-text" }, node("h3", {}, link(g)),
      node("div", { className: "up-seg", role: "group", ariaLabel: `When to play ${g.title}` }, one("track", "At launch"), one("later", "Later"))));
  }
  const fit = g => node("article", { className: "wl-game up-game up-fit" }, cover(g), node("div", { className: "wl-text" }, node("h3", {}, link(g)), node("div", { className: "sub" }, `About ${UP.length(g)} hours, from Up next`)));
  function gapEl({ days, hours, after, fits }) {
    const text = !after.length ? (fits.length ? "Once you're done with what you're playing, there's time for:" : "Time to finish what you're playing. Nothing on Up next is short enough to fit.")
      : fits.length ? "Enough for a new game, or for:" : days < 8 ? `Tight: that's all the time you get with ${and(after.map(g => g.title))}.` : `To play ${and(after.map(g => g.title))}.`;
    return node("div", { className: "up-gap" }, node("strong", {}, `${days < 14 ? `${days} ${days === 1 ? "day" : "days"}` : `${Math.round(days / 7)} weeks`}, about ${hours} ${hours === 1 ? "hour" : "hours"}`), node("p", { className: "sub" }, text), fits.map(fit));
  }
  function planned() {
    const today = PW.today(), hours = UP.hours(), games = UP.games(), mine = games.filter(UP.wanted), now = GM.playing();
    if (!games.length) return [empty()];
    const busyWith = new Set(now.map(g => g.slug)), { steps, busy } = UP.plan(mine, GM.upNext().filter(g => !busyWith.has(g.slug)), hours, today);
    const step = (by, sign, label) => { const b = button(sign, "up-step", () => UP.setHours(hours + by), { ariaLabel: label }); b.dataset.key = `hours${by}`; return b; };
    const later = mine.filter(g => g.state === "later"), undated = mine.filter(g => g.state === "track" && !g.date);
    const stop = (title, cls, ...kids) => node("div", { className: `up-stop${cls}` }, node("h2", {}, title), ...kids);
    return [
      node("div", { className: "up-hours" }, node("p", { ariaLive: "polite" }, `I play about ${hours} ${hours === 1 ? "hour" : "hours"} a week`), node("div", {}, step(-1, "−", "Fewer hours"), step(1, "+", "More hours"))),
      busy ? node("div", { className: "frame up-busy" }, node("strong", {}, `${busy.games} of your games land in ${busy.days} days`), `, from ${say(busy.from, { day: "numeric", month: "long" })}. Leaving one for later would make room.`) : null,
      steps.length ? node("div", { className: "up-line" }, now.length ? stop("Now playing", "", node("div", { className: "up-now" }, now.map(cover))) : null,
        steps.flatMap(s => [gapEl(s.gap), stop(say(s.day, { weekday: "short", day: "numeric", month: "long" }), " out", s.games.map(choice))]))
        : node("div", { className: "empty" }, node("strong", {}, "Nothing planned."), "Track a game in the calendar and it shows up here."),
      ...(later.length ? [node("h2", { className: "section-label" }, "Leaving for later"), node("p", { className: "hint" }, "Buy watches these for a price drop, where the stores can be checked."), ...later.map(choice)] : []),
      ...(undated.length ? [node("h2", { className: "section-label" }, "No date yet"), ...undated.map(row)] : []),
    ];
  }

  function render() {
    if (view === "upcoming") draw(box, calendar());
    else if (view === "plan") draw(planBox, planned());
  }
  window.Upcoming = { show(name) { view = name; if (name) render(); } };
  let soon;
  const renderSoon = () => { clearTimeout(soon); soon = setTimeout(render, 50); };
  UP.onChange(render);
  PW.onChange(renderSoon);
  GM.onChange(() => { if (view === "plan") renderSoon(); });
  Upcoming.show(PART[tab] === "upcoming" ? tab : "");      // the page may have opened here, before this script ran
  UP.load();
})();

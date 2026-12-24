// Today, the front page. Everything here is read on this device: highlights from the Commonplace data
// layer (CP, never sent anywhere), the Watch list and read ticks from this device's storage, and the
// day's stories, which are decrypted here with the key News already saved. Nothing is written except
// what Commonplace itself syncs.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...kids.flat().filter(x => x != null && x !== false));
    return n;
  };
  const load = (key, fallback) => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } };
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const ago = iso => {
    if (!iso) return "";
    const mins = Math.round((Date.now() - new Date(iso)) / 60000);
    if (mins < 60) return `${Math.max(mins, 1)} min ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
    const days = Math.round(hrs / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  };
  const duration = secs => {
    const m = Math.round(secs / 60);
    return m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.max(m, 1)} min`;
  };
  const libraryLink = id => `commonplace.html#library/${encodeURIComponent(id)}`;

  const usable = ({ src, h }) => src.kind !== "thoughts" && h.text && h.text.length >= 25 && h.text.length <= 700
    && (CP.getReview(h.id) || {}).state !== "discarded";

  // ---------- small pieces ----------
  const kicker = (text, cls = "") => el("div", { class: `kicker ${cls}`.trim(), text });
  function cite(src, h, withTags) {
    const where = h.location || (typeof h.page === "number" ? `p. ${h.page}` : "");
    return el("div", { class: "cite" },
      src.author && `${src.author}, `, el("a", { href: libraryLink(src.id) }, el("i", { text: src.title })),
      where && ` · ${where}`, h.favourite && " · ★ Favourite",
      withTags && h.tags.slice(0, 3).map(t => el("span", { class: "chip", text: t })));
  }
  const sizeFor = len => (len <= 140 ? "xl" : len <= 260 ? "l" : len <= 480 ? "m" : "s");
  const quote = (text, cls) => el("blockquote", { class: `quote ${cls}` }, `“${text}”`);
  function setupNote() {
    return el("div", {}, el("p", { class: "quiet", text: "Commonplace Book needs sync set up." }),
      el("a", { class: "link-strong", href: "settings.html", text: "Set it up in Settings →" }));
  }

  // ---------- Commonplace: lead (today's review) and now reading ----------
  let leadId = null;

  function renderLead() {
    const box = $("lead");
    box.replaceChildren();
    if (!CP.hasToken()) return void box.append(kicker("Today's review", "accent"), setupNote());
    if (!ready()) return void box.append(kicker("Today's review", "accent"), el("p", { class: "loading", text: "Loading your library…" }));
    if (!CP.hasHighlightData()) {
      return void box.append(kicker("Today's review", "accent"), el("p", { class: "quote m", text: "Nothing to review yet." }),
        el("div", { class: "actions-row" }, el("a", { class: "btn-ink", href: "commonplace.html#add", text: "Add a highlight →" })));
    }
    const q = CP.dailyQueue();
    const total = q.pending.length + q.done;
    const first = q.pending.length ? CP.findHighlight(q.pending[0]) : null;
    // Between books (nothing pinned as Now reading) the review steps back to one quiet line; the full passage
    // comes back by itself when a book is pinned (by hand, or by starting one on Goodreads).
    const reading = CP.nowReading();
    const quiet = !(reading && reading.pinned);
    box.classList.toggle("quiet", quiet);
    if (quiet) {
      if (first) leadId = first.h.id;
      return void box.append(el("div", { class: "review-line" }, kicker("Today's review", "small"),
        first ? el("a", { href: "commonplace.html#review", text: `${q.pending.length} ${q.pending.length === 1 ? "passage" : "passages"} to review →` })
          : el("span", { class: "quiet", text: total ? "Done for today ✓" : "Nothing due today" })));
    }
    if (first) {
      leadId = first.h.id;
      box.append(
        kicker(`Today's review · ${q.done + 1} of ${total}`, "accent"),
        quote(first.h.text, `${sizeFor(first.h.text.length)} brief`),
        cite(first.src, first.h, true),
        el("div", { class: "actions-row" }, el("a", { class: "btn-ink", href: "commonplace.html#review", text: "Begin today's review →" })));
    } else if (total) {
      // Keep the day's first review passage on the page until tomorrow's set replaces it.
      const pick = q.ids.map(id => CP.findHighlight(id)).find(x => x && usable(x));
      box.append(kicker("Today's review", "accent"), el("h2", { class: "done-head", text: "Done for today" }));
      if (pick) { leadId = pick.h.id; box.append(kicker("From today's review", "small"), quote(pick.h.text, sizeFor(pick.h.text.length)), cite(pick.src, pick.h, true)); }
      box.append(el("a", { class: "link-strong", href: "commonplace.html", text: "Commonplace Book →" }));
    } else {
      box.append(kicker("Today's review", "accent"), el("p", { class: "quote m", text: "Nothing is due today." }),
        el("a", { class: "link-strong", href: "commonplace.html#library", text: "Browse your library →" }));
    }
  }

  function coverEl(src) {
    const ph = () => el("div", { class: "cover ph", "aria-hidden": "true", text: src.title });
    if (!src.cover) return ph();
    const img = el("img", { class: "cover", src: src.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.replaceWith(ph()));
    return img;
  }

  // ---------- Continue: whatever is on the go, side by side at the top ----------
  // The book pinned as Now reading (by hand, or by starting it on Goodreads), the games on Backloggd's Playing
  // shelf, each with a way to add a journal note, and the video last left part-way through.
  let noteOpen = null;   // the game whose note box is open, so a redraw keeps it
  function noteBox(g) {
    const key = `journal:${g.slug}`;   // the same draft as the Games desk's note box
    const ta = Keep.draft(key, el("textarea", { "aria-label": `A note on ${g.title}`, placeholder: "Where you're up to, what you think…" }));
    const save = el("button", { class: "save", type: "button", text: "Save note" });
    const cancel = el("button", { class: "link", type: "button", text: "Cancel" });
    const close = () => { ta.blur(); noteOpen = null; Keep.drop(key); };
    save.addEventListener("click", () => { const text = ta.value; if (!text.trim()) return; close(); GM.addTyped(g.slug, text); renderContinue(); });
    cancel.addEventListener("click", () => { close(); renderContinue(); });
    return el("div", { class: "add-note open" }, el("div", { class: "by", text: `A note on ${g.title}` }), ta, el("div", { class: "row" }, save, cancel));
  }
  // Left part-way: at least a minute in, touched in the last two weeks, not ticked as watched. The newest one.
  function halfWatched() {
    const watched = new Set(load("watched-v1", [])), since = Date.now() - 14 * 86400000;
    const [id, p] = Object.entries(load("progress-v1", {})).filter(([id, p]) => p && p[2] && p[0] >= 60 && p[1] && (p[3] || 0) > since && !watched.has(id)).sort((a, b) => b[1][3] - a[1][3])[0] || [];
    return id && { id, title: p[2].t, thumb: p[2].th, left: p[1] - p[0], games: p[2].s === "games" };
  }
  function renderContinue() {
    const box = $("cont");
    if (box.contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA") return;   // don't take the keyboard away mid-word
    const items = [], reading = CP.hasToken() && ready() && CP.nowReading();
    const item = (cls, href, picture, title, under) => el("li", { class: cls }, el("a", { href }, picture, el("span", { class: "t", text: title })), under || null);
    if (reading && reading.pinned) items.push(item("", libraryLink(reading.src.id), coverEl(reading.src), reading.src.title, reading.src.highlights.length > 0 && el("span", { class: "by", text: plural(reading.src.highlights.length, "highlight") })));
    const games = window.GM ? GM.playing() : [];
    for (const g of games) {
      if (Keep.has(`journal:${g.slug}`)) noteOpen = noteOpen || g.slug;   // a note he hadn't finished
      const add = el("button", { class: "link", type: "button", "aria-expanded": String(noteOpen === g.slug), "aria-label": `Add a note on ${g.title}`, text: "+ Note" });
      add.addEventListener("click", () => { noteOpen = g.slug; renderContinue(); const ta = box.querySelector("textarea"); if (ta) ta.focus(); });
      items.push(item("", "games.html#playing", coverEl({ title: g.title, cover: g.cover }), g.title, add));
    }
    const v = halfWatched();
    if (v) items.push(item("video", `${v.games ? "games" : "watch"}.html?v=${encodeURIComponent(v.id)}`, el("img", { class: "cover", src: v.thumb, alt: "", loading: "lazy" }), v.title, el("span", { class: "by", text: `${duration(v.left)} left` })));
    const open = games.find(g => g.slug === noteOpen), scrolled = (box.querySelector(".cont-items") || {}).scrollLeft || 0;
    box.hidden = !items.length;
    box.replaceChildren(...(items.length ? [kicker("Continue"), el("ul", { class: "cont-items" }, items), open && noteBox(open)].filter(Boolean) : []));
    if (items.length) box.querySelector(".cont-items").scrollLeft = scrolled;
  }

  // The first sync decides what's on this device; wait for it (briefly) before picking today's set, so an empty
  // cache never writes an empty day. After a few seconds, or if offline, show what's saved here.
  let waited = false;
  setTimeout(() => { waited = true; renderCommonplace(); }, 5000);
  function ready() {
    const s = CP.getStatus().state;
    return waited || (s !== "idle" && s !== "syncing");
  }
  function renderCommonplace() { renderLead(); renderContinue(); renderEnd(); }

  // ---------- News ----------
  async function loadStories(prefix) {
    const raw = load("news-key-v1", null);
    if (!raw) return { locked: true };
    try {
      const enc = await DataCache.load(`${prefix}news.enc.json`);
      const key = await crypto.subtle.importKey("raw", b64(raw), { name: "AES-GCM" }, false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(enc.iv) }, key, b64(enc.data));
      return { stories: JSON.parse(new TextDecoder().decode(plain)).stories || [] };
    } catch (e) { return { error: true }; }
  }
  // Which stories are in today's paper lives in paper.js, shared with the News page.
  const readSet = () => new Set(load("news-read-v1", []));
  const laterIds = key => new Set(load(key, []).map(s => s.id));
  const recent = (stories, laterKey) => Paper.recent(stories, readSet(), laterIds(laterKey));
  const todaysPaper = (stories, laterKey) => Paper.todaysPaper(stories, readSet(), laterIds(laterKey));
  const NEWS_SOURCES = Paper.NEWS_SOURCES;
  function minutesToRead(s) {
    if (!Array.isArray(s.text)) return 0;
    const words = s.text.reduce((n, p) => n + (typeof p === "string" ? p
      : Array.isArray(p) ? p.map(r => r[0]).join("") : "").split(/\s+/).filter(Boolean).length, 0);
    return words ? Math.max(1, Math.round(words / 230)) : 0;
  }
  const storyHref = s => (s.text ? `news.html?story=${encodeURIComponent(s.id)}` : s.link);
  const storyAttrs = s => (s.text ? {} : { target: "_blank", rel: "noopener" });
  const sourceLine = s => [s.source, minutesToRead(s) ? `${minutesToRead(s)} min read` : ""].filter(Boolean).join(" · ");

  let newsData = null;
  function renderNews() {
    const box = $("news");
    box.replaceChildren(kicker("News"));
    if (!newsData) return void box.append(el("p", { class: "loading", text: "Loading…" }));
    if (newsData.locked) return void box.append(el("p", { class: "quiet", text: "Enter your news password to see today's stories." }), el("a", { class: "link-strong", href: "news.html", text: "Open News →" }));
    if (newsData.error) return void box.append(el("p", { class: "quiet", text: "News isn't available right now." }), el("a", { class: "link-strong", href: "news.html", text: "Open News →" }));
    const paper = todaysPaper(newsData.stories, "news-later-v1");
    if (!paper.length) return void box.append(el("p", { class: "quiet", text: "You've read today's paper." }), el("a", { class: "link-strong", href: "news.html", text: "All stories →" }));

    const isNews = s => NEWS_SOURCES.has(s.source);
    const lead = paper.find(s => isNews(s) && s.summary && s.summary.trim()) || paper.find(isNews) || paper[0];
    const list = el("div", { class: "frame" });
    box.append(list);
    list.append(el("article", { class: "lead-story" },
      el("a", { class: "h", href: storyHref(lead), ...storyAttrs(lead), text: lead.title }),
      lead.summary && el("p", { class: "sum", text: lead.summary }),
      el("div", { class: "src", text: sourceLine(lead) })));
    // 3 to 5 headlines, no more than two from one source so the front page isn't one site.
    const perSource = { [lead.source]: 1 }, newsHeads = [], extras = paper.filter(s => s !== lead && !isNews(s));
    for (const s of paper) {
      if (s === lead || !isNews(s) || (perSource[s.source] || 0) >= 2) continue;
      perSource[s.source] = (perSource[s.source] || 0) + 1;
      newsHeads.push(s);
    }
    const heads = [];
    for (let i = 0; i < 5; i++) {
      const next = (i === 2 || i === 4) && extras.length ? extras.shift() : newsHeads.shift() || extras.shift();
      if (next) heads.push(next);
    }
    heads.forEach((s, i) => list.append(el("article", { class: `hl${i >= 3 ? " extra" : ""}` },
      el("a", { class: "h", href: storyHref(s), ...storyAttrs(s), text: s.title }), el("div", { class: "src", text: sourceLine(s) }))));
    box.append(el("a", { class: "link-strong", href: "news.html", text: `Today's paper — ${paper.length} ${paper.length === 1 ? "story" : "stories"} →` }));
  }

  // ---------- Games headlines (the Games desk's feeds) ----------
  // The newest unread games stories from the last two days, one per site first, at most three.
  let gamesNews = null;
  function renderGamesNews() {
    const box = $("gnews");
    const picks = [];
    if (gamesNews && gamesNews.stories) {
      const fresh = recent(gamesNews.stories, "games-news-later-v1").slice().sort((a, b) => (a.published < b.published ? 1 : -1));
      const seen = new Set();
      for (const s of fresh) if (picks.length < 3 && !seen.has(s.source)) { seen.add(s.source); picks.push(s); }
      for (const s of fresh) if (picks.length < 3 && !picks.includes(s)) picks.push(s);
    }
    box.hidden = !picks.length;
    const href = s => (s.text ? `games.html?story=${encodeURIComponent(s.id)}` : s.link);
    box.replaceChildren(...(picks.length ? [kicker("Games"),
      el("div", { class: "frame" }, picks.map(s => el("article", { class: "hl" }, el("a", { class: "h", href: href(s), ...storyAttrs(s), text: s.title }), el("div", { class: "src", text: sourceLine(s) })))),
      el("a", { class: "link-strong", href: "games.html#news", text: "Games news →" })] : []));
  }

  // ---------- Up next (a private Backloggd list, with time to beat) and one older journal note a day ----------
  // Time to beat: Backloggd's "to finish" figure, unless it's far above what people actually play (UFO 50's 233
  // hours is for all fifty games), then the average play time.
  const hours = g => {
    const f = g.hoursToFinish, a = g.averageHours;
    const h = f && (!a || f <= 2 * a) ? f : a || f;
    return h ? `About ${h} hr${h === 1 ? "" : "s"} to beat` : "";
  };
  const clip = (t, n) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t);
  function renderPlaying() {
    const box = $("playing");
    if (!window.GM) return;
    const next = GM.upNext().slice(0, 3), note = GM.noteOfTheDay(CP.todayStr());
    const blocks = [];
    if (next.length) blocks.push(el("div", { class: "block" }, kicker("Up next"),
      el("div", { class: "upnext" }, next.map(g => el("a", { href: g.url, target: "_blank", rel: "noopener" },
        coverEl({ title: g.title, cover: g.cover }), el("div", { class: "t", text: g.title }), hours(g) && el("div", { class: "by", text: hours(g) }))))));
    if (note) blocks.push(el("div", { class: "block" }, kicker("From your journal"),
      el("p", { class: "note-quote", text: note.text || note.raw }),
      el("div", { class: "cite" }, "On ", el("a", { href: "games.html#playing" }, el("i", { text: note.title || "a game" })),
        ` · ${new Date(note.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`)));
    box.replaceChildren(...blocks);
  }

  // ---------- Prices on his to-play lists (pr-data.js) ----------
  // One game on sale to put forward, with a way past it when he has it already; under it, anything that has happened
  // in the last few days: a price drop, a release date, a game coming out.
  function renderWish() {
    const box = $("wish");
    if (!window.PW) return;
    const g = PW.deal(), items = PW.news().filter(n => !g || n.game.slug !== g.slug).slice(0, 3);
    box.hidden = !g && !items.length;
    if (box.hidden) return box.replaceChildren();
    const line = (game, ...by) => el("div", { class: "reading" },
      el("a", { href: "games.html#prices", "aria-hidden": "true", tabindex: "-1" }, coverEl({ title: game.title, cover: game.cover })), el("div", {}, el("a", { class: "t", href: "games.html#prices", text: game.title }), ...by));
    const blocks = [kicker(g && g.hit ? "At your price" : g ? "On sale from your lists" : "From your lists")];
    if (g) {
      const b = g.best, ends = b.until && new Date(b.until + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
      const have = el("button", { type: "button", class: "link", text: "I have it, show another" });
      have.addEventListener("click", () => PW.setHave(g.slug, true));
      blocks.push(line(g, el("div", { class: "by" }, el("a", { href: b.url, target: "_blank", rel: "noopener", text: `${PW.euro(b.price)} on ${b.label}` }), `, ${b.cut}% off`),
        el("div", { class: "by", text: [b.as, ends && `Ends ${ends}`].filter(Boolean).join(" · ") }),
        el("div", { class: "add-note" }, have)));
    }
    box.replaceChildren(...blocks, ...items.map(({ game, text }) => line(game, el("div", { class: "by", text }))),
      el("a", { class: "link-strong", href: "games.html#prices", text: "All prices and release dates →" }));
  }

  // ---------- Games of the day (centre column, under Today's review) ----------
  // A game from his Backloggd to-play lists (a new one each day, round the whole list before any comes back) and
  // a game released on this day at least 10 years ago.
  // `src` can be a few addresses to try in turn; the title stands in when none of them loads.
  function art(href, srcs, title) {
    const link = el("a", { class: "art", href, target: "_blank", rel: "noopener", "aria-hidden": "true", tabindex: "-1" });
    const left = [srcs].flat().filter(Boolean);
    const next = () => {
      const src = left.shift();
      if (!src) return link.replaceChildren(el("div", { class: "ph", text: title }));
      const img = el("img", { src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
      img.addEventListener("error", next);
      link.replaceChildren(img);
    };
    next();
    return link;
  }
  // The spotlight shows the cover large, so ask for the double-size copy first.
  const largeCover = src => [src && src.includes("/t_cover_big/") && src.replace("/t_cover_big/", "/t_cover_big_2x/"), src];
  function renderGamesFeature() {
    const box = $("gfeature");
    if (!window.GM) return;
    const day = CP.todayStr(), blocks = [];
    const g = GM.spotlight(day);
    if (g) blocks.push(el("article", { class: "gf otd backlog" }, kicker("From your backlog"), el("div", { class: "otd-body" }, art(g.url, largeCover(g.cover), g.title),
      el("div", {},
        el("h2", {}, el("a", { href: g.url, target: "_blank", rel: "noopener", text: g.title })),
        el("div", { class: "meta", text: [g.year, g.list, hours(g)].filter(Boolean).join(" · ") }),
        g.why && el("p", { class: "why", text: g.why }),
        el("div", { class: "more" }, el("a", { href: g.url, target: "_blank", rel: "noopener", text: "On Backloggd ↗" }))))));
    const otd = GM.onThisDay(day);
    if (otd && otd.game) {
      const o = otd.game, link = "https://en.wikipedia.org/wiki/" + encodeURIComponent(o.wiki);
      const years = Number(day.slice(0, 4)) - o.year;
      blocks.push(el("article", { class: "gf otd" }, kicker("On this day"), el("div", { class: "otd-body" }, art(link, o.image, o.title),
        el("div", {},
          el("h2", {}, el("a", { href: link, target: "_blank", rel: "noopener", text: o.title })),
          el("div", { class: "meta", text: `Released ${o.place ? `in ${o.place} ` : ""}${years} years ago today, ${new Date(day + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long" })} ${o.year}` }),
          o.summary && el("p", { class: "sum", text: o.summary }),
          otd.also.length ? el("div", { class: "also" }, "Also on this day: ", ...otd.also.flatMap((a, i) => [i ? " · " : "",
            el("a", { href: "https://en.wikipedia.org/wiki/" + encodeURIComponent(a.wiki), target: "_blank", rel: "noopener", text: a.title }), ` (${a.year})`])) : null,
          el("div", { class: "more" }, el("a", { href: link, target: "_blank", rel: "noopener", text: "On Wikipedia ↗" }))))));
    } else if (!otd) GM.loadOnThisDay(day).then(o => { if (o && o.game) renderGamesFeature(); });
    box.replaceChildren(...blocks);
    box.hidden = !blocks.length;
  }

  // ---------- Listen and watch ----------
  // One short list: the newest episode of each show and the newest newsletter from the last week, the newest games
  // podcast and games video, and the video saved to Watch Later most recently. Nothing played, read or watched.
  let listenData = null, gamePods = null, gamesVideos = null;
  const MEDIA_ROWS = 6;
  function mediaPicks() {
    const read = readSet(), watched = new Set(load("watched-v1", [])), newest = (a, b) => (a.published < b.published ? 1 : -1);
    const fresh = (data, days, later) => ((data && data.stories) || []).filter(s => !read.has(s.id) && !later.has(s.id) && Date.now() - new Date(s.published) < days * 86400000).sort(newest);
    const picks = [], seen = new Set();
    for (const s of fresh(listenData, 7, laterIds("listen-later-v1"))) if (!seen.has(s.source)) { seen.add(s.source); picks.push({ s }); }
    const pod = fresh(gamePods, 14, new Set())[0];
    if (pod) picks.push({ s: pod });
    const gamesLater = laterIds("games-later-v1"), gv = (gamesVideos || []).find(v => !watched.has(v.id) && !gamesLater.has(v.id));
    if (gv) picks.push({ v: gv, page: "games.html" });
    const saved = load("later-v1", []).filter(v => !watched.has(v.id)).pop();
    if (saved) picks.push({ v: saved, page: "watch.html", saved: true });
    return picks.slice(0, MEDIA_ROWS);
  }
  function renderMedia() {
    const box = $("media"), picks = mediaPicks();
    const line = parts => parts.filter(Boolean).join(" · ");
    box.hidden = !picks.length;
    box.replaceChildren(...(picks.length ? [kicker("Listen and watch"), el("div", { class: "media-items" }, picks.map(({ s, v, page, saved }) => {
      if (v) return el("a", { class: "watch-item", href: `${page}?v=${encodeURIComponent(v.id)}` }, el("img", { class: "thumb small", src: v.thumbnail, alt: "", loading: "lazy" }),
        el("div", {}, el("div", { class: "h", text: v.title }), el("div", { class: "src", text: line([saved ? "Saved" : "New video", v.channel]) })));
      const podcast = s.kind === "podcast", mark = el("span", { class: "thumb small mark", "aria-hidden": "true", text: podcast ? "♪" : "¶" });
      return el("a", { class: "watch-item", ...(podcast ? { href: s.link, target: "_blank", rel: "noopener", "data-played": s.id } : { href: s.text ? `listen.html?story=${encodeURIComponent(s.id)}` : s.link, ...storyAttrs(s) }) }, mark,
        el("div", {}, el("div", { class: "h", text: s.title }), el("div", { class: "src", text: line([s.source, podcast ? s.duration && duration(s.duration) : minutesToRead(s) && `${minutesToRead(s)} min read`, podcast && `${(s.app || "NYT app").replace(/^the /, "")} ↗`]) })));
    })), el("div", { class: "media-links" }, el("a", { href: "listen.html", text: "Listen →" }), el("a", { href: "watch.html", text: "Watch →" }), el("a", { href: "games.html#videos", text: "Games videos →" }))] : []));
  }
  // Opening an episode counts as played (the same synced ticks as Podcasts & Newsletters).
  $("media").addEventListener("click", e => {
    const a = e.target.closest("a[data-played]");
    if (!a) return;
    const ids = load("news-read-v1", []);
    if (!ids.includes(a.dataset.played)) { ids.push(a.dataset.played); try { localStorage.setItem("news-read-v1", JSON.stringify(ids)); } catch (err) {} }
    setTimeout(renderMedia, 300);
  });

  // ---------- The end of the page: only says "up to date" when it's true ----------
  function renderEnd() {
    const left = [];
    if (newsData && newsData.stories) { const n = todaysPaper(newsData.stories, "news-later-v1").length; if (n) left.push(el("a", { href: "news.html", text: `${n} ${n === 1 ? "story" : "stories"} in today's paper` })); }
    if (CP.hasToken() && ready()) { const n = CP.dailyQueue().pending.length; if (n) left.push(el("a", { href: "commonplace.html#review", text: `${plural(n, "passage")} to review` })); }
    $("uptodate").replaceChildren(...(left.length ? ["Still to go: ", left[0], left[1] && " and ", left[1]].filter(Boolean) : newsData ? ["You're up to date. That's today's edition."] : []));
  }

  // ---------- go ----------
  function renderAll() { renderCommonplace(); renderNews(); renderGamesNews(); renderPlaying(); renderWish(); renderGamesFeature(); renderMedia(); }
  renderAll();

  CP.onChange(() => { clearTimeout(renderAll.t); renderAll.t = setTimeout(renderCommonplace, 200); });
  CP.onStatus(() => { clearTimeout(renderAll.t); renderAll.t = setTimeout(renderCommonplace, 200); });
  CP.init();

  loadStories("").then(d => { newsData = d; renderNews(); renderEnd(); });
  loadStories("listen-").then(d => { listenData = d; renderMedia(); });
  loadStories("games-").then(d => { gamesNews = d; renderGamesNews(); });
  loadStories("gamepods-").then(d => { gamePods = d; renderMedia(); });
  DataCache.load("games-videos.json").then(d => { gamesVideos = d.videos || []; renderMedia(); }).catch(() => {});
  if (window.PW) { PW.onChange(renderWish); PW.load(); }
  if (window.GM) { GM.onChange(() => { renderContinue(); renderPlaying(); renderGamesFeature(); }); GM.loadPlaying().then(renderContinue); GM.loadLists(); GM.sync(); }
  DataCache.load("videos.json")
    .then(d => { $("updated").textContent = d.updated ? `Updated ${ago(d.updated)}` : ""; }).catch(() => {});

  if (window.Jobs) Jobs.checkSoon();   // the Menu says so if an automatic job has stopped

  // Back to the page, or a new day: redraw from what's saved on this device.
  const refresh = () => { if (!document.hidden) { renderAll(); } };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pageshow", e => { if (e.persisted) refresh(); });
  // Another device changed something: redraw instead of reloading the page.
  window.onStateSynced = renderAll;
  window.addEventListener("storage", e => { if (/^(watched-v1|later-v1|news-read-v1|news-later-v1|listen-later-v1|games-later-v1|games-news-later-v1|progress-v1)$/.test(e.key || "")) { renderNews(); renderGamesNews(); renderContinue(); renderMedia(); renderEnd(); } });
})();

// The Lectures tab inside Watch: Brandon Sanderson's 2025 lectures on writing (his BYU creative
// writing class), in lecture order. watch.html calls Lectures.show() whenever the address is #lectures.
// The videos come from the Brandon Sanderson channel's catalogue (catalog/<id>.json, built by
// scripts/fetch_catalog.py): every upload titled "... Writing Lecture #N (2025)". Watched ticks and
// Watch Later are shared with the Watch list and the Channels tab.
(() => {
  const CHANNEL = "Brandon Sanderson";
  const LECTURE = /Writing Lecture\s*#\s*(\d+(?:\.\d+)?)\s*\(2025\)/i;
  const KEYS = { watched: "watched-v1", later: "later-v1" };
  const load = (k, fallback) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const getWatched = () => new Set(load(KEYS.watched, []));
  const getLater = () => load(KEYS.later, []);

  let lectures = null;   // [{ id, title, n, ... }] once loaded
  let loading = null;

  function duration(s) {
    if (!s) return "";
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }
  // "The Philosophy of Professional Writing: Brandon Sanderson's Writing Lecture #1 (2025)" -> "The Philosophy of Professional Writing"
  const shortTitle = t => t.replace(/\s*[:\-–—|]?\s*Brandon Sanderson['’]s Writing Lecture.*$/i, "").trim() || t;

  function card(v) {
    const laterBtn = el("button", { className: "tick later" });
    const tick = el("button", { className: "tick" });
    const node = el("article", { className: "card" }, [
      makePlayer(v),
      el("div", { className: "meta" }, [
        el("div", { className: "text" }, [
          el("p", { className: "title", textContent: shortTitle(v.title) }),
          el("div", { className: "sub", textContent: [`Lecture ${v.n}`, duration(v.secs)].filter(Boolean).join(" · ") }),
        ]),
        el("div", { className: "actions" }, [laterBtn, tick, favButton(v), youtubeLink(v)]),
      ]),
    ]);
    function paint() {
      const w = getWatched().has(v.id), l = getLater().some(x => x.id === v.id);
      node.classList.toggle("watched", w);
      tick.textContent = w ? "Watched ✓" : "Mark watched";
      laterBtn.classList.toggle("on", l);
      laterBtn.textContent = l ? "Saved ✓" : "Watch later";
    }
    laterBtn.addEventListener("click", () => {
      let later = getLater();
      if (later.some(x => x.id === v.id)) later = later.filter(x => x.id !== v.id);
      else {
        later.push(v);
        const w = getWatched(); w.delete(v.id); store(KEYS.watched, [...w]);
      }
      store(KEYS.later, later);
      paint();
    });
    tick.addEventListener("click", () => {
      const w = getWatched();
      if (w.has(v.id)) w.delete(v.id);
      else { w.add(v.id); store(KEYS.later, getLater().filter(x => x.id !== v.id)); clearProgress(v.id); }
      store(KEYS.watched, [...w]);
      paint();
      progress();
    });
    paint();
    return node;
  }

  const main = () => document.getElementById("lectures-main");
  function progress() {
    const p = document.getElementById("lectures-progress");
    if (!p || !lectures) return;
    const w = getWatched(), done = lectures.filter(v => w.has(v.id)).length;
    p.textContent = `${lectures.length} lectures · ${done} watched`;
  }
  function message(title, text) {
    main().replaceChildren(el("div", { className: "empty" }, [el("strong", { textContent: title }), document.createTextNode(text)]));
  }

  async function fetchLectures() {
    const index = await fetch(`catalog/index.json?t=${Date.now()}`, { cache: "no-store" }).then(r => r.json());
    const info = (index.channels || []).find(c => c.name === CHANNEL);
    if (!info) return [];
    const data = await fetch(`catalog/${info.id}.json?v=${encodeURIComponent(index.updated || "")}`).then(r => r.json());
    const seen = new Set();
    return data.videos
      .map(([id, title, published, secs, views]) => ({ id, title, published, secs, views, n: (title.match(LECTURE) || [])[1] }))
      .filter(v => v.n && !seen.has(v.n) && seen.add(v.n))
      .map(v => ({ ...v, channel: CHANNEL, thumbnail: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` }))
      .sort((a, b) => parseFloat(a.n) - parseFloat(b.n));
  }

  function draw() {
    if (!lectures.length) return message("No lectures found.", "They'll appear here once the Brandon Sanderson channel's catalogue has been built.");
    main().replaceChildren(
      el("h2", { textContent: "Brandon Sanderson on Writing" }),
      el("p", { className: "lede", textContent: "His 2025 creative writing class at BYU, in lecture order: plot, character, worldbuilding and the business of publishing." }),
      el("div", { className: "result-count", id: "lectures-progress" }),
      el("div", { className: "list" }, lectures.map(card)));
    progress();
  }

  function show() {
    document.title = "Lectures · The Margin";
    if (lectures) return draw();
    message("Loading…", "");
    if (!loading) loading = fetchLectures()
      .then(rows => { lectures = rows; })
      .catch(() => { loading = null; });
    loading.then(() => {
      if (!/^#lectures/.test(location.hash)) return;   // navigated away while loading
      lectures ? draw() : message("Couldn't load the lectures.", "Try again in a bit.");
    });
  }
  window.Lectures = { show };
})();

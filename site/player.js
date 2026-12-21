// Shared by the Watch list, the Channels tab and the AI desk: small helpers and the embedded
// player with its click shields and custom fullscreen button.
if (/[?&]debug\b/.test(location.search)) document.body.classList.add("debug");

function ago(iso) {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function setFsIcon(btn, on) {
  btn.textContent = on ? "✕" : "⤢";
  btn.ariaLabel = on ? "Exit fullscreen" : "Fullscreen";
}
function toggleFullscreen(player, btn) {
  if (player.classList.contains("pseudo-fs")) {
    player.classList.remove("pseudo-fs"); document.body.classList.remove("no-scroll");
    return setFsIcon(btn, false);
  }
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  }
  const pseudo = () => {
    player.classList.add("pseudo-fs"); document.body.classList.add("no-scroll"); setFsIcon(btn, true);
  };
  const request = player.requestFullscreen || player.webkitRequestFullscreen;
  if (!request) return pseudo();  // iPhone: no fullscreen API for page elements
  try {
    const result = request.call(player);
    // Android lets a fullscreen page lock to landscape; desktops just decline.
    const lock = () => { try { screen.orientation.lock("landscape").catch(() => {}); } catch (e) {} };
    if (result && result.then) result.then(lock, pseudo); else lock();
  } catch (e) { pseudo(); }
}
["fullscreenchange", "webkitfullscreenchange"].forEach(evt => document.addEventListener(evt, () => {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  document.querySelectorAll(".player .fs").forEach(b => setFsIcon(b, b.parentElement === fsEl));
  if (!fsEl) try { screen.orientation.unlock(); } catch (e) {}
}));
document.addEventListener("keydown", e => {
  const open = document.querySelector(".player.pseudo-fs");
  if (e.key === "Escape" && open) toggleFullscreen(open, open.querySelector(".fs"));
});


// Videos from the games channels carry section "games" and live on the Games desk (games.html); the Watch
// list's Playing and Favourites tabs show the rest. (Until Dec 2026 the AI channels' videos carried section
// "ai" and lived on an AI desk; saved ones from then still carry it and show in Watch like the rest.)
const isGames = v => v.section === "games";
const isWatch = v => !isGames(v);

// --- Resume where you left off, and the Playing tab ---
// Positions are saved as { videoId: [seconds, duration, details, savedAt] }
// and synced between devices by sync.js. Uses YouTube's iframe player API.
const PROGRESS_KEY = "progress-v1";
function getProgress() { try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}"); } catch (e) { return {}; } }
function writeProgress(all) { try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(all)); } catch (e) {} }
function saveProgress(v, seconds, duration) {
  seconds = Number(seconds) || 0;
  // Under 10 seconds isn't worth remembering, and it's also what the player
  // reports before playback has really started (0). Never let such a reading
  // erase a saved spot: only finishing or "Mark watched" clears it.
  if (seconds < 10) return;
  const all = getProgress();
  // Near the end counts as finished: forget it, so it starts from the beginning next time.
  if (duration && seconds > duration - 20) delete all[v.id];
  else all[v.id] = [Math.floor(seconds), Math.floor(duration || 0),
    { t: v.title, c: v.channel, th: v.thumbnail, p: v.published || "", ...(v.section ? { s: v.section } : {}) }, Date.now()];
  const ids = Object.keys(all);
  if (ids.length > 300) ids.sort((a, b) => (all[a][3] || 0) - (all[b][3] || 0)).slice(0, ids.length - 300).forEach(k => delete all[k]);
  writeProgress(all);
}
function clearProgress(id) {
  const all = getProgress();
  if (id in all) { delete all[id]; writeProgress(all); }
}
// Videos actually watched to the end here (as opposed to ticked off, one by one or in bulk). A weekly job
// on the Mac adds these to YouTube's own watch history. Finishing also ticks the video and takes it off
// Watch Later, as the tick button does.
const FINISHED_KEY = "finished-v1", FINISHED_AT = 0.9;
function recordFinish(v) {
  const get = k => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch (e) { return []; } };
  const put = (k, x) => { try { localStorage.setItem(k, JSON.stringify(x)); } catch (e) {} };
  for (const key of [FINISHED_KEY, "watched-v1"]) {
    const ids = get(key);
    if (!ids.includes(v.id)) put(key, [...ids, v.id]);
  }
  for (const key of ["later-v1", "games-later-v1", QUEUE_KEY]) {
    const list = get(key);
    if (list.some(x => x.id === v.id)) put(key, list.filter(x => x.id !== v.id));
  }
  // The page keeps its own copy of the ticks: have it re-read them, or its next save would undo this one.
  if (typeof window.onStateSynced === "function") window.onStateSynced();
}
// Called while a video plays. Counts once per opened player, so unticking it mid-video sticks.
function checkFinish(yt) {
  if (yt.finished || !yt.started || yt.resumePending) return;
  // A live stream is always "at the end", so it never counts from its position.
  if (yt.getVideoData && (yt.getVideoData() || {}).isLive) return;
  const duration = yt.getDuration();
  if (duration > 0 && yt.getCurrentTime() >= duration * FINISHED_AT) { yt.finished = true; recordFinish(yt.video); }
}
// Partly watched videos, most recently played first.
function getPlaying() {
  return Object.entries(getProgress())
    .filter(([, p]) => p[2])
    .sort((a, b) => (b[1][3] || 0) - (a[1][3] || 0))
    .map(([id, p]) => ({ id, title: p[2].t, channel: p[2].c, thumbnail: p[2].th || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, published: p[2].p, section: p[2].s || "" }));
}
function clock(s) {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(Math.floor(s % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// --- Favourites: videos kept long term (synced by sync.js, never pruned) ---
const FAV_KEY = "favourites-v1";
function getFavourites() { try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); } catch (e) { return []; } }
const isFavourite = id => getFavourites().some(x => x.id === id);
function toggleFavourite(v) {
  let favs = getFavourites();
  if (favs.some(x => x.id === v.id)) favs = favs.filter(x => x.id !== v.id);
  else favs.push({ id: v.id, title: v.title, channel: v.channel, thumbnail: v.thumbnail, published: v.published || "", secs: v.secs || 0, ...(v.section ? { section: v.section } : {}) });
  try { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); } catch (e) {}
}
// --- Queue: videos to play one after another, like YouTube's own queue (synced by sync.js) ---
// Oldest-added first. Works in the players on these pages: when a video ends, the same player loads the
// next one, and the "Up next" list under a playing video shows what's coming. A video leaves the queue
// once it starts playing.
const QUEUE_KEY = "queue-v1";
function getQueue() { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); } catch (e) { return []; } }
function setQueue(list) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(list)); } catch (e) {}
  queueChanged();
}
const inQueue = id => getQueue().some(x => x.id === id);
const queueItem = v => ({ id: v.id, title: v.title, channel: v.channel, thumbnail: v.thumbnail, published: v.published || "", secs: v.secs || 0, ...(v.section ? { section: v.section } : {}) });
function toggleQueue(v) {
  const q = getQueue();
  setQueue(q.some(x => x.id === v.id) ? q.filter(x => x.id !== v.id) : [...q, queueItem(v)]);
}
function removeFromQueue(id) { if (inQueue(id)) setQueue(getQueue().filter(x => x.id !== id)); }
// Redraw every Up next list and queue button, and tell the page (window "queuechange") so it can update its counts.
const queueViews = new Set();
function queueChanged() {
  queueViews.forEach(f => { try { f(); } catch (e) {} });
  try { window.dispatchEvent(new Event("queuechange")); } catch (e) {}
}
window.addEventListener("storage", e => { if (e.key === QUEUE_KEY) queueChanged(); });
// "Add to queue" for any card.
function queueButton(v, onChange) {
  const btn = el("button", { className: "tick queue" });
  const paint = () => { if (!btn.isConnected && btn.dataset.drawn) return queueViews.delete(paint); btn.dataset.drawn = 1; setAction(btn, "queue", inQueue(v.id)); };
  btn.addEventListener("click", () => { toggleQueue(v); if (onChange) onChange(); });
  queueViews.add(paint);
  paint();
  return btn;
}

// Card actions as quiet icon buttons (label kept for screen readers and as a tooltip).
const ACTIONS = {
  later: { off: "Watch later", on: "Saved for later", d: "M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z", fill: true },
  watched: { off: "Mark watched", on: "Watched", d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.2l2.7 2.7L16.2 9.4", fill: false },
  fav: { off: "Favourite", on: "Favourite (on)", d: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z", fill: true },
  queue: { off: "Add to queue", on: "In your queue", d: "M4 6h11M4 11h11M4 16h7M17.5 13v7M14 16.5h7", dOn: "M4 6h11M4 11h11M4 16h7M14.5 17l2.5 2.5 4.5-4.5", fill: false },
  music: { off: "Play in YouTube Music", d: "M9 18V5.5l11-2V16M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z", fill: false },
};
function setAction(btn, kind, on) {
  const a = ACTIONS[kind];
  const label = on ? a.on : a.off;
  btn.classList.add("icon-act", `act-${kind}`);
  btn.classList.toggle("on", !!on);
  btn.setAttribute("aria-label", label);
  btn.title = label;
  if (btn.tagName === "BUTTON") btn.setAttribute("aria-pressed", on ? "true" : "false");
  const filled = on && a.fill;
  btn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${on && a.dOn ? a.dOn : a.d}"></path></svg>`;
}

// A star button for any card. `onChange` lets the page redraw if needed.
function favButton(v, onChange) {
  const btn = el("button", { className: "tick fav" });
  const paint = () => setAction(btn, "fav", isFavourite(v.id));
  btn.addEventListener("click", () => { toggleFavourite(v); paint(); if (onChange) onChange(); });
  paint();
  return btn;
}

let ytApi = null;
function loadYouTubeApi() {
  if (!ytApi) ytApi = new Promise(resolve => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (previous) previous(); resolve(window.YT); };
    document.head.append(Object.assign(document.createElement("script"), { src: "https://www.youtube.com/iframe_api" }));
  });
  return ytApi;
}
const activePlayers = new Set();
// Only players that have actually played are saved: one that was opened but
// never started (autoplay blocked, left straight away) has no real position.
// A player still waiting to reach its resume spot isn't saved either, so a
// restart from 0 can't overwrite the saved position.
function saveAll() {
  activePlayers.forEach(p => {
    if (!p.started || p.resumePending) return;
    try { saveProgress(p.video, p.getCurrentTime(), p.getDuration()); } catch (e) {}
  });
}
// Save when you leave the page or lock the phone, and every few seconds while playing.
document.addEventListener("visibilitychange", () => { if (document.hidden) saveAll(); });
window.addEventListener("pagehide", saveAll);
setInterval(() => activePlayers.forEach(p => {
  try { if (p.getPlayerState() === 1 && !keepResume(p)) { saveProgress(p.video, p.getCurrentTime(), p.getDuration()); checkFinish(p); } } catch (e) {}
}), 5000);

// The embed's start= parameter alone isn't reliable: YouTube sometimes drops
// it (notably when an ad break is blocked, as Brave's shields do) and plays
// from 0 even though the resume bar showed the right spot. So once playback
// begins, check where it actually is and seek to the saved spot if it isn't
// there. Until the spot has been reached, nothing is saved. Returns true while
// the player is still being steered to the resume spot.
// For 20 seconds after reaching it, a jump back to the very start (YouTube
// reloading the video after a skipped ad) is also undone.
function keepResume(yt) {
  if (!yt.resumeAt) return false;
  let at;
  try { at = yt.getCurrentTime(); } catch (e) { return !!yt.resumePending; }
  if (yt.resumePending) {
    if (at >= yt.resumeAt - 3) { yt.resumePending = false; yt.resumeGuardUntil = Date.now() + 20000; return false; }
  } else if (!(Date.now() < yt.resumeGuardUntil && at < 5)) return false;
  if ((yt.resumeSeeks || 0) >= 5) { yt.resumePending = false; yt.resumeAt = 0; return false; }  // give up; don't fight the player forever
  yt.resumeSeeks = (yt.resumeSeeks || 0) + 1;
  yt.resumePending = true;
  try { yt.seekTo(yt.resumeAt, true); } catch (e) {}
  (yt.fixes = yt.fixes || []).push("resume");
  return true;
}

// Debug readout (add ?debug to the address): shows what the YouTube player
// reports, second by second, so a stuck video can be diagnosed from a screenshot.
const STATE_NAMES = { "-1": "unstarted", 0: "ended", 1: "playing", 2: "paused", 3: "buffering", 5: "cued" };
function watchPlayer(yt, iframe, autoplay) {
  const t0 = Date.now(), seen = [];
  const box = el("div", { className: "player-debug" });
  iframe.parentElement.append(box);
  const tick = () => {
    if (!iframe.isConnected) return box.remove();
    let state = "?", at = "?", loaded = "?";
    try { state = STATE_NAMES[yt.getPlayerState()] ?? yt.getPlayerState(); at = yt.getCurrentTime().toFixed(1); loaded = Math.round(yt.getVideoLoadedFraction() * 100) + "%"; } catch (e) {}
    if (seen[seen.length - 1] !== state) seen.push(state);
    box.textContent = `${((Date.now() - t0) / 1000).toFixed(0)}s · ${autoplay ? "autoplay" : "manual"} · ${state} · t=${at} · loaded ${loaded} · ${seen.join("→")} · fixes: ${(yt.fixes || []).join(",") || "none"} · ${document.hidden ? "hidden" : "visible"}`;
  };
  tick();
  setInterval(tick, 1000);
}

// Sometimes YouTube's player accepts "play" but never fetches the video: it
// sits "unstarted" with nothing loaded, showing a black frame (and captions)
// until it's prodded. Watch for that and prod it, gently first: re-seek and
// play, then a playback-speed wiggle (what press-and-hold does), then reload
// the video at the same spot. Each attempt is listed in the ?debug readout.
function unstick(yt, iframe) {
  yt.fixes = [];
  let stuckFor = 0, tries = 0;
  const timer = setInterval(() => {
    if (!iframe.isConnected) return clearInterval(timer);
    let state, loaded, at;
    try { state = yt.getPlayerState(); loaded = yt.getVideoLoadedFraction(); at = yt.getCurrentTime(); } catch (e) { return; }
    // "Unstarted" or "buffering" with nothing loaded. Cued (waiting for a tap),
    // paused and playing are all fine; a hidden page isn't judged.
    const stuck = (state === -1 || state === 3) && !loaded && !document.hidden;
    if (!stuck) { stuckFor = 0; return; }
    if (++stuckFor < 4 || tries >= 3) return;
    stuckFor = 0;
    const from = Math.max(at || 0, yt.resumeAt || 0);
    try {
      if (tries === 0) { yt.seekTo(from, true); yt.playVideo(); }
      else if (tries === 1) { yt.setPlaybackRate(2); setTimeout(() => { try { yt.setPlaybackRate(1); yt.playVideo(); } catch (e) {} }, 600); }
      else { yt.loadVideoById({ videoId: yt.video.id, startSeconds: from }); }
    } catch (e) {}
    yt.fixes.push(["seek", "speed", "reload"][tries++]);
  }, 1000);
}

// A thumbnail that becomes the embedded player when tapped.
function makePlayer(v) {
  const player = el("div", { className: "player" });
  const saved = getProgress()[v.id];
  const resumeAt = saved ? saved[0] : 0;
  const thumb = [el("img", { src: v.thumbnail, alt: "", loading: "lazy" }), el("span", { className: "play" })];
  if (saved) {
    const pct = saved[1] ? Math.min(100, Math.round(saved[0] / saved[1] * 100)) : 0;
    thumb.push(el("span", { className: "resume-label", textContent: `Resume ${clock(saved[0])}` }));
    if (pct) thumb.push(el("span", { className: "progress-bar" }, [el("span", { style: `width:${pct}%` })]));
  }
  const playBtn = el("button", { ariaLabel: saved ? `Resume ${v.title}` : `Play ${v.title}` }, thumb);
  // Load the YouTube player into the card and start it.
  function mount(autoplay) {
    // rel=0 limits end-screen suggestions to the same channel.
    // youtube.com (not youtube-nocookie.com) so a signed-in Premium
    // session can apply where the browser shares YouTube's cookies.
    // fs=0 hides YouTube's own fullscreen button; ours makes the whole
    // player box fullscreen so the shields come along.
    // enablejsapi lets the page read the position, for resuming later.
    const params = new URLSearchParams({ autoplay: autoplay ? 1 : 0, rel: 0, playsinline: 1, modestbranding: 1, fs: 0, enablejsapi: 1, origin: location.origin });
    if (resumeAt) params.set("start", resumeAt);
    const fsBtn = el("button", { className: "fs", ariaLabel: "Fullscreen", textContent: "⤢" });
    fsBtn.addEventListener("click", () => toggleFullscreen(player, fsBtn));
    const iframe = el("iframe", {
      src: `https://www.youtube.com/embed/${v.id}?${params}`, title: v.title,
      allow: "autoplay; encrypted-media; picture-in-picture",
    });
    player.replaceChildren(iframe, el("div", { className: "shield shield-title", ariaHidden: "true" }),
      el("div", { className: "shield shield-logo", ariaHidden: "true" }), fsBtn);
    loadYouTubeApi().then(YT => {
      const yt = new YT.Player(iframe, {
        events: {
          onReady: () => unstick(yt, iframe),
          onStateChange: e => {
            const now = yt.video;   // changes when the queue moves on
            if (e.data === 1) {                                                                     // playing
              if (!yt.started) removeFromQueue(now.id);
              yt.started = true; keepResume(yt);
            }
            if (e.data === 2 && yt.started && !yt.resumePending) saveProgress(now, yt.getCurrentTime(), yt.getDuration());   // paused
            if (e.data === 0) {                                                                     // finished
              clearProgress(now.id);
              if (yt.started && !yt.finished) { yt.finished = true; recordFinish(now); }
              if (yt.started) playNext(yt);
            }
          },
        },
      });
      yt.video = v;
      yt.resumeAt = resumeAt;
      yt.resumePending = resumeAt > 0;
      yt.iframe = iframe; yt.box = player; yt.first = v;
      activePlayers.add(yt);
      upNext(yt);
      if (document.body.classList.contains("debug")) watchPlayer(yt, iframe, autoplay);
    }).catch(() => { /* still plays; just no resume */ });
  }
  playBtn.addEventListener("click", () => mount(true));
  player.append(playBtn);
  return player;
}

// --- Playing through the queue ---
// The next video loads into the same player (YouTube lets a player that's already playing go straight on,
// where a new one would wait for a tap). Its saved spot is used, and resuming and finishing work as usual.
function playNext(yt) {
  const next = getQueue().find(x => x.id !== yt.video.id);
  if (next) switchTo(yt, next);
}
function switchTo(yt, next) {
  // Keep the spot in what was playing, unless it just finished.
  if (yt.started && !yt.resumePending && !yt.finished) try { saveProgress(yt.video, yt.getCurrentTime(), yt.getDuration()); } catch (e) {}
  const saved = getProgress()[next.id], at = saved ? saved[0] : 0;
  Object.assign(yt, { video: next, started: false, finished: false, resumeAt: at, resumePending: at > 0, resumeSeeks: 0, resumeGuardUntil: 0 });
  removeFromQueue(next.id);
  if (yt.iframe) yt.iframe.title = next.title;
  try { yt.loadVideoById({ videoId: next.id, startSeconds: at }); } catch (e) {}
  upNext(yt);
}
// "Up next" under a player: what the queue will play after this video. Once the player has moved on from
// the card's own video, it also says what's playing now, and the card's own title and buttons are hidden
// (they'd be for the wrong video).
function upNext(yt) {
  const player = yt.box;
  if (!player || !player.isConnected) return;
  let box = yt.upNextBox;
  if (!box) {
    box = yt.upNextBox = el("div", { className: "upnext" });
    player.after(box);
    const redraw = () => { if (!box.isConnected) return queueViews.delete(redraw); draw(); };
    queueViews.add(redraw);
  }
  function row(v, label) {
    const play = el("button", { className: "upnext-play", title: `Play ${v.title} now` }, [
      el("img", { src: v.thumbnail || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, alt: "", loading: "lazy" }),
      el("span", { className: "upnext-text" }, [
        el("span", { className: "upnext-title", textContent: v.title }),
        el("span", { className: "upnext-sub", textContent: [label, v.channel].filter(Boolean).join(" · ") }),
      ]),
    ]);
    play.addEventListener("click", () => switchTo(yt, v));
    const remove = el("button", { className: "upnext-remove", textContent: "✕", ariaLabel: `Remove ${v.title} from the queue`, title: "Remove from queue" });
    remove.addEventListener("click", () => removeFromQueue(v.id));
    return el("li", {}, [play, remove]);
  }
  function draw() {
    const moved = yt.video.id !== yt.first.id;
    const card = player.closest(".card");
    if (card) card.classList.toggle("moved-on", moved);
    const q = getQueue().filter(x => x.id !== yt.video.id);
    const parts = [];
    if (moved) {
      const v = yt.video;
      parts.push(el("div", { className: "upnext-now" }, [
        el("span", { className: "upnext-label", textContent: "Now playing" }),
        el("p", { className: "title", textContent: v.title }),
        el("div", { className: "sub", textContent: v.channel || "" }),
      ]));
    }
    if (q.length) {
      const clear = el("button", { className: "upnext-clear", textContent: "Clear" });
      clear.addEventListener("click", () => setQueue([]));
      parts.push(el("div", { className: "upnext-head" }, [
        el("span", { className: "upnext-label", textContent: `Up next · ${q.length}` }), clear,
      ]), el("ol", { className: "upnext-list" }, q.map((v, i) => row(v, i === 0 ? "Plays next" : ""))));
    }
    box.hidden = !parts.length;
    box.replaceChildren(...parts);
  }
  draw();
}

// Opens the video in the YouTube Music app, which plays in the background
// and with the screen locked (a Premium perk the web player doesn't get).
// Shown on touch devices only; see .music-link in style.css.
function musicLink(v) {
  const a = el("a", {
    className: "tick music-link",
    href: `https://music.youtube.com/watch?v=${v.id}`, target: "_blank", rel: "noopener",
  });
  setAction(a, "music", false);
  a.title = "Play in YouTube Music (works with the screen locked)";
  return a;
}

// Opens the video on YouTube itself (the app on a phone, where Premium means
// no ads) at the saved spot. A fallback for when the embedded player won't
// play, e.g. YouTube's "Sign in to confirm that you're not a bot" check.
// The href is filled in at tap time so it picks up the latest saved spot.
function youtubeLink(v) {
  const url = () => {
    const saved = getProgress()[v.id];
    return `https://www.youtube.com/watch?v=${v.id}` + (saved && saved[0] ? `&t=${saved[0]}s` : "");
  };
  const a = el("a", {
    className: "tick music-link yt-link", textContent: "▶ YouTube",
    href: url(), target: "_blank", rel: "noopener",
    title: "Open on YouTube at your saved spot",
  });
  a.addEventListener("click", () => { a.href = url(); });
  return a;
}

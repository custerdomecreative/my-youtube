// Loaded in <head> on every page. Builds the shared chrome of The Margin:
//
//  - Masthead: date, "The Margin", the section bar (desktop) and a ⟳ button
//    (desktop) plus Menu. On phones a tab bar sits at the bottom instead of
//    the section bar.
//  - Search: the magnifying glass by the Menu, or "/" on a keyboard (find.html).
//  - Menu: sync status, Settings, Reload app, and Block 1 hr (only here).
//
//  ⟳ Reload app  - reloads the page from GitHub, skipping cached copies, so
//                  a home-screen app picks up new versions without being
//                  reinstalled. The page also does this by itself when it
//                  notices a new version has been published.
//  Block 1 hour  - hides every page behind a "come back later" screen until
//                  the time is up. Synced to other devices by sync.js.
(() => {
  const BLOCK_KEY = "block-until-v1";
  const BLOCK_MINUTES = 60;
  const build = document.querySelector('meta[name="build"]')?.content || "";
  const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const blockedUntil = () => Number(get(BLOCK_KEY) || 0);
  // Commonplace Book is the healthy alternative to scrolling, so it opts out (<html data-no-block>).
  const isBlocked = () => !document.documentElement.hasAttribute("data-no-block") && blockedUntil() > Date.now();
  const fmt = t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  // --- Block ---
  // Applied before the page draws, so there's no flash of content.
  if (isBlocked()) document.documentElement.classList.add("blocked");

  let screen = null, countdown = null;
  function showBlock() {
    document.documentElement.classList.add("blocked");
    document.querySelectorAll("iframe").forEach(f => f.remove());  // stop anything playing
    if (!document.body) return;
    if (!screen) {
      screen = document.createElement("div");
      screen.className = "blocked-screen";
      screen.innerHTML = '<div><div class="blocked-icon">⏸</div><h1>Taking a break</h1><p class="blocked-until"></p><p class="blocked-left"></p><p><a href="commonplace.html">Open Commonplace Book instead</a></p></div>';
      document.body.append(screen);
    }
    const tick = () => {
      const left = blockedUntil() - Date.now();
      if (left <= 0) return location.reload();
      screen.querySelector(".blocked-until").textContent = `Back at ${fmt(blockedUntil())}.`;
      const mins = Math.ceil(left / 60000);
      screen.querySelector(".blocked-left").textContent = `${mins} minute${mins === 1 ? "" : "s"} to go. Go do something else.`;
    };
    tick();
    clearInterval(countdown);
    countdown = setInterval(tick, 15000);
  }
  function startBlock() {
    const until = Date.now() + BLOCK_MINUTES * 60000;
    if (!confirm(`Block Watch, News and Games until ${fmt(until)}?\n\nThis can't be undone, and it applies to your other devices too.`)) return;
    try { localStorage.setItem(BLOCK_KEY, String(until)); } catch (e) {}
    showBlock();
  }
  // A block started on another device arrives through sync.js.
  setInterval(() => { if (isBlocked() && !screen) showBlock(); }, 5000);

  // --- App kept on the device (sw.js) ---
  // Published builds only, so a local copy is never cached.
  const sw = "serviceWorker" in navigator && build && !build.startsWith("__") ? navigator.serviceWorker : null;
  if (sw) sw.register("sw.js").catch(() => {});
  // Ask the service worker to do something and wait for its answer (null if there is none).
  function askApp(type, ms = 10000) {
    return new Promise(resolve => {
      if (!sw || !sw.controller) return resolve(null);
      const ch = new MessageChannel();
      const t = setTimeout(() => resolve(null), ms);
      ch.port1.onmessage = e => { clearTimeout(t); resolve(e.data); };
      try { sw.controller.postMessage({ type }, [ch.port2]); } catch (e) { clearTimeout(t); resolve(null); }
    });
  }
  // Once the page has settled, freshen the other sections in the background so switching to them is instant.
  window.addEventListener("load", () => setTimeout(() => askApp("warm", 60000), 3000));

  // --- Reload / new versions ---
  async function reloadFresh() {
    document.querySelectorAll(".js-reload").forEach(b => b.classList.add("spinning"));
    await askApp("refresh", 8000);   // fetch the newest copy of every page first
    const url = new URL(location.href);
    url.searchParams.set("r", Date.now());
    location.replace(url.toString());
  }
  let newVersion = false;
  function flagNewVersion() {
    newVersion = true;
    document.querySelectorAll(".js-reload, .js-flag").forEach(b => b.classList.add("attention"));
    document.querySelectorAll(".js-reload").forEach(b => {
      b.setAttribute("aria-label", "New version available: reload app");
      b.title = "New version available: reload app";
    });
    const label = document.querySelector(".js-reload-label");
    if (label) label.textContent = "New version: reload app";
  }
  async function checkVersion(onOpen) {
    if (!build || build.startsWith("__")) return;  // local copy, not a published build
    try {
      const latest = (await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" }).then(r => r.json())).build;
      if (!latest || latest === build) return;
      await askApp("refresh", 8000);   // so the reload opens the new version from the device
      const flag = `reloaded-for-${latest}`;
      let tried = false;
      try { tried = !!sessionStorage.getItem(flag); sessionStorage.setItem(flag, "1"); } catch (e) {}
      if (!tried && (onOpen ? !Keep.typing() : !Keep.busy())) return reloadFresh();   // typing can start while this was checking
      flagNewVersion();
    } catch (e) { /* offline: check again later */ }
  }

  // --- Chrome: masthead, section bar, tab bar, Menu ---
  const ICONS = {
    sync: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6"></path><path d="M20 4v5h-5"></path></svg>',
    menu: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"></path></svg>',
    find: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5L21 21"></path></svg>',
    block: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14"></path></svg>',
    settings: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9"></path><circle cx="16" cy="7" r="2.5"></circle><circle cx="8" cy="17" r="2.5"></circle></svg>',
    tab: d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"></path></svg>`,
  };
  const SECTIONS = {
    today: { label: "Today", tab: "Today", href: "./", icon: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z" },
    book: { label: "Commonplace Book", tab: "Book", href: "commonplace.html", icon: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5zM4 5.5v16" },
    write: { label: "Writing", tab: "Write", href: "writing.html", icon: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4" },
    news: { label: "News", tab: "News", href: "news.html", icon: "M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5" },
    listen: { label: "Podcasts & Newsletters", tab: "Listen", href: "listen.html", icon: "M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H4a1 1 0 0 1-1-1zM21 14h-4v6h3a1 1 0 0 0 1-1z" },
    games: { label: "Games", tab: "Games", href: "games.html", icon: "M8 6h8c3.3 0 6 2.7 6 6v4.2a2.8 2.8 0 0 1-5 1.7L15.2 16H8.8L7 17.9a2.8 2.8 0 0 1-5-1.7V12c0-3.3 2.7-6 6-6zM8 9.5v4M6 11.5h4M15.5 10.5h.01M17.8 12.8h.01" },
    watch: { label: "Watch", tab: "Watch", href: "watch.html", icon: "M3 6h18v12H3zM10 9.5v5l4.5-2.5z" },
  };
  SECTIONS.settings = { label: "Settings" };   // reached from the Menu
  SECTIONS.find = { label: "Search" };         // reached from the magnifying glass
  // Sections kept in the app but left out of the navigation for now. Writing (writing.html) is hidden at
  // Aaron's request (Dec 2026): everything still works and its data is kept; take "write" out of here to bring it back.
  const HIDDEN = new Set(["write"]);
  const DESKTOP_ORDER = ["today", "book", "write", "news", "listen", "games", "watch"].filter(id => !HIDDEN.has(id));
  const PHONE_ORDER = ["book", "write", "news", "today", "listen", "games", "watch"].filter(id => !HIDDEN.has(id));

  function currentSection() {
    const page = location.pathname.split("/").pop();
    if (page === "commonplace.html") return "book";
    if (page === "today.html" || page === "index.html" || page === "") return "today";
    if (page === "writing.html") return "write";
    if (page === "news.html") return "news";
    if (page === "listen.html") return "listen";
    if (page === "games.html") return "games";
    if (page === "settings.html") return "settings";
    if (page === "find.html") return "find";
    return "watch";
  }

  function h(tag, props = {}, html) {
    const el = Object.assign(document.createElement(tag), props);
    if (html != null) el.innerHTML = html;
    return el;
  }

  function dateParts() {
    const now = new Date();
    const f = (opts) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", opts).formatToParts(now).map(p => [p.type, p.value]));
    const l = f({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const s = f({ weekday: "short", day: "numeric", month: "short" });
    return { long: `${l.weekday}, ${l.day} ${l.month} ${l.year}`, short: `${s.weekday} ${s.day} ${s.month}` };
  }

  function syncStatusText() {
    const node = document.querySelector(".sync-status") || document.getElementById("sync-status");
    const t = node?.textContent.trim();
    const app = sw && sw.controller ? " · Saved on this device, opens offline ✓" : "";
    return (t ? `Sync: ${t}` : "Sync: nothing to report yet") + app;
  }

  function buildChrome() {
    document.querySelectorAll("nav.switch:not(.sub)").forEach(n => n.remove());  // old section switch
    const here = currentSection();

    // Top row: date + tools
    const dates = dateParts();
    const date = h("div", { className: "chrome-date" });
    const longEl = h("b", { className: "long", textContent: dates.long });
    const subEl = h("span", { textContent: "Today's edition" });
    const shortEl = h("span", { className: "short", textContent: dates.short });
    date.append(longEl, subEl, shortEl);

    const reloadBtn = h("button", { type: "button", className: "chrome-btn icon reload js-reload", title: "Reload app (get the latest version)" }, ICONS.sync);
    reloadBtn.setAttribute("aria-label", "Reload app");
    reloadBtn.addEventListener("click", () => { if (Keep.okToReload()) reloadFresh(); });

    const menuBtn = h("button", { type: "button", className: "chrome-btn menu js-flag", id: "menu-btn" }, `${ICONS.menu}<span class="lbl">Menu</span>`);
    menuBtn.setAttribute("aria-label", "Menu");
    menuBtn.setAttribute("aria-haspopup", "true");
    menuBtn.setAttribute("aria-expanded", "false");
    menuBtn.setAttribute("aria-controls", "menu-panel");

    const panel = h("div", { className: "menu-panel", id: "menu-panel", hidden: true });
    panel.setAttribute("aria-label", "Menu");
    const status = h("div", { className: "menu-status", role: "status" });
    const reloadItem = h("button", { type: "button", className: "menu-item" }, `${ICONS.sync}<span class="js-reload-label">Reload app</span>`);
    reloadItem.addEventListener("click", () => { if (!Keep.okToReload()) return; reloadItem.classList.add("spinning"); reloadFresh(); });
    const blockItem = h("button", { type: "button", className: "menu-item" }, `${ICONS.block}<span>Block 1 hr</span>`);
    blockItem.addEventListener("click", () => { closeMenu(); startBlock(); });
    // Settings says how many automatic jobs have stopped, from the last check (jobs.js).
    const settingsItem = h("a", { className: "menu-item", href: "settings.html" }, `${ICONS.settings}<span>Settings</span><span class="menu-note"></span>`);
    function paintJobs() {
      let names = [];
      try { names = JSON.parse(get("jobs-trouble-v1")).names || []; } catch (e) {}
      settingsItem.querySelector(".menu-note").textContent = names.length ? `${names.length} ${names.length === 1 ? "job has" : "jobs have"} stopped` : "";
      menuBtn.classList.toggle("dot", names.length > 0);
    }
    paintJobs();
    window.addEventListener("jobschecked", paintJobs);
    panel.append(status, settingsItem, reloadItem, blockItem);

    function openMenu() {
      status.textContent = syncStatusText();
      panel.hidden = false;
      menuBtn.setAttribute("aria-expanded", "true");
    }
    function closeMenu(refocus) {
      if (panel.hidden) return;
      panel.hidden = true;
      menuBtn.setAttribute("aria-expanded", "false");
      if (refocus) menuBtn.focus();
    }
    menuBtn.addEventListener("click", () => (panel.hidden ? openMenu() : closeMenu()));
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(true); });
    document.addEventListener("click", e => { if (!panel.hidden && !e.target.closest(".chrome-tools")) closeMenu(); });
    panel.addEventListener("focusout", e => { if (!panel.hidden && e.relatedTarget && !e.relatedTarget.closest(".chrome-tools")) closeMenu(); });

    const tools = h("div", { className: "chrome-tools" });
    const findBtn = h("a", { className: "chrome-btn icon find", href: "find.html", title: "Search everything ( / )" }, ICONS.find);
    findBtn.setAttribute("aria-label", "Search everything");
    if (here === "find") findBtn.setAttribute("aria-current", "page");
    document.addEventListener("keydown", e => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      e.preventDefault();
      if (here === "find") document.getElementById("find-q").focus(); else location.href = "find.html";
    });
    tools.append(findBtn, reloadBtn, menuBtn, panel);
    const top = h("div", { className: "chrome-top" });
    // Phones, section pages: a small wordmark, and the section's name once its big title scrolls away.
    const mark = h("a", { className: "chrome-mark", href: SECTIONS.today.href, textContent: "The Margin" });
    const title = h("span", { className: "chrome-title", textContent: SECTIONS[here].label });
    title.setAttribute("aria-hidden", "true");
    top.append(date, mark, title, tools);

    // Masthead + section bar (desktop) + double rule
    const mast = h("a", { className: "masthead", href: SECTIONS.today.href, textContent: "The Margin" });
    const bar = h("nav", { className: "sections" });
    bar.setAttribute("aria-label", "Sections");
    DESKTOP_ORDER.forEach(id => {
      const a = h("a", { href: SECTIONS[id].href, textContent: SECTIONS[id].label });
      if (id === here) a.setAttribute("aria-current", "page");
      bar.append(a);
    });
    const chrome = h("div", { className: "chrome" });
    chrome.append(top, mast, bar, h("div", { className: "dbl-rule" }));
    document.body.prepend(chrome);
    document.documentElement.classList.add(`sec-${here}`);
    const bigTitle = document.querySelector(".wrap > header h1");
    if (bigTitle && "IntersectionObserver" in window) {
      new IntersectionObserver(([e]) => chrome.classList.toggle("scrolled", !e.isIntersecting && e.boundingClientRect.top < 80),
        { rootMargin: `-${chrome.offsetHeight}px 0px 0px 0px` }).observe(bigTitle);
    }

    // Phone tab bar
    const tabbar = h("nav", { className: "tabbar" });
    tabbar.style.setProperty("--tabs", PHONE_ORDER.length);
    tabbar.setAttribute("aria-label", "Sections");
    PHONE_ORDER.forEach(id => {
      const s = SECTIONS[id];
      const a = h("a", { href: s.href }, `${ICONS.tab(s.icon)}<span>${s.tab}</span>`);
      if (id === here) a.setAttribute("aria-current", "page");
      tabbar.append(a);
    });
    // Light up the tapped tab straight away, before the next section has loaded.
    tabbar.addEventListener("click", e => {
      const a = e.target.closest("a");
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
      tabbar.querySelectorAll("a").forEach(x => x.removeAttribute("aria-current"));
      a.setAttribute("aria-current", "page");
    });
    window.addEventListener("pageshow", e => {   // back to this page from the browser's memory: put the tab right
      if (!e.persisted) return;
      tabbar.querySelectorAll("a").forEach((x, i) => (PHONE_ORDER[i] === here ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current")));
    });
    document.body.append(tabbar);

    // Keep the date right if the app stays open past midnight.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      const d = dateParts();
      longEl.textContent = d.long;
      shortEl.textContent = d.short;
    });
    if (newVersion) flagNewVersion();
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (isBlocked()) showBlock();
    buildChrome();
    checkVersion(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (isBlocked()) showBlock();
    checkVersion(false);
  });
})();

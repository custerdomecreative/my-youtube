// The article page: a story fills the screen, with Back, text size and the next story at the end.
// Used by News, the Games desk and Listen; storyCard (news-core.js) opens it.
//
// The address says ?story=<id> while one is open, so Back closes it and a reload opens it again. A story
// opened from another page (Today) goes straight back there when it's closed.
const Reader = (() => {
  "use strict";
  const { el, ago, load, store, readerBlocks, setRead, setLater } = NewsCore;
  const SIZE_KEY = "reader-size-v1", SIZES = ["normal", "large", "larger"];
  let page = null, now = null, st = null, order = [], from = null;
  const seen = new Map();   // stories opened here, for the browser's Forward

  const address = id => {
    const u = new URL(location.href);
    if (id) u.searchParams.set("story", id); else u.searchParams.delete("story");
    return u.pathname + u.search + u.hash;
  };
  // The next one worth opening: after this one in the list it came from, unread, with its text here.
  const nextStory = () => order.slice(order.findIndex(s => s.id === now.id) + 1).find(s => s.text && s.id !== now.id && !st.read.has(s.id));
  const inert = on => document.querySelectorAll("body > .chrome, body > .wrap, body > .tabbar").forEach(x => { x.inert = on; });

  function button(cls, text, onclick) {
    const b = el("button", { type: "button", className: cls, textContent: text });
    b.addEventListener("click", onclick);
    return b;
  }
  function draw() {
    const s = now, next = nextStory(), size = SIZES.includes(load(SIZE_KEY, "")) ? load(SIZE_KEY, "") : SIZES[0];
    const later = button("tick later", "", () => { setLater(st, s, !st.later.some(x => x.id === s.id)); paint(); });
    const paint = () => { const on = st.later.some(x => x.id === s.id); later.textContent = on ? "Saved ✓" : "Read later"; later.classList.toggle("on", on); };
    paint();
    const aa = button("rd-btn", "Aa", () => {
      const to = SIZES[(SIZES.indexOf(page.dataset.size) + 1) % SIZES.length];
      store(SIZE_KEY, to); page.dataset.size = to; aa.setAttribute("aria-label", `Text size: ${to}`);
    });
    aa.setAttribute("aria-label", `Text size: ${size}`);
    const back = button("rd-btn rd-back", "‹ Back", close);
    const done = button("btn-main", next ? "Done, next story" : "Done", () => { setRead(st, s, true); if (next) show(next); else close(); });
    page.dataset.size = size;
    page.setAttribute("aria-label", s.title);
    page.replaceChildren(
      el("div", { className: "rd-bar" }, [back, el("span", { className: "rd-src", textContent: s.source }), aa]),
      el("article", { className: "rd-body" }, [
        el("p", { className: "sub", textContent: [s.source, s.published ? ago(s.published) : ""].filter(Boolean).join(" · ") }),
        el("h1", { textContent: s.title }),
        el("div", { className: "reader" }, readerBlocks(s)),
        el("div", { className: "rd-end" }, [
          done,
          ...(next ? [el("p", { className: "rd-next", textContent: `Next: ${next.title}` })] : []),
          el("div", { className: "rd-more" }, [later, ...(next ? [button("tick", "Done, back to the list", () => { setRead(st, s, true); close(); })] : []),
            el("a", { className: "tick", href: s.link, target: "_blank", rel: "noopener", textContent: `Open on ${s.source} ↗` })]),
        ]),
      ]));
    page.scrollTop = 0;
    page.focus({ preventScroll: true });
  }
  function reveal(s) {
    now = s; seen.set(s.id, s);
    if (!page) {
      from = document.activeElement;
      page = el("div", { className: "reader-page" });
      page.tabIndex = -1; page.setAttribute("role", "dialog"); page.setAttribute("aria-modal", "true");
      document.body.append(page);
      document.documentElement.classList.add("reading");
      inert(true);
    }
    draw();
  }
  function hide() {
    if (!page) return;
    page.remove(); page = null;
    document.documentElement.classList.remove("reading");
    inert(false);
    if (from && from.isConnected) from.focus({ preventScroll: true });
    if (typeof window.onStateSynced === "function") window.onStateSynced();   // the list catches up with what was read
  }
  // Move on to another story in the same history entry, so one Back still leaves.
  function show(s) { history.replaceState({ ...history.state, reader: s.id }, "", address(s.id)); reveal(s); }

  // `linked` is a story the address asked for, from Today or after a reload: it already has its history entry.
  function open(s, state, { linked = false } = {}) {
    st = state;
    order = st.list ? st.list().slice() : [];
    if (linked) history.replaceState({ away: cameFromElsewhere(), ...history.state, reader: s.id }, "", address(s.id));   // the first visit knows; a reload may not
    else history.pushState({ reader: s.id, here: true }, "", address(s.id));
    reveal(s);
  }
  function cameFromElsewhere() {
    try { const r = new URL(document.referrer); return r.origin === location.origin && r.pathname !== location.pathname && history.length > 1; } catch (e) { return false; }
  }
  function close() {
    if (!page) return;
    if (history.state && (history.state.here || history.state.away)) {
      history.back();
      setTimeout(() => { if (page && !document.hidden) leave(); }, 700);   // nowhere to go back to after all
    } else leave();
  }
  function leave() { history.replaceState(null, "", address(null)); hide(); }

  window.addEventListener("popstate", () => {
    const id = history.state && history.state.reader;
    if (!id) return hide();
    if (st && seen.has(id) && !(page && now.id === id)) reveal(seen.get(id));
  });
  document.addEventListener("keydown", e => { if (page && e.key === "Escape") close(); });
  return { open, isOpen: () => !!page };
})();

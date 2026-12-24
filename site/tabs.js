// The switch at the top of News, Games and Listen. Each tab has its own place in the page and its own step in
// the history: a tab opens at the top the first time and where you left it after that, and Back goes to the
// tab before. Tapping the tab you're on goes to the top.
//   links: the switch's links   nameOf(link)   show(name)   urlOf(name) -> "#hash" or ""   fromUrl() -> name
const Tabs = {
  // Search (find.js) links to one thing in a long list as ?find=<id>. Lists call this each time they're drawn: the
  // thing stays marked, and is kept in view while the rest of the page arrives, until he scrolls or taps.
  wanted: new URLSearchParams(location.search).get("find"),
  reveal(box) {
    const node = Tabs.wanted && box.offsetParent && box.querySelector(`[data-find="${CSS.escape(Tabs.wanted)}"]`);
    if (!node) return;
    if (Tabs.hold === undefined) {
      Tabs.hold = true;
      const u = new URL(location.href);
      u.searchParams.delete("find");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
      for (const e of ["pointerdown", "wheel", "keydown"]) window.addEventListener(e, () => { Tabs.hold = false; }, { once: true, passive: true });
      setTimeout(() => { Tabs.hold = false; }, 5000);
    }
    node.classList.add("found");
    if (!Tabs.hold) return;
    for (let d = node.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
    requestAnimationFrame(() => node.scrollIntoView({ block: "center" }));
  },
  wire({ links, nameOf, show, urlOf, fromUrl }) {
    let here = fromUrl();
    const left = {};
    function move(name) {
      left[here] = window.scrollY;
      here = name;
      show(name);
      window.scrollTo(0, left[name] || 0);
    }
    function go(name) {
      if (name === here) return window.scrollTo({ top: 0, behavior: "smooth" });
      history.pushState(null, "", location.pathname + location.search + urlOf(name));
      move(name);
    }
    links.forEach(a => a.addEventListener("click", e => { e.preventDefault(); go(nameOf(a)); }));
    window.addEventListener("popstate", () => { const name = fromUrl(); if (name !== here) move(name); });
    return { go, at: name => { here = name; } };   // at: the page changed tab by itself
  },
};

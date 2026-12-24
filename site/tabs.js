// The switch at the top of News, Games and Listen. Each tab has its own place in the page and its own step in
// the history: a tab opens at the top the first time and where you left it after that, and Back goes to the
// tab before. Tapping the tab you're on goes to the top.
//   links: the switch's links   nameOf(link)   show(name)   urlOf(name) -> "#hash" or ""   fromUrl() -> name
const Tabs = {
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

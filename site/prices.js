// Games > Buy: what's on sale, what's coming out, and everything else on his Backloggd to-play lists (pr-data.js).
(() => {
  "use strict";
  const box = document.getElementById("price-list");
  if (!box || !window.PW) return;
  const { load, store } = NewsCore;
  const K = { store: "pw-store-v1", sort: "pw-sort-v1", list: "pw-listpick-v1" };
  let onlyStore = load(K.store, ""), sort = load(K.sort, "cut"), onlyList = load(K.list, ""), editing = null;
  const node = (tag, props, ...kids) => el(tag, props || {}, kids.flat().filter(k => k != null && k !== false && k !== "").map(k => (typeof k === "string" ? document.createTextNode(k) : k)));
  const link = (href, text, cls = "") => node("a", { href, target: "_blank", rel: "noopener", className: cls }, text);
  const shortDay = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

  function cover(g) {
    const blank = () => node("div", { className: "cover" });
    if (!g.cover) return blank();
    const img = node("img", { className: "cover", src: g.cover, alt: "", loading: "lazy", referrerPolicy: "no-referrer" });
    img.addEventListener("error", () => img.replaceWith(blank()));
    return img;
  }
  function targetEl(g) {
    if (editing !== g.slug) {
      const b = node("button", { type: "button", className: "wl-link" }, g.target != null ? `Your price: ${PW.euro(g.target)}` : "Set your price");
      b.addEventListener("click", () => { editing = g.slug; render(); const i = box.querySelector(".wl-target input"); if (i) { i.focus(); i.select(); } });
      return b;
    }
    const input = node("input", { type: "text", inputMode: "decimal", placeholder: "€", value: g.target != null ? String(g.target / 100) : "", ariaLabel: `Your price for ${g.title}, in euro` });
    const save = node("button", { type: "submit", className: "tick" }, "Save");
    const off = node("button", { type: "button", className: "wl-link" }, g.target != null ? "Remove" : "Cancel");
    const form = node("form", { className: "wl-target" }, input, save, off);
    const close = () => { editing = null; };
    form.addEventListener("submit", e => {
      e.preventDefault();
      const cents = PW.parseEuro(input.value);
      if (!cents) { input.setAttribute("aria-invalid", "true"); input.focus(); return; }
      close(); PW.setTarget(g.slug, cents);
    });
    off.addEventListener("click", () => { close(); if (g.target != null) PW.setTarget(g.slug, null); else render(); });
    return form;
  }
  function haveEl(g, text) {
    const b = node("button", { type: "button", className: "wl-link" }, text);
    b.addEventListener("click", () => { editing = null; PW.setHave(g.slug, !g.have); });
    return b;
  }
  function offerLine(o) {
    return node("span", { className: "wl-offer" }, link(o.url, `${o.label} ${PW.euro(o.price)}`), o.cut > 0 ? ` −${o.cut}%` : "", o.plus != null ? `, ${PW.euro(o.plus)} with PS Plus` : "", o.included ? ", or with PS Plus Extra" : "");
  }
  function row(g) {
    const n = rowOf(g);
    n.dataset.find = g.slug;
    return n;
  }
  function rowOf(g) {
    if (g.have) return node("div", { className: "wl-had" }, link(g.url, g.title), haveEl(g, "Watch it again"));
    const b = g.best, rest = g.offers.slice(1);
    const kids = [node("h3", {}, link(g.url, g.title))];
    if (g.release) kids.push(node("div", { className: "wl-when" }, PW.releaseText(g.release, PW.today())));
    if (b) {
      kids.push(node("div", { className: "wl-price" }, node("a", { href: b.url, target: "_blank", rel: "noopener" }, node("strong", {}, PW.euro(b.price)), ` on ${b.label}`),
        b.cut > 0 ? node("span", { className: "wl-cut" }, `−${b.cut}%`) : null, b.cut > 0 ? node("s", { ariaLabel: `was ${PW.euro(b.base)}` }, PW.euro(b.base)) : null));
      const facts = [b.as, b.until ? `Ends ${shortDay(b.until)}` : "", g.lowest ? `Lowest in ${g.lowest} days` : "", b.plus != null ? `${PW.euro(b.plus)} with PS Plus` : "", b.included ? "Included with PS Plus Extra" : ""].filter(Boolean);
      if (facts.length) kids.push(node("div", { className: "sub" }, facts.join(" · ")));
      if (rest.length) kids.push(node("div", { className: "sub wl-also" }, "Also ", rest.flatMap((o, i) => [i ? " · " : "", offerLine(o)])));
    }
    if (g.note) kids.push(node("div", { className: "sub" }, g.note));
    if (editing === g.slug) kids.push(targetEl(g));
    else if (b || g.release) kids.push(node("div", { className: "wl-acts" }, targetEl(g), g.release ? null : haveEl(g, "I have it")));
    return node("article", { className: "wl-game" }, cover(g), node("div", { className: "wl-text" }, kids));
  }
  // The game put forward today, with a way past it when he has it already.
  function dealCard(g) {
    const b = g.best;
    return node("article", { className: "wl-deal frame" }, cover(g), node("div", { className: "wl-text" },
      node("div", { className: "kicker accent" }, g.hit ? "At your price" : "Today's deal"), node("h3", {}, link(g.url, g.title)),
      node("div", { className: "wl-price" }, node("a", { href: b.url, target: "_blank", rel: "noopener" }, node("strong", {}, PW.euro(b.price)), ` on ${b.label}`), node("span", { className: "wl-cut" }, `−${b.cut}%`), node("s", { ariaLabel: `was ${PW.euro(b.base)}` }, PW.euro(b.base))),
      node("div", { className: "sub" }, [b.as, b.until ? `Ends ${shortDay(b.until)}` : ""].filter(Boolean).join(" · ")),
      node("div", { className: "wl-acts" }, haveEl(g, "I have it, show another"))));
  }
  const section = (title, list, of = list.length) => (list.length ? [node("h2", { className: "section-label" }, title, node("span", { className: "count" }, String(of))), ...list.map(row)] : []);

  function picker(label, value, options, change) {
    const s = node("select", { className: "channel-filter", ariaLabel: label }, options.map(([v, t]) => node("option", { value: v }, t)));
    s.value = value;
    s.addEventListener("change", () => change(s.value));
    return s;
  }
  function footer() {
    const p = PW.prices();
    if (!p) return null;
    const down = Object.entries(p.stores || {}).filter(([, s]) => !s.ok).map(([k, s]) => `${PW.STORES[k]} couldn't be checked${s.at ? `, so its prices are from ${shortDay(s.at)}` : " yet"}.`);
    return node("p", { className: "hint" }, `Irish prices, checked ${p.checked === PW.today() ? "today" : shortDay(p.checked)}. ${down.join(" ")}`,
      (p.stores || {}).fanatical ? [" Fanatical sells Steam keys; its prices come from ", link("https://isthereanydeal.com/", "IsThereAnyDeal"), "."] : null);
  }
  let allSale = !!Tabs.wanted;        // whether Everything shows the whole On sale list
  const SOME = 6;
  function render() {
    if (!Buy.view || Buy.view === "collecting") return void box.replaceChildren();
    if (box.contains(document.activeElement) && document.activeElement.tagName === "INPUT" && editing) return;   // don't wipe a price being typed
    if (!PW.hasList()) {
      const [head, text] = !PW.hasToken() ? ["Sync isn't set up on this device.", "Set it up in Settings (in the Menu) and your games show up here."]
        : PW.isLoaded() ? ["No games yet.", PW.problem() || "Your two to-play lists are copied from Backloggd once a week."] : ["Loading…", ""];
      if (Buy.q) Buy.count("prices", 0);
      return void box.replaceChildren(node("div", { className: "empty" }, node("strong", {}, head), text));
    }
    if (Buy.q) {      // a search looks through everything; games also wanted for the shelf show there, with both prices
      const shelf = Buy.view === "buy" ? new Set(COL.games(PW.games()).filter(g => !g.got && g.listed).map(g => g.listed)) : new Set(), order = g => (g.have ? 2 : g.best || g.release ? 0 : 1);
      const found = PW.games().filter(g => Buy.has(g.title) && !shelf.has(g.slug)).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
      Buy.count("prices", found.length);
      return void box.replaceChildren(...section("On your to-play lists", found));
    }
    const all = Buy.view === "buy", picking = Buy.view === "sale";      // the pickers are only on On sale
    const games = PW.games(picking ? onlyStore : "").filter(x => !picking || !onlyList || (x.lists || []).includes(onlyList));
    const g = PW.groups(games, picking ? sort : "cut"), deal = PW.deal(games), dated = g.coming.filter(x => PW.isDay(x.release.date));
    const bar = node("div", { className: "toolbar wl-bar" },
      picker("Store", onlyStore, [["", "All stores"], ...Object.entries(PW.STORES).filter(([s]) => s === onlyStore || ((PW.prices() || {}).stores || {})[s])], v => { onlyStore = v; store(K.store, v); render(); }),
      picker("List", onlyList, [["", "Both lists"], ["modern", "Modern"], ["classics", "Classics"]], v => { onlyList = v; store(K.list, v); render(); }),
      picker("Order", sort, [["cut", "Discount"], ["price", "Cheapest"], ["title", "A to Z"]], v => { sort = v; store(K.sort, v); render(); }));
    const fold = (cls, title, list) => {
      if (!list.length) return null;
      const d = node("details", { className: `wl-none ${cls}` }, node("summary", {}, `${title} (${list.length})`), list.map(row));
      d.open = !!(box.querySelector("." + cls) || {}).open;
      return d;
    };
    const warn = PW.problem() ? node("div", { className: "warn" }, PW.problem()) : null;
    const off = g.sale.filter(x => !(all && deal && x.slug === deal.slug)), some = all && !allSale ? off.slice(0, SOME) : off;
    const more = some.length < off.length ? node("button", { type: "button", className: "more-row" }, `All ${off.length} on sale`) : null;
    if (more) more.addEventListener("click", () => { allSale = true; render(); });
    const out = section("Coming out", all && !Tabs.wanted ? dated.slice(0, 3) : dated, dated.length), later = g.coming.filter(x => !dated.includes(x));
    const full = fold("f-full", "Full price", g.full), none = fold("f-none", picking && onlyStore ? `Not on ${PW.STORES[onlyStore]}` : "Not sold in these stores", g.none), have = fold("f-have", "Games you have", g.have);
    const kids = Buy.view === "coming" ? [...out, fold("f-later", "Later, or no date yet", later), g.coming.length ? null : node("div", { className: "empty" }, node("strong", {}, "Nothing coming out."), "Games on your lists with a release date show up here.")]
      : [picking ? bar : null, all && deal ? dealCard(deal) : null, ...section("At your price", g.hit), ...(all ? out : []), ...section("On sale", some, off.length), more, full, none, have];
    box.replaceChildren(...[warn, ...kids, footer()].filter(Boolean));
    Tabs.reveal(box);
  }
  Buy.onChange(render);
  PW.onChange(render);
  render();
  PW.load();
})();

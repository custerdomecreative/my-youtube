// Games > Buy, For the shelf: the physical games he wants, in his order, and the ones on his shelf (col-data.js).
(() => {
  "use strict";
  const box = document.getElementById("col-list");
  if (!box || !window.COL) return;
  const { load, store } = NewsCore;
  const K = { platform: "col-platform-v1" };
  let platform = load(K.platform, ""), editing = null, fresh = null, justGot = null, adding = false, undo = null, undoTimer = null;
  // An open form is kept as it is through redraws (prices arriving, another device syncing) until it's closed.
  const forms = new Map(), inUse = new Set();
  const keepForm = (key, make) => { inUse.add(key); if (!forms.has(key)) forms.set(key, make()); return forms.get(key); };
  const openForms = () => JSON.stringify([editing, justGot, adding]);
  let drawn = "";
  const shops = new Set();      // games whose other shops are showing
  const node = (tag, props, ...kids) => el(tag, props || {}, kids.flat().filter(k => k != null && k !== false && k !== "").map(k => (typeof k === "string" ? document.createTextNode(k) : k)));
  const link = (href, text, cls = "") => node("a", { href, target: "_blank", rel: "noopener", className: cls }, text);
  const button = (text, cls, onclick) => { const b = node("button", { type: "button", className: cls }, text); b.addEventListener("click", onclick); return b; };
  const shortDay = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const between = (list, sep) => list.flatMap((x, i) => (i ? [sep, x] : [x]));

  function cover(g) {
    const blank = () => node("div", { className: "cover" });
    if (!g.cover) return blank();
    const img = node("img", { className: "cover", src: g.cover, alt: "", loading: "lazy", referrerPolicy: "no-referrer" });
    img.addEventListener("error", () => img.replaceWith(blank()));
    return img;
  }
  function select(label, value, options) {
    const s = node("select", { ariaLabel: label }, options.map(o => node("option", { value: o }, o || "Platform")));
    s.value = value;
    return s;
  }
  const field = (label, input) => node("label", { className: "col-field" }, node("span", {}, label), input);
  const euroInput = (cents, label) => node("input", { type: "text", inputMode: "decimal", placeholder: "€", value: cents != null ? String(cents / 100) : "", ariaLabel: label });
  // The price typed, null if left empty; undefined (and marked) if it isn't one.
  function readEuro(input) {
    if (!input.value.trim()) return null;
    const cents = PW.parseEuro(input.value);
    if (cents == null) { input.setAttribute("aria-invalid", "true"); input.focus(); return undefined; }
    return cents;
  }

  function editForm(g) {
    const title = node("input", { type: "text", value: g.title }), price = euroInput(g.price);
    const pri = select("Priority", COL.PRIORITIES.includes(g.priority) ? g.priority : "Medium", COL.PRIORITIES);
    const now = (g.platforms || [])[0] || "", plat = select("Platform", now, ["", ...new Set([...COL.PLATFORMS, ...(now ? [now] : [])])]);
    const note = node("input", { type: "text", value: g.note || "" });
    const links = node("textarea", { rows: 2, value: (g.links || []).map(l => l.url).join("\n"), placeholder: "https://" });
    // Closing the form on a game just added sends for its prices.
    const priced = () => { if (fresh === g.id) { fresh = null; COL.check(g.id); } };
    const done = () => { editing = null; render(true); priced(); };
    const form = node("form", { className: "col-form" }, field("Title", title), field("Platform", plat), field("Priority", pri), field("Your price", price), field("Note", note), field("Shop links, one a line", links),
      node("div", { className: "wl-acts" }, node("button", { type: "submit", className: "tick" }, "Save"), button("Cancel", "wl-link", done),
        button("Take off the list", "wl-link", () => { editing = null; fresh = null; COL.put(g.id, { deleted: true }); offerUndo(`${g.title} is off the list.`, () => COL.put(g.id, { deleted: false })); })));
    form.addEventListener("submit", e => {
      e.preventDefault();
      const cents = readEuro(price), urls = links.value.split(/\s+/).filter(Boolean);
      if (cents === undefined) return;
      if (!title.value.trim()) return void title.focus();
      if (!urls.every(COL.isLink)) { links.setAttribute("aria-invalid", "true"); return void links.focus(); }
      editing = null;
      const rest = (g.platforms || []).slice(1).filter(p => p !== plat.value);
      COL.put(g.id, { title: title.value.trim(), platforms: [plat.value, ...rest].filter(Boolean), priority: pri.value, price: cents, note: note.value.trim(), links: urls });
      if (title.value.trim() !== g.title || plat.value !== now) fresh = g.id;
      priced();
    });
    return form;
  }
  // Straight after "Got it": it's on the shelf already, and this asks what it cost.
  function paidForm(g) {
    const input = euroInput(g.got.paid, `What you paid for ${g.title}, in euro`);
    const form = node("form", { className: "wl-target" }, node("span", {}, "Paid"), input, node("button", { type: "submit", className: "tick" }, "Save"),
      button("Undo", "wl-link", () => { justGot = null; COL.put(g.id, { got: null }); }));
    form.addEventListener("submit", e => {
      e.preventDefault();
      const cents = readEuro(input);
      if (cents === undefined) return;
      justGot = null; COL.put(g.id, { got: { ...g.got, paid: cents } });
    });
    return node("div", {}, node("div", { className: "wl-when" }, "On your shelf ✓"), form);
  }

  function shopLine(l) {
    const price = l.price != null ? ` ${PW.euro(l.price)}${l.stock ? "" : ", out of stock"}` : "";
    return node("span", { className: "wl-offer" }, link(l.url, `${l.label}${price}`));
  }
  function row(g) {
    const kids = [node("h3", {}, g.title), node("div", { className: "sub" }, [(g.platforms || []).join(", "), g.digital === "loved" ? "Loved it digitally" : "", g.hit ? g.priority : ""].filter(Boolean).join(" · "))];
    const frame = () => { const n = node("article", { className: "wl-game" }, cover(g), node("div", { className: "wl-text" }, kids)); n.dataset.find = g.id; return n; };
    if (editing === g.id) { kids.push(keepForm(`edit:${g.id}`, () => editForm(g))); return frame(); }
    if (justGot === g.id) { kids.push(keepForm(`paid:${g.id}`, () => paidForm(g))); return frame(); }
    if (g.best) kids.push(node("div", { className: "wl-price" }, node("a", { href: g.best.url, target: "_blank", rel: "noopener" }, node("strong", {}, PW.euro(g.best.price)), ` at ${g.best.label}`), g.best.delivery ? node("span", { className: "sub" }, `+ ${PW.euro(g.best.delivery)} delivery`) : null));
    if (g.best && g.best.detail) kids.push(node("div", { className: "sub" }, g.best.detail));
    if (g.price != null) kids.push(node("div", { className: g.hit ? "wl-cut" : "sub" }, `${g.hit ? "At or under your" : "Your"} price: ${PW.euro(g.price)}`));
    const others = g.links.filter(l => l !== g.best);
    if (others.length) kids.push(node("div", { className: "sub col-shops" }, between(others.map(shopLine), " · ")));
    if (g.note) kids.push(node("div", { className: "sub" }, g.note));
    if (g.digital === "have") {
      kids.push(node("div", { className: "wl-acts" }, button("Loved it, get the physical", "wl-link", () => COL.put(g.id, { digital: "loved" })),
        button("Not for the shelf", "wl-link", () => { COL.put(g.id, { deleted: true }); offerUndo(`${g.title} is off the list.`, () => COL.put(g.id, { deleted: false })); })));
      return frame();
    }
    const o = g.online;
    if (o && g.digital !== "loved") kids.push(node("div", { className: "sub" }, "Try it digitally: ", node("span", { className: "wl-offer" }, link(o.url, `${PW.euro(o.price)} on ${o.label}`), o.cut > 0 ? node("span", { className: "wl-cut" }, ` −${o.cut}%`) : ""), o.as ? `, in ${o.as}` : ""));
    const state = COL.checking(g.id);
    if (state === "looking") kids.push(node("div", { className: "sub", role: "status" }, "Finding prices, about a minute…"));
    else if (state === "later") kids.push(node("div", { className: "sub" }, "Prices will be in after this evening's check."));
    else if (state === "done" && !g.best && !o) kids.push(node("div", { className: "sub" }, "No prices found, so try the shops below."));
    const own = g.links.some(l => l.price == null);      // nowhere saved to tap through to: show the shops straight away
    if (shops.has(g.id) || !own) kids.push(node("div", { className: "sub col-shops" }, "Look in ", between(COL.searches(g).map(s => link(s.url, s.name)), " · ")));
    kids.push(node("div", { className: "wl-acts" }, button("Got it", "wl-link col-got", () => { justGot = g.id; editing = null; COL.put(g.id, { got: { day: COL.today(), paid: null } }); }),
      g.digital ? null : button("Got it digitally", "wl-link", () => { COL.put(g.id, { digital: "have" }); offerUndo(`${g.title} moved to Trying digitally.`, () => COL.put(g.id, { digital: null })); }),
      !own ? null : button(shops.has(g.id) ? "Fewer shops" : "Other shops", "wl-link", () => { shops.has(g.id) ? shops.delete(g.id) : shops.add(g.id); render(true); }),
      button("Edit", "wl-link", () => { editing = g.id; justGot = null; render(true); })));
    return frame();
  }
  const shelfRow = g => { const n = shelfLine(g); n.dataset.find = g.id; return n; };
  const shelfLine = g => node("div", { className: "wl-had" }, node("span", {}, g.title, node("span", { className: "sub" }, ` ${[(g.platforms || [])[0], shortDay(g.got.day), g.got.paid != null ? PW.euro(g.got.paid) : ""].filter(Boolean).join(" · ")}`)),
    button("Put back", "wl-link", () => COL.put(g.id, { got: null })));
  const FEW = 4;
  const heading = text => node("h2", { className: "section-label" }, text);
  const section = (title, list) => (list.length ? [node("h2", { className: "section-label" }, title, node("span", { className: "count" }, String(list.length))), ...list.map(row)] : []);

  function offerUndo(text, back) {
    clearTimeout(undoTimer);
    undo = { text, back };
    undoTimer = setTimeout(() => { undo = null; render(); }, 8000);
    render(true);
  }

  // ---------- adding ----------
  // Type a name: his to-play lists are searched first (they have covers already), then Wikipedia.
  function addForm() {
    const name = node("input", { type: "text", placeholder: "Name of the game", ariaLabel: "Name of the game", enterKeyHint: "search" });
    const results = node("div", { className: "col-results", ariaLive: "polite" });
    const choose = g => {
      adding = false;
      editing = fresh = COL.add({ title: g.title, cover: g.cover || "", wiki: g.wiki || "", ...(g.slug ? { slug: g.slug } : {}), priority: "High" });
      render(true);
      const form = box.querySelector(".col-form");
      if (form) form.closest(".wl-game").scrollIntoView({ block: "center" });
    };
    const option = g => { const b = node("button", { type: "button", className: "col-pick" }, cover(g), node("span", {}, node("strong", {}, g.title), g.about ? node("span", { className: "sub" }, g.about) : null)); b.addEventListener("click", () => choose(g)); return b; };
    const form = node("form", { className: "col-add" }, node("div", { className: "wl-target" }, name, node("button", { type: "submit", className: "tick" }, "Find"), button("Cancel", "wl-link", () => { adding = false; render(true); })), results);
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const text = name.value.trim(), q = COL.norm(text);
      if (!q) return void name.focus();
      const here = COL.games([]).filter(g => COL.norm(g.title).includes(q)).slice(0, 3);
      const show = g => { adding = false; platform = ""; editing = g.got ? null : g.id; render(true); const form = box.querySelector(".col-form"); if (form) form.closest(".wl-game").scrollIntoView({ block: "center" }); };
      const listed = here.map(g => { const b = node("button", { type: "button", className: "col-pick" }, cover(g), node("span", {}, node("strong", {}, g.title), node("span", { className: "sub" }, g.got ? "On your shelf" : `Already on your list${(g.platforms || [])[0] ? `, ${g.platforms[0]}` : ""}`))); b.addEventListener("click", () => show(g)); return b; });
      const known = new Set(here.map(g => COL.norm(g.title)));
      const mine = PW.games().filter(g => !known.has(COL.norm(g.title))).filter(g => COL.norm(g.title).includes(q)).slice(0, 3).map(g => ({ title: g.title, cover: g.cover, slug: g.slug, about: "On your to-play lists" }));
      results.replaceChildren(...listed, ...mine.map(option), node("p", { className: "sub" }, "Looking…"));
      let found = [], failed = false;
      try { found = (await COL.find(text)).filter(g => !known.has(COL.norm(g.title)) && !mine.some(m => COL.norm(m.title) === COL.norm(g.title))); } catch (err) { failed = true; }
      if (name.value.trim() !== text) return;
      results.replaceChildren(...listed, ...mine.map(option), ...found.map(option),
        ...(failed ? [node("p", { className: "sub" }, "Couldn't look up covers just now.")] : []), button(`Add “${text}” without a cover`, "wl-link", () => choose({ title: text })));
    });
    return form;
  }

  function footer() {
    const p = COL.prices(), names = Object.entries((p && p.shops) || {}).map(([k, s]) => ({ name: (COL.SHOPS[k] || {}).name || k, ...s }));
    const down = names.filter(s => !s.ok).map(s => `${s.name} couldn't be checked${s.at ? `, so its prices are from ${shortDay(s.at)}` : " yet"}.`);
    const read = names.filter(s => s.ok).map(s => s.name);
    return node("p", { className: "hint" }, [read.length ? `${read.join(" and ")} and digital prices checked ${p.checked === COL.today() ? "today" : shortDay(p.checked)}.` : "", ...down,
      "The other shops aren't checked, so their links open the shop."].filter(Boolean).join(" "));
  }
  function render(force) {
    if (Buy.view !== "buy" && Buy.view !== "collecting") return void box.replaceChildren();
    const at = document.activeElement;
    if (force !== true && drawn === openForms() && box.contains(at) && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName) && at.closest("form")) return;   // don't take the keyboard away mid-word
    inUse.clear(); drawn = openForms();
    if (!COL.hasList() && !adding) {
      const [head, text] = !COL.hasToken() ? ["Sync isn't set up on this device.", "Set it up in Settings (in the Menu) and your list shows up here."]
        : COL.isLoaded() ? ["Nothing on the list yet.", COL.problem() || "Add the first game you want for the shelf."] : ["Loading…", ""];
      return void box.replaceChildren(node("div", { className: "empty" }, node("strong", {}, head), text), ...(COL.hasToken() && COL.isLoaded() ? [button("Add a game", "tick", () => { adding = true; render(true); })] : []));
    }
    const all = COL.games(PW.games()), platforms = [...new Set(all.filter(g => !g.got).flatMap(g => g.platforms || []))].sort();
    if (platform && !platforms.includes(platform)) platform = "";
    const games = all.filter(g => !platform || (g.platforms || []).includes(platform) || g.id === editing);
    // A game just ticked as bought keeps its place until what it cost is in.
    if (Buy.q && !adding && !editing && !justGot) {
      const found = all.filter(x => Buy.has(x.title)), wanted = found.filter(x => !x.got), had = found.filter(x => x.got);
      Buy.count("shelf", found.length);
      return void box.replaceChildren(...(wanted.length ? [heading("For the shelf"), ...wanted.map(row)] : []), ...(had.length ? [heading("On your shelf"), ...had.map(shelfRow)] : []));
    }
    const g = COL.groups(games.map(x => (x.id === justGot ? { ...x, was: x.got, got: null } : x)));
    for (const list of [g.hit, g.trying, ...g.want.map(w => w[1])]) list.forEach(x => { if (x.was) x.got = x.was; });
    const pick = node("select", { className: "channel-filter", ariaLabel: "Platform" }, [["", "All platforms"], ...platforms.map(p => [p, p])].map(([v, t]) => node("option", { value: v }, t)));
    pick.value = platform;
    pick.addEventListener("change", () => { platform = pick.value; store(K.platform, platform); render(true); });
    const fold = (cls, title, kids) => {
      if (!kids.length) return null;
      const d = node("details", { className: `wl-none ${cls}` }, node("summary", {}, `${title} (${kids.length})`), kids);
      d.open = !!(box.querySelector("." + cls) || {}).open || games.some(x => x.id === editing && cls === "f-nohw" && x.priority === "No Hardware");
      return d;
    };
    const spent = COL.spent(g.shelf), nohw = g.want.find(([p]) => p === "No Hardware")[1];
    // Everything shows the ones that matter now and the first few he wants most; Shelf has the whole list.
    const short = Buy.view === "buy" && !editing && !justGot, wanted = g.want.filter(([p]) => p !== "No Hardware"), total = wanted.reduce((n, [, l]) => n + l.length, 0) + g.shelf.length + nohw.length;
    const rest = short ? [...section("Wanted most", wanted.flatMap(([, l]) => l).slice(0, FEW)), node("a", { className: "more-row", href: "#collecting" }, `The whole shelf list (${total + g.hit.length + g.trying.length}) →`)]
      : [...wanted.flatMap(([p, list]) => section(p, list)), fold("f-nohw", "No hardware yet", nohw.map(row)), fold("f-shelf", spent ? `On your shelf, ${PW.euro(spent)} spent` : "On your shelf", g.shelf.map(shelfRow))];
    box.replaceChildren(...[COL.problem() ? node("div", { className: "warn" }, COL.problem()) : null,
      undo ? node("div", { className: "col-undo", role: "status" }, undo.text + " ", button("Undo", "tick", () => { const u = undo; undo = null; clearTimeout(undoTimer); u.back(); render(true); })) : null,
      Buy.view === "buy" ? node("h2", { className: "kicker buy-head" }, "For the shelf") : null, adding ? keepForm("add", addForm) : node("div", { className: "toolbar wl-bar" }, button("Add a game", "tick", () => { adding = true; render(true); const i = box.querySelector(".col-add input"); if (i) i.focus(); }), pick),
      ...section("At your price", g.hit), ...section("Trying digitally", g.trying), ...rest, footer()].filter(Boolean));
    for (const key of forms.keys()) if (!inUse.has(key)) forms.delete(key);
    Tabs.reveal(box);
  }
  Buy.onChange(() => render(true));
  COL.onChange(render);
  PW.onChange(render);      // digital prices arrive with the Prices tab's files
  render();
  COL.load();
})();

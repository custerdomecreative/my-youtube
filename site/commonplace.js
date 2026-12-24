// Commonplace UI: Review (default), Library, Add, Search, and the Kindle Import screen.
// Everything is built with textContent, never innerHTML, because highlights are arbitrary text.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const main = $("main");

  function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "value") node.value = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid.nodeType ? kid : document.createTextNode(kid));
    return node;
  }
  const VIA = { kindle: "Kindle", photo: "Photo", manual: "Typed", dictation: "Spoken", article: "Article", chat: "Reading chat" };
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const go = (name, arg) => { location.hash = "#" + name + (arg ? "/" + encodeURIComponent(arg) : ""); };

  const BROWSE = "cp-browse-v1";   // the chosen sort, kept on this device
  const ui = { editors: 0, reviewing: false, search: { q: "", tags: new Set(), shown: 40, source: "", via: "", show: "all",
    sort: (() => { try { return localStorage.getItem(BROWSE) || "newest"; } catch (e) { return "newest"; } })(), selecting: false, picked: new Set() } };

  // For cp-suggest.js: the same element helper, toasts, and a way to hold off background redraws.
  window.CPUI = { el: (...a) => el(...a), toast: (...a) => toast(...a), hold: () => { ui.editors++; let done = false; return () => { if (!done) { done = true; ui.editors = Math.max(0, ui.editors - 1); } }; } };

  // ---------- toast ----------
  let toastTimer = null;
  function toast(message, undo) {
    const t = $("toast");
    t.replaceChildren(message);
    if (undo) t.append(" ", el("button", { class: "btn small", type: "button", text: "Undo", onclick: () => { clearTimeout(toastTimer); t.hidden = true; undo(); } }));
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 6000 : 2800);
  }

  // ---------- routing ----------
  function parseRoute() {
    const raw = location.hash.slice(1), i = raw.indexOf("?");
    const path = i < 0 ? raw : raw.slice(0, i), params = new URLSearchParams(i < 0 ? "" : raw.slice(i + 1));
    const [name, arg] = path.split("/");
    return { name: name || "review", arg: arg ? decodeURIComponent(arg) : null, params };
  }
  function render() {
    ui.editors = 0; ui.reviewing = false;
    const route = parseRoute();
    const tab = route.name === "import" ? "library" : route.name === "clip" || route.name === "web" ? "add" : route.name;
    document.querySelectorAll("#views .tab").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === tab)));
    main.replaceChildren();
    if (!CP.hasToken()) return main.append(setupView());
    const views = { review: reviewView, library: libraryView, add: addView, search: searchView, import: importView, inbox: inboxView, clip: clipView, web: webView };
    main.append((views[route.name] || reviewView)(route));
  }
  document.querySelectorAll("#views .tab").forEach(b => b.addEventListener("click", () => { if (location.hash === "#" + b.dataset.view) render(); else go(b.dataset.view); }));
  window.addEventListener("hashchange", () => {
    render();
    // Somewhere new opens at the top; Back and Forward keep the browser's own place.
    if (!(history.state && history.state.seen)) { history.replaceState({ seen: true }, ""); window.scrollTo(0, 0); }
  });

  // New data arrived (a sync, a cover): redraw the list views, but never while typing or mid-review.
  let redrawTimer = null;
  CP.onChange(() => {
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(() => {
      const name = parseRoute().name;
      if (ui.editors > 0 || /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "")) return;
      if (name === "library" || name === "review" || name === "search" || name === "inbox") render();
    }, 300);
  });
  CP.onStatus(s => {
    if (s.state === "synced" && window.CPVoice) CPVoice.run();   // pick up voice notes from the Shortcut
    const b = $("sync-status");
    b.textContent = s.text;
    b.classList.toggle("attention", s.state === "setup" || s.state === "error");
  });
  $("sync-status").addEventListener("click", () => CP.sync());
  $("sync-status").textContent = CP.getStatus().text;

  // ---------- shared pieces ----------
  function setupView() {
    return el("div", { class: "empty" },
      el("strong", { text: "Commonplace Book needs sync set up" }),
      el("p", { class: "hint", text: "Your highlights are kept in your private repository, never on the public site. Add your GitHub token in Settings, once on each device." }),
      el("a", { class: "btn primary", href: "settings.html", text: "Open Settings" }),
      el("a", { class: "btn primary", href: "watch.html", text: "Open sync setup" }));
  }
  // Cover image, or the title set in Alegreya on a tinted card.
  function coverEl(src, cls) {
    const placeholder = () => el("div", { class: cls + " ph", "aria-hidden": "true", text: src.title });
    if (!src.cover) return placeholder();
    const img = el("img", { class: cls, src: src.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.replaceWith(placeholder()));
    return img;
  }
  function markText(text, terms) {
    if (!terms || !terms.length) return text;
    const re = new RegExp("(" + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "gi");
    return text.split(re).map((part, i) => (i % 2 ? el("mark", { text: part }) : part));
  }
  function tagInput(initial) {
    let tags = [...initial];
    const chips = el("div", { class: "chips" }), sug = el("div", { class: "suggest" });
    const input = el("input", { type: "text", placeholder: "Add a tag, then Enter", enterkeyhint: "done", autocapitalize: "none", autocomplete: "off", "aria-label": "Add a tag" });
    const add = raw => { for (const part of String(raw).split(",")) { const t = CP.normTag(part); if (t && !tags.includes(t)) tags.push(t); } input.value = ""; draw(); };
    function draw() {
      chips.replaceChildren(...tags.map(t => el("button", { type: "button", class: "tag on", "aria-label": `Remove tag ${t}`, onclick: () => { tags = tags.filter(x => x !== t); draw(); } }, t, el("span", { class: "x", text: "×" }))));
      const q = CP.normTag(input.value);
      const options = [...CP.allTags()].sort((a, b) => b[1] - a[1]).map(([t]) => t).filter(t => !tags.includes(t) && (!q || t.includes(q))).slice(0, 8);
      sug.replaceChildren(...options.map(t => el("button", { type: "button", class: "tag", onclick: () => add(t), text: t })));
    }
    input.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(input.value); } });
    input.addEventListener("input", draw);
    draw();
    return { node: el("div", {}, chips, input, sug), get: () => { if (input.value.trim()) add(input.value); return tags; } };
  }
  // Note first (notes matter most), then tags; the passage text itself is tucked away.
  function editor(src, h, { onDone }) {
    ui.editors++;
    const note = el("textarea", { class: "note-in", rows: "5", value: h.note, placeholder: "Your own thoughts on this passage…", "aria-label": "My note" });
    const tags = tagInput(h.tags);
    const text = el("textarea", { rows: "5", value: h.text, "aria-label": "Passage text" });
    const close = result => { ui.editors = Math.max(0, ui.editors - 1); onDone(result); };
    const wrap = el("div", { class: "editor" },
      el("label", { class: "lbl", text: "My note" }), note,
      el("label", { class: "lbl", text: "Tags" }), tags.node,
      el("details", { class: "more" }, el("summary", { text: "Edit passage text" }), text),
      el("div", { class: "hl-actions" },
        el("button", { class: "btn primary small", type: "button", text: "Save", onclick: () => {
          CP.updateHighlight(src.id, h.id, { note: note.value.trim(), tags: tags.get(), text: text.value.trim() || h.text });
          close({ saved: true });
        } }),
        el("button", { class: "btn small", type: "button", text: "Cancel", onclick: () => close({}) }),
        el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => {
          if (!confirm("Delete this highlight? It will be removed from your library.")) return;
          CP.deleteHighlight(src.id, h.id); close({ deleted: true });
        } })));
    // Open with the note ready to type in, unless focus has already moved somewhere inside the editor.
    setTimeout(() => { if (wrap.isConnected && !wrap.contains(document.activeElement)) note.focus(); }, 0);
    return wrap;
  }
  // Delete highlights, with Undo on the toast that puts them back (review state included).
  function deleteWithUndo(hids, after) {
    const gone = [];
    for (const hid of hids) {
      const f = CP.findHighlight(hid);
      if (f) gone.push({ sourceId: f.src.id, h: JSON.parse(JSON.stringify(f.h)), review: CP.getReview(hid) });
    }
    if (!gone.length) return;
    CP.deleteHighlights(gone.map(g => ({ sourceId: g.sourceId, hid: g.h.id })));
    if (after) after();
    const what = gone.length === 1 ? "Highlight" : plural(gone.length, "highlight");
    toast(`${what} deleted`, () => { CP.restoreHighlights(gone); toast(`${what} restored`); render(); });
  }
  function starButton(sid, hid) {
    const cur = () => CP.findHighlight(hid);
    const b = el("button", { type: "button", class: "star", "aria-label": "Favourite" });
    const paint = on => { b.classList.toggle("on", on); b.textContent = on ? "★" : "☆"; b.setAttribute("aria-pressed", String(on)); };
    paint(!!(cur() && cur().h.favourite));
    b.addEventListener("click", () => { const f = cur(); if (!f) return; const on = !f.h.favourite; CP.updateHighlight(f.src.id, hid, { favourite: on }); paint(on); });
    return b;
  }
  // A highlight wherever it appears (source page, search): passage, then Aaron's note, tags, edit.
  function highlightCard(hid, opts = {}) {
    const card = el("article", { class: "hl", id: opts.anchor ? "hl-" + hid : null });
    let editing = false;
    // While choosing highlights, a tap anywhere on the card picks it (the book link doesn't open).
    if (opts.select) card.addEventListener("click", e => {
      if (e.target.closest("label.pick, .star")) return;
      e.preventDefault(); opts.select.toggle(hid); draw();
    });
    function draw() {
      const f = CP.findHighlight(hid);
      if (!f) return card.remove();
      const { src, h } = f, rv = CP.getReview(h.id), discarded = !!(rv && rv.state === "discarded");
      const sel = opts.select, picked = !!(sel && sel.has(h.id));
      card.className = "hl" + (discarded ? " discarded" : "") + (sel ? " selectable" : "") + (picked ? " picked" : "");
      card.replaceChildren();
      if (sel) {
        const box = el("input", { type: "checkbox", "aria-label": "Select this highlight" });
        box.checked = picked;
        box.addEventListener("change", () => { sel.toggle(h.id); draw(); });
        card.append(el("label", { class: "pick" }, box, el("span", { text: picked ? "Selected" : "Select" })));
      }
      if (opts.showSource) card.append(el("a", { class: "hl-src", href: `#library/${encodeURIComponent(src.id)}` }, coverEl(src, "cover"), el("span", {}, el("b", { text: src.title }), src.author ? " · " + src.author : "")));
      card.append(el("div", { class: "hl-top" }, el("p", { class: "passage" }, markText(h.text, opts.terms)), starButton(src.id, h.id)));
      if (h.note) card.append(el("div", { class: "note" }, markText(h.note, opts.terms)));
      if (h.note && h.noteOriginal && h.noteOriginal !== h.note) card.append(el("div", { class: "note-orig", text: "Typed on Kindle: " + h.noteOriginal }));
      if (h.voice && h.voice.raw) card.append(spokenEl(h.voice.raw));
      if (h.tags.length) card.append(el("div", { class: "tags" }, h.tags.map(t => el("span", { class: "tag", text: t }))));
      const bits = [h.location, h.page != null ? `p. ${h.page}` : null, VIA[h.via], h.voice ? "Voice note" : null, discarded ? "Not in review" : null].filter(Boolean);
      if (bits.length) card.append(el("div", { class: "meta-line", text: bits.join(" · ") }));
      if (sel) return;   // choosing highlights: no edit buttons in the way
      if (editing) card.append(editor(src, h, { onDone: r => { editing = false; if (r.deleted) card.remove(); else draw(); } }));
      else card.append(el("div", { class: "hl-actions" },
        el("button", { class: "btn small", type: "button", text: h.note ? "Edit note & tags" : "Add note & tags", onclick: () => { editing = true; draw(); } }),
        discarded && el("button", { class: "btn small", type: "button", text: "Back in review", onclick: () => { CP.restoreToReview(h.id); toast("Back in review"); draw(); } }),
        window.WR && el("button", { class: "btn small", type: "button", text: "Story idea", title: "Keep this passage in Writing → Ideas", onclick: () => {
          const r = WR.addIdea({ from: { sid: src.id, hid: h.id, quote: h.text, title: src.title, author: src.author || "" }, via: "reading" });
          toast(r.added ? "Saved to your story ideas" : "Already in your story ideas");
        } }),
        opts.deletable && el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => deleteWithUndo([h.id], () => card.remove()) })));
    }
    draw();
    return card;
  }

  // ---------- Review ----------
  function emptyState() {
    const loading = CP.getStatus().state === "syncing";
    return el("div", { class: "empty" },
      el("strong", { text: loading ? "Loading your library…" : "Nothing here yet" }),
      !loading && el("p", { class: "hint", text: "Import your Kindle clippings or add a thought, and highlights will start coming back to you here." }),
      !loading && el("div", { class: "row", style: "justify-content:center" },
        el("a", { class: "btn primary", href: "#import", text: "Import Kindle clippings" }),
        el("a", { class: "btn", href: "#add", text: "Add a thought" })));
  }
  function doneState(q) {
    return el("div", { class: "rv-done" },
      el("p", { class: "big-num", text: q.done ? "Done for today" : "Nothing due today" }),
      el("p", { class: "hint", text: q.done ? `${plural(q.done, "highlight")} reviewed. See you tomorrow.` : "Everything is scheduled for later. Come back tomorrow." }),
      el("div", { class: "row", style: "justify-content:center" }, el("a", { class: "btn", href: "#library", text: "Open Library" })));
  }
  // "Reading chat, 3 Dec" (with the year when it isn't this year).
  function chatDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return "Reading chat";
    const opts = { day: "numeric", month: "short" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return "Reading chat, " + d.toLocaleDateString("en-IE", opts);
  }
  function reviewView() {
    const inboxBanner = voiceBanner();
    if (inboxBanner) { const v = reviewViewInner(); return el("div", {}, inboxBanner, v); }
    return reviewViewInner();
  }
  function reviewViewInner() {
    if (!CP.hasHighlightData()) return emptyState();
    const q = CP.dailyQueue();
    if (!q.pending.length) return doneState(q);
    ui.reviewing = true;
    const { src, h } = CP.findHighlight(q.pending[0]);
    const today = CP.todayStr(), prev = CP.getReview(h.id);
    const body = el("div", { class: "rv-card" });
    function drawBody(editing) {
      ui.editors = editing ? 1 : 0;
      const len = h.text.length, cur = CP.findHighlight(h.id).h, own = cur.via === "chat";
      body.replaceChildren(...[
        el("div", { class: "rv-src" }, coverEl(src, "cover"), el("span", {}, el("b", { text: src.title }), src.author ? " · " + src.author : "", cur.location ? ` · ${cur.location}` : cur.page != null ? ` · p. ${cur.page}` : "")),
        own && el("p", { class: "rv-kind", text: "Your takeaway" + (cur.created ? " · " + chatDate(cur.created) : "") }),
        el("p", { class: "rv-passage" + (own ? " own" : "") + (len > 600 ? " xlong" : len > 280 ? " long" : ""), text: cur.text }),
        cur.note && el("div", { class: "note", text: cur.note }),
        cur.note && cur.noteOriginal && cur.noteOriginal !== cur.note && el("div", { class: "note-orig", text: "Typed on Kindle: " + cur.noteOriginal }),
        cur.voice && cur.voice.raw && spokenEl(cur.voice.raw),
        cur.tags.length > 0 && el("div", { class: "tags" }, cur.tags.map(t => el("span", { class: "tag", text: t }))),
        editing
          ? editor(src, cur, { onDone: r => { if (r.deleted) render(); else drawBody(false); } })
          : el("div", { class: "rv-tools" },
            el("button", { class: "btn small", type: "button", text: cur.note ? "Edit note & tags" : "Add note & tags", onclick: () => drawBody(true) }),
            starButton(src.id, h.id))].filter(Boolean));   // replaceChildren would print a false or undefined as a word
    }
    drawBody(false);
    const act = (action, label) => () => {
      CP.reviewAction(h.id, action);
      window.scrollTo(0, 0);
      render();
      if (!CP.dailyQueue().pending.length) CP.sync();   // end of the session: send the batch
      toast(label, () => { CP.undoReview(h.id, prev); render(); });
    };
    const days = a => { const n = CP.nextReview(prev, a, today).interval; return `in ${plural(n, "day")}`; };
    const button = (cls, title, sub, action, label) => el("button", { class: "btn " + cls, type: "button", onclick: act(action, label) }, title, el("small", { text: sub }));
    return el("div", { class: "rv" },
      el("div", { class: "rv-progress", text: `${q.done + 1} of ${q.done + q.pending.length}` }),
      body,
      el("div", { class: "rv-actions" },
        button("primary", "Keep", days("keep"), "keep", `Kept ${days("keep")}`),
        button("", "Sooner", days("sooner"), "sooner", `Back ${days("sooner")}`),
        button("", "Less often", days("less"), "less", `Back ${days("less")}`),
        button("", "Discard", "never in review", "discard", "Discarded from review")));
  }

  // ---------- Library ----------
  function libraryView(route) {
    if (route.arg) return sourceView(route.arg, route.params.get("show"));
    const list = CP.allSources().filter(s => s.highlights.length).sort((a, b) => (CP.lastHighlighted(a) < CP.lastHighlighted(b) ? 1 : -1));
    CP.fillCovers();
    const head = el("div", { class: "row", style: "justify-content:space-between; margin-bottom:14px" },
      el("h2", { class: "section", style: "margin:0", text: "Library" }),
      el("div", { class: "row" },
        window.CPSuggest && list.length > 0 && el("button", { class: "btn small" + (CPSuggest.hasPending(null) ? " primary" : ""), type: "button",
          text: CPSuggest.hasPending(null) ? "Review suggested tags" : "Suggest tags for all",
          onclick: () => { if (allBox.dataset.open === "suggest") { allBox.replaceChildren(); allBox.dataset.open = ""; render(); } else CPSuggest.panel(null, allBox, render); } }),
        el("a", { class: "btn small", href: "#import", text: "Import Kindle" }),
        el("button", { class: "btn small", type: "button", text: "Export", onclick: exportAll })));
    const allBox = el("div");
    if (!list.length) return el("div", {}, head, emptyState());
    return el("div", {}, head, allBox, el("div", { class: "grid" }, list.map(s =>
      el("a", { class: "book", href: `#library/${encodeURIComponent(s.id)}` },
        coverEl(s, "book-cover"),
        el("div", { class: "book-title", text: s.title }),
        el("div", { class: "book-sub", text: [s.author, plural(s.highlights.length, "highlight")].filter(Boolean).join(" · ") })))));
  }
  // Everything as one JSON file (books, cover links, highlights, notes, tags, review state). Downloaded to
  // this device only; nothing is sent anywhere. The API key and the GitHub token are not included.
  function exportAll() {
    const data = {
      exported: new Date().toISOString(), app: "Commonplace",
      sources: CP.allSources().filter(s => s.highlights.length).map(s => ({
        id: s.id, kind: s.kind, title: s.title, author: s.author, cover: s.cover ?? null, url: s.url ?? null,
        highlights: CP.sortedHighlights(s).map(h => ({ id: h.id, text: h.text, note: h.note, tags: h.tags, location: h.location, page: h.page, via: h.via, favourite: h.favourite, created: h.created, review: CP.getReview(h.id) })),
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `commonplace-export-${CP.todayStr()}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast("Export downloaded");
  }
  function sourceView(id, show) {
    const src = CP.getSource(id);
    if (!src) return el("div", {}, el("a", { class: "back", href: "#library", text: "← Library" }), el("p", { class: "hint", text: "That source isn't in your library yet." }));
    const picker = el("div");
    // Notes typed on the Kindle that haven't been tidied yet, and that Aaron hasn't changed himself.
    const untidied = src.highlights.filter(h => h.via === "kindle" && h.note && !h.noteOriginal && !h.noteEdited && !CP.isMarkerNote(h.note));
    const head = el("div", { class: "src-head" }, coverEl(src, "cover big"),
      el("div", {}, el("h2", { text: src.title }),
        el("div", { class: "hint", style: "margin:0", text: [src.author, plural(src.highlights.length, "highlight")].filter(Boolean).join(" · ") }),
        el("div", { class: "row", style: "margin-top:10px" },
          src.kind === "book" && el("button", { class: "btn small", type: "button", text: "Change cover", onclick: () => coverPicker(src, picker) }),
          src.kind !== "thoughts" && el("button", { class: "btn small", type: "button", text: "Edit details", onclick: () => detailsEditor(src, picker) }),
          window.CPSuggest && src.highlights.length > 0 && el("button", { class: "btn small" + (CPSuggest.hasPending(src.id) ? " primary" : ""), type: "button",
            text: CPSuggest.hasPending(src.id) ? "Review suggested tags" : "Suggest tags",
            onclick: () => { if (picker.dataset.open === "suggest") { picker.replaceChildren(); picker.dataset.open = ""; render(); } else CPSuggest.panel(src, picker, render); } }),
          window.CPSuggest && untidied.length > 0 && el("button", { class: "btn small", type: "button", text: `Tidy ${plural(untidied.length, "Kindle note")}`,
            onclick: e => tidyBook(src, untidied, picker, e.currentTarget) }),
          src.kind === "book" && el("button", { class: "btn small", type: "button",
            text: CP.pinnedSourceId() === src.id ? "Unpin" : "Set as now reading",
            onclick: () => {
              if (CP.pinnedSourceId() === src.id) { CP.unpinNowReading(); toast("Unpinned. Now reading follows your latest highlight."); }
              else { CP.pinNowReading(src.id); toast("Set as now reading"); }
              render();
            } }),
          el("a", { class: "btn small", href: `#add?src=${encodeURIComponent(src.id)}`, text: "Add highlight" }),
          src.url && el("a", { class: "btn small", href: src.url, rel: "noreferrer", target: "_blank", text: "Open article" }))));
    const back = el("a", { class: "back", href: "#library", text: "← Library" });
    if (!window.CPBook || src.kind === "thoughts") return el("div", {}, back, head, picker,
      el("div", { class: "stack" }, CP.sortedHighlights(src).map(h => highlightCard(h.id))));
    // A book page: Claude's summary, then two tabs: Aaron's own thinking in date order, and the highlights in reading order.
    const c = CPBook.counts(src);
    head.querySelector(".hint").textContent = [src.author, plural(c.highlights, "highlight"), c.notes && plural(c.notes, "note"),
      c.voice && plural(c.voice, "voice note"), c.takeaways && plural(c.takeaways, "takeaway")].filter(Boolean).join(" · ");
    const passages = CP.sortedHighlights(src).filter(h => !CPBook.isTakeaway(h));
    const panes = {
      thinking: CPBook.thinkingSection(src, hid => highlightCard(hid, { deletable: true }), () => pick("highlights")),
      highlights: passages.length > 0 ? el("section", {}, el("div", { class: "stack" }, passages.map(h => highlightCard(h.id, { anchor: true })))) : null,
    };
    const has = k => !!panes[k];
    let current = has(show) ? show : has("thinking") ? "thinking" : "highlights";
    const tabs = el("div", { class: "tabs bk-tabs", role: "group", "aria-label": "Show" });
    // Switch in place and keep the choice in the address (so Back and a reload keep it) without redrawing the page.
    function pick(k) {
      if (!has(k)) return;
      current = k;
      for (const [name, pane] of Object.entries(panes)) if (pane) pane.hidden = name !== k;
      tabs.querySelectorAll(".tab").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.show === k)));
      history.replaceState(null, "", `#library/${encodeURIComponent(src.id)}${k === "thinking" ? "" : "?show=" + k}`);
    }
    const thinkingCount = c.notes + c.voice + c.takeaways;
    if (has("thinking") && has("highlights")) tabs.append(
      el("button", { class: "tab", type: "button", "data-show": "thinking", onclick: () => pick("thinking") }, "Your thinking", el("span", { class: "count", text: String(thinkingCount) })),
      el("button", { class: "tab", type: "button", "data-show": "highlights", onclick: () => pick("highlights") }, "Highlights", el("span", { class: "count", text: String(c.highlights) })));
    const page = el("div", {}, back, head, picker,
      src.kind === "book" && src.highlights.length > 0 && CPBook.reflectionPanel(src, render),
      tabs.childNodes.length ? tabs : el("h3", { class: "bk-h", text: has("thinking") ? "Your thinking" : "Highlights" }),
      panes.thinking, panes.highlights);
    if (tabs.childNodes.length) pick(current);
    return page;
  }
  async function tidyBook(src, list, box, button) {
    if (!CPSuggest.hasKey()) return CPSuggest.keyPrompt(box, () => tidyBook(src, list, box, button));
    button.disabled = true; button.textContent = "Tidying notes…";
    try {
      const clean = await CPSuggest.tidyNotes(list.map(h => ({ book: src.title, passage: h.text, note: h.note })));
      let changed = 0;
      list.forEach((h, i) => { const v = clean[i] || h.note; if (v !== h.note) changed++; CP.setTidiedNote(src.id, h.id, v); });
      toast(changed ? `Tidied ${plural(changed, "note")}. What you typed is kept underneath each one.` : "Those notes were already tidy.");
    } catch (err) { toast(err.message); }
    render();
  }
  function detailsEditor(src, box) {
    if (box.firstChild) { box.dataset.open = ""; return box.replaceChildren(); }
    const title = el("input", { type: "text", value: src.title, "aria-label": "Title" });
    const author = el("input", { type: "text", value: src.author, "aria-label": "Author" });
    box.replaceChildren(el("div", { class: "panel" },
      el("label", { class: "lbl", style: "margin-top:0", text: "Title" }), title,
      el("label", { class: "lbl", text: "Author" }), author,
      el("div", { class: "row", style: "margin-top:12px" },
        el("button", { class: "btn primary small", type: "button", text: "Save", onclick: () => {
          if (!title.value.trim()) return toast("The title can't be empty.");
          CP.updateSource(src.id, { title: title.value.trim(), author: author.value.trim() });
          toast("Saved"); render();
        } }),
        el("button", { class: "btn small", type: "button", text: "Cancel", onclick: () => box.replaceChildren() }))));
    title.focus();
  }
  async function coverPicker(src, box) {
    if (box.firstChild) { box.dataset.open = ""; return box.replaceChildren(); }
    const url = el("input", { type: "url", placeholder: "Or paste an image link", "aria-label": "Cover image link" });
    const choose = value => { CP.setCover(src.id, value); toast(value ? "Cover changed" : "Cover removed"); render(); };
    const options = el("div", { class: "cover-pick" }, el("span", { class: "hint", text: "Looking for covers…" }));
    box.replaceChildren(el("div", { class: "panel" }, options,
      el("div", { class: "row", style: "margin-top:12px; flex-wrap:nowrap" }, url,
        el("button", { class: "btn small", type: "button", text: "Use link", onclick: () => { const v = url.value.trim(); if (/^https:\/\//i.test(v)) choose(v); else toast("Paste a link that starts with https://"); } })),
      el("div", { class: "row", style: "margin-top:10px" }, el("button", { class: "btn small", type: "button", text: "Remove cover", onclick: () => choose("") }))));
    const found = await CP.coverCandidates(src.title, src.author);
    options.replaceChildren(...(found.length
      ? found.map(u => el("button", { type: "button", "aria-label": "Use this cover", onclick: () => choose(u) }, el("img", { src: u, alt: "", referrerpolicy: "no-referrer" })))
      : [el("span", { class: "hint", text: "No other covers found." })]));
  }

  // ---------- Add ----------
  const DRAFT = "cp-draft-v1";
  const draftGet = () => { try { return JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch (e) { return {}; } };
  const draftSet = d => { try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch (e) {} };

  // Choose where a highlight goes: recent sources first, type to search, or a new book or article.
  function sourcePicker(initial) {
    let chosen = initial; // { thoughts: true } | { id } | { fresh: "book"|"article" }
    let opened = !!(initial && initial.fresh) || false, query = "";
    const box = el("div");
    const fields = { title: "", author: "", url: "", page: "" };
    function label(c) { const s = c.id && CP.getSource(c.id); return c.thoughts ? "My thoughts (no source)" : s ? s.title : "New " + c.fresh; }
    function draw() {
      box.replaceChildren();
      if (chosen && !opened) {
        box.append(el("div", { class: "row" },
          el("span", { class: "chosen", text: label(chosen) }),
          el("button", { class: "btn small", type: "button", text: "Change", onclick: () => { opened = true; draw(); } })));
      } else {
        const search = el("input", { type: "search", placeholder: "Find a book or article…", value: query, "aria-label": "Find a source", autocomplete: "off" });
        const list = el("div", { class: "picker-list" });
        const pickWith = c => () => { chosen = c; opened = false; draw(); };
        const drawList = () => {
          const q = CP.norm(query);
          const recent = CP.allSources().filter(s => s.kind !== "thoughts").sort((a, b) => (CP.lastHighlighted(a) < CP.lastHighlighted(b) ? 1 : -1))
            .filter(s => !q || CP.norm(s.title + " " + s.author).includes(q)).slice(0, q ? 8 : 5);
          list.replaceChildren(
            el("button", { type: "button", onclick: pickWith({ thoughts: true }), text: "My thoughts (no source)" }),
            ...recent.map(s => el("button", { type: "button", onclick: pickWith({ id: s.id }) }, el("span", { text: s.title }), el("small", { text: s.author }))),
            el("button", { type: "button", onclick: pickWith({ fresh: "book" }), text: "＋ New book" }),
            el("button", { type: "button", onclick: pickWith({ fresh: "article" }), text: "＋ New article" }));
        };
        search.addEventListener("input", () => { query = search.value; drawList(); });
        drawList();
        box.append(search, list);
      }
      if (chosen && !opened && !chosen.thoughts) {
        const keep = (k, input) => { input.addEventListener("input", () => { fields[k] = input.value; }); return input; };
        if (chosen.fresh) box.append(
          el("label", { class: "lbl", text: "Title" }), keep("title", el("input", { type: "text", value: fields.title, "aria-label": "Title" })),
          el("label", { class: "lbl", text: chosen.fresh === "book" ? "Author" : "Author or outlet" }), keep("author", el("input", { type: "text", value: fields.author, "aria-label": "Author" })),
          chosen.fresh === "article" && [el("label", { class: "lbl", text: "Link (optional)" }), keep("url", el("input", { type: "url", value: fields.url, "aria-label": "Link" }))]);
        box.append(el("label", { class: "lbl", text: "Page (optional)" }), keep("page", el("input", { type: "text", inputmode: "numeric", value: fields.page, "aria-label": "Page" })));
      }
    }
    draw();
    return {
      node: box, setPage: p => { fields.page = p; draw(); },
      get() {
        if (!chosen || chosen.thoughts) return { src: CP.ensureSource({ kind: "thoughts", title: "My thoughts" }) };
        const page = /^\d+$/.test(fields.page.trim()) ? Number(fields.page) : (fields.page.trim() || null);
        if (chosen.id) return { src: CP.getSource(chosen.id), page };
        if (!fields.title.trim()) return { error: "Give the new source a title." };
        return { src: CP.ensureSource({ kind: chosen.fresh, title: fields.title.trim(), author: fields.author.trim(), url: fields.url.trim() || null, cover: chosen.fresh === "book" ? null : "" }), page };
      },
    };
  }
  function addView(route) {
    const p = route.params, hasParams = [...p.keys()].length > 0;
    // Shortcuts open …#add?kind=thought&text=… ; take it and clear the address so the text isn't left in history.
    if (hasParams) history.replaceState(null, "", location.pathname + location.search + "#add");
    const kind = p.get("kind");
    const draft = draftGet();
    let initial = { thoughts: true };
    if (p.get("src") && CP.getSource(p.get("src"))) initial = { id: p.get("src") };
    else if (kind === "book" || kind === "article") initial = { fresh: kind };   // opens the picker: the person says which book
    const picker = sourcePicker(initial);
    if (p.get("page")) picker.setPage(p.get("page"));
    const text = el("textarea", { class: "add-text", rows: "6", placeholder: "A passage or a thought…", "aria-label": "Passage or thought", value: p.get("text") || draft.text || "" });
    const note = el("textarea", { class: "note-in", rows: "3", value: p.get("note") || draft.note || "", placeholder: "My note (optional)", "aria-label": "My note" });
    const tags = tagInput([]);
    const save = () => {
      const body = text.value.trim();
      if (!body) return toast("Write or paste something first.");
      const target = picker.get();
      if (target.error) return toast(target.error);
      const via = p.get("via") || (kind === "thought" ? "dictation" : kind === "book" || kind === "article" ? "photo" : "manual");
      CP.addHighlight(target.src, { text: body, note: note.value.trim(), tags: tags.get(), page: target.page, via: target.src.kind === "thoughts" && via === "photo" ? "manual" : via });
      draftSet({});
      toast(`Saved to ${target.src.title}`);
      render();
    };
    const keepDraft = () => draftSet({ text: text.value, note: note.value });
    text.addEventListener("input", keepDraft); note.addEventListener("input", keepDraft);
    ui.editors = 1;   // typing here must never be redrawn by a background sync
    return el("div", {},
      el("label", { class: "lbl", text: "Passage or thought" }), text,
      el("p", { class: "hint", text: "Tip: tap the microphone on your keyboard to dictate." }),
      el("label", { class: "lbl", text: "Where is it from?" }), picker.node,
      el("label", { class: "lbl", text: "My note" }), note,
      el("label", { class: "lbl", text: "Tags" }), tags.node,
      el("div", { class: "row", style: "margin-top:18px" },
        el("button", { class: "btn primary", type: "button", text: "Save", onclick: save }),
        el("a", { class: "btn", href: "#import", text: "Import Kindle clippings" }),
        el("a", { class: "btn", href: "#web", text: "Save quotes from articles" })));
  }

  // ---------- Quotes from web articles (cp-clips.js) ----------
  // The bookmarklet opens …#clip?text=…&url=…&title=…: save straight away, show what was saved, then close.
  function clipView(route) {
    const p = route.params;
    if (!p.get("text")) return webView();
    history.replaceState(null, "", location.pathname + location.search + "#clip");   // the quote isn't left in history
    const clip = window.CPClips && CPClips.parseClip(JSON.stringify(Object.fromEntries(p)));
    if (!clip) return el("p", { class: "hint", text: "Nothing was selected to save." });
    if (clip.storyIdea && window.WR) {
      WR.addIdea({ text: clip.text, via: "share", created: clip.at }); WR.sync();
      return el("div", { class: "panel" }, el("p", { text: "Saved to your story ideas." }), el("a", { class: "btn small", href: "writing.html#ideas", text: "Open Writing" }));
    }
    const { src, h } = CPClips.save(clip);
    CP.sync();
    let closeTimer = null;
    const popup = !!window.opener;
    const stay = () => { clearTimeout(closeTimer); closeTimer = null; };
    const finish = () => { window.close(); setTimeout(() => go("library", src.id), 300); };
    const note = el("textarea", { class: "note-in", rows: "3", placeholder: "Add a note (optional)", "aria-label": "My note", value: (h && h.note) || "" });
    note.addEventListener("focus", stay);
    ui.editors = 1;
    const box = el("div", { class: "clip-saved" },
      el("p", { class: "kicker", text: "Saved to your Commonplace Book" }),
      el("p", { class: "rv-passage" + (clip.text.length > 280 ? " long" : ""), text: snippet(clip.text, 600) }),
      el("p", { class: "hint", text: [src.title, src.author].filter(Boolean).join(" · ") }),
      note,
      el("div", { class: "row", style: "margin-top:12px" },
        el("button", { class: "btn primary", type: "button", text: "Done", onclick: () => {
          stay();
          const v = note.value.trim(), cur = h && CP.findHighlight(h.id);
          if (cur && v !== (cur.h.note || "")) { CP.updateHighlight(src.id, h.id, { note: v }); CP.sync(); }
          finish();
        } }),
        el("button", { class: "btn", type: "button", text: "Undo", onclick: () => { stay(); if (h) CP.deleteHighlight(src.id, h.id); CP.sync(); box.replaceChildren(el("p", { class: "hint", text: "Removed. You can close this window." })); } })),
      popup && el("p", { class: "hint", style: "margin-top:10px", text: "This window closes by itself in a few seconds. Tap the note box to keep it open." }));
    box.addEventListener("pointerdown", stay);
    if (popup) closeTimer = setTimeout(() => { CP.sync(); setTimeout(() => window.close(), 1500); }, 4000);
    return box;
  }
  // Shortcut source for "Run JavaScript on Web Page", and the bookmarklet: both read the selection and the page's details.
  const CLIP_JS = `var s = String(window.getSelection() || "").trim();
function m(n) { var e = document.querySelector('meta[property="' + n + '"], meta[name="' + n + '"]'); return e ? e.content : ""; }
var c = document.querySelector('link[rel="canonical"]');
completion(s ? JSON.stringify({ text: s, url: (c && c.href) || location.href, title: m("og:title") || document.title, site: m("og:site_name"), author: m("byl") || m("author") || m("article:author") }) : "");`;
  function bookmarklet() {
    const base = location.href.split("#")[0];
    const js = `(function(){var s=String(window.getSelection()||"").trim();if(!s){alert("Select a passage first, then click Save quote.");return}` +
      `function m(n){var e=document.querySelector('meta[property="'+n+'"],meta[name="'+n+'"]');return e?e.content:""}` +
      `var c=document.querySelector('link[rel="canonical"]');` +
      `var p=new URLSearchParams({text:s,url:(c&&c.href)||location.href,title:m("og:title")||document.title,site:m("og:site_name"),author:m("byl")||m("author")||m("article:author")});` +
      `window.open(${JSON.stringify(base)}+"#clip?"+p,"cpclip","popup,width=460,height=420")})()`;
    return "javascript:" + encodeURIComponent(js);
  }
  function copyButton(label, text) {
    return el("button", { class: "btn small", type: "button", text: label, onclick: async () => {
      try { await navigator.clipboard.writeText(text); toast("Copied"); } catch (e) { toast("Couldn't copy: select the text and copy it instead."); }
    } });
  }
  function webView() {
    const step = (...kids) => el("li", {}, ...kids);
    const code = t => el("code", { text: t });
    const articles = CP.allSources().filter(s => s.kind === "article" && s.highlights.length).sort((a, b) => (CP.lastHighlighted(a) < CP.lastHighlighted(b) ? 1 : -1));
    return el("div", {},
      el("a", { class: "back", href: "#add", text: "← Add" }),
      el("h2", { class: "section", text: "Save quotes from articles" }),
      el("p", { class: "hint", text: "Select a passage in an article and send it here in one step. Each article becomes a source in your Library, like a book, with its title, site and link, and its quotes come back in your Daily Review." }),
      el("details", { class: "panel shortcut-help", open: true }, el("summary", { text: "iPhone, iPad and the Mac: the Save quote Shortcut" }),
        el("p", { class: "hint", text: "In Safari: select the passage, tap Safari's Share button, then Save quote." }),
        el("p", { class: "hint", text: "In the NYT app or any other app: select the passage and tap Copy, then tap the article's Share button, then Save quote. (If the app offers Share right on the selection, that works too, with no Copy.) From ChatGPT or Claude, share the selected text; quotes with no link go into “Saved quotes”." }),
        el("p", { class: "hint", text: "Reading chat takeaways: when a chat with Claude ends with a “Takeaway · Book title” heading and a few lines, share that message (or copy it, then share) to Save quote. It's filed on that book, or on the book you're reading now if the title doesn't match one, marked “Reading chat”." }),
        el("p", { class: "hint", text: "Nothing opens: the quote goes straight into your private repository and turns up here next time Commonplace syncs. A quote you've already saved is never saved twice, so an old clipboard can't sneak in." }),
        el("p", { class: "hint", text: "Quickest setup: duplicate your Voice note Shortcut (it already has the token) and change a few steps." }),
        el("ol", {},
          step("Shortcuts app → press and hold ", el("b", { text: "Voice note" }), " → Duplicate. Rename the copy ", el("b", { text: "Save quote" }), "."),
          step("Tap the ⓘ: turn on ", el("b", { text: "Show in Share Sheet" }), ", and set it to receive ", el("b", { text: "Safari web pages, Text and URLs" }), ". Turn off Show on Apple Watch."),
          step("Delete ", el("b", { text: "Dictate Text" }), ". In its place add ", el("b", { text: "Get Type" }), " (input: Shortcut Input), then ", el("b", { text: "If" }), " (Type ", el("b", { text: "contains" }), " ", code("Safari"), ")."),
          step("Inside the If: add ", el("b", { text: "Run JavaScript on Web Page" }), " (input: Shortcut Input) with this script, then ", el("b", { text: "Set Variable" }), " ", code("Clip"), " to the JavaScript Result. ", copyButton("Copy script", CLIP_JS),
            el("pre", { class: "clip-js", text: CLIP_JS })),
          step("Under Otherwise: add ", el("b", { text: "Get Clipboard" }), ", then ", el("b", { text: "Dictionary" }), " with two Text keys: ", code("shared"), " = Shortcut Input and ", code("clipboard"), " = Clipboard. Then ", el("b", { text: "Set Variable" }), " ", code("Clip"), " to the Dictionary. End If."),
          step("Add ", el("b", { text: "If" }), " (Clip ", el("b", { text: "does not have any value" }), ") → ", el("b", { text: "Show Alert" }), " ", code("Select a passage first"), " → ", el("b", { text: "Stop This Shortcut" }), ". End If."),
          step("Set ", el("b", { text: "Base64 Encode" }), "'s input to Clip."),
          step("In ", el("b", { text: "Get Contents of URL" }), ", change ", code("/commonplace/inbox/"), " to ", code("/commonplace/clips/"), " and ", code(".txt"), " to ", code(".json"), ". Change the message to ", code("Quote"), "."),
          step("Optional: ", el("b", { text: "Show Notification" }), " with ", code("Quote saved"), ".")),
        el("p", { class: "hint", text: "On the iPhone, scripts need to be allowed once: Settings → Apps → Shortcuts → Advanced → Allow Running Scripts. The first time you use it on a site, Shortcuts asks to allow it: tap Always Allow. The first time it reads the clipboard, tap Allow Paste (Always)." }),
        el("p", { class: "hint", text: "From an app, the headline comes with the link when the app shares it; otherwise the title is made from the link (Edit details on the article's page to change it). A later quote from Safari puts the real headline in." }),
        el("p", { class: "hint", style: "margin-bottom:0", text: "Want to add a thought? Speak it into Voice note within a few minutes: it attaches to the quote you just saved. Or add a note later from the article's page." })),
      el("details", { class: "panel shortcut-help" }, el("summary", { text: "Any browser on the Mac: the Save quote bookmark" }),
        el("p", { class: "hint", text: "Drag this button to your bookmarks bar. Then select a passage and click it: a small window shows what was saved and closes by itself." }),
        el("p", {}, el("a", { class: "btn primary", href: bookmarklet(), onclick: e => { e.preventDefault(); toast("Drag it to your bookmarks bar"); } }, "Save quote")),
        el("p", { class: "hint", style: "margin-bottom:0", text: "It uses this browser's sync token, so use it in the browser where Commonplace is set up. Can't drag? Make any bookmark, edit it, and paste this as its address:" }),
        el("div", { class: "row", style: "margin-top:8px" }, copyButton("Copy bookmark address", bookmarklet()))),
      articles.length > 0 && el("h3", { class: "section", style: "margin-top:26px", text: "Your articles" }),
      articles.length > 0 && el("div", { class: "stack" }, articles.slice(0, 12).map(s => el("a", { class: "web-src", href: `#library/${encodeURIComponent(s.id)}` },
        el("b", { text: s.title }), el("span", { class: "hint", text: " " + [s.author, plural(s.highlights.length, "quote")].filter(Boolean).join(" · ") })))));
  }
  if (window.CPClips) CPClips.onSaved(list => {
    const tk = list.filter(r => r.takeaway), quotes = list.filter(r => !r.takeaway);
    toast([tk.length && (tk.length === 1 ? `Takeaway saved to ${tk[0].src.title}` : `${plural(tk.length, "takeaway")} saved from reading chats`),
      quotes.length && (quotes.length === 1 ? `Quote saved from ${quotes[0].src.title}` : `${plural(quotes.length, "quote")} saved from articles`)].filter(Boolean).join(". "));
    if (ui.editors === 0 && ["library", "review", "search", "web"].includes(parseRoute().name)) render();
  });

  // ---------- Browse: search, filter, sort, and delete highlights ----------
  const SORT_LABELS = { newest: "Newest first", oldest: "Oldest first", book: "By book", changed: "Recently changed", longest: "Longest first", shortest: "Shortest first" };
  const SHOW_LABELS = { all: "All highlights", favourites: "Favourites ★", noted: "With my note", unnoted: "Without a note", discarded: "Not in review" };
  function searchView() {
    const s = ui.search;
    const results = el("div"), filters = el("div", { class: "filters" }), controls = el("div", { class: "browse-controls" }), bar = el("div");
    const input = el("input", { type: "search", placeholder: "Search highlights, notes, books, tags", value: s.q, "aria-label": "Search", autocomplete: "off" });
    // A filter left on a book or kind that has since gone is dropped rather than showing nothing.
    if (s.source && !CP.getSource(s.source)) s.source = "";
    let hits = [];
    const selectEl = (label, value, options, onchange) => {
      const node = el("select", { class: "field", "aria-label": label }, options.map(([v, t]) => el("option", { value: v, text: t })));
      node.value = value;
      node.addEventListener("change", () => onchange(node.value));
      return node;
    };
    const filtered = () => s.q || s.tags.size || s.source || s.via || s.show !== "all";
    function drawControls() {
      const all = CP.allHighlights();
      const books = CP.allSources().filter(x => x.highlights.length).sort((a, b) => (CP.norm(a.title) < CP.norm(b.title) ? -1 : 1));
      const kinds = [...new Set(all.map(({ h }) => h.via || "manual"))].filter(v => VIA[v]);
      const set = k => v => { s[k] = v; s.shown = 40; if (k === "sort") { try { localStorage.setItem(BROWSE, v); } catch (e) {} } drawControls(); drawResults(); };
      controls.replaceChildren(
        el("div", { class: "browse-row" },
          selectEl("Sort", s.sort, Object.entries(SORT_LABELS), set("sort")),
          selectEl("Show", s.show, Object.entries(SHOW_LABELS), set("show"))),
        el("div", { class: "browse-row" },
          selectEl("Book or article", s.source, [["", "All books and articles"], ...books.map(b => [b.id, `${b.title} (${b.highlights.length})`])], set("source")),
          kinds.length > 1 && selectEl("Where from", s.via, [["", "From anywhere"], ...kinds.map(v => [v, VIA[v]])], set("via"))),
        el("div", { class: "row" },
          filtered() && el("button", { class: "btn small", type: "button", text: "Clear filters", onclick: () => {
            Object.assign(s, { q: "", source: "", via: "", show: "all", shown: 40 }); s.tags.clear(); input.value = ""; drawControls(); drawFilters(); drawResults();
          } })));
    }
    function drawFilters() {
      const tags = [...CP.allTags()].sort((a, b) => b[1] - a[1]).slice(0, 40);
      filters.replaceChildren(...tags.map(([t, n]) => el("button", { type: "button", class: "tag", "aria-pressed": String(s.tags.has(t)),
        onclick: () => { s.tags.has(t) ? s.tags.delete(t) : s.tags.add(t); s.shown = 40; drawControls(); drawFilters(); drawResults(); } }, t, el("span", { class: "count", text: n }))));
    }
    // The bar at the bottom while choosing: how many, select all that match, delete.
    function drawBar() {
      for (const id of [...s.picked]) if (!CP.findHighlight(id)) s.picked.delete(id);
      if (!s.selecting) return bar.replaceChildren();
      const n = s.picked.size, allPicked = hits.length > 0 && hits.every(({ h }) => s.picked.has(h.id));
      bar.replaceChildren(el("div", { class: "select-bar" },
        el("span", { class: "select-count", text: n ? `${n} selected` : "Tap highlights to select" }),
        el("button", { class: "btn small", type: "button", text: allPicked ? "Select none" : `Select all ${hits.length}`, disabled: !hits.length, onclick: () => {
          if (allPicked) s.picked.clear(); else hits.forEach(({ h }) => s.picked.add(h.id));
          drawResults();
        } }),
        el("button", { class: "btn small danger-fill", type: "button", text: n ? `Delete ${n}` : "Delete", disabled: !n, onclick: () => {
          if (n > 1 && !confirm(`Delete ${plural(n, "highlight")}? You can undo this for a few seconds afterwards.`)) return;
          const ids = [...s.picked];
          s.picked.clear(); s.selecting = false;
          deleteWithUndo(ids, () => { drawControls(); drawResults(); });
        } })));
    }
    function drawResults() {
      hits = CP.browse(CP.search(s.q, [...s.tags]), { source: s.source, via: s.via, show: s.show, sort: s.sort });
      const terms = CP.norm(s.q).split(" ").filter(Boolean);
      const select = s.selecting ? { has: id => s.picked.has(id), toggle: id => { s.picked.has(id) ? s.picked.delete(id) : s.picked.add(id); drawBar(); } } : null;
      let lastSource = null;
      const cards = [];
      for (const { src, h } of hits.slice(0, s.shown)) {
        // Sorted by book: a small heading where each book starts.
        if (s.sort === "book" && !s.source && src.id !== lastSource) cards.push(el("h3", { class: "browse-book", text: src.title }));
        lastSource = src.id;
        cards.push(highlightCard(h.id, { showSource: s.sort !== "book" && !s.source, terms, deletable: true, select }));
      }
      results.replaceChildren(
        el("div", { class: "count-row" },
          el("p", { class: "count-line", text: filtered() ? plural(hits.length, "result") : plural(hits.length, "highlight") }),
          hits.length > 0 && el("button", { class: "quiet-btn", type: "button", text: s.selecting ? "Done selecting" : "Select to delete",
            onclick: () => { s.selecting = !s.selecting; s.picked.clear(); drawResults(); } })),
        hits.length ? el("div", { class: "stack" }, cards)
          : el("p", { class: "hint", text: filtered() ? "Nothing matches these filters." : "No highlights yet." }),
        hits.length > s.shown && el("div", { class: "row", style: "justify-content:center; margin-top:14px" },
          el("button", { class: "btn", type: "button", text: "Show more", onclick: () => { s.shown += 40; drawResults(); } })));
      drawBar();
    }
    let t = null;
    input.addEventListener("input", () => { s.q = input.value; s.shown = 40; clearTimeout(t); t = setTimeout(() => { drawControls(); drawResults(); }, 100); });
    drawControls(); drawFilters(); drawResults();
    return el("div", {}, input, controls, filters, results, bar);
  }

  // ---------- Import (Kindle My Clippings.txt, or a book's notes exported from the Kindle app) ----------
  function importView() {
    const out = el("div");
    const pick = el("input", { type: "file", accept: ".txt,.html,.htm,text/plain,text/html", id: "clip-file", "aria-label": "My Clippings.txt or a Kindle notebook export" });
    pick.addEventListener("change", async () => {
      const file = pick.files && pick.files[0];
      if (!file) return;
      out.replaceChildren(el("p", { class: "hint", text: "Reading…" }));
      let parsed;
      try { const raw = await file.text(); parsed = CPKindle.isNotebookHtml(raw) ? CPKindle.parseNotebook(raw) : CPKindle.parseClippings(raw); } catch (e) { parsed = null; }
      if (!parsed || !parsed.entries.length) return out.replaceChildren(el("div", { class: "panel" }, el("p", { text: "That doesn't look like a Kindle My Clippings.txt or a notebook export from the Kindle app. Nothing was changed." })));
      const plan = CPKindle.planImport(CPKindle.buildBooks(parsed.entries, CP), CP), t = plan.totals;
      const changed = plan.books.filter(b => b.add.length || b.edit.length || b.noteFill.length);
      const extras = [t.edited && `${plural(t.edited, "edited passage")} updated`, t.notes && `${plural(t.notes, "note")} attached`,
        t.removed && `${t.removed} you deleted stay deleted`, parsed.skipped.bookmarks && `${plural(parsed.skipped.bookmarks, "bookmark")} skipped`].filter(Boolean);
      const nothing = !t.new && !t.edited && !changed.some(b => b.noteFill.length);
      // Notes typed on the Kindle's keyboard: offer to have Claude fix the spelling (the original is kept).
      const notes = CPKindle.kindleNotes(plan, CP);
      const canTidy = notes.length > 0 && window.CPSuggest && CPSuggest.hasKey();
      const tidy = canTidy && el("input", { type: "checkbox", id: "tidy-notes", checked: true });
      out.replaceChildren(el("div", { class: "panel" },
        el("p", { class: "big-num", text: `${plural(t.highlights, "highlight")} in ${plural(t.books, "book")}, ${t.new} new` }),
        extras.length > 0 && el("p", { class: "hint", text: extras.join(" · ") }),
        changed.length > 0 && el("ul", { class: "imp-list" }, changed.slice(0, 14).map(b => el("li", {}, el("span", { text: b.book.title }), el("span", { text: `+${b.add.length}` }))),
          changed.length > 14 && el("li", {}, el("span", { text: `and ${changed.length - 14} more books` }), el("span"))),
        canTidy && el("label", { class: "row", for: "tidy-notes", style: "gap:8px; font-size:15px; margin-top:14px; flex-wrap:nowrap; align-items:flex-start" }, tidy,
          `Tidy ${plural(notes.length, "note")} typed on the Kindle with Claude: fixes spelling and shorthand, keeps your words. The original is kept underneath.`),
        notes.length > 0 && !canTidy && window.CPSuggest && el("p", { class: "hint", style: "margin-top:12px", text: "Notes typed on the Kindle can be tidied after saving: open the book and tap Tidy Kindle notes." }),
        el("div", { class: "row", style: "margin-top:16px" },
          el("button", { class: "btn primary", type: "button", disabled: nothing, text: nothing ? "Nothing new to save" : t.new ? `Save ${plural(t.new, "new highlight")}` : "Save updates", onclick: async e => {
            if (tidy && tidy.checked) {
              const b = e.currentTarget; b.disabled = true; b.textContent = "Tidying notes…";
              try {
                const clean = await CPSuggest.tidyNotes(notes);
                clean.forEach((v, i) => { if (v && v !== notes[i].note) notes[i].set(v); });
              } catch (err) { toast(err.message + " Notes saved as typed."); }
            }
            CPKindle.applyImport(plan, CP);
            CP.fillCovers();
            if (window.CPVoice) CPVoice.run({ force: true });   // new highlights: match any voice notes waiting for them
            out.replaceChildren(el("div", { class: "panel" }, el("p", { class: "big-num", text: "Saved" }), el("p", { class: "hint", text: "Your notes and tags on existing highlights were left alone." }),
              el("a", { class: "btn primary", href: "#library", text: "Open Library" })));
          } }),
          el("button", { class: "btn", type: "button", text: "Cancel", onclick: () => { pick.value = ""; out.replaceChildren(); } }))));
    });
    return el("div", {},
      el("a", { class: "back", href: "#library", text: "← Library" }),
      el("h2", { class: "section", text: "Import Kindle clippings" }),
      el("p", { class: "hint", text: "Without a cable: in the Kindle app on your phone, open a book, tap Notebook, then the share button and Export Notebook, and email it to yourself. Save the attached .html file to Files and choose it here. It holds one book." }),
      el("p", { class: "hint", text: "With a cable: connect your Kindle to your Mac, open its documents folder, and choose My Clippings.txt. It lists everything you've ever highlighted." }),
      el("p", { class: "hint", text: "Either way it's safe to import again whenever you like: only new highlights are added, and your own notes and tags are never changed." }),
      el("div", { class: "panel" }, pick), out);
  }

  // ---------- Inbox: voice notes from the iPhone / Apple Watch Shortcut (cp-voice.js) ----------
  function spokenEl(raw) {
    return el("details", { class: "spoken" }, el("summary", { text: "What you said" }), el("p", { text: raw }));
  }
  const when = iso => { try { return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); } catch (e) { return ""; } };
  const snippet = (t, n = 220) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t);
  function updateInboxCount() {
    const b = $("inbox-count");
    if (!b || !window.CPVoice) return;
    const n = CPVoice.openCount();
    b.hidden = !n; b.textContent = n ? String(n) : "";
  }
  if (window.CPVoice) CPVoice.onChange(() => {
    updateInboxCount();
    if (parseRoute().name === "inbox" && ui.editors === 0 && !/^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "")) render();
  });
  function voiceBanner() {
    if (!window.CPVoice || !CPVoice.openCount()) return null;
    const n = CPVoice.openCount();
    return el("a", { class: "voice-banner", href: "#inbox" }, `${plural(n, "voice note")} to match`, el("span", { text: "Open Inbox →" }));
  }
  // Pick any passage: the book he was reading first, newest reading position first, with a filter box.
  function passageChooser(n, box) {
    if (box.firstChild) return box.replaceChildren();
    let q = "";
    const input = el("input", { type: "search", placeholder: "Find the passage…", "aria-label": "Find the passage", autocomplete: "off" });
    const listBox = el("div", { class: "picker-list" });
    const all = CP.allHighlights().filter(({ src, h }) => src.kind !== "thoughts" && (!h.voice || h.voice.id === n.id));
    const order = x => (x.src.id === n.bookId ? 0 : 1);
    const draw = () => {
      const terms = CP.norm(q).split(" ").filter(Boolean);
      const hits = all.filter(({ src, h }) => !terms.length || terms.every(t => CP.norm(h.text + " " + src.title).includes(t)))
        .sort((a, b) => order(a) - order(b) || (CP.locRange(b.h.location) || [0])[0] - (CP.locRange(a.h.location) || [0])[0] || (a.h.created < b.h.created ? 1 : -1))
        .slice(0, 25);
      listBox.replaceChildren(...hits.map(({ src, h }) => el("button", { type: "button", onclick: () => { CPVoice.choose(n.id, src.id, h.id); toast(`Added to ${src.title}`); } },
        el("span", { text: snippet(h.text, 160) }), el("small", { text: src.title }))),
        !hits.length && el("p", { class: "hint", text: "No passages match." }));
    };
    input.addEventListener("input", () => { q = input.value; draw(); });
    draw();
    box.replaceChildren(el("div", { class: "panel" }, input, listBox));
    input.focus();
  }
  function noteEditor(n, box) {
    if (box.firstChild) return box.replaceChildren();
    ui.editors++;
    const ta = el("textarea", { class: "note-in", rows: "4", value: n.text || n.raw, "aria-label": "Note" });
    const close = () => { ui.editors = Math.max(0, ui.editors - 1); box.replaceChildren(); };
    box.replaceChildren(el("div", { class: "panel" }, ta, el("div", { class: "row", style: "margin-top:10px" },
      el("button", { class: "btn small primary", type: "button", text: "Save", onclick: () => { const v = ta.value.trim(); if (!v) return toast("The note can't be empty."); close(); CPVoice.setText(n.id, v); toast("Saved"); } }),
      el("button", { class: "btn small", type: "button", text: "Cancel", onclick: close }))));
    ta.focus();
  }
  function voiceCard(n) {
    const book = n.bookId && CP.getSource(n.bookId);
    const extra = el("div");
    const card = el("article", { class: "hl voice" },
      el("div", { class: "meta-line", style: "margin:0 0 6px", text: [when(n.at), book ? `reading ${book.title}` : null].filter(Boolean).join(" · ") }),
      el("div", { class: "note", style: "margin-top:0", text: n.text || n.raw }),
      n.tidied && n.text !== n.raw && spokenEl(n.raw),
      !n.tidied && el("p", { class: "hint", style: "margin:6px 0 0", text: "As spoken (Claude tidies it when this device has your Anthropic key)." }));
    if (n.status === "matched") {
      const f = CP.findHighlight(n.hid);
      card.append(el("div", { class: "voice-target" }, el("span", { class: "lbl", text: n.how || "Matched" }),
        f ? el("a", { href: `#library/${encodeURIComponent(f.src.id)}` }, el("p", { class: "passage", text: snippet(f.h.text) }), el("small", { text: f.src.title })) : el("p", { class: "hint", text: "That highlight has gone." })),
        el("div", { class: "hl-actions" },
          el("button", { class: "btn small", type: "button", text: "Wrong passage", onclick: () => { CPVoice.unmatch(n.id); toast("Back in the Inbox to match"); } }),
          el("button", { class: "btn small", type: "button", text: "Edit note", onclick: () => noteEditor(n, extra) })), extra);
      return card;
    }
    const picks = (n.picks || []).map(p => ({ p, f: CP.findHighlight(p.hid) })).filter(x => x.f);
    card.append(...[
      el("label", { class: "lbl", text: picks.length ? "Which passage is it about?" : "Waiting for your highlights" }),
      !picks.length && el("p", { class: "hint", style: "margin-top:0", text: "Import this book's Kindle notes and it'll be matched. Or choose the passage now, or keep it as a thought." }),
      picks.length > 0 && el("div", { class: "picker-list voice-picks" }, picks.map(({ p, f }) => el("button", { type: "button", onclick: () => { CPVoice.choose(n.id, f.src.id, f.h.id); toast(`Added to ${f.src.title}`); } },
        el("span", { class: "passage", text: snippet(f.h.text) }), el("small", { text: [f.src.title, p.why].filter(Boolean).join(" · ") })))),
      el("div", { class: "hl-actions" },
        el("button", { class: "btn small", type: "button", text: picks.length ? "Another passage…" : "Choose passage…", onclick: () => passageChooser(n, extra) }),
        el("button", { class: "btn small", type: "button", text: "Keep as a thought", onclick: () => { CPVoice.keepAsThought(n.id); toast("Saved to My thoughts"); } }),
        el("button", { class: "btn small", type: "button", text: "Edit note", onclick: () => noteEditor(n, extra) }),
        el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => { if (confirm("Delete this voice note?")) { CPVoice.remove(n.id); toast("Deleted"); } } })),
      extra].filter(Boolean));
    return card;
  }
  function shortcutHelp() {
    const step = (...kids) => el("li", {}, ...kids);
    const code = t => el("code", { text: t });
    return el("details", { class: "panel shortcut-help" }, el("summary", { text: "Set up the Voice note Shortcut (iPhone and Apple Watch)" }),
      el("p", { class: "hint", text: "One tap, speak, done: nothing opens. The words go straight into your private repository and turn up here." }),
      el("ol", {},
        step("On github.com: Settings → Developer settings → Fine-grained tokens → Generate new token. Name it ", code("Voice note"), ". Repository access: Only select repositories → ", code("my-youtube-state"), ". Permissions: Contents → Read and write. Copy the token."),
        step("Shortcuts app → + → name it ", el("b", { text: "Voice note" }), "."),
        step("Add ", el("b", { text: "Dictate Text" }), ". Set Stop Listening to ", el("b", { text: "On Tap" }), " (so a pause to think doesn't cut you off)."),
        step("Add ", el("b", { text: "Base64 Encode" }), " (input: Dictated Text; Line Breaks: None)."),
        step("Add ", el("b", { text: "Format Date" }), " (date: Current Date; Date Format: Custom; format string ", code("yyyyMMdd-HHmmssZ"), ")."),
        step("Add ", el("b", { text: "Get Contents of URL" }), ". URL: ", code("https://api.github.com/repos/custerdomecreative/my-youtube-state/contents/commonplace/inbox/"), " then the Formatted Date variable, then ", code(".txt"),
          ". Method: PUT. Headers: ", code("Authorization"), " = ", code("Bearer "), " followed by your token, and ", code("Accept"), " = ", code("application/vnd.github+json"),
          ". Request Body: JSON, with ", code("message"), " (Text) = ", code("Voice note"), " and ", code("content"), " (Text) = the Base64 Encoded variable."),
        step("Optional: add ", el("b", { text: "Show Notification" }), " with ", code("Saved"), "."),
        step("Tap the ⓘ: turn on ", el("b", { text: "Show on Apple Watch" }), ". Then put it where your thumb is: Settings → Action Button → Shortcut → Voice note, or Settings → Accessibility → Touch → Back Tap → Double Tap → Voice note. On the Watch, add it as a complication or to the Action Button on an Ultra.")),
      el("p", { class: "hint", text: "Reading tips: highlight on the Kindle as usual and type just “v” as the note to mark where a voice note goes. Starting with a few words of the passage (“‘the general who wins’… I think…”) makes the match certain. Pin the book you're reading (Set as now reading) so notes know which book they're about." }),
      el("p", { class: "hint", style: "margin-bottom:0", text: "The token lives only in the Shortcut. If your phone is lost, delete it on GitHub (fine-grained tokens) and make a new one." }));
  }
  function inboxView() {
    if (!window.CPVoice) return el("p", { class: "hint", text: "Voice notes are switched off." });
    const open = CPVoice.list().filter(n => n.status === "open" || n.status === "new");
    const weekAgo = new Date(Date.now() - 14 * 86400000).toISOString();
    const matched = CPVoice.list("matched").filter(n => n.at > weekAgo).slice(0, 15);
    const st = CPVoice.state();
    const keyBox = el("div");
    const hasKey = window.CPSuggest && CPSuggest.hasKey();
    return el("div", {},
      el("div", { class: "row", style: "justify-content:space-between; margin-bottom:8px" },
        el("h2", { class: "section", style: "margin:0", text: "Voice notes" }),
        el("button", { class: "btn small", type: "button", disabled: st.running, text: st.running ? "Checking…" : "Check for new notes", onclick: () => { CPVoice.run({ force: true }); render(); } })),
      el("p", { class: "hint", text: "Thoughts you speak into the Voice note Shortcut while reading. Each one is tidied by Claude and attached to its Kindle highlight once your highlights are imported. When it isn't sure which passage, it asks here." }),
      st.error && el("p", { class: "hint attention", text: st.error }),
      !hasKey && window.CPSuggest && el("div", { class: "panel" },
        el("p", { style: "margin:0 0 10px", text: "Add your Anthropic API key on this device so Claude can tidy your notes and match them by what you said. Without it, notes are kept as spoken and matched by quotes, “v” marks and timing only." }),
        el("button", { class: "btn small primary", type: "button", text: "Add API key", onclick: () => CPSuggest.keyPrompt(keyBox, () => { CPVoice.run({ force: true }); render(); }) }), keyBox),
      open.length
        ? el("div", { class: "stack" }, open.map(voiceCard))
        : el("div", { class: "empty", style: "padding:28px 16px" }, el("strong", { text: "Nothing to match" }), el("p", { class: "hint", text: "New voice notes turn up here, and matched ones go straight onto their highlights." })),
      matched.length > 0 && el("h3", { class: "section", style: "margin-top:26px", text: "Matched in the last two weeks" }),
      matched.length > 0 && el("div", { class: "stack" }, matched.map(voiceCard)),
      el("div", { style: "margin-top:26px" }, shortcutHelp()));
  }

  render();
  updateInboxCount();
  CP.init();
})();

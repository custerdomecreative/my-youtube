// Writing: Aaron's fiction. Stories (draft, story notes, editor's notes from Claude, saved versions), an inbox of
// story ideas (typed, saved from a Commonplace highlight, or shared with a "Story idea" heading), and progress
// towards the end-of-March writing review. Data and sync: wr-data.js. Claude reads and comments; it never writes
// his prose (see WR.EDITOR_SYSTEM).
// Everything is built with textContent, never innerHTML, because it's all his own text.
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
  const plural = (n, word) => `${n.toLocaleString("en-IE")} ${word}${n === 1 ? "" : "s"}`;
  const go = (...parts) => { location.hash = "#" + parts.filter(Boolean).map(encodeURIComponent).join("/"); };
  const fmtDay = at => {
    const d = new Date(at);
    if (isNaN(d)) return "";
    const opts = { day: "numeric", month: "short" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString("en-IE", opts);
  };
  const fmtWhen = at => { const d = new Date(at); return isNaN(d) ? "" : `${fmtDay(at)}, ${d.toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit" })}`; };
  const label = (list, key) => (list.find(x => x[0] === key) || list[list.length - 1])[1];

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
  // cp-suggest.js (the API key prompt) uses these.
  let holds = 0;
  window.CPUI = { el, toast, hold: () => { holds++; let done = false; return () => { if (!done) { done = true; holds = Math.max(0, holds - 1); } }; } };

  // ---------- routing ----------
  function route() {
    const [view = "stories", id, tab] = location.hash.slice(1).split("/").map(decodeURIComponent);
    return { view, id, tab };
  }
  let current = null;   // the open draft editor, if any (kept through background redraws)
  function render() {
    const r = route();
    document.querySelectorAll("#views .tab").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === r.view || (r.view === "story" && b.dataset.view === "stories"))));
    const n = WR.allIdeas().filter(i => !i.story).length, c = $("idea-count");
    c.hidden = !n; c.textContent = n;
    if (current && !(r.view === "story" && r.id === current.id && (r.tab || "draft") === "draft")) { current.flush(); current = null; }
    if (r.view === "ideas") return ideasView();
    if (r.view === "progress") return progressView();
    if (r.view === "story" && WR.getStory(r.id)) return storyView(r.id, r.tab || "draft");
    return storiesView();
  }
  document.querySelectorAll("#views .tab").forEach(b => b.addEventListener("click", () => go(b.dataset.view)));
  window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });

  // A change from another device redraws the page, unless he's typing in something.
  WR.onChange(() => {
    if (current) return current.refresh();
    const a = document.activeElement;
    if (holds || (a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.value)) return;
    render();
  });
  WR.onStatus(s => {
    const b = $("sync-status");
    b.textContent = s.text;
    b.classList.toggle("attention", s.state === "setup" || s.state === "error");
  });
  $("sync-status").addEventListener("click", () => WR.sync());
  $("sync-status").textContent = WR.getStatus().text;

  // ---------- progress line (top of Stories) ----------
  function progressLine() {
    const p = WR.myProgress();
    const bits = [`This week: ${plural(p.thisWeek.words, "word")} on ${plural(p.thisWeek.days, "day")}`];
    if (p.streak > 1) bits.push(`${p.streak} days in a row`);
    bits.push(p.daysLeft ? `${plural(p.daysLeft, "day")} to your March review` : "Review time");
    return el("a", { class: "wr-strip", href: "#progress" }, bits.join(" · "));
  }

  // ---------- Stories ----------
  function storiesView() {
    const list = WR.allStories();
    const title = el("input", { type: "text", placeholder: "Working title", "aria-label": "Working title" });
    const logline = el("textarea", { rows: 2, placeholder: "What it's about, in a line or two (optional)", "aria-label": "What it's about" });
    const form = el("details", { class: "panel wr-new" + (list.length ? "" : " first"), open: !list.length },
      el("summary", { text: "New story" }),
      el("label", { class: "lbl", text: "Title" }), title,
      el("label", { class: "lbl", text: "About" }), logline,
      el("div", { class: "row", style: "margin-top:12px" },
        el("button", { class: "btn primary", type: "button", text: "Start writing", onclick: () => {
          const s = WR.newStory({ title: title.value, logline: logline.value });
          go("story", s.id, "draft");
        } })));
    const cards = list.map(s => {
      const w = WR.words(s.draft.text), edited = Math.max(s.t, s.draft.t);
      return el("a", { class: "wr-story", href: `#story/${encodeURIComponent(s.id)}` },
        el("div", { class: "wr-story-title", text: s.title || "Untitled story" }),
        s.logline ? el("p", { class: "wr-logline", text: s.logline }) : null,
        el("div", { class: "meta-line" }, [label(WR.STATUSES, s.status), plural(w, "word"), edited ? "edited " + fmtDay(edited) : null].filter(Boolean).join(" · ")));
    });
    main.replaceChildren(progressLine(), form,
      list.length ? el("div", { class: "stack" }, cards)
        : el("p", { class: "hint", text: "No stories yet. Start one above, or turn an idea from the Ideas tab into one." }));
  }

  // ---------- Ideas ----------
  function ideasView() {
    const input = el("textarea", { rows: 3, placeholder: "A character, a situation, a what-if, a line you overheard…", "aria-label": "New story idea" });
    const add = () => {
      const text = input.value.trim();
      if (!text) return input.focus();
      WR.addIdea({ text, via: "typed" }); input.value = ""; toast("Idea saved"); render();
    };
    const capture = el("section", { class: "panel" },
      el("h2", { class: "wr-h", text: "Catch an idea" }), input,
      el("div", { class: "row", style: "margin-top:10px" }, el("button", { class: "btn primary", type: "button", text: "Save idea", onclick: add })),
      el("p", { class: "hint", style: "margin:10px 0 0", text: "You can also save one from any Commonplace highlight (Story idea), or share text to Save quote with a first line of “Story idea”." }));
    const ideas = WR.allIdeas();
    const open = ideas.filter(i => !i.story), used = ideas.filter(i => i.story);
    main.replaceChildren(capture,
      open.length ? el("div", { class: "stack" }, open.map(ideaCard)) : el("p", { class: "hint", text: "No ideas waiting." }),
      fromReading(),
      used.length ? el("details", { class: "more wr-used" }, el("summary", { text: `Ideas already in a story (${used.length})` }), el("div", { class: "stack", style: "margin-top:10px" }, used.map(ideaCard))) : null);
  }

  function ideaCard(idea) {
    const card = el("article", { class: "hl wr-idea" });
    let mode = null;   // "edit" | "add"
    function draw() {
      card.replaceChildren();
      const story = idea.story && WR.getStory(idea.story);
      if (idea.from && idea.from.quote) card.append(el("blockquote", { class: "wr-quote" }, el("p", { class: "passage", text: idea.from.quote }), el("cite", { text: [idea.from.title, idea.from.author].filter(Boolean).join(" · ") })));
      if (mode === "edit") {
        const t = el("textarea", { rows: 4, value: idea.text, "aria-label": "Edit idea" });
        card.append(t, el("div", { class: "row", style: "margin-top:10px" },
          el("button", { class: "btn small primary", type: "button", text: "Save", onclick: () => { WR.updateIdea(idea.id, { text: t.value.trim() }); idea = WR.getIdea(idea.id); mode = null; draw(); } }),
          el("button", { class: "btn small", type: "button", text: "Cancel", onclick: () => { mode = null; draw(); } })));
        setTimeout(() => t.focus(), 0);
        return;
      }
      if (idea.text) card.append(el("p", { class: "wr-idea-text", text: idea.text }));
      else if (idea.from) card.append(el("p", { class: "hint", style: "margin:8px 0 0", text: "Saved from your reading. Add a line on what it sparked, or turn it into a story." }));
      const via = { typed: "Typed", reading: "From your reading", share: "Shared" }[idea.via] || "";
      card.append(el("div", { class: "meta-line" }, [fmtDay(idea.created), via].filter(Boolean).join(" · "), story ? el("a", { href: `#story/${encodeURIComponent(story.id)}/notes`, text: "In “" + story.title + "”" }) : null));
      if (mode === "add") {
        const stories = WR.allStories();
        card.append(el("div", { class: "picker-list" }, stories.map(s => el("button", { type: "button", onclick: () => {
          WR.saveNote(s.id, { kind: "idea", name: "", text: [idea.text, idea.from && idea.from.quote ? `“${idea.from.quote}” (${idea.from.title})` : ""].filter(Boolean).join("\n\n") });
          WR.updateIdea(idea.id, { story: s.id });
          toast(`Added to “${s.title}”`); render();
        } }, s.title || "Untitled story"))), el("button", { class: "btn small", type: "button", style: "margin-top:8px", text: "Cancel", onclick: () => { mode = null; draw(); } }));
        return;
      }
      card.append(el("div", { class: "hl-actions" },
        !story && el("button", { class: "btn small primary", type: "button", text: "Start a story", onclick: () => {
          const s = WR.newStory({ title: "Untitled story", logline: idea.text.split("\n")[0].slice(0, 200), fromIdea: idea.id });
          go("story", s.id, "draft");
        } }),
        !story && WR.allStories().length > 0 && el("button", { class: "btn small", type: "button", text: "Add to a story", onclick: () => { mode = "add"; draw(); } }),
        el("button", { class: "btn small", type: "button", text: "Edit", onclick: () => { mode = "edit"; draw(); } }),
        el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => {
          const prev = WR.deleteIdea(idea.id); render();
          toast("Idea deleted", () => { WR.restoreIdea(prev); render(); });
        } })));
    }
    draw();
    return card;
  }

  // Passages from the Commonplace Book on this device: his writing-craft tags first, then three sparks a day,
  // and a search. Any of them can be kept as a story idea.
  function fromReading() {
    if (!window.CP || !CP.hasHighlightData()) return null;
    const box = el("section", { class: "wr-reading" });
    const results = el("div", { class: "stack" });
    const q = el("input", { type: "search", placeholder: "Search your highlights", "aria-label": "Search your highlights" });
    const card = ({ src, h }) => {
      const saved = WR.allIdeas().some(i => i.from && i.from.hid === h.id);
      return el("article", { class: "hl" },
        el("div", { class: "hl-src" }, el("span", {}, el("b", { text: src.title }), src.author ? " · " + src.author : "")),
        el("p", { class: "passage", text: h.text }),
        h.note && !CP.isMarkerNote?.(h.note) ? el("div", { class: "note", text: h.note }) : null,
        el("div", { class: "hl-actions" }, el("button", { class: "btn small", type: "button", disabled: saved, text: saved ? "Saved as an idea" : "Save as story idea", onclick: e => {
          WR.addIdea({ from: { sid: src.id, hid: h.id, quote: h.text, title: src.title, author: src.author || "" }, via: "reading" });
          e.currentTarget.disabled = true; e.currentTarget.textContent = "Saved as an idea"; toast("Saved to your ideas");
        } })));
    };
    const all = CP.allHighlights().filter(({ src }) => src.kind !== "thoughts");
    const craft = all.filter(({ h }) => h.tags.includes("writing-craft"));
    const rng = CP.seeded("writing:" + WR.today()), pool = all.filter(({ h }) => h.text.length > 60 && h.text.length < 700 && h.via !== "chat");
    const sparks = [];
    for (let i = 0; i < 3 && pool.length; i++) sparks.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    const show = () => {
      const term = q.value.trim();
      if (term) { const found = CP.search(term).slice(0, 20); results.replaceChildren(...(found.length ? found.map(card) : [el("p", { class: "hint", text: "Nothing matches." })])); return; }
      results.replaceChildren(...[el("h3", { class: "wr-sub", text: "Sparks for today" }), ...sparks.map(card),
        craft.length ? el("details", { class: "more" }, el("summary", { text: `Your writing-craft highlights (${craft.length})` }), el("div", { class: "stack", style: "margin-top:10px" }, craft.slice(0, 30).map(card))) : null].filter(Boolean));
    };
    let t = null;
    q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(show, 200); });
    show();
    box.append(el("h2", { class: "wr-h", text: "From your reading" }), el("p", { class: "hint", text: "Passages from your Commonplace Book that might start something." }), q, el("div", { style: "height:12px" }), results);
    return box;
  }

  // ---------- one story ----------
  const TABS = [["draft", "Draft"], ["notes", "Story notes"], ["editor", "Editor"], ["versions", "Versions"]];
  function storyView(id, tab) {
    const s = WR.getStory(id);
    const head = el("div", { class: "wr-head" });
    const title = el("input", { type: "text", class: "wr-title", value: s.title, "aria-label": "Title", placeholder: "Untitled story" });
    title.addEventListener("change", () => WR.updateStory(id, { title: title.value.trim() || "Untitled story" }));
    const logline = el("textarea", { class: "wr-logline-in", rows: 1, value: s.logline, placeholder: "What it's about, in a line or two", "aria-label": "What it's about" });
    const grow = t => { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; };
    logline.addEventListener("input", () => grow(logline));
    logline.addEventListener("change", () => WR.updateStory(id, { logline: logline.value.trim() }));
    const status = el("select", { class: "field wr-status", "aria-label": "Stage" }, WR.STATUSES.map(([k, l]) => el("option", { value: k, text: l })));
    status.value = s.status;
    status.addEventListener("change", () => WR.updateStory(id, { status: status.value }));
    head.append(el("a", { class: "back", href: "#stories", text: "← Stories" }), title, logline, status);
    const counts = { notes: WR.liveNotes(s).length, editor: Object.keys(s.feedback).length, versions: Object.keys(s.versions).length };
    const tabs = el("div", { class: "tabs wr-tabs", role: "group", "aria-label": "Story" }, TABS.map(([k, l]) =>
      el("button", { class: "tab", type: "button", "aria-pressed": String(k === tab), onclick: () => go("story", id, k) }, l, counts[k] ? el("span", { class: "count", text: counts[k] }) : null)));
    const body = el("div");
    main.replaceChildren(head, tabs, body);
    setTimeout(() => grow(logline), 0);
    if (tab === "notes") notesTab(s, body);
    else if (tab === "editor") editorTab(s, body);
    else if (tab === "versions") versionsTab(s, body);
    else draftTab(s, body);
    if (tab !== "draft") body.append(el("details", { class: "more wr-danger" }, el("summary", { text: "Delete this story" }),
      el("p", { class: "hint", text: "The story moves out of your list. You can undo straight after." }),
      el("button", { class: "btn small danger", type: "button", text: "Delete story", onclick: () => {
        WR.deleteStory(id); go("stories");
        toast(`Deleted “${s.title}”`, () => { WR.restoreStory(id); go("story", id, tab); });
      } })));
  }

  // The draft: a plain page that saves as he types (on this device at once, synced a little later).
  let lastSelection = { id: null, text: "" };
  function draftTab(s, body) {
    const id = s.id;
    const area = el("textarea", { class: "wr-draft", value: s.draft.text, placeholder: "Start anywhere.", "aria-label": "Draft", spellcheck: "true" });
    const info = el("div", { class: "wr-count", role: "status" });
    let timer = null, saving = false;
    const paint = () => {
      const w = WR.words(area.value);
      info.textContent = `${plural(w, "word")}` + (saving ? " · saving…" : " · saved on this device");
    };
    const flush = () => { if (!timer) return; clearTimeout(timer); timer = null; WR.setDraft(id, area.value); saving = false; paint(); };
    area.addEventListener("input", () => { saving = true; paint(); clearTimeout(timer); timer = setTimeout(flush, 800); grow(); });
    area.addEventListener("blur", flush);
    const remember = () => { const t = area.value.slice(area.selectionStart, area.selectionEnd); if (t.trim()) lastSelection = { id, text: t }; };
    area.addEventListener("select", remember);
    area.addEventListener("mouseup", remember);
    area.addEventListener("keyup", remember);
    const grow = () => { const y = window.scrollY; area.style.height = "auto"; area.style.height = Math.max(area.scrollHeight + 2, window.innerHeight * 0.6) + "px"; window.scrollTo(0, y); };
    const version = el("button", { class: "btn small", type: "button", text: "Save a version", onclick: () => {
      flush();
      const v = WR.saveVersion(id);
      toast(v ? "Version saved" : WR.getStory(id).draft.text.trim() ? "This version is already saved" : "Nothing to save yet");
    } });
    const ask = el("button", { class: "btn small", type: "button", text: "Ask the editor", onclick: () => { flush(); go("story", id, "editor"); } });
    body.append(area, el("div", { class: "wr-bar" }, info, el("div", { class: "row" }, version, ask)));
    paint();
    setTimeout(grow, 0);
    current = {
      id, flush,
      // Synced in from another device while this page is open: take it, unless he's mid-sentence here.
      refresh() {
        const st = WR.getStory(id);
        if (!st) return;
        if (!timer && st.draft.text !== area.value) { const a = area.selectionStart, b = area.selectionEnd; area.value = st.draft.text; try { area.setSelectionRange(a, b); } catch (e) {} grow(); paint(); }
      },
    };
  }

  function notesTab(s, body) {
    const id = s.id, notes = WR.liveNotes(s);
    const form = (note, onDone) => {
      const kind = el("select", { class: "field", "aria-label": "Kind" }, WR.NOTE_KINDS.map(([k, l]) => el("option", { value: k, text: l.replace(/s$/, "") })));
      kind.value = note.kind || "character";
      const name = el("input", { type: "text", value: note.name || "", placeholder: "Name (a character, a place…)", "aria-label": "Name" });
      const text = el("textarea", { rows: 5, value: note.text || "", placeholder: "What you know so far", "aria-label": "Note" });
      return el("div", { class: "panel" }, el("div", { class: "two" }, kind, name), el("div", { style: "height:8px" }), text,
        el("div", { class: "row", style: "margin-top:10px" },
          el("button", { class: "btn small primary", type: "button", text: "Save", onclick: () => {
            if (!name.value.trim() && !text.value.trim()) return text.focus();
            WR.saveNote(id, { ...note, kind: kind.value, name: name.value, text: text.value }); onDone();
          } }),
          el("button", { class: "btn small", type: "button", text: "Cancel", onclick: onDone })));
    };
    const adder = el("div");
    const addBtn = el("button", { class: "btn small primary", type: "button", text: "Add a note", onclick: () => { adder.replaceChildren(form({ kind: "character" }, () => render())); addBtn.hidden = true; } });
    body.append(el("p", { class: "hint", text: "Characters, places and how the world works: whatever you need to keep straight. The editor reads these too." }),
      el("div", { class: "row", style: "margin-bottom:12px" }, addBtn), adder);
    if (!notes.length) return;
    for (const [k, l] of WR.NOTE_KINDS) {
      const group = notes.filter(n => (n.kind || "other") === k).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      if (!group.length) continue;
      body.append(el("h3", { class: "wr-sub", text: l }), el("div", { class: "stack" }, group.map(n => {
        const card = el("article", { class: "hl wr-note" });
        const draw = () => card.replaceChildren(
          n.name ? el("div", { class: "wr-note-name", text: n.name }) : null,
          n.text ? el("p", { class: "wr-note-text", text: n.text }) : null,
          el("div", { class: "hl-actions" },
            el("button", { class: "btn small", type: "button", text: "Edit", onclick: () => card.replaceChildren(form(n, () => render())) }),
            el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => {
              WR.saveNote(id, { ...n, deleted: true }); render();
              toast("Note deleted", () => { WR.saveNote(id, { ...n, deleted: false }); render(); });
            } })));
        draw();
        return card;
      })));
    }
  }

  // Editor's notes: Claude reads the draft (and story notes, and its own last notes) and comments. It never writes.
  function editorTab(s, body) {
    const id = s.id, w = WR.words(s.draft.text);
    const focus = el("select", { class: "field", "aria-label": "Focus" }, WR.FOCUS.map(([k, l]) => el("option", { value: k, text: l })));
    const ask = el("textarea", { rows: 2, placeholder: "Anything you want the editor to look at? (optional)", "aria-label": "Your question" });
    const sel = lastSelection.id === id && lastSelection.text.trim() && s.draft.text.includes(lastSelection.text) ? lastSelection.text : "";
    const useSel = el("input", { type: "checkbox", id: "wr-sel" });
    if (sel) useSel.checked = true;
    const keyBox = el("div");
    const go_ = el("button", { class: "btn primary", type: "button", text: "Get editor's notes", disabled: !w });
    const run = async () => {
      if (!CPSuggest.hasKey()) return CPSuggest.keyPrompt(keyBox, run);
      const release = window.CPUI.hold();
      go_.disabled = true; go_.textContent = "The editor is reading…";
      try {
        await WR.editorNotes(id, { focus: focus.value, ask: ask.value, selection: useSel.checked ? sel : "" });
        toast("Editor's notes are in");
        release(); render();
      } catch (err) {
        release(); toast(err.message); go_.disabled = false; go_.textContent = "Get editor's notes";
      }
    };
    go_.addEventListener("click", run);
    body.append(el("section", { class: "panel" },
      el("p", { class: "hint", style: "margin-top:0", text: `Claude reads your draft (${plural(w, "word")}), your story notes and its last notes, and comes back with what's working, what to look at and questions to think about. It won't write or rewrite any of your story.` }),
      el("label", { class: "lbl", text: "Focus on" }), focus,
      sel ? el("label", { class: "wr-check" }, useSel, ` Look closely at the part I selected (${plural(WR.words(sel), "word")})`) : null,
      el("label", { class: "lbl", text: "Your question" }), ask,
      el("div", { class: "row", style: "margin-top:12px" }, go_),
      el("p", { class: "hint", style: "margin:10px 0 0", text: "Uses your Anthropic key on this device and the Sonnet model: a few cents for a short story." }),
      keyBox));
    const list = Object.values(s.feedback).sort((a, b) => (a.at < b.at ? 1 : -1));
    if (!list.length) return body.append(el("p", { class: "hint", text: w ? "No editor's notes yet." : "Write something in the draft first: the editor reads the draft." }));
    for (const f of list) {
      body.append(el("article", { class: "wr-fb" },
        el("div", { class: "meta-line", style: "margin-top:0" }, [fmtWhen(f.at), label(WR.FOCUS, f.focus), `on ${plural(f.words || 0, "word")}`].join(" · ")),
        f.ask ? el("p", { class: "wr-ask", text: "You asked: " + f.ask }) : null,
        f.selection ? el("p", { class: "wr-ask", text: "On the part beginning “" + f.selection.slice(0, 80) + (f.selection.length > 80 ? "…" : "") + "”" }) : null,
        feedbackBody(f.text),
        el("div", { class: "hl-actions" }, el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => {
          if (!confirm("Delete these editor's notes?")) return;
          WR.deleteFeedback(id, f.id); render();
        } }))));
    }
  }
  // Light Markdown from Claude: headings and bold as headings, bullets kept as text.
  function feedbackBody(text) {
    const box = el("div", { class: "wr-fb-body" });
    let para = [];
    const flush = () => { if (para.length) box.append(el("p", { text: para.join("\n") })); para = []; };
    for (const raw of String(text).split("\n")) {
      const line = raw.replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1");
      const h = raw.match(/^\s*(?:#{1,4}\s+(.+?)|\*\*([^*]+)\*\*:?)\s*$/);
      if (h) { flush(); box.append(el("h4", { text: (h[1] || h[2]).replace(/[*_:]+$/g, "").trim() })); continue; }
      if (!line.trim()) { flush(); continue; }
      para.push(line.replace(/^\s*[-*]\s+/, "• "));
    }
    flush();
    return box;
  }

  function versionsTab(s, body) {
    const id = s.id, list = Object.values(s.versions).sort((a, b) => (a.at < b.at ? 1 : -1));
    body.append(el("p", { class: "hint", text: "Kept automatically at the end of each writing day, before the editor reads it, and when you tap Save a version." }));
    if (!list.length) return body.append(el("p", { class: "hint", text: "No versions yet." }));
    body.append(el("div", { class: "stack" }, list.map(v => el("details", { class: "hl wr-version" },
      el("summary", {}, el("b", { text: v.label || "Version" }), el("span", { text: ` · ${fmtWhen(v.at)} · ${plural(v.words, "word")}` })),
      el("div", { class: "wr-version-text", text: v.text }),
      el("div", { class: "hl-actions" },
        el("button", { class: "btn small", type: "button", text: "Restore this version", onclick: () => {
          if (!confirm("Put this version back as the draft? The current draft is kept as a version first.")) return;
          WR.restoreVersion(id, v.id); toast("Restored"); go("story", id, "draft");
        } }),
        el("button", { class: "btn small danger", type: "button", text: "Delete", onclick: () => { if (confirm("Delete this version?")) { WR.deleteVersion(id, v.id); render(); } } }))))));
  }

  // ---------- Progress ----------
  function progressView() {
    const p = WR.myProgress();
    const stat = (n, l) => el("div", { class: "wr-stat" }, el("div", { class: "big-num", text: n }), el("div", { class: "wr-stat-l", text: l }));
    const review = new Date(p.reviewDate + "T12:00:00").toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric" });
    const weeks = p.weeks;
    const max = Math.max(1, ...weeks.map(w => w.words));
    const rows = weeks.map(w => {
      const d = new Date(w.week + "T12:00:00");
      const bar = el("div", { class: "wr-bar-track" }, el("div", { class: "wr-bar-fill", style: `width:${w.future ? 0 : Math.max(w.words ? 2 : 0, Math.round((w.words / max) * 100))}%` }));
      return el("li", { class: "wr-week" + (w.current ? " current" : "") + (w.future ? " future" : "") },
        el("span", { class: "wr-week-l", text: d.toLocaleDateString("en-IE", { day: "numeric", month: "short" }) }), bar,
        el("span", { class: "wr-week-n", text: w.future ? "" : `${w.words.toLocaleString("en-IE")} · ${w.days}d` }));
    });
    const stories = WR.allStories();
    main.replaceChildren(
      el("section", { class: "panel" },
        el("h2", { class: "wr-h", text: p.daysLeft ? `${plural(p.daysLeft, "day")} to your writing review` : "Time for your writing review" }),
        el("p", { class: "hint", style: "margin-top:0", text: `Your end-of-March review, ${review}. What's here is what you'll look back on: how often you wrote and how much.` }),
        el("div", { class: "wr-stats" }, stat(p.thisWeek.words.toLocaleString("en-IE"), "words this week"), stat(String(p.thisWeek.days), "days this week"),
          stat(p.total.toLocaleString("en-IE"), "words so far"), stat(String(p.days), "writing days so far"), stat(String(p.streak), "days in a row"))),
      el("h3", { class: "wr-sub", text: "Week by week" }),
      el("p", { class: "hint", text: "New words each week (a day spent cutting counts as a writing day, not as words) and the days you wrote." }),
      el("ol", { class: "wr-weeks" }, rows),
      stories.length ? el("h3", { class: "wr-sub", text: "Stories" }) : null,
      stories.length ? el("ul", { class: "imp-list" }, stories.map(s => el("li", {}, el("a", { href: `#story/${encodeURIComponent(s.id)}`, text: s.title || "Untitled story" }),
        el("span", { text: `${label(WR.STATUSES, s.status)} · ${plural(WR.words(s.draft.text), "word")}` })))) : null);
  }

  // ---------- start ----------
  render();
  if (WR.hasToken()) WR.sync();
  // Keep the Commonplace Book fresh for "From your reading" (and file anything shared to Save quote).
  if (window.CP && CP.hasToken()) setTimeout(() => CP.sync(), 2500);
})();

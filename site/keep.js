// Keeps what's being typed safe. Loaded in <head> on every page, before anything that reloads it.
//
//  - Keep.busy(): something is open that a reload would interrupt: a video, an article or typed text.
//    updater.js, sync.js and toolbar.js all ask this before reloading by themselves.
//  - Keep.draft(id, textarea): the text is kept on this device as it's typed, so it survives a reload, a
//    redraw or the phone closing the app. Keep.drop(id) once it's saved or cancelled.
//  - Keep.okToReload(): for reloads he asks for: checks first if typed text would be lost.
(() => {
  "use strict";
  const PREFIX = "typing-v1:";
  const MAX_DAYS = 60;
  const OPEN = ".player iframe, .reader, .pseudo-fs";
  const NOT_TEXT = /^(button|submit|reset|checkbox|radio|file|range|color|hidden|image)$/i;
  const read = id => { try { return JSON.parse(localStorage.getItem(PREFIX + id)) || null; } catch (e) { return null; } };
  function drop(id) { try { localStorage.removeItem(PREFIX + id); } catch (e) {} }
  function draft(id, box) {
    const kept = read(id);
    if (kept && kept.text) box.value = kept.text;
    box.dataset.kept = "1";
    box.addEventListener("input", () => {
      if (!box.value.trim()) return drop(id);
      try { localStorage.setItem(PREFIX + id, JSON.stringify({ text: box.value, t: Date.now() })); } catch (e) { delete box.dataset.kept; }
    });
    return box;
  }
  // Boxes on screen with something in them that the page didn't put in its HTML. A form opened to edit
  // something counts even before it's changed: it would close.
  const typed = (root = document) => [...(root.querySelectorAll("textarea, input") || [])].filter(b =>
    !(b.tagName === "INPUT" && NOT_TEXT.test(b.type)) && !b.readOnly && b.value.trim() && b.value !== b.defaultValue && b.getClientRects().length);
  const typing = root => typed(root).length > 0;
  const busy = () => !!document.querySelector(OPEN) || typing();
  const okToReload = () => !typed().some(b => !b.dataset.kept) || confirm("Something you've typed isn't saved yet. Reload anyway?");

  // Drafts nobody came back to.
  try {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(PREFIX)) continue;
      const v = read(k.slice(PREFIX.length));
      if (!v || Date.now() - v.t > MAX_DAYS * 86400000) localStorage.removeItem(k);
    }
  } catch (e) {}
  window.Keep = { draft, drop, has: id => !!read(id), typing, busy, okToReload };
})();

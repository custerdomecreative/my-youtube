// Commonplace book pages: one page per book with Aaron's own thinking gathered together (notes on highlights,
// voice notes, reading chat takeaways) in the order he had it, then the highlights in reading order, and a short
// summary from Claude of how his thinking on the book has developed.
//
// The summary is written only when he taps the button (one call to api.anthropic.com with the key on this
// device, like Suggest tags) and is saved on the book's source file in the private repository, so every device
// sees it. The page shows how many new notes and highlights came in since it was written.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CPBook = api;
})(this, function () {
  "use strict";

  // ---------- pure helpers (tested in tests/cp-book.test.js) ----------
  const MARKER = /^\s*(v|vn|voice|🎤|🎙️?)\s*\.?\s*$/i;   // the same as CP.isMarkerNote
  const isTakeaway = h => h.via === "chat";
  const LABEL = { takeaway: "Reading chat", voice: "Voice note", note: "Note" };

  // Everything Aaron wrote himself about this book, oldest first: takeaways, voice notes and notes on highlights.
  function thinking(src) {
    const out = [];
    for (const h of src.highlights || []) {
      if (isTakeaway(h)) out.push({ kind: "takeaway", hid: h.id, at: h.created, text: h.text + (h.note ? "\n\n" + h.note : "") });
      else if (h.note && !MARKER.test(h.note)) out.push({ kind: h.voice ? "voice" : "note", hid: h.id, at: (h.voice && h.voice.at) || h.created, text: h.note, passage: h.text, location: h.location || (h.page != null ? `p. ${h.page}` : null) });
    }
    return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }
  const passages = src => (src.highlights || []).filter(h => !isTakeaway(h));
  function counts(src) {
    const t = thinking(src);
    return { highlights: passages(src).length, notes: t.filter(x => x.kind === "note").length, voice: t.filter(x => x.kind === "voice").length, takeaways: t.filter(x => x.kind === "takeaway").length };
  }
  // How many highlights and notes arrived after the summary was written (0 when there's no summary).
  function newSince(src) {
    const r = src.reflection;
    if (!r || !r.at) return 0;
    let n = 0;
    for (const h of src.highlights || []) {
      const at = (h.voice && h.voice.at) || h.created;
      if (at > r.at) n++;
    }
    return n;
  }

  const cut = (t, n) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t; };
  const MAX_THINKING = 80, MAX_PASSAGES = 60;
  // The message for Claude: his own writing in date order, then a sample of the passages he highlighted
  // (favourites first, then the ones he wrote about, then the rest in reading order).
  function promptFor(src, ordered) {
    const t = thinking(src).slice(-MAX_THINKING);
    const about = new Set(t.map(x => x.hid));
    const list = ordered || passages(src);
    const rank = h => (h.favourite ? 0 : about.has(h.id) ? 1 : 2);
    const pick = list.map((h, i) => ({ h, i })).sort((a, b) => rank(a.h) - rank(b.h) || a.i - b.i).slice(0, MAX_PASSAGES).sort((a, b) => a.i - b.i).map(x => x.h);
    const day = at => String(at || "").slice(0, 10);
    const lines = [`Book: ${src.title}${src.author ? " by " + src.author : ""}`, ""];
    lines.push(t.length ? `Aaron's own thinking, oldest first (${t.length}):` : "Aaron hasn't written any notes on this book yet.");
    for (const x of t) lines.push(`- ${day(x.at)} · ${LABEL[x.kind]}: ${cut(x.text, 900)}` + (x.passage ? `\n  (on the passage: "${cut(x.passage, 300)}")` : ""));
    lines.push("", `Passages he highlighted, in reading order (${pick.length} of ${list.length}):`);
    for (const h of pick) lines.push(`- ${h.favourite ? "★ " : ""}"${cut(h.text, 400)}"`);
    return lines.join("\n");
  }
  const SYSTEM = `You write one short note at the top of a book's page in Aaron's commonplace book: how his thinking on the book has developed. You get what he wrote himself (notes on highlights, voice notes, takeaways from reading chats with Claude), in date order, and passages he highlighted.

Write 3 to 5 sentences, under 130 words, to him as "you", in plain prose: no heading, no list, no preamble. Trace the arc: what caught your attention first, what you kept coming back to, where your view shifted, sharpened or pushed back, and one open question if one clearly stands out. Ground every point in his own words and highlights; quote at most a few words at a time. Don't summarise the book, don't invent opinions he didn't express, and don't praise him or the book. Dates are only for order; don't mention them.

If he has written little or nothing himself, say so in a few words and then say what his highlights gather around instead, in 2 or 3 sentences.`;
  function replyText(data) {
    const text = (data && data.content || []).filter(c => c.type === "text").map(c => c.text).join("\n").trim();
    if (!text) throw new Error("Claude's reply was empty. Try again.");
    return text.replace(/^#+\s.*\n+/, "").trim();
  }

  const pure = { thinking, counts, newSince, promptFor, replyText, SYSTEM, LABEL };
  if (typeof window === "undefined") return pure;

  // ---------- browser part ----------
  const MODEL = "claude-sonnet-5-5";   // one call per book, so the sharper model (a few cents at most)
  async function summarize(src) {
    const A = window.CPSuggest && CPSuggest.api;
    if (!A || !A.key()) throw new Error("No Anthropic key on this device.");
    const data = await A.request(A.key(), { model: MODEL, max_tokens: 600, system: SYSTEM, messages: [{ role: "user", content: promptFor(src, CP.sortedHighlights(src).filter(h => !isTakeaway(h))) }] });
    const text = replyText(data);
    CP.setReflection(src.id, { text, at: new Date().toISOString(), model: MODEL });
    return text;
  }

  const fmtDay = at => {
    const d = new Date(at);
    if (isNaN(d)) return "";
    const opts = { day: "numeric", month: "short" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString("en-IE", opts);
  };

  // The summary panel. `onDone` redraws the page.
  function reflectionPanel(src, onDone) {
    const { el, toast, hold } = window.CPUI;
    const r = src.reflection, fresh = newSince(src), c = counts(src);
    const box = el("section", { class: "bk-reflect", "aria-label": "How your thinking has developed" });
    const status = el("p", { class: "hint", style: "margin:8px 0 0" });
    const run = async btn => {
      if (!CPSuggest.hasKey()) return CPSuggest.keyPrompt(keyBox, () => run(btn));
      const release = hold();
      btn.disabled = true; btn.textContent = "Claude is reading your notes…";
      try { await summarize(CP.getSource(src.id)); toast(r ? "Summary updated" : "Summary written"); }
      catch (err) { toast(err.message); }
      release(); onDone();
    };
    const keyBox = el("div");
    const button = el("button", { class: "btn small" + (r && !fresh ? "" : " primary"), type: "button",
      text: r ? (fresh ? "Update with Claude" : "Write it again") : "Write it with Claude", onclick: e => run(e.currentTarget) });
    box.append(el("h3", { class: "bk-h", text: "How your thinking has developed" }));
    if (r) {
      box.append(el("p", { class: "bk-reflect-text", text: r.text }));
      status.textContent = `Claude, ${fmtDay(r.at)}` + (fresh ? ` · ${fresh} new since then` : "");
    } else {
      box.append(el("p", { class: "hint", style: "margin:4px 0 10px", text: c.notes + c.voice + c.takeaways
        ? "A few lines from Claude on how your notes, voice notes and reading chat takeaways on this book have moved, written when you ask."
        : "No notes on this book yet, so Claude would say what your highlights gather around instead." }));
    }
    box.append(el("div", { class: "row", style: "margin-top:10px" }, button));
    if (r) box.append(status);
    box.append(keyBox);
    return box;
  }

  // "Your thinking": the dated timeline. Takeaways are shown whole (with Delete); a note shows its passage
  // in brief and jumps to the highlight's card further down.
  // `reveal` (optional) shows the Highlights tab before jumping to a highlight.
  function thinkingSection(src, card, reveal) {
    const { el } = window.CPUI;
    const items = thinking(src);
    if (!items.length) return null;
    const list = el("ol", { class: "bk-timeline" });
    let lastDay = "";
    for (const x of items) {
      const day = fmtDay(x.at);
      const li = el("li", { class: "bk-item bk-" + x.kind });
      li.append(el("div", { class: "bk-when" }, day !== lastDay ? el("b", { text: day }) : null, el("span", { class: "bk-kind", text: LABEL[x.kind] })));
      lastDay = day;
      if (x.kind === "takeaway") li.append(card(x.hid));
      else {
        li.append(el("div", { class: "note", text: x.text }));
        li.append(el("button", { class: "bk-jump", type: "button", onclick: () => {
          if (reveal) reveal();
          const target = document.getElementById("hl-" + x.hid);
          if (target) { target.scrollIntoView({ behavior: "smooth", block: "center" }); target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1600); }
        } }, el("span", { class: "bk-quote", text: "“" + cut(x.passage, 160) + "”" }), x.location ? el("small", { text: " · " + x.location }) : null));
      }
      list.append(li);
    }
    return el("section", {},
      el("p", { class: "hint", text: "Your notes, voice notes and reading chat takeaways, oldest first." }), list);
  }

  return { ...pure, summarize, reflectionPanel, thinkingSection, isTakeaway };
});

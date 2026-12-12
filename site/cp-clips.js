// Commonplace: quotes saved from web articles.
//
// Two ways in, both one step from the article:
//   - iPhone / iPad / Mac Safari: select a passage, Share → "Save quote". The Shortcut reads the selection,
//     the page's link, title, site and byline, and saves them as a small JSON file in the private repository
//     (commonplace/clips/<time>.json) through the GitHub API. Nothing opens.
//   - Any browser on the Mac: the "Save quote" bookmarklet opens commonplace.html#clip?text=…&url=…, which saves
//     with this device's own token and closes itself. The text is after a `#`, so it never leaves the device.
//
// Each article is a source like a book (kind "article": title, "Byline · Site", link), found again by its link,
// so every quote from one article lands together. Quotes go into the Library, Search and the Daily Review.
//
//   commonplace/clips/*.json    written by the Shortcut; removed here once the quote is safely in its source file
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CPClips = api;
})(this, function () {
  "use strict";

  // ---------- pure helpers (tested in tests/cp-clips.test.js) ----------

  // Sharing and tracking clutter: dropped so the same article always has the same link.
  const TRACKING = /^(utm_.*|fbclid|gclid|dclid|mc_[ce]id|smid|smtyp|sgrp|ref|ref_src|referrer|cmpid|ocid|at_.*|s|share|unlocked_article_code|giftcopy|xtor|ns_.*|ito|guccounter|_ga|igshid|campaign_id|via)$/i;
  // Sites whose article pages don't need any query at all.
  const NO_QUERY = /(^|\.)(nytimes\.com|bbc\.co\.uk|bbc\.com|rte\.ie|theguardian\.com|theatlantic\.com|newyorker\.com|washingtonpost\.com|irishtimes\.com|theverge\.com|ft\.com|economist\.com|wsj\.com|vgc\.net|videogameschronicle\.com)$/i;
  function canonUrl(u) {
    let url;
    try { url = new URL(String(u || "").trim()); } catch (e) { return ""; }
    if (!/^https?:$/.test(url.protocol)) return "";
    url.protocol = "https:";
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^(www|m|amp|mobile)\./, "");
    if (NO_QUERY.test(url.hostname)) url.search = "";
    else { for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k); }
    url.pathname = url.pathname.replace(/\/amp\/?$|\.amp(?=\.html$)/i, "").replace(/\/+$/, "") || "/";
    return url.toString().replace(/\/$/, "").replace(/\?$/, "");
  }

  const SITES = {
    "nytimes.com": "The New York Times", "bbc.co.uk": "BBC", "bbc.com": "BBC", "rte.ie": "RTÉ", "theguardian.com": "The Guardian",
    "theatlantic.com": "The Atlantic", "newyorker.com": "The New Yorker", "washingtonpost.com": "The Washington Post",
    "irishtimes.com": "The Irish Times", "theverge.com": "The Verge", "ft.com": "Financial Times", "economist.com": "The Economist",
    "wsj.com": "The Wall Street Journal", "vgc.net": "VGC", "videogameschronicle.com": "VGC", "substack.com": "Substack",
    "medium.com": "Medium", "wikipedia.org": "Wikipedia", "lrb.co.uk": "London Review of Books", "nybooks.com": "The New York Review of Books",
  };
  function siteFor(url, given) {
    const g = String(given || "").trim();
    let host = "";
    try { host = new URL(url).hostname.toLowerCase().replace(/^(www|m|amp|mobile)\./, ""); } catch (e) {}
    for (const [d, name] of Object.entries(SITES)) if (host === d || host.endsWith("." + d)) return d === "substack.com" && g ? g : name;
    return g || host;
  }
  // "Title - The New York Times", "Title | BBC News" -> "Title".
  function cleanArticleTitle(title, site) {
    let t = String(title || "").replace(/\s+/g, " ").trim();
    const names = [site, "The New York Times", "BBC News", "BBC Sport", "BBC", "RTÉ", "RTE", "The Guardian", "The Atlantic", "The New Yorker", "The Verge", "VGC"].filter(Boolean)
      .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    t = t.replace(new RegExp(`\\s+[-|–—:·]\\s+(${names.join("|")})(\\s*[-|–—:·].*)?$`, "i"), "").trim();
    return t;
  }
  // "By Ezra Klein and Jane Doe" -> "Ezra Klein and Jane Doe"; a profile link -> "".
  function cleanByline(b) {
    const s = String(b || "").replace(/\s+/g, " ").trim().replace(/^by\s+/i, "");
    return /^https?:\/\//i.test(s) || s.length > 80 ? "" : s;
  }
  // The quote as selected: page furniture removed, paragraphs kept, wrapping quote marks taken off.
  function cleanQuote(t) {
    let s = String(t || "").replace(/\r\n?/g, "\n").replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    const m = s.match(/^[“"‘']([\s\S]*)[”"’']$/);
    if (m && !/[“"]/.test(m[1])) s = m[1].trim();
    return s;
  }

  // 53-bit string hash (cyrb53), for a stable source id per link.
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  }
  const articleId = canon => "src_web_" + hash(canon).slice(0, 12);

  // "20261211-094215+0000.json" (the Shortcut's format) -> ISO time, or null.
  function parseClipName(name) {
    const m = String(name).match(/(\d{4})-?(\d{2})-?(\d{2})[T_ -]?(\d{2})[-:.]?(\d{2})[-:.]?(\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}[-:]?\d{2})?/);
    if (!m) return null;
    const [, y, mo, d, h, mi, s, zone] = m;
    let iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
    if (zone) iso += zone === "Z" ? "Z" : `${zone.slice(0, 3)}:${zone.slice(-2)}`;
    const t = new Date(iso);
    return Number.isNaN(t.getTime()) ? null : t.toISOString();
  }

  // A clip as the Shortcut or bookmarklet sends it -> { text, note, url, title, author, at } ready to save, or null.
  // Plain text (an older or hand-made Shortcut) is taken as the quote alone.
  function parseClip(raw, at) {
    let c;
    const s = String(raw || "").replace(/^﻿/, "").trim();
    if (!s) return null;
    try { c = JSON.parse(s); } catch (e) { c = { text: s }; }
    if (typeof c === "string") { try { c = JSON.parse(c); } catch (e) { c = { text: c }; } }   // a Shortcut that encoded the JSON twice
    if (!c || typeof c !== "object") return null;
    const text = cleanQuote(c.text || c.quote || c.selection);
    if (!text) return null;
    const canon = canonUrl(c.url);
    const site = canon ? siteFor(canon, c.site) : String(c.site || "").trim();
    const title = cleanArticleTitle(c.title, site) || site || "Saved from the web";
    const byline = cleanByline(c.author || c.byline);
    const author = [byline, site].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(" · ");
    return { text, note: String(c.note || "").trim(), url: canon || null, title, author, at: c.at || at || new Date().toISOString() };
  }

  // Where a clip goes: the article already in the library with the same link, else a new one.
  function sourceFor(clip, sources) {
    if (clip.url) {
      const found = sources.find(s => s.kind === "article" && s.url && canonUrl(s.url) === clip.url);
      if (found) return { id: found.id, existing: true };
      return { id: articleId(clip.url), existing: false };
    }
    const found = sources.find(s => s.kind === "article" && !s.url && s.title === clip.title);
    return found ? { id: found.id, existing: true } : { id: "src_web_" + hash("nolink:" + clip.title).slice(0, 12), existing: false };
  }

  // ---------- browser part ----------
  if (typeof window === "undefined" || typeof CP === "undefined") return { canonUrl, siteFor, cleanArticleTitle, cleanByline, cleanQuote, parseClip, parseClipName, sourceFor, articleId };

  const DIR = "commonplace/clips";

  // Save one clip into its article. Returns { src, h, added } (added false if that quote was already there).
  function save(clip, { keepDeleted = false } = {}) {
    const where = sourceFor(clip, CP.allSources());
    const src = CP.getSource(where.id) || CP.ensureSource({ id: where.id, kind: "article", title: clip.title, author: clip.author, url: clip.url, cover: "" });
    const id = CP.highlightId(src.id, clip.text);
    const had = src.highlights.find(h => h.id === id);
    if (had) return { src, h: had, added: false };
    if (keepDeleted && src.deleted && src.deleted[id]) return { src, h: null, added: false };   // deleted in the app before the file was cleared: stays deleted
    // Headlines change after publishing: the latest one wins, unless he renamed the article himself.
    if (where.existing && !src.titleEdited && clip.title !== "Saved from the web") { src.title = clip.title; if (clip.author) src.author = clip.author; }
    const h = CP.addHighlight(src, { id, text: clip.text, note: clip.note, via: "article", created: clip.at });
    return { src, h, added: true };
  }

  let running = null, lastRun = 0;
  const listeners = new Set();
  const onSaved = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  // Take in what the Shortcut left, then clear each file once its article is saved in the repository.
  function run({ force = false } = {}) {
    if (running) return running;
    if (!force && Date.now() - lastRun < 20000) return Promise.resolve();
    if (!CP.hasToken() || !CP.repo) return Promise.resolve();
    lastRun = Date.now();
    running = (async () => {
      const repo = CP.repo;
      try {
        const files = await repo.listDir(DIR);
        if (!files.size) return;
        const done = [], saved = [];
        for (const [name, fsha] of files) {
          if (name.startsWith(".")) continue;
          const clip = parseClip(await repo.getText(`${DIR}/${name}`), parseClipName(name));
          if (!clip) { done.push({ name, fsha, sid: null }); continue; }
          const r = save(clip, { keepDeleted: true });
          if (r.added) saved.push(r);
          done.push({ name, fsha, sid: r.src.id });
        }
        if (saved.length) { listeners.forEach(fn => { try { fn(saved); } catch (e) {} }); await CP.sync(); }
        // Only once the article's file in the repository holds the quote; otherwise the next sync clears it.
        for (const d of done) if (!d.sid || !CP.isDirty(d.sid)) await repo.deleteFile(`${DIR}/${d.name}`, d.fsha, "Quote filed");
      } catch (e) { /* offline or not set up: try again at the next sync */ }
      finally { running = null; }
    })();
    return running;
  }
  CP.onStatus(s => { if (s.state === "synced") run(); });

  return { canonUrl, siteFor, cleanArticleTitle, cleanByline, cleanQuote, parseClip, parseClipName, sourceFor, articleId, save, run, onSaved };
});

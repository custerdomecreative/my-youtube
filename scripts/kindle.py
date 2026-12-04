"""Send The Margin to the Kindle as an ebook (EPUB), by email.

    python scripts/kindle.py paper    Today's paper: the same stories, in the same order, as the front page,
                                      plus one or two of the day's posts from the AI feeds
    python scripts/kindle.py ai       The last 7 days of posts from the AI feeds (ai-feeds.json)

Options:
    --out FILE         write the EPUB to FILE instead of emailing it (for testing)
    --news FILE        read the encrypted news from FILE instead of the published site
    --ai-news FILE     the same for the AI desk's news
    --state FILE       read the Read later lists from FILE (a copy of state.json) instead of GitHub
    --local-hour H     only run if this scheduled run was meant for H o'clock in Ireland (see kindle.yml)

Secrets (environment): NEWS_PASSWORD for the paper; GMAIL_USER, GMAIL_APP_PASSWORD and KINDLE_EMAIL to send;
STATE_TOKEN (optional) to read the Read later lists from the private state repository and clear what was sent.
Without the email secrets it says so and stops, without failing.

The repository and its job logs are public, so this prints counts only: never headlines or article text.
"""
import base64
import html
import json
import os
import re
import smtplib
import sys
import uuid
import zipfile
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
PUBLISHED = "https://custerdomecreative.github.io/my-youtube/"
IRELAND = ZoneInfo("Europe/Dublin")
AI_DAYS = 7

# ---------- Today's paper: the same rules as site/paper.js ----------
PAPER_HOURS = 24
NEWS_SOURCES = {"RTÉ News", "BBC World", "NYT"}
WANTED_SPORT = re.compile(r"\b(rugby|six nations|munster|leinster|ulster|connacht|urc|champions cup|british and irish lions|all blacks|springboks|football|premier league|champions league|europa league|fa cup|league cup|carabao cup|world cup|league of ireland|women's super league|arsenal|aston villa|celtic|chelsea|everton|liverpool|manchester (city|united)|man (city|utd|united)|newcastle united|tottenham|spurs|west ham)\b", re.I)
OTHER_SPORT = re.compile(r"\b(cricket|ashes|test match|ipl|golf|tennis|f1|formula (1|one)|snooker|darts|boxing|ufc|cycling|athletics|nfl|nba|mlb|nhl)\b", re.I)
TOPICS = [
    lambda s: s.get("rank") == 0 and s["source"] in NEWS_SOURCES,
    lambda s: re.search(r"\b(Trump|White House|Congress(ional)?|Senate|Senators?|House (Republicans|Democrats|Speaker)|Speaker Johnson|Republicans?|Democrats?|GOP|Supreme Court|Pentagon|State Department|Secretary of State|Rubio|Vance|Hegseth|Oval Office|Capitol Hill|US (president|administration|government|military|troops|tariffs?|sanctions|envoy|foreign policy)|Washington's|tariffs?)\b", text_of(s)),
    lambda s: re.search(r"\b(AI|A\.I\.|artificial intelligence|OpenAI|Anthropic|ChatGPT|Gemini|DeepMind|chatbots?|large language models?|LLMs?|Nvidia|machine learning|data cent(re|er)s?)\b", text_of(s)),
    lambda s: re.search(r"\b(Israel(i|is)?|Gaza|Hamas|Hezbollah|West Bank|Netanyahu|IDF|Iran(ian)?|Tehran|Houthis?|Yemen|Syria(n)?|Lebanon|Lebanese|Middle East)\b", text_of(s)),
    lambda s: s["source"] == "VGC",
]


PAPER_SECTIONS = [("The New York Times", {"NYT"}), ("BBC World", {"BBC World"}), ("RTÉ News", {"RTÉ News"}),
                  ("Sport", {"BBC Sport"}), ("Games", {"VGC"})]
AI_SECTION = "From the AI desk"
LATER_SECTION = "Saved for later"
LATER_KINDS = ("newsLater", "aiNewsLater")   # the app's Read later lists, in the synced state file
STATE_API = "https://api.github.com/repos/custerdomecreative/my-youtube-state/contents/state.json"
AI_PER_PAPER = 2      # newest AI-feed posts in each morning's paper, from different publications


def text_of(s):
    return f"{s.get('title', '')} {s.get('summary') or ''}"


def published(s):
    try:
        return datetime.fromisoformat(s["published"].replace("Z", "+00:00"))
    except Exception:
        return None


def todays_paper(stories, now):
    """Today's paper as site/paper.js picks it, except that sport and games aren't limited to one story each."""
    def in_window(s):
        p = published(s)
        return p is None or now - p < timedelta(hours=PAPER_HOURS)
    recent = sorted((s for s in stories if in_window(s)), key=lambda s: s.get("published") or "", reverse=True)
    news = [s for s in recent if s["source"] in NEWS_SOURCES]
    # Unlike the app's front page (one of each), the Kindle paper takes every rugby/football story and every
    # VGC story from the last day, still leaving out VGC walkthroughs.
    sport = [s for s in recent if s["source"] == "BBC Sport" and WANTED_SPORT.search(text_of(s))
             and not (OTHER_SPORT.search(text_of(s)) and not re.search(r"\b(rugby|football)\b", text_of(s), re.I))]
    games = [s for s in recent if s["source"] == "VGC" and not re.search("walkthrough", text_of(s), re.I)]
    paper = news + sport + games
    priority = lambda s: next((i for i, f in enumerate(TOPICS) if f(s)), len(TOPICS))
    # Newest first within each group: sort by time, then (stably) by group.
    return sorted(sorted(paper, key=lambda s: s.get("published") or "", reverse=True), key=priority)


def decrypt(enc, password):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    b = base64.b64decode
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=b(enc["salt"]),
                     iterations=enc["iterations"]).derive(password.encode())
    return json.loads(AESGCM(key).decrypt(b(enc["iv"]), b(enc["data"]), None))


# ---------- The ebook ----------
XML_BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]")


def esc(t):
    return html.escape(XML_BAD.sub("", str(t)), quote=True)


def runs_html(rs):
    out = []
    for text, style in rs:
        t = esc(text)
        if style == "c":
            t = f"<code>{t}</code>"
        if "i" in style:
            t = f"<i>{t}</i>"
        if "b" in style:
            t = f"<b>{t}</b>"
        out.append(t)
    return "".join(out)


def blocks_html(blocks):
    out, open_list = [], None
    for b in blocks:
        kind = "ol" if isinstance(b, dict) and "li" in b and "n" in b else "ul" if isinstance(b, dict) and "li" in b else None
        if open_list and kind != open_list:
            out.append(f"</{open_list}>")
            open_list = None
        if kind and not open_list:
            out.append(f"<{kind}>")
            open_list = kind
        if isinstance(b, str):
            out.append(f"<p>{esc(b)}</p>")
        elif "li" in b:
            out.append(f"<li>{runs_html(b['li'])}</li>")
        elif "p" in b:
            out.append(f"<p>{runs_html(b['p'])}</p>")
        elif "h" in b:
            out.append(f"<h3>{esc(b['h'])}</h3>")
        # Images are left out: the Kindle can't fetch them, and they'd only leave gaps.
    if open_list:
        out.append(f"</{open_list}>")
    return "\n".join(out)


def block_words(blocks):
    def words(b):
        if isinstance(b, str):
            return len(b.split())
        rs = b.get("p") or b.get("li")
        return sum(len(t.split()) for t, _ in rs) if rs else len(str(b.get("h", "")).split())
    return sum(words(b) for b in blocks or [])


def minutes(s):
    n = block_words(s.get("text"))
    return max(1, round(n / 230)) if n else None


def story_html(s):
    when = published(s)
    meta = s.get("source", "") + (f" · {when.astimezone(IRELAND):%a %-d %b, %H:%M}" if when else "")
    if minutes(s):
        meta += f" · {minutes(s)} min read"
    if s.get("author"):
        meta = f"{s['author']} · {meta}"
    body = blocks_html(s.get("text") or [])
    if not body:   # no full text for this one: the summary and a link
        body = (f"<p>{esc(s['summary'])}</p>" if s.get("summary") else "") + "<p><i>Only a summary was available.</i></p>"
    link = f'<p class="link">{esc(s.get("link", ""))}</p>' if s.get("link") else ""
    back = '<p class="back"><a href="front.xhtml">Back to the front page</a></p>'
    return f'<h1>{esc(s["title"])}</h1>\n<p class="meta">{esc(meta)}</p>\n{body}\n{link}\n{back}'


CSS = """body { font-family: serif; line-height: 1.45; }
h1 { font-size: 1.4em; margin: 0 0 0.3em; }
h2 { font-size: 1.6em; }
h3 { font-size: 1.1em; margin-top: 1.2em; }
p.meta { font-size: 0.85em; color: #555; margin: 0 0 1.2em; }
p.link { font-size: 0.75em; color: #555; margin-top: 1.5em; word-wrap: break-word; }
p.front { margin: 0 0 0.9em; }
p.back { font-size: 0.85em; margin-top: 1em; }
p.sources { margin: 0 0 1.4em; }
span.meta { font-size: 0.85em; color: #555; }
code { font-family: monospace; font-size: 0.9em; }"""


def page(title, body):
    return ('<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
            '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">\n'
            f'<head><meta charset="utf-8"/><title>{esc(title)}</title><link rel="stylesheet" href="style.css"/></head>\n'
            f"<body>\n{body}\n</body></html>")


def make_epub(title, sections):
    """sections: [(heading or None, [story, ...]), ...]. Returns the EPUB's bytes."""
    book_id = f"urn:uuid:{uuid.uuid4()}"
    chapters, toc = [], []    # chapters: (file, title, xhtml); toc: (heading, [(file, label), ...])
    for heading, stories in sections:
        entries = []
        for s in stories:
            name = f"s{len(chapters) + 1:03d}.xhtml"
            chapters.append((name, s["title"], page(s["title"], story_html(s))))
            label = s["title"] if heading else f"{s['title']} ({s['source']})"
            entries.append((name, label))
        toc.append((heading, entries))

    def nav_items(fmt_item, fmt_group):
        out = []
        for heading, entries in toc:
            items = "".join(fmt_item(f, l) for f, l in entries)
            out.append(fmt_group(heading, entries, items) if heading else items)
        return "".join(out)

    # A front page: every headline with a line of summary and its reading time, linked to the story.
    front = [f"<h2>{esc(title)}</h2>"]
    # First, the list of sections, each a link down to its headlines on this page.
    named = [(i, h, ss) for i, (h, ss) in enumerate(sections) if h and ss]
    if len(named) > 1:
        front.append('<p class="sources">' + "<br/>".join(
            f'<a href="#sec{i}"><b>{esc(h)}</b></a> <span class="meta">· {len(ss)} '
            f'{"story" if len(ss) == 1 else "stories"} · {sum(minutes(s) or 0 for s in ss)} min</span>'
            for i, h, ss in named) + "</p>")
    files = iter(f for f, _, _ in chapters)
    for i, (heading, stories) in enumerate(sections):
        if heading:
            front.append(f'<h3 id="sec{i}">{esc(heading)}</h3>')
        for s in stories:
            f = next(files)
            mins = f" · {minutes(s)} min" if minutes(s) else ""
            src = f"{esc(s['source'])} · " if heading in (None, AI_SECTION, LATER_SECTION) else ""
            summary = (s.get("summary") or "").strip()
            summary = summary[:180].rsplit(" ", 1)[0] + "…" if len(summary) > 180 else summary
            front.append(f'<p class="front"><a href="{f}"><b>{esc(s["title"])}</b></a><br/>'
                         f'<span class="meta">{src}{esc(summary)}{esc(mins)}</span></p>')
    nav_body = '<nav epub:type="toc" id="toc"><h2>Contents</h2><ol><li><a href="front.xhtml">Front page</a></li>' + nav_items(
        lambda f, l: f'<li><a href="{f}">{esc(l)}</a></li>',
        lambda h, e, items: f'<li><a href="{e[0][0]}">{esc(h)}</a><ol>{items}</ol></li>') + "</ol></nav>"
    point = [0]

    def nav_point(f, l, children=""):
        point[0] += 1
        return (f'<navPoint id="n{point[0]}" playOrder="{point[0]}"><navLabel><text>{esc(l)}</text></navLabel>'
                f'<content src="{f}"/>{children}</navPoint>')
    ncx_points = "".join(
        nav_point(entries[0][0], heading, "".join(nav_point(f, l) for f, l in entries)) if heading
        else "".join(nav_point(f, l) for f, l in entries)
        for heading, entries in toc if entries)
    ncx = ('<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
           f'<head><meta name="dtb:uid" content="{book_id}"/></head><docTitle><text>{esc(title)}</text></docTitle>'
           f'<navMap><navPoint id="front" playOrder="0"><navLabel><text>Front page</text></navLabel>'
           f'<content src="front.xhtml"/></navPoint>{ncx_points}</navMap></ncx>')
    modified = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest = "".join(f'<item id="c{i}" href="{f}" media-type="application/xhtml+xml"/>' for i, (f, _, _) in enumerate(chapters))
    spine = "".join(f'<itemref idref="c{i}"/>' for i in range(len(chapters)))
    opf = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           f'<dc:identifier id="id">{book_id}</dc:identifier><dc:title>{esc(title)}</dc:title>'
           f'<dc:language>en</dc:language><dc:creator>The Margin</dc:creator>'
           f'<meta property="dcterms:modified">{modified}</meta></metadata>'
           '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
           '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
           f'<item id="front" href="front.xhtml" media-type="application/xhtml+xml"/>'
           f'<item id="css" href="style.css" media-type="text/css"/>{manifest}</manifest>'
           f'<spine toc="ncx"><itemref idref="front"/><itemref idref="nav" linear="no"/>{spine}</spine></package>')
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", '<?xml version="1.0"?><container version="1.0" '
                   'xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
                   '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
                   compress_type=zipfile.ZIP_DEFLATED)
        files = {"content.opf": opf, "toc.ncx": ncx, "style.css": CSS, "nav.xhtml": page("Contents", nav_body),
                 "front.xhtml": page(title, "\n".join(front))}
        files.update({f: x for f, _, x in chapters})
        for name, data in files.items():
            z.writestr(f"OEBPS/{name}", data, compress_type=zipfile.ZIP_DEFLATED)
    return buf.getvalue()


# ---------- The two editions ----------
def ai_picks(now, stories):
    """The newest AI-feed posts with full text from the last day, one per publication (or the newest from the
    last two days if nothing came out yesterday)."""
    def newest(hours):
        fresh = [s for s in stories if s.get("text") and published(s) and now - published(s) < timedelta(hours=hours)]
        picks = []
        for s in sorted(fresh, key=lambda s: s["published"], reverse=True):
            if s["source"] not in {p["source"] for p in picks}:
                picks.append(s)
        return picks
    return newest(24)[:AI_PER_PAPER] or newest(48)[:1]


# ---------- The Read later lists (the app's synced state, in the private state repository) ----------
def state_request(method="GET", body=None):
    import requests
    token = os.environ.get("STATE_TOKEN", "")
    resp = requests.request(method, STATE_API, json=body, timeout=30, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    return resp


def read_state(state_file=None):
    """Returns (state, sha), or (None, None) if there's no STATE_TOKEN secret or the file can't be read."""
    if state_file:
        return json.loads(Path(state_file).read_text()), None
    if not os.environ.get("STATE_TOKEN"):
        print("STATE_TOKEN secret not set; no Saved for later section.")
        return None, None
    resp = state_request()
    if not resp.ok:
        print(f"Couldn't read the saved lists (HTTP {resp.status_code}).")
        return None, None
    f = resp.json()
    return json.loads(base64.b64decode(f["content"])), f["sha"]


def later_stories(state):
    """Every story on the Read later lists (news and AI desk), oldest saved first."""
    entries = [(e["t"], e["item"]) for kind in LATER_KINDS for e in ((state or {}).get(kind) or {}).values()
               if isinstance(e, dict) and isinstance(e.get("item"), dict) and e["item"].get("id")]
    return [dict({"source": "", "title": "(untitled)"}, **item) for _, item in sorted(entries, key=lambda x: x[0])]


def clear_later(ids):
    """Take the sent stories off the Read later lists, the same way the app does (a removal stamped now), so
    every device drops them at its next sync. Retries if a device wrote the file in between."""
    import time
    for _ in range(3):
        state, sha = read_state()
        if state is None:
            return
        t = int(time.time() * 1000)
        for kind in LATER_KINDS:
            for i in ids & set((state.get(kind) or {}).keys()):
                state[kind][i] = {"t": t, "item": None}
        content = base64.b64encode(json.dumps(state).encode()).decode()
        resp = state_request("PUT", {"message": "Sent to Kindle", "content": content, "sha": sha})
        if resp.ok:
            print(f"Took {len(ids)} stories off the Read later list.")
            return
        if resp.status_code not in (409, 422):
            break
    print(f"Couldn't update the Read later list (HTTP {resp.status_code}); they'll be sent again tomorrow.")


def load_enc(name, now, local_file=None):
    if local_file:
        return json.loads(Path(local_file).read_text())
    import requests
    resp = requests.get(f"{PUBLISHED}{name}", params={"t": int(now.timestamp())}, timeout=30)
    resp.raise_for_status()
    return resp.json()


def paper_edition(now, news_file=None, ai_file=None, state_file=None):
    password = os.environ.get("NEWS_PASSWORD", "")
    if not password:
        print("NEWS_PASSWORD secret not set; can't open the news.")
        return None
    stories = todays_paper(decrypt(load_enc("news.enc.json", now, news_file), password)["stories"], now)
    print(f"Today's paper: {len(stories)} stories, {sum(1 for s in stories if s.get('text'))} with full text.")
    if not stories:
        return None
    # One section per paper, each led by its top story and then in the usual topic order.
    sections = [(name, [s for s in stories if s["source"] in sources]) for name, sources in PAPER_SECTIONS]
    try:   # a small AI section after the news, before sport and games
        ai = ai_picks(now, decrypt(load_enc("ai-news.enc.json", now, ai_file), password)["stories"])
    except Exception as exc:
        print(f"AI desk: ERROR {type(exc).__name__}")
        ai = []
    print(f"AI desk: {len(ai)} stories.")
    sections.insert(3, (AI_SECTION, ai))
    try:   # the Read later list goes first: those are the ones picked by hand
        later = later_stories(read_state(state_file)[0])
    except Exception as exc:
        print(f"Saved for later: ERROR {type(exc).__name__}")
        later = []
    print(f"Saved for later: {len(later)} stories.")
    if later:
        saved = {s["id"] for s in later}
        sections = [(LATER_SECTION, later)] + [(n, [s for s in ss if s["id"] not in saved]) for n, ss in sections]
    local = now.astimezone(IRELAND)
    return f"The Margin, {local:%a %-d %b %Y}", [(n, ss) for n, ss in sections if ss]


def ai_edition(now):
    sys.argv = [sys.argv[0], "ai"]           # fetch_news reads its section from the command line
    sys.path.insert(0, str(ROOT / "scripts"))
    import fetch_news
    fetch_news.CACHE.mkdir(parents=True, exist_ok=True)
    cutoff, budget = now - timedelta(days=AI_DAYS), [60]
    sections = []
    for source in json.loads(fetch_news.FEEDS_FILE.read_text()):
        try:
            found, status = fetch_news.collect(source, cutoff, budget)
        except Exception as exc:
            print(f"{source['name']}: ERROR {type(exc).__name__}")
            continue
        print(f"{source['name']}: {len(found)} posts, {status['fulltext']} with full text")
        if found:
            sections.append((source["name"], sorted(found, key=lambda s: s.get("published") or "")))
    if not sections:
        return None
    local = now.astimezone(IRELAND)
    return f"AI reading, week to {local:%-d %b %Y}", sections


def send(title, epub):
    user, password, kindle = (os.environ.get(k, "") for k in ("GMAIL_USER", "GMAIL_APP_PASSWORD", "KINDLE_EMAIL"))
    if not (user and password and kindle):
        print("GMAIL_USER, GMAIL_APP_PASSWORD or KINDLE_EMAIL secret not set; not sending.")
        return False
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = user, kindle, title
    msg.set_content(f"{title}, from The Margin.")
    filename = re.sub(r"[^A-Za-z0-9 ,.-]+", "", title).strip() + ".epub"
    msg.add_attachment(epub, maintype="application", subtype="epub+zip", filename=filename)
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as smtp:
        smtp.login(user, password.replace(" ", ""))   # Google shows app passwords in groups of four
        smtp.send_message(msg)
    print(f"Sent ({len(epub) // 1024} KB).")
    return True


def main():
    args = sys.argv[1:]
    edition = args[0] if args else ""
    opt = lambda name: args[args.index(name) + 1] if name in args else None
    now = datetime.now(timezone.utc)
    # GitHub schedules run in UTC, so each edition has two runs an hour apart; only the one that falls at the
    # right Irish hour (winter or summer time) goes ahead.
    hour, schedule = opt("--local-hour"), os.environ.get("SCHEDULE", "")
    if hour and schedule:
        utc_hour = int(schedule.split()[1])
        offset = int(now.astimezone(IRELAND).utcoffset().total_seconds() // 3600)
        if (utc_hour + offset) % 24 != int(hour):
            print(f"This run is for the other half of the year (Irish time is UTC+{offset}); skipping.")
            return 0
    if edition == "paper":
        built = paper_edition(now, opt("--news"), opt("--ai-news"), opt("--state"))
    elif edition == "ai":
        built = ai_edition(now)
    else:
        sys.exit("Say which edition: paper or ai")
    if not built:
        print("Nothing to send.")
        return 0
    title, sections = built
    epub = make_epub(title, sections)
    if opt("--out"):
        Path(opt("--out")).write_bytes(epub)
        print(f"Wrote {opt('--out')} ({len(epub) // 1024} KB).")
    elif send(title, epub) and edition == "paper":
        later = next((ss for n, ss in sections if n == LATER_SECTION), [])
        if later and not opt("--state"):
            clear_later({s["id"] for s in later})
    return 0


if __name__ == "__main__":
    sys.exit(main())

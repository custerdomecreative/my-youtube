"""Build the private news feed for the News page.

Reads feeds.json, collects recent stories from each RSS feed, extracts the
readable article text for sources marked "fulltext", then encrypts the
result with the NEWS_PASSWORD secret before it is published:

  site/news.enc.json  encrypted stories (unreadable without the password)
  site/status.json    per-source counts and errors only, no story content

`python scripts/fetch_news.py listen` does the same for Podcasts & Newsletters,
using listen-feeds.json and writing site/listen-news.enc.json, and
`python scripts/fetch_news.py games` for the Games desk (games-feeds.json,
site/games-news.enc.json and site/games-status.json), and `gamepods` for its
Podcasts tab (gamepods-feeds.json).

A source can also set:
  "kind": "podcast"   episodes from a podcast feed: duration, and "open" (the show's
                      page, which opens in the publisher's app) as the link; "app" names
                      that app on the Listen button (default "the NYT app")
  "kind": "archive"   a newsletter with no feed: "url" is its archive page and
                      "pattern" a regex for issue links, with (month)-(day)-(year) groups
  "max_items", "max_age_days"   instead of MAX_PER_SOURCE / MAX_AGE_HOURS

Article text is cached between runs (.cache/articles) so each story is
downloaded once. Nothing from the articles is ever printed to the log,
because this repository's Actions logs are public.
"""

import base64
import hashlib
import html
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

import feedparser
import requests
import trafilatura
try:
    # Sends requests that look like a real Chrome browser. Some sites (VGC since
    # 18 Dec 2026) refuse plain Python requests from GitHub's servers with a 403.
    from curl_cffi import requests as browser_requests
except ImportError:
    browser_requests = None
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT = Path(__file__).resolve().parent.parent
# Optional section name ("ai"): its files are the usual names with "ai-" in front.
SECTION = sys.argv[1] if len(sys.argv) > 1 else ""
if SECTION and not re.fullmatch(r"[a-z]+", SECTION):
    sys.exit(f"Bad section name: {SECTION!r}")
PREFIX = f"{SECTION}-" if SECTION else ""
FEEDS_FILE = ROOT / f"{PREFIX}feeds.json"
NEWS_FILE = f"{PREFIX}news.enc.json"
STATUS_FILE = f"{PREFIX}status.json"
SITE = ROOT / "site"
CACHE = ROOT / ".cache" / "articles"

PUBLISHED = "https://custerdomecreative.github.io/my-youtube/"
# The update job runs every 30 minutes for videos; news is only refreshed
# when the published copy is at least this old (a little under 2 hours, so
# the half-hourly runs land on a refresh about every 2 hours).
NEWS_EVERY_MINUTES = 110

MAX_PER_SOURCE = 25       # newest stories kept per source
MAX_AGE_HOURS = 48         # older stories drop off the page
MAX_NEW_FETCHES = 150      # article downloads per run, all sources
FETCH_DELAY = 1.0          # seconds between article downloads
# Must match news.html. The salt isn't secret; it just has to stay fixed so
# a device that has unlocked the page once stays unlocked.
KDF_SALT = b"my-youtube-news-v1"
KDF_ITERATIONS = 250_000

SESSION = requests.Session()
SESSION.headers.update({
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                  "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "Accept-Language": "en-IE,en;q=0.9",
})
# Pages that aren't a single article (live blogs, video pages, galleries).
SKIP_FULLTEXT = re.compile(r"/(live|videos?|av|watch|gallery|pictures|in-pictures)/", re.I)


def strip_tags(text: str, limit: int = 420) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", " ", text or ""))
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


def published(entry) -> datetime | None:
    for key in ("published", "updated", "created"):
        value = entry.get(key)
        if not value:
            continue
        try:
            dt = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            try:
                dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                continue
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    return None


def image_for(entry) -> str:
    for key in ("media_thumbnail", "media_content"):
        for media in entry.get(key) or []:
            url = media.get("url", "")
            if url and ("image" in media.get("type", "image") or key == "media_thumbnail"):
                return url
    for link in entry.get("links", []):
        if link.get("rel") == "enclosure" and link.get("type", "").startswith("image"):
            return link.get("href", "")
    match = re.search(r'<img[^>]+src="([^"]+)"', entry.get("summary", "") or "")
    return match.group(1) if match else ""


IMAGE = re.compile(r"!\[(.*?)\]\((\S+?)\)")
HEADING_LINE = re.compile(r"^#{1,6}\s+(.*)$")
LIST_MARKER = re.compile(r"^(?:([-*+])|(\d+)[.)])\s+")
RULE_LINE = re.compile(r"^(?:[-*_]\s*){3,}$")
JUNK_IMAGE = re.compile(r"placeholder|pixel|spacer|1x1|logo|icon|\.svg|\.gif|^data:", re.I)
# Page furniture that extraction sometimes keeps: timestamp labels, share
# buttons, picture credits. Matched against a whole line.
JUNK_LINE = re.compile(
    r"^(published|updated|share|save|listen|watch|close|advertisement|related topics|"
    r"more on this story|top stories|features|most read|getty images|reuters|pa media|epa|afp)\.?$"
    r"|^(image source|image caption|media caption|video caption|copyright)\s*[,:]"
    r"|^\d+ (minutes?|mins?|hours?|hrs?|days?) ago$"
    r"|^\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* \d{4}$",
    re.I)
# Inline formatting. Escaped characters (\*, \_) are swapped for placeholders
# first, so a literal "5 * 3" is never mistaken for italics.
ESCAPED = re.compile(r"\\([\\`*_{}\[\]()#+\-.!>|~])")
PLACEHOLDER = re.compile("[-]")
INLINE = re.compile(r"`([^`]+)`|\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|\*(\S(?:.*?\S)?)\*")


def unescape(text: str) -> str:
    return ESCAPED.sub(r"\1", text)


def runs(line: str) -> list:
    """Markdown inline text -> [[text, style], ...]; style is "", "b", "i", "bi" or "c"."""
    protected = ESCAPED.sub(lambda m: chr(0xE000 + ord(m.group(1))), line)
    restore = lambda t: PLACEHOLDER.sub(lambda m: chr(ord(m.group()) - 0xE000), t)
    out, pos = [], 0
    for m in INLINE.finditer(protected):
        if m.start() > pos:
            out.append([restore(protected[pos:m.start()]), ""])
        code, both, bold, italic = m.groups()
        text, style = (code, "c") if code is not None else (both, "bi") if both is not None else (bold, "b") if bold is not None else (italic, "i")
        out.append([restore(text), style])
        pos = m.end()
    if pos < len(protected):
        out.append([restore(protected[pos:]), ""])
    return [r for r in out if r[0]]


def plain(rs: list) -> str:
    return "".join(t for t, _ in rs)


def paragraph(rs: list):
    """A plain paragraph stays a string; formatted ones keep their runs."""
    return plain(rs) if all(style == "" for _, style in rs) else {"p": rs}


def block_text(b) -> str:
    if isinstance(b, str):
        return b
    if "p" in b:
        return plain(b["p"])
    if "li" in b:
        return plain(b["li"])
    return ""


def to_blocks(markdown: str) -> list:
    """Article markdown -> list of blocks:
    "text" or {"p": runs}       a paragraph
    {"li": runs, "n": 3}        a list item (n only for numbered lists)
    {"h": text}                 a subheading
    {"img": url, "alt": text}   an image"""
    blocks, seen = [], set()
    for raw in markdown.split("\n"):
        line = raw.strip()
        if not line or RULE_LINE.match(line):
            continue
        heading = HEADING_LINE.match(line)
        if heading:
            if blocks:  # a heading before any text is just the headline again
                blocks.append({"h": plain(runs(heading.group(1).strip()))})
            continue
        marker = LIST_MARKER.match(line)
        line = LIST_MARKER.sub("", line)
        # A line that is only images (photo galleries come through as lists).
        images = IMAGE.findall(line)
        if images and not IMAGE.sub("", line).strip():
            for alt, src in images:
                if src.startswith("http") and not JUNK_IMAGE.search(src) and src not in seen:
                    seen.add(src)
                    blocks.append({"img": src, "alt": unescape(alt.strip())})
            continue
        rs = runs(IMAGE.sub("", line).strip())
        text = plain(rs).strip()
        if not text or JUNK_LINE.search(text):
            continue
        if marker:
            item = {"li": rs}
            if marker.group(2):
                item["n"] = int(marker.group(2))
            blocks.append(item)
            continue
        # A line break inside a paragraph comes through as a new paragraph:
        # rejoin when the previous one stops mid-sentence and this starts lowercase.
        prev = blocks[-1] if blocks else None
        if prev is not None and (isinstance(prev, str) or "p" in prev) and text[:1].islower() \
                and not re.search(r"[.!?:;\"'”’)\]]$", block_text(prev).rstrip()):
            prev_runs = [[prev, ""]] if isinstance(prev, str) else prev["p"]
            blocks[-1] = paragraph(prev_runs + [[" ", ""]] + rs)
            continue
        blocks.append(paragraph(rs))
    return blocks


# A page that couldn't be downloaded (blocked, timed out, a server error) is tried
# again on later runs, at most this many times, instead of being cached as empty for good.
MAX_FETCH_TRIES = 6
# Why article downloads failed in this run, e.g. {"HTTP 403": 9}. Only status codes and
# error types go to the log, never article content.
FETCH_ERRORS: dict = {}


def article_text(url: str, story_id: str, budget: list, fallback_html: str = "") -> list | None:
    """Readable blocks for one article. The raw extracted markdown is cached,
    so changes to to_blocks() apply without downloading articles again.

    fallback_html is the article as the feed carries it (content:encoded), used
    when the page itself can't be downloaded."""
    path = CACHE / f"{story_id}.v3.json"
    cached = json.loads(path.read_text()) if path.exists() else None
    markdown = cached.get("markdown") if cached else None
    # Older caches stored a failed download as an empty entry with no "tries": count it as one try.
    tries = (cached.get("tries", 1) if cached else 0) if not markdown else 0
    if not markdown and tries < MAX_FETCH_TRIES and budget[0] > 0:
        budget[0] -= 1
        title = cached.get("title", "") if cached else ""
        try:
            time.sleep(FETCH_DELAY)
            resp = SESSION.get(url, timeout=25)
            if resp.status_code in (403, 429) and browser_requests:
                resp = browser_requests.get(url, impersonate="chrome", timeout=25,
                                            headers={"Accept-Language": "en-IE,en;q=0.9"})
                if resp.status_code >= 400:
                    raise requests.HTTPError(response=resp)
            resp.raise_for_status()
            title = page_title(resp.text)
            markdown = extract(resp.content, url)
            if not markdown:
                reason = "no article text on page"
        except requests.HTTPError as exc:
            reason = f"HTTP {exc.response.status_code}"
        except Exception as exc:
            reason = type(exc).__name__
        if markdown:
            path.write_text(json.dumps({"markdown": markdown, "title": title}))
        else:
            FETCH_ERRORS[reason] = FETCH_ERRORS.get(reason, 0) + 1
            path.write_text(json.dumps({"markdown": None, "title": title, "tries": tries + 1}))
    if not markdown and fallback_html:
        markdown = extract(fallback_html, url)
    if not markdown:
        return None
    blocks = to_blocks(markdown)
    prose = [block_text(b) for b in blocks if block_text(b)]
    return blocks if len(prose) >= 3 and sum(len(x) for x in prose) >= 400 else None


def extract(page, url: str) -> str | None:
    try:
        return trafilatura.extract(page, url=url, output_format="markdown",
                                   include_images=True, include_links=False,
                                   include_comments=False, include_tables=False,
                                   favor_precision=True)
    except Exception:
        return None


def page_title(page: str) -> str:
    match = re.search(r'<meta[^>]+property="og:title"[^>]+content="([^"]+)"', page) \
        or re.search(r"<title[^>]*>(.*?)</title>", page, re.S)
    return strip_tags(match.group(1), 300) if match else ""


def duration_seconds(value) -> int:
    """itunes:duration is "1834", "30:34" or "00:30:34"."""
    try:
        secs = 0
        for part in str(value or "").strip().split(":"):
            secs = secs * 60 + int(float(part))
        return secs
    except ValueError:
        return 0


MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july",
                                       "august", "september", "october", "november", "december"], 1)}


def collect_podcast(source: dict, cutoff: datetime) -> tuple[list, dict]:
    """Episodes link to the show's own page ("open"): on a phone it opens in the publisher's app."""
    status = {"name": source["name"], "stories": 0, "fulltext": 0, "error": None}
    FETCH_ERRORS.clear()
    resp = SESSION.get(source["url"], timeout=25)
    resp.raise_for_status()
    feed = feedparser.parse(resp.content)
    if not feed.entries:
        raise ValueError("feed had no episodes")
    episodes = []
    for rank, entry in enumerate(feed.entries):
        when = published(entry)
        if when and when < cutoff:
            continue
        guid = entry.get("id") or entry.get("title", "")
        audio = next((l.get("href", "") for l in entry.get("links", [])
                      if l.get("rel") == "enclosure" and l.get("type", "").startswith("audio")), "")
        episodes.append({
            "id": hashlib.sha1(f"{source['name']}|{guid}".encode()).hexdigest()[:16],
            "source": source["name"],
            "kind": "podcast",
            "title": strip_tags(entry.get("title", ""), 300),
            "link": source.get("open") or entry.get("link", ""),
            "app": source.get("app", "the NYT app"),
            "audio": audio,
            "duration": duration_seconds(entry.get("itunes_duration")),
            "published": when.isoformat() if when else "",
            "summary": strip_tags(entry.get("summary", "")),
            "image": "",
            "rank": rank,
            "text": None,
        })
        if len(episodes) >= source.get("max_items", MAX_PER_SOURCE):
            break
    status["stories"] = len(episodes)
    return episodes, status


def collect_archive(source: dict, cutoff: datetime, budget: list) -> tuple[list, dict]:
    """A newsletter with no feed: the issues linked from its archive page, read like articles."""
    status = {"name": source["name"], "stories": 0, "fulltext": 0, "error": None}
    resp = SESSION.get(source["url"], timeout=25)
    resp.raise_for_status()
    pattern = re.compile(source["pattern"])
    found = {}
    for href, label in re.findall(r'<a\s[^>]*href="([^"]+)"[^>]*>(.*?)</a>', resp.text, re.S):
        link = requests.compat.urljoin(source["url"], html.unescape(href)).split("#")[0]
        m = pattern.match(link)
        if not m or MONTHS.get(m.group(1)) is None:
            continue
        try:
            # Issues go out in the morning (US time); noon UTC keeps the day right in Ireland.
            when = datetime(int(m.group(3)), MONTHS[m.group(1)], int(m.group(2)), 12, tzinfo=timezone.utc)
        except ValueError:
            continue
        title = strip_tags(label, 300)
        if link not in found or (title and not found[link][1]):
            found[link] = (when, title)
    if not found:
        raise ValueError("no issues found on the archive page")
    issues = []
    for link, (when, title) in sorted(found.items(), key=lambda x: x[1][0], reverse=True):
        if when < cutoff or len(issues) >= source.get("max_items", MAX_PER_SOURCE):
            break
        story_id = hashlib.sha1(link.encode()).hexdigest()[:16]
        text = article_text(link, story_id, budget) if source.get("fulltext") else None
        if text:
            status["fulltext"] += 1
        if not title:
            cached = CACHE / f"{story_id}.v3.json"
            title = json.loads(cached.read_text()).get("title", "") if cached.exists() else ""
        issues.append({
            "id": story_id, "source": source["name"], "kind": "newsletter",
            "title": title or f"{source['name']}, {when:%-d %B %Y}", "link": link,
            "published": when.isoformat(), "summary": "", "image": "", "rank": len(issues), "text": text,
        })
    status["stories"] = len(issues)
    return issues, status


def collect(source: dict, cutoff: datetime, budget: list) -> tuple[list, dict]:
    if source.get("max_age_days"):
        cutoff = datetime.now(timezone.utc) - timedelta(days=source["max_age_days"])
    if source.get("kind") == "podcast":
        return collect_podcast(source, cutoff)
    if source.get("kind") == "archive":
        return collect_archive(source, cutoff, budget)
    status = {"name": source["name"], "stories": 0, "fulltext": 0, "error": None}
    FETCH_ERRORS.clear()
    resp = SESSION.get(source["url"], timeout=25)
    resp.raise_for_status()
    feed = feedparser.parse(resp.content)
    if not feed.entries:
        raise ValueError("feed had no stories")
    stories = []
    dates = sorted((d for d in (published(e) for e in feed.entries) if d), reverse=True)
    print(f"  {source['name']}: {len(feed.entries)} entries in feed, newest "
          f"{dates[0].isoformat() if dates else 'n/a'}, oldest {dates[-1].isoformat() if dates else 'n/a'}")
    for rank, entry in enumerate(feed.entries):
        link = entry.get("link", "")
        when = published(entry)
        if not link or (when and when < cutoff):
            continue
        story_id = hashlib.sha1(link.split("?")[0].encode()).hexdigest()[:16]
        story = {
            "id": story_id,
            "source": source["name"],
            "title": strip_tags(entry.get("title", ""), 300),
            "link": link,
            "published": when.isoformat() if when else "",
            "summary": strip_tags(entry.get("summary", "")),
            "image": image_for(entry),
            "rank": rank,   # position in the feed: 0 is the paper's top story
            "text": None,
        }
        if source.get("fulltext") and not SKIP_FULLTEXT.search(link):
            feed_html = (entry.get("content") or [{}])[0].get("value", "")
            story["text"] = article_text(link, story_id, budget, feed_html)
            if story["text"]:
                status["fulltext"] += 1
        stories.append(story)
        if len(stories) >= source.get("max_items", MAX_PER_SOURCE):
            break
    status["stories"] = len(stories)
    if FETCH_ERRORS:
        print(f"  {source['name']}: article downloads failed: "
              + ", ".join(f"{k} x{v}" for k, v in sorted(FETCH_ERRORS.items())))
    return stories, status


def encrypt(payload: dict, password: str) -> dict:
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=KDF_SALT,
                     iterations=KDF_ITERATIONS).derive(password.encode())
    iv = os.urandom(12)
    data = AESGCM(key).encrypt(iv, json.dumps(payload).encode(), None)
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 1, "iterations": KDF_ITERATIONS, "salt": b64(KDF_SALT), "iv": b64(iv), "data": b64(data)}


def keep_published(now: datetime) -> bool:
    """Videos update every 30 minutes but news only about every 2 hours, by
    choice: if the published news is newer than that, publish it again
    unchanged. Returns False (so news is fetched) if it can't be loaded."""
    try:
        stamp = f"?t={int(time.time())}"
        status = SESSION.get(PUBLISHED + STATUS_FILE + stamp, timeout=30).json()
        age = now - datetime.fromisoformat(status["updated"])
        if not status.get("configured") or age >= timedelta(minutes=NEWS_EVERY_MINUTES):
            return False
        # A source was added or removed since the last fetch: refresh now.
        wanted = {f["name"] for f in json.loads(FEEDS_FILE.read_text())}
        if wanted != {s["name"] for s in status.get("sources", [])}:
            print("Feed list changed; refreshing news now.")
            return False
        enc = SESSION.get(PUBLISHED + NEWS_FILE + stamp, timeout=30)
        enc.raise_for_status()
        json.loads(enc.text)
        (SITE / NEWS_FILE).write_text(enc.text)
        (SITE / STATUS_FILE).write_text(json.dumps(status, indent=2))
        print(f"News is {int(age.total_seconds() // 60)} min old; keeping it (refreshes about every 2 hours).")
        return True
    except Exception as exc:
        print(f"Couldn't load the published news ({type(exc).__name__}); fetching it.")
        return False


def main() -> int:
    password = os.environ.get("NEWS_PASSWORD", "")
    now = datetime.now(timezone.utc)
    SITE.mkdir(exist_ok=True)
    if not password:
        print("NEWS_PASSWORD secret not set; skipping news.")
        (SITE / STATUS_FILE).write_text(json.dumps(
            {"updated": now.isoformat(timespec="seconds"), "configured": False, "sources": []}, indent=2))
        return 0
    if keep_published(now):
        return 0

    CACHE.mkdir(parents=True, exist_ok=True)
    cutoff = now - timedelta(hours=MAX_AGE_HOURS)
    budget = [MAX_NEW_FETCHES]
    stories, statuses = [], []
    for source in json.loads(FEEDS_FILE.read_text()):
        try:
            found, status = collect(source, cutoff, budget)
            stories.extend(found)
        except Exception as exc:
            status = {"name": source["name"], "stories": 0, "fulltext": 0,
                      "error": f"{type(exc).__name__}: {str(exc)[:160]}"}
        statuses.append(status)
        print(f"{status['name']}: {status['stories']} stories, "
              f"{status['fulltext']} with full text" + (f", ERROR {status['error']}" if status["error"] else ""))

    stories.sort(key=lambda s: s["published"], reverse=True)
    updated = now.isoformat(timespec="seconds")
    (SITE / NEWS_FILE).write_text(json.dumps(encrypt({"updated": updated, "stories": stories}, password)))
    (SITE / STATUS_FILE).write_text(json.dumps(
        {"updated": updated, "configured": True, "sources": statuses}, indent=2))

    # Drop cached articles that have aged out.
    keep = {s["id"] for s in stories}
    for path in CACHE.glob("*.json"):
        if path.name.split(".")[0] not in keep and path.stat().st_mtime < time.time() - 4 * 86400:
            path.unlink()
    return 1 if statuses and all(s["error"] for s in statuses) else 0


if __name__ == "__main__":
    sys.exit(main())

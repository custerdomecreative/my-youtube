#!/usr/bin/env python3
"""Copies the Goodreads "currently-reading" shelf into the private state repository, so the
Commonplace "Now reading" pin can follow it (site/cp-data.js applies it on each device).

Goodreads retired its shelf RSS feeds in October 2026. The public "custom widget" embed still
serves a shelf: a script that puts the widget's HTML in a single-quoted JS string. Goodreads
caches that output per (user, widget_id) and ignores the other parameters on a cache hit, so
every request uses a fresh widget_id, and the answer is checked against the user and shelf asked
for, so an error page or someone else's cached widget is never taken for an empty shelf.

Writes commonplace/goodreads.json in my-youtube-state, only when the shelf has changed:
  { "shelf": "currently-reading", "changed": <ms>, "books": [{ bookId, title, author, cover, url }] }
newest addition to the shelf first.

  python scripts/goodreads.py                 # fetch and update the state repo (needs STATE_TOKEN)
  python scripts/goodreads.py --file X.js     # parse a saved widget response and print it
The logs are public: this prints counts only, never titles.
"""
import argparse
import base64
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

USER_ID = "41850829"
SHELF = "currently-reading"
STATE_API = "https://api.github.com/repos/custerdomecreative/my-youtube-state/contents/commonplace/goodreads.json"
UA = "Mozilla/5.0 (compatible; the-margin/1.0)"


def widget_url(user=USER_ID, shelf=SHELF):
    query = urllib.parse.urlencode({
        "shelf": shelf, "sort": "date_added", "order": "d", "num_books": "20",
        "show_title": "1", "show_author": "1", "show_cover": "1",
        "widget_id": f"{int(time.time() * 1000)}{os.getpid() % 1000:03d}",
    })
    return f"https://www.goodreads.com/review/custom_widget/{user}.shelf?{query}"


def widget_html(js):
    m = re.search(r"var widget_code = '((?:[^'\\]|\\.)*)'", js)
    if not m:
        return None
    return re.sub(r"\\(.)", lambda x: "\n" if x.group(1) == "n" else x.group(1), m.group(1))


def text(s):
    s = html.unescape(re.sub(r"<[^>]*>", " ", s or ""))
    return re.sub(r"\s+", " ", s).strip()


def parse_widget(js, user=USER_ID, shelf=SHELF):
    """The shelf's books, in widget order. Raises ValueError if this isn't that user's shelf widget."""
    body = widget_html(js)
    if body is None:
        raise ValueError("Goodreads did not return a shelf widget")
    head = re.search(r'class="gr_custom_header_[^"]*"[^>]*>\s*<a[^>]*href="([^"]+)"', body)
    if not head:
        raise ValueError("shelf widget has no header link")
    link = urllib.parse.urlparse(html.unescape(head.group(1)))
    if not re.match(rf"^/review/list/{re.escape(user)}(?:[-.]|$)", link.path):
        raise ValueError("shelf widget belongs to another user")
    if urllib.parse.parse_qs(link.query).get("shelf", [None])[0] != shelf:
        raise ValueError("shelf widget is for another shelf")

    books = []
    for chunk in re.split(r'<div class="gr_custom_each_container_[^"]*">', body)[1:]:
        cover_a = re.search(r'class="gr_custom_book_container_[^"]*">\s*<a([^>]*)>(.*?)</a>', chunk, re.S)
        title_a = re.search(r'class="gr_custom_title_[^"]*">\s*<a[^>]*>(.*?)</a>', chunk, re.S)
        author_a = re.search(r'class="gr_custom_author_[^"]*">.*?<a[^>]*>(.*?)</a>', chunk, re.S)
        attrs = cover_a.group(1) if cover_a else ""
        title_attr = re.search(r'title="([^"]*)"', attrs)
        href = re.search(r'href="([^"]*)"', attrs)
        img = re.search(r'src="([^"]*)"', cover_a.group(2)) if cover_a else None
        title = text(title_attr.group(1)) if title_attr else text(title_a.group(1) if title_a else "")
        if not title:
            continue
        cover = html.unescape(img.group(1)) if img else ""
        book_id = re.search(r"/(\d+)\.[^/]*$", cover)
        url = html.unescape(href.group(1)) if href else ""
        url = re.sub(r"[?&]utm_[^&]*", "", url).rstrip("?")
        books.append({
            "bookId": book_id.group(1) if book_id else None,
            "title": title,
            "author": text(author_a.group(1)) if author_a else "",
            # Placeholder covers ("nophoto") carry no book id: leave those for the app's own lookup.
            "cover": re.sub(r"\._S[XY]\d+_(?=\.)", "", cover) if book_id else "",
            "url": url,
        })
    return books


def fetch_widget():
    req = urllib.request.Request(widget_url(), headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8", "replace")


def state_request(method="GET", body=None):
    req = urllib.request.Request(STATE_API, method=method, headers={
        "Authorization": f"Bearer {os.environ['STATE_TOKEN']}", "Accept": "application/vnd.github+json",
        "Content-Type": "application/json", "User-Agent": UA,
    }, data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, None


def same_shelf(a, b):
    key = lambda books: [(x.get("bookId"), x.get("title")) for x in books or []]
    return key(a) == key(b)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", help="parse a saved widget response instead of fetching")
    args = ap.parse_args()
    if args.file:
        print(json.dumps(parse_widget(open(args.file, encoding="utf-8").read()), indent=2, ensure_ascii=False))
        return 0

    if not os.environ.get("STATE_TOKEN"):
        print("STATE_TOKEN secret not set; nothing to update.")
        return 1
    books = None
    for attempt in range(3):
        try:
            books = parse_widget(fetch_widget())
            break
        except (urllib.error.URLError, TimeoutError, ValueError) as e:
            print(f"Goodreads attempt {attempt + 1} failed ({type(e).__name__}).")
            time.sleep(10)
    if books is None:
        return 1
    print(f"Goodreads: {len(books)} book(s) on {SHELF}.")

    status, current = state_request()
    if status not in (200, 404):
        print(f"Couldn't read the state repository (HTTP {status}).")
        return 1
    old = json.loads(base64.b64decode(current["content"])) if status == 200 else None
    if old and same_shelf(old.get("books"), books):
        print("Shelf unchanged.")
        return 0
    data = {"shelf": SHELF, "changed": int(time.time() * 1000), "books": books}
    body = {"message": "Goodreads: currently reading",
            "content": base64.b64encode(json.dumps(data, indent=1, ensure_ascii=False).encode()).decode()}
    if old:
        body["sha"] = current["sha"]
    status, _ = state_request("PUT", body)
    print("Saved." if status in (200, 201) else f"Couldn't save (HTTP {status}).")
    return 0 if status in (200, 201) else 1


if __name__ == "__main__":
    sys.exit(main())

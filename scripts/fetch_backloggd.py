"""What Aaron is playing right now, from his public Backloggd profile.

Reads the "Playing" shelf (https://backloggd.com/u/<user>/games/added/type:playing/)
and writes site/playing.json for the Games desk and the Today page:

  {"updated": "...", "user": "custerdome", "games": [{"slug", "title", "cover", "url"}], "error": null}

The profile is public, so nothing here is private. If Backloggd can't be read,
the last good list (kept in .cache/playing.json between runs) is published
again with "error" set, so the app keeps showing what he was playing.
"""

import html
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import requests
try:
    # Looks like a real Chrome browser, for when a site turns away GitHub's servers.
    from curl_cffi import requests as browser_requests
except ImportError:
    browser_requests = None

USER = "custerdome"
BASE = "https://backloggd.com"
SHELF = f"{BASE}/u/{USER}/games/added/type:playing/"
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "playing.json"
CACHE = ROOT / ".cache" / "playing.json"
UA = "TheMargin/1.0 (personal reading app; one request per update)"

CARD = re.compile(r'<div class="[^"]*\bgame-cover\b[^"]*"[^>]*\bgame_id="(\d+)"(.*?)</div>\s*</div>', re.S)


def parse(page: str) -> list[dict]:
    """Game cards on a Backloggd shelf page, in the page's order."""
    games, seen = [], set()
    for m in CARD.finditer(page):
        body = m.group(2)
        href = re.search(r'href="(/games/([^"/]+)/)"', body)
        tag = re.search(r"<img\b[^>]*>", body)
        src = re.search(r'\bsrc="([^"]+)"', tag.group(0)) if tag else None
        alt = re.search(r'\balt="([^"]*)"', tag.group(0)) if tag else None
        if not href or href.group(2) in seen:
            continue
        seen.add(href.group(2))
        cover, title = (src.group(1) if src else ""), (alt.group(1) if alt else "")
        games.append({
            "id": int(m.group(1)),
            "slug": href.group(2),
            "title": html.unescape(title).strip() or href.group(2).replace("-", " ").title(),
            "cover": cover if cover.startswith("https://") else "",
            "url": BASE + href.group(1),
        })
    return games


def fetch() -> str:
    try:
        resp = requests.get(SHELF, headers={"User-Agent": UA}, timeout=25)
        if resp.status_code == 200:
            return resp.text
        first = f"HTTP {resp.status_code}"
    except requests.RequestException as e:
        first = type(e).__name__
    if browser_requests is None:
        raise RuntimeError(first)
    resp = browser_requests.get(SHELF, impersonate="chrome", timeout=25)
    if resp.status_code != 200:
        raise RuntimeError(f"{first}, then HTTP {resp.status_code}")
    return resp.text


def main() -> int:
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    out = {"updated": now, "user": USER, "profile": f"{BASE}/u/{USER}/", "games": [], "error": None}
    try:
        page = fetch()
        games = parse(page)
        title = re.search(r"<title>(.*?)</title>", page, re.S)
        print(f"Backloggd page: {len(page)} bytes, title {html.unescape(title.group(1)).strip()[:80] if title else '-'!r}, "
              f"{page.count('game-cover')} game-cover, {page.count('game_id=')} game_id, profile link {'/u/' + USER + '/' in page}")
        if not games and ("game-cover" in page or f"/u/{USER}/" not in page):
            raise RuntimeError("the page wasn't the Playing shelf (layout changed, or Backloggd turned the request away)")
        out["games"] = games
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        CACHE.write_text(json.dumps(out))
    except Exception as e:  # keep the last good list
        print(f"::warning::Backloggd: {e}")
        if CACHE.exists():
            last = json.loads(CACHE.read_text())
            out["games"], out["updated"] = last.get("games", []), last.get("updated", now)
        out["error"] = str(e)[:200]
    OUT.write_text(json.dumps(out, ensure_ascii=False))
    print(f"Backloggd: {len(out['games'])} playing" + (f" (kept from {out['updated']})" if out["error"] else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())

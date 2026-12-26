#!/usr/bin/env python3
"""The games coming out over the next year, once a day, for Games > Upcoming.

Asks IGDB (the database behind Backloggd's covers; free for personal use) for release dates on PC, PlayStation and
Switch, and writes games/releases.json in the private state repository:

  { updated, games: [{ id, slug, title, cover, url, about,
                       on: { pc: "2027-01-28", ps: ..., switch: ... }   the day it comes out on each, Ireland's where given
                       text: "Q3 2027",                                 instead of `on`, when there's no exact day yet
                       notable, port }] }                               most wanted first
notable: among the month's most wanted on IGDB. port: already out somewhere else.

Always included, however few people want them: the games on his to-play lists (games/pricelist.json) and the ones he
tracks in the app (games/upcoming-mine.json, see site/up-data.js). Both use IGDB's game numbers.

  python scripts/upcoming.py              # update the state repo (needs STATE_TOKEN, IGDB_CLIENT_ID, IGDB_CLIENT_SECRET)
  python scripts/upcoming.py --out R.json # write a local file instead
The logs are public: this prints counts only, never titles.
"""
import argparse
import base64
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from prices import state

IGDB = "https://api.igdb.com/v4/"
UA = "Mozilla/5.0 (compatible; the-margin/1.0)"
PLATFORMS = {6: "pc", 48: "ps", 167: "ps", 130: "switch", 508: "switch"}      # IGDB's numbers: PC, PS4, PS5, Switch, Switch 2
MONTHS = 12
NOTABLE = 12        # a month
EVERYTHING = 80     # a month
UNDATED = 30
PAGE = 500          # the most IGDB gives at once
EXTRAS = re.compile(r"\b(dlc|add-?on|bundle|mod|episode|season|fork|pack|update)\b|^expansion$", re.I)
GAME = "name,slug,summary,hypes,first_release_date,version_parent,cover.image_id,game_type.type"


class Down(Exception):
    pass


def post(url, data, headers=None):
    req = urllib.request.Request(url, data=data.encode(), headers={"User-Agent": UA, **(headers or {})})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            if e.code in (400, 401, 403):
                raise Down(f"HTTP {e.code}")
            error = f"HTTP {e.code}"
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
            error = type(e).__name__
        time.sleep(3 * (attempt + 1))
    raise Down(error)


def connect(client, secret):
    """-> ask(endpoint, query), signed in."""
    token = post("https://id.twitch.tv/oauth2/token", urllib.parse.urlencode(
        {"client_id": client, "client_secret": secret, "grant_type": "client_credentials"}))["access_token"]

    def ask(endpoint, query):
        time.sleep(0.3)          # IGDB allows four requests a second
        return post(IGDB + endpoint, query, {"Client-ID": client, "Authorization": f"Bearer {token}", "Accept": "application/json"})
    return ask


def every(ask, endpoint, query):
    out = []
    for page in range(20):
        got = ask(endpoint, f"{query} limit {PAGE}; offset {page * PAGE};")
        out += got
        if len(got) < PAGE:
            break
    return out


def day_of(stamp):
    return dt.datetime.fromtimestamp(stamp, dt.timezone.utc).date().isoformat()


def is_exact(row):
    """IGDB writes "Jan 28, 2027" for a day, and "Jan 2027", "Q1 2027", "2027" or "TBD" for anything looser."""
    return bool(row.get("date")) and bool(re.fullmatch(r"[A-Z][a-z]{2} \d{1,2}, \d{4}", row.get("human") or ""))


def days(rows):
    """A game's exact release dates -> { platform: day }: Europe's or the worldwide one if there is one, else the earliest."""
    out = {}
    for row in rows:
        platform = PLATFORMS.get(row.get("platform"))
        if platform and is_exact(row):
            region = ((row.get("release_region") or {}).get("region") or "").lower()
            key = (0 if region in ("europe", "worldwide") else 1, day_of(row["date"]))
            out[platform] = min(out.get(platform, key), key)
    return {p: out[p][1] for p in ("pc", "ps", "switch") if p in out}


def loose(rows):
    """The nearest "Q3 2027" among a game's dates, or ""."""
    dated = sorted((r["date"], r["human"]) for r in rows if r.get("date") and r.get("human") and PLATFORMS.get(r.get("platform")) and not is_exact(r))
    return dated[0][1] if dated else ""


def about(summary):
    """The first sentence, kept to a couple of lines on a phone."""
    text = re.sub(r"\s+", " ", summary or "").strip()
    text = re.split(r"(?<=[.!?]) (?=[A-Z0-9\"“])", text)[0]
    return text if len(text) <= 110 else re.sub(r"[\s,;:–-]+\S*$", "", text[:108]) + "…"


def is_game(game):
    return not game.get("version_parent") and not EXTRAS.search((game.get("game_type") or {}).get("type") or "")


def build(rows, wanted, wanted_games, today):
    """Release dates in the window, his games' ids, and those games with all their dates -> releases.json's games."""
    start = today[:8] + "01"
    recent = (dt.date.fromisoformat(today) - dt.timedelta(days=30)).isoformat()
    found = {}
    for row in rows:
        game = row.get("game")
        if isinstance(game, dict) and game.get("name") and game.get("slug"):
            found.setdefault(game["id"], (game, []))[1].append(row)
    for game in wanted_games:
        if game.get("name") and game.get("slug"):
            found[game["id"]] = (game, game.get("release_dates") or [])
    dated, undated = [], []
    for id, (game, dates) in found.items():
        his = id in wanted
        if not his and not is_game(game):
            continue
        first = day_of(game["first_release_date"]) if game.get("first_release_date") else ""
        since = min(start, recent) if his else start
        on = {p: d for p, d in days(dates).items() if d >= since}
        text = "" if on else loose([r for r in dates if (r.get("date") or 0) and day_of(r["date"]) >= today])
        port = bool(first) and first < since
        if not on and (port or first and first <= today or not (text or his)):
            continue        # out already, or nothing to say about it
        out = {"id": id, "slug": game["slug"], "title": game["name"], "url": f"https://backloggd.com/games/{game['slug']}/", "about": about(game.get("summary"))}
        if (game.get("cover") or {}).get("image_id"):
            out["cover"] = f"https://images.igdb.com/igdb/image/upload/t_cover_big/{game['cover']['image_id']}.jpg"
        if port:
            out["port"] = True
        out.update({"on": on} if on else {"text": text or "No date yet"})
        (dated if on else undated).append((game.get("hypes") or 0, his, out))
    order = lambda x: (-x[0], x[2]["title"])
    games, count = [], {}
    for hypes, his, out in sorted(dated, key=order):
        month = min(out["on"].values())[:7]
        n = count[month] = count.get(month, 0) + 1
        if n <= NOTABLE:
            out["notable"] = True
        if his or n <= EVERYTHING:
            games.append(out)
    games += [out for i, (_, his, out) in enumerate(sorted(undated, key=order)) if his or i < UNDATED]
    return games


def wanted_ids(pricelist, mine):
    ids = {g["id"] for g in (pricelist or {}).get("games") or [] if isinstance(g.get("id"), int) and g.get("status") != "cancelled"}
    return ids | {int(k) for k, v in (mine or {}).items() if k.isdigit() and v.get("s") in ("track", "later")}


def collect(ask, wanted, today):
    first = dt.date.fromisoformat(today[:8] + "01")
    last = dt.date(first.year + (first.month - 1 + MONTHS) // 12, (first.month - 1 + MONTHS) % 12 + 1, 1)
    stamp = lambda d: int(dt.datetime(d.year, d.month, d.day, tzinfo=dt.timezone.utc).timestamp())
    rows = every(ask, "release_dates", "fields date,human,platform,release_region.region," + ",".join("game." + f for f in GAME.split(","))
                 + f"; where date >= {stamp(first)} & date < {stamp(last)} & platform = ({','.join(map(str, PLATFORMS))}) & game.hypes > 0; sort id asc;")
    games, ids = [], sorted(wanted)
    for i in range(0, len(ids), PAGE):
        games += ask("games", f"fields {GAME},release_dates.date,release_dates.human,release_dates.platform,release_dates.release_region.region; "
                              f"where id = ({','.join(map(str, ids[i:i + PAGE]))}); limit {PAGE};")
    return build(rows, wanted, games, today)


def read(name):
    """-> (contents or None, sha or None); stops the run if the file can't be read, so nothing of his is dropped by mistake."""
    status, got = state(name)
    if status == 404:
        return None, None
    if status != 200:
        raise Down(f"{name}: HTTP {status}")
    return json.loads(base64.b64decode(got["content"])), got["sha"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", help="write here instead of the state repository")
    args = ap.parse_args()
    client, secret = os.environ.get("IGDB_CLIENT_ID"), os.environ.get("IGDB_CLIENT_SECRET")
    if not client or not secret:
        print("::notice::The IGDB_CLIENT_ID and IGDB_CLIENT_SECRET secrets aren't set yet; nothing to do.")
        return 0
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    try:
        pricelist, mine, sha = None, None, None
        if not args.out:
            pricelist, mine, sha = read("pricelist.json")[0], read("upcoming-mine.json")[0], read("releases.json")[1]
        games = collect(connect(client.strip(), secret.strip()), wanted_ids(pricelist, mine), today)
    except Down as e:
        print(f"::error::Couldn't get the releases ({e}); yesterday's stay.")
        return 1
    if not any(g.get("on") for g in games):
        print("::error::IGDB gave no release dates; yesterday's stay.")
        return 1
    print(f"{len(games)} games: {sum(1 for g in games if g.get('on'))} with a date, {sum(1 for g in games if g.get('notable'))} of them notable.")
    text = json.dumps({"updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "games": games}, ensure_ascii=False, separators=(",", ":"))
    if args.out:
        open(args.out, "w", encoding="utf-8").write(text + "\n")
        return 0
    body = {"message": "Upcoming games", "content": base64.b64encode(text.encode()).decode(), **({"sha": sha} if sha else {})}
    status, _ = state("releases.json", "PUT", body)
    print("Saved." if status in (200, 201) else f"Couldn't save (HTTP {status}).")
    return 0 if status in (200, 201) else 1


if __name__ == "__main__":
    sys.exit(main())

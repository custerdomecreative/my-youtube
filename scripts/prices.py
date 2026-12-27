#!/usr/bin/env python3
"""Checks prices and release dates for the games on Aaron's Backloggd to-play lists, once a day.

Reads games/pricelist.json in the private state repository (Classics To Play and Modern Games to Play, written
weekly by a scheduled Claude task) and writes games/prices.json there, for Games > Prices and Today. Irish prices, in
euro cents, from four stores: Steam, Fanatical (Steam keys), the PlayStation Store and the Nintendo eShop.

A game in pricelist.json: { id, slug, title, cover, url, year, lists: [..], platforms: [..] } plus, where needed,
  steam: 12200 | false          the Steam app to use (false: not on Steam)
  ps: 10005449 | "EP1004-..." | false   its PlayStation Store page: store.playstation.com/en-ie/concept/10005449, or
                                one product when the concept's page would mix it up with something else
  find: { ps: "...", nintendo: "..." }   the title to look for there instead (false: don't look)
  as: { steam: "...", ps: "..." }        what to call that version, when it isn't the same release
  release: { date: "2028" | "2027-03-04", text: "Aiming for 2028" }   for games that aren't out
  status: "cancelled", note: "..."
Steam and Nintendo games without a pin are only taken if their name is the same as the title; a guess is never used.
PlayStation games need their page pinned (the store's search can't be read), and the cheapest edition there counts.

prices.json:
  { checked, since, stores: { steam: { ok, at } },
    games: { slug: { stores: { steam: { id, name, url, price, base, cut, until,
                                       plus, included, edition, at } },
                     release: { date, text, out }, history: [[day, store, cents]], low: { price, store, day } } },
    extra: [{ id, slug, title, cover, url, platforms, release }],
    events: [{ day, slug, type: "drop" | "date" | "out", store, from, to }] }
`extra`: games he tracks in the app's Upcoming calendar (releases.json and upcoming-mine.json) that aren't on the
lists. They're priced like the rest, found by title, so not on PlayStation, which needs a pin.
A store that can't be reached keeps its last prices (each has the day it was read, `at`).

  python scripts/prices.py                          # update the state repo (needs STATE_TOKEN)
  python scripts/prices.py --list W.json --out P.json   # work on local files instead
Fanatical's prices come through IsThereAnyDeal, because Fanatical's own open service isn't for price checks like this
one and its feeds are for affiliates. That needs a free IsThereAnyDeal key in ITAD_KEY; without one Fanatical is left out.
The logs are public: this prints counts only, never titles.
"""
import argparse
import base64
import datetime as dt
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from zoneinfo import ZoneInfo

API = "https://api.github.com/repos/custerdomecreative/my-youtube-state/contents/games/"
UA = "Mozilla/5.0 (compatible; the-margin/1.0)"
EVENT_DAYS = 45
PLATFORMS = {
    "steam": {"Windows PC", "Mac", "Linux"},
    "ps": {"PlayStation 5", "PlayStation 4"},
    "nintendo": {"Nintendo Switch", "Nintendo Switch 2"},
}


# ---------- names ----------
ROMAN = {"ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7", "viii": "8", "ix": "9", "x": "10",
         "xi": "11", "xii": "12", "xiii": "13", "xiv": "14", "xv": "15", "xvi": "16"}
SUFFIX = re.compile(r"(?: (?:standard edition|digital edition|nintendo switch 2 edition|for nintendo switch(?: 2)?|(?:for )?ps[45](?: (?:and )?ps[45])?))+$")


def norm(title):
    """A title as compared between stores: no accents, marks or case, and II the same as 2."""
    s = re.sub(r"[™®©]", "", title or "")
    s = unicodedata.normalize("NFKD", s.replace("&", " and ")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\(\d{4}\)", " ", s)
    s = re.sub(r"['’`]", "", s)
    words = re.sub(r"[^a-z0-9]+", " ", s).split()
    return SUFFIX.sub("", " ".join(ROMAN.get(w, w) for w in words))


def same_title(a, b):
    return bool(norm(a)) and norm(a) == norm(b)


# ---------- fetching ----------
class StoreDown(Exception):
    pass


def fetch(url, tries=3, body=None, headers=None):
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), headers={
        "User-Agent": UA, "Accept-Language": "en-IE,en;q=0.8", **({} if body is None else {"Content-Type": "application/json"}), **(headers or {})})
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (401, 403):          # turned away: take that as an answer, don't try to get round it
                raise StoreDown(f"HTTP {e.code}")
            error = f"HTTP {e.code}"
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            error = type(e).__name__
        if attempt < tries - 1:
            time.sleep(5 * (attempt + 1))
    raise StoreDown(error)


def fetch_json(url, **more):
    text = fetch(url, **more)
    try:
        return json.loads(text) if text else None
    except ValueError:
        raise StoreDown("not JSON")


def offer(id, name, url, price, base, until=None, plus=None):
    base = base or price
    cut = round(100 * (base - price) / base) if price is not None and base else 0
    out = {"id": id, "name": name, "url": url, "price": price, "base": base, "cut": max(cut, 0)}
    if until and cut > 0:
        out["until"] = until
    if plus is not None:
        out["plus"] = plus
    return out


# ---------- Steam ----------
def steam_find(title):
    data = fetch_json("https://store.steampowered.com/api/storesearch/?" + urllib.parse.urlencode({"term": title, "cc": "IE", "l": "english"}))
    hits = [i for i in (data or {}).get("items", []) if i.get("type") == "app" and same_title(i.get("name"), title)]
    return hits[0]["id"] if len(hits) == 1 else None


def steam_date(rel):
    """Steam's release_date -> { date?, text?, out }."""
    text = (rel or {}).get("date") or ""
    out = not (rel or {}).get("coming_soon")
    for f in ("%d %b, %Y", "%b %d, %Y", "%d %B, %Y"):
        try:
            return {"date": dt.datetime.strptime(text, f).date().isoformat(), "out": out}
        except ValueError:
            pass
    return {"text": text, "out": out}


def steam_details(appid):
    data = fetch_json(f"https://store.steampowered.com/api/appdetails?appids={appid}&cc=IE&l=english") or {}
    time.sleep(1)
    return (data.get(str(appid)) or {}).get("data") or {}


def steam(games, known):
    """games: [(game, title)] -> { slug: (offer | None, release | None) }"""
    ids = {}
    for g, title in games:
        pin = g.get("steam")
        appid = pin or known.get(g["slug"]) or steam_find(title)
        if not pin and not known.get(g["slug"]):
            time.sleep(0.5)
        if appid:
            ids[g["slug"]] = appid
    prices = {}
    wanted = sorted(set(ids.values()))
    for i in range(0, len(wanted), 50):
        q = ",".join(map(str, wanted[i:i + 50]))
        prices.update(fetch_json(f"https://store.steampowered.com/api/appdetails?appids={q}&cc=IE&filters=price_overview") or {})
    out = {}
    for g, title in games:
        appid = ids.get(g["slug"])
        if not appid:
            continue
        p = ((prices.get(str(appid)) or {}).get("data") or {})
        p = p.get("price_overview") if isinstance(p, dict) else None
        release = None
        if not p:      # no price: free, taken off sale, or not out yet
            d = steam_details(appid)
            if d.get("release_date"):
                release = steam_date(d["release_date"])
            if not d.get("is_free") and not (release and not release["out"]):
                continue
            free = 0 if d.get("is_free") else None
            o = offer(appid, d.get("name") or title, f"https://store.steampowered.com/app/{appid}/", free, free)
        else:
            if p.get("currency") != "EUR":
                continue
            o = offer(appid, title, f"https://store.steampowered.com/app/{appid}/", p["final"], p["initial"])
            if (g.get("year") or 9999) >= int(today()[:4]):      # it may only be up for pre-order
                release = steam_date(steam_details(appid).get("release_date"))
        out[g["slug"]] = (o, release)
    return out


# ---------- release dates ----------
def irish_day(when):
    """A moment (ISO text or a datetime) -> the date it is in Ireland then."""
    if isinstance(when, str):
        when = dt.datetime.fromisoformat(when.replace("Z", "+00:00"))
    return when.astimezone(ZoneInfo("Europe/Dublin")).date().isoformat()


def release_on(day):
    """A store's date -> { date?, out }. The last day of a year is how stores write "some time in 2027"."""
    if not day or day >= "2090":
        return None
    if day <= today():
        return {"out": True}
    return {"date": day[:4], "out": False} if day.endswith("-12-31") else {"date": day, "out": False}


def exact(release):
    return bool(release and re.fullmatch(r"\d{4}-\d\d-\d\d", release.get("date") or ""))


# ---------- PlayStation Store ----------
# Its search results are only filled in by the browser, so each game has its store page pinned in pricelist.json.
PS_ID = re.compile(r"[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_00-[A-Z0-9]{16}")
PS_PAUSE = 4      # seconds between pages: it turns away anyone who reads faster than a person would
PS_FULL = ("FULL_GAME", "GAME_BUNDLE", "PREMIUM_EDITION")


def euros(text):
    """"€69.99" -> 6999; "Free" -> 0; anything else -> None."""
    if re.fullmatch(r"\s*free\s*", text or "", re.I):
        return 0
    m = re.fullmatch(r"\s*€\s*([\d,]+)\.(\d{2})\s*", html.unescape(text or ""))
    return int(m.group(1).replace(",", "")) * 100 + int(m.group(2)) if m else None


def ps_data(page):
    """Everything a store page holds about its products: { "Product:..": {..}, "GameCTA:..": {..}, "Concept:..": {..} }"""
    data = {}
    for text in re.findall(r'<script[^>]*type="application/json"[^>]*>(.*?)</script>', page or "", re.S):
        try:
            cache = json.loads(text).get("cache")
        except (ValueError, AttributeError):
            continue
        for key, value in (cache or {}).items():
            data.setdefault(key, {}).update({k: v for k, v in value.items() if v is not None})
    return data


def ps_offers(data, title, only=None):
    """The editions of `title` a store page sells (just the product `only`, if given), cheapest first."""
    names = {k[8:]: v for k, v in data.items() if k.startswith("Product:") and v.get("name")}
    wanted = f" {norm(title)} "
    found = {}
    for key, cta in data.items():
        m, price = PS_ID.search(key), cta.get("price") or {}
        if not key.startswith("GameCTA:") or not m or m.group() not in names:
            continue
        id, product = m.group(), names[m.group()]
        if only and id != only:
            continue
        if not only and (wanted not in f" {norm(product['name'])} " or product.get("storeDisplayClassification") not in PS_FULL):
            continue
        now, base = euros(price.get("discountedPrice")), euros(price.get("basePrice"))
        members = [b for b in price.get("serviceBranding") or [] if b != "NONE"]
        o = found.setdefault(id, {"name": product["name"]})
        if members:       # what subscribers get is kept apart from the price anyone pays
            if "PS_PLUS" in members and price.get("discountedPrice") == "Included":
                o["included"] = True
            elif "PS_PLUS" in members and now is not None and price.get("isTiedToSubscription") is not True:
                o["plus"] = now
        elif key.startswith(("GameCTA:ADD_TO_CART:", "GameCTA:PREORDER:")) and now is not None:
            end = str(price.get("endTime") or "")
            o.update(price=now, base=base, until=irish_day(dt.datetime.fromtimestamp(int(end) / 1000, dt.timezone.utc)) if end.isdigit() else None)
    out = []
    for id, o in found.items():
        if o.get("price") is None:
            continue
        got = offer(id, re.sub(r"[™®©]", "", o["name"]), f"https://store.playstation.com/en-ie/product/{id}", o["price"], o["base"], o["until"], o.get("plus"))
        if o.get("included"):
            got["included"] = True
        if not same_title(o["name"], title):
            got["edition"] = True             # another edition or a bundle: the app shows its name
        out.append(got)
    return sorted(out, key=lambda o: (o["price"], o.get("edition", False)))


def ps_date(data):
    """The release on the page: a date still to come, or that it's out."""
    for key, concept in data.items():
        rel = concept.get("releaseDate") if key.startswith("Concept:") else None
        if rel and rel.get("value") and rel.get("type") in ("DAY_MONTH_YEAR", "YEAR"):
            return release_on(rel["value"][:10] if rel["type"] == "YEAR" else irish_day(rel["value"]))
    return None


def ps(games, known):
    out, pages, down = {}, {}, None
    for g, title in games:
        pin = g["ps"]
        if pin not in pages and not down:
            url = f"https://store.playstation.com/en-ie/{'concept' if isinstance(pin, int) else 'product'}/{pin}"
            try:
                page = fetch(url)
                time.sleep(PS_PAUSE)
                pages[pin] = ps_data(page)
                if page and not pages[pin]:       # now and then a page comes without its prices
                    pages[pin] = ps_data(fetch(url))
                    time.sleep(PS_PAUSE)
                if not page:
                    pages[pin] = {"gone": {}}
            except StoreDown as e:                # turned away: leave it for today, and keep what was read
                down = e
        data = pages.get(pin)
        if not data:
            out[g["slug"]] = None                 # not read: keep yesterday's price
            continue
        offers, release = ps_offers(data, title, None if isinstance(pin, int) else pin), ps_date(data)
        if offers or (release and not release["out"]):
            out[g["slug"]] = (offers[0] if offers else None, release)
    if games and not any(pages.values()):
        raise down or StoreDown("no store data in the pages")
    if down:
        print(f"::warning::ps stopped answering part of the way ({down}); the rest keep their last prices.")
    return out


# ---------- Nintendo eShop ----------
def nintendo_find(title):
    """Every version of `title` in the eShop: the Switch one, the Switch 2 one."""
    data = fetch_json("https://searching.nintendo-europe.com/en/select?" + urllib.parse.urlencode(
        {"q": title, "rows": 20, "wt": "json", "fq": "type:GAME AND system_type:nintendoswitch*"}))
    out = []
    for d in ((data or {}).get("response") or {}).get("docs", []):
        if not same_title(d.get("title"), title):
            continue
        # 7001... are games and 7007... bundles; the rest are upgrades and add-ons.
        for id in d.get("nsuid_txt") or []:
            if id.startswith(("7001", "7007")):
                out.append({"id": id, "url": "https://www.nintendo.com" + (d.get("url") or ""), "name": d["title"],
                            "date": ((d.get("dates_released_dts") or [""])[0] or "")[:10]})
    return out


def cents(p):
    return round(float(p["raw_value"]) * 100) if p and p.get("raw_value") else None


def nintendo_offers(versions, prices):
    """(the cheapest version's offer, the release)"""
    offers = []
    for d in versions:
        p = prices.get(d["id"]) or {}
        base, sale = cents(p.get("regular_price")), cents(p.get("discount_price"))
        if base:
            until = ((p.get("discount_price") or {}).get("end_datetime") or "")[:10] or None
            offers.append(offer(d["id"], d["name"], d["url"], sale if sale is not None else base, base, until))
    dates = [d["date"] for d in versions if d["date"]]
    return min(offers, key=lambda o: o["price"]) if offers else None, release_on(min(dates)) if dates else None


def nintendo(games, known):
    found = {}
    for g, title in games:
        found[g["slug"]] = nintendo_find(title)
        time.sleep(0.5)
    prices = {}
    ids = sorted({d["id"] for v in found.values() for d in v})
    for i in range(0, len(ids), 50):
        data = fetch_json("https://api.ec.nintendo.com/v1/price?country=IE&lang=en&ids=" + ",".join(ids[i:i + 50])) or {}
        for p in data.get("prices", []):
            prices[str(p.get("title_id"))] = p
    out = {slug: nintendo_offers(v, prices) for slug, v in found.items()}
    return {slug: x for slug, x in out.items() if x[0] or (x[1] and not x[1]["out"])}


# ---------- Fanatical ----------
# Through IsThereAnyDeal (docs.isthereanydeal.com), which knows games by their Steam number.
ITAD = "https://api.isthereanydeal.com"
ITAD_STEAM, ITAD_FANATICAL = 61, 6


def fanatical_offer(deal):
    """One of IsThereAnyDeal's prices -> an offer, or None if it isn't a Steam key in euro."""
    price, base = deal.get("price") or {}, deal.get("regular") or {}
    drm = {d.get("id") for d in deal.get("drm") or []}
    if (deal.get("shop") or {}).get("id") != ITAD_FANATICAL or price.get("currency") != "EUR" or (drm and ITAD_STEAM not in drm):
        return None
    return {"url": deal["url"], "price": price["amountInt"], "base": base.get("amountInt"), "until": irish_day(deal["expiry"]) if deal.get("expiry") else None}


def fanatical(games, known):
    """`known` has each game's Steam number here."""
    def ask(path, body):
        return fetch_json(ITAD + path, body=body, headers={"ITAD-API-Key": os.environ["ITAD_KEY"]})
    apps = {g["slug"]: f"app/{g.get('steam') or known.get(g['slug'])}" for g, _ in games if g.get("steam") or known.get(g["slug"])}
    if not apps:
        return {}
    ids = ask(f"/lookup/id/shop/{ITAD_STEAM}/v1", sorted(set(apps.values()))) or {}
    wanted, offers = sorted({i for i in ids.values() if i}), {}
    for i in range(0, len(wanted), 200):
        # vouchers=false: the price anyone pays, not one that needs a code
        for game in ask(f"/games/prices/v3?country=IE&shops={ITAD_FANATICAL}&vouchers=false", wanted[i:i + 200]) or []:
            found = [o for o in map(fanatical_offer, game.get("deals") or []) if o]
            if found:
                offers[game["id"]] = min(found, key=lambda o: o["price"])
    out = {}
    for g, title in games:
        id = ids.get(apps.get(g["slug"]))
        if id in offers:
            out[g["slug"]] = (offer(id, title, **offers[id]), None)
    return out


STORES = {"steam": steam, "fanatical": fanatical, "ps": ps, "nintendo": nintendo}


# ---------- what changed ----------
def today():
    return dt.datetime.now(dt.timezone.utc).date().isoformat()


def wants(game, store):
    """The title to look for in a store, or None if it isn't sold there."""
    if game.get("status") == "cancelled":
        return None
    if store == "fanatical":            # it sells the Steam version
        return wants(game, "steam")
    find = (game.get("find") or {}).get(store)
    if store == "ps":
        return (find or game["title"]) if game.get("ps") else None
    if store == "steam" and game.get("steam"):
        return find or game["title"]
    if find is False or (store == "steam" and game.get("steam") is False):
        return None
    if find:
        return find
    return game["title"] if PLATFORMS[store] & set(game.get("platforms") or []) else None


def best(stores):
    priced = [(o["price"], s) for s, o in stores.items() if o.get("price") is not None]
    return min(priced, key=lambda p: (p[0], list(STORES).index(p[1]))) if priced else None


def merge(wanted, old, found, day):
    """Yesterday's file, today's finds ({ store: { slug: (offer, release) } | None if it was down }) -> today's file."""
    old = old or {}
    data = {"checked": day, "since": old.get("since") or day, "stores": dict(old.get("stores") or {}), "games": {}, "events": []}
    for store, res in found.items():
        last = data["stores"].get(store) or {}
        data["stores"][store] = {"ok": res is not None, "at": day if res is not None else last.get("at")}
    keep = (dt.date.fromisoformat(day) - dt.timedelta(days=EVENT_DAYS)).isoformat()
    slugs = {g["slug"] for g in wanted["games"]}
    data["events"] = [e for e in old.get("events") or [] if e["day"] >= keep and e["slug"] in slugs]
    for g in wanted["games"]:
        slug, was = g["slug"], (old.get("games") or {}).get(g["slug"]) or {}
        stores, history, dates, released = {}, list(was.get("history") or []), [], False
        for store in STORES:
            before = (was.get("stores") or {}).get(store)
            res = found.get(store)
            if res is None or (slug in res and res[slug] is None):     # not read today: keep what we had
                if before and wants(g, store) is not None:
                    stores[store] = before
                continue
            got, rel = res.get(slug) or (None, None)
            if rel:
                released = released or rel["out"]
                if not rel["out"]:
                    dates.insert(len(dates) if store == "steam" else 0, rel)     # Steam's days are American ones: they count last
            if not got:
                continue
            stores[store] = {**got, "at": day}
            last = next((h for h in reversed(history) if h[1] == store), None)
            if got["price"] is not None and (not last or last[2] != got["price"]):
                history.append([day, store, got["price"]])
        # A drop is news when it makes the game cheaper than it was anywhere the day before. A store's first day isn't.
        b, w = best(stores), best(was.get("stores") or {})
        if b and w and b[0] < w[0] and b[1] in (old.get("stores") or {}) and data["stores"].get(b[1], {}).get("at") == day:
            data["events"].append({"day": day, "slug": slug, "type": "drop", "store": b[1], "from": w[0], "to": b[0]})
        # Release dates: the day most stores give, else what's in pricelist.json, else a store's "2027". A game
        # that's out in one store is out, even if another version is still to come.
        days = [r["date"] for r in dates if exact(r)]
        plan = g.get("release")
        release = (None if released else {"date": max(days, key=days.count), "out": False} if days
                   else {"out": False, **plan} if plan else max(dates, key=lambda r: bool(r.get("date"))) if dates else None)
        was_rel = was.get("release")
        if release is None and was_rel and not was_rel.get("out") and any(res is None for res in found.values()):
            release = was_rel
        if was_rel and not was_rel.get("out"):
            if b and b[0] is not None and (release is None or release.get("out")):
                data["events"].append({"day": day, "slug": slug, "type": "out"})
            elif exact(release) and release["date"] != was_rel.get("date"):
                data["events"].append({"day": day, "slug": slug, "type": "date", "from": was_rel.get("date"), "to": release["date"]})
        entry = {"stores": stores, "history": history}
        if release and not release.get("out"):
            entry["release"] = release
        if history:
            low = min(history, key=lambda h: (h[2], h[0]))
            entry["low"] = {"price": low[2], "store": low[1], "day": low[0]}
        data["games"][slug] = entry
    return data


NAMES = {"pc": "Windows PC", "ps": "PlayStation 5", "switch": "Nintendo Switch 2"}


def tracked(wanted, old, releases, mine):
    """The games he tracks that aren't on the lists, for as long as he does, also once they're out and off the calendar."""
    on = {g.get("id") for g in wanted["games"]} | {g["slug"] for g in wanted["games"]}
    known = {g["id"]: g for g in (old or {}).get("extra") or []}
    for r in (releases or {}).get("games") or []:
        dates = r.get("on") or {}
        known[r["id"]] = {**{k: r[k] for k in ("id", "slug", "title", "cover", "url") if k in r}, "platforms": [NAMES[p] for p in dates],
                          **({} if r.get("port") else {"release": {"date": min(dates.values())} if dates else {"text": r.get("text") or "No date yet"}})}
    out = []
    for id, g in sorted(known.items()):
        if id in on or g["slug"] in on or ((mine or {}).get(str(id)) or {}).get("s") not in ("track", "later"):
            continue
        if (g.get("release") or {}).get("date", "9999") <= today():
            g = {k: v for k, v in g.items() if k != "release"}
        out.append(g)
    return out


def check(wanted, old):
    def one(store):
        games = [(g, wants(g, store)) for g in wanted["games"]]
        games = [(g, t) for g, t in games if t]
        from_store = "steam" if store == "fanatical" else store
        known = {s: (e.get("stores") or {}).get(from_store, {}).get("id") for s, e in ((old or {}).get("games") or {}).items()}
        try:
            found = STORES[store](games, known)
            print(f"{store}: {sum(1 for x in found.values() if x)} of {len(games)} games found.")
            return found
        except (StoreDown, KeyError, ValueError, TypeError, AttributeError) as e:
            print(f"::warning::{store} couldn't be read ({type(e).__name__}: {e if isinstance(e, StoreDown) else 'unexpected answer'}); its last prices stay.")
            return None
    stores = [s for s in STORES if s != "fanatical" or os.environ.get("ITAD_KEY")]
    if len(stores) < len(STORES):
        print("fanatical: left out, there's no ITAD_KEY.")
    with ThreadPoolExecutor(len(stores)) as pool:       # the stores side by side, each at its own easy pace
        return dict(zip(stores, pool.map(one, stores)))


# ---------- the private repository ----------
def state(name, method="GET", body=None):
    req = urllib.request.Request(API + name, method=method, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {os.environ['STATE_TOKEN']}", "Accept": "application/vnd.github+json",
        "Content-Type": "application/json", "User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", help="a local pricelist.json, instead of the state repository")
    ap.add_argument("--out", help="with --list: the local prices.json to update")
    args = ap.parse_args()
    extra = []
    if args.list:
        wanted = json.load(open(args.list, encoding="utf-8"))
        old = json.load(open(args.out, encoding="utf-8")) if args.out and os.path.exists(args.out) else None
    else:
        if not os.environ.get("STATE_TOKEN"):
            print("STATE_TOKEN secret not set; nothing to update.")
            return 1
        status, got = state("pricelist.json")
        if status != 200:
            print(f"Couldn't read the list of games (HTTP {status}).")
            return 1
        wanted = json.loads(base64.b64decode(got["content"]))
        status, current = state("prices.json")
        if status not in (200, 404):
            print(f"Couldn't read the last prices (HTTP {status}).")
            return 1
        old = json.loads(base64.b64decode(current["content"])) if status == 200 else None
        calendar = {}
        for name in ("releases.json", "upcoming-mine.json"):
            status, got = state(name)
            if status not in (200, 404):
                print(f"Couldn't read {name} (HTTP {status}).")
                return 1
            calendar[name] = json.loads(base64.b64decode(got["content"])) if status == 200 else None
        extra = tracked(wanted, old, calendar["releases.json"], calendar["upcoming-mine.json"])
        wanted = {**wanted, "games": wanted["games"] + extra}
    found = check(wanted, old)
    if all(r is None for r in found.values()):
        return 1
    data = merge(wanted, old, found, today())
    if extra:
        data["extra"] = extra
    text = json.dumps(data, indent=1, ensure_ascii=False)
    print(f"{sum(1 for g in data['games'].values() if best(g['stores']))} of {len(data['games'])} games have a price; "
          f"{sum(1 for e in data['events'] if e['day'] == data['checked'])} change(s) today.")
    if args.list:
        if args.out:
            open(args.out, "w", encoding="utf-8").write(text + "\n")
        else:
            print(text)
        return 0
    body = {"message": "Game prices", "content": base64.b64encode(text.encode()).decode()}
    if current:
        body["sha"] = current["sha"]
    status, _ = state("prices.json", "PUT", body)
    print("Saved." if status in (200, 201) else f"Couldn't save (HTTP {status}).")
    return 0 if status in (200, 201) else 1


if __name__ == "__main__":
    sys.exit(main())

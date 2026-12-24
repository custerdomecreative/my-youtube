#!/usr/bin/env python3
"""Checks what the games on Aaron's collecting list cost, for Games > Collecting: all of them once a day, and a game he
has just added or changed straight away (--new; the app starts it).

Reads games/collecting.json in the private state repository (kept by the app; site/col-data.js has its shape) and
writes games/collecting-prices.json there:
  { checked, shops: { enter: { ok, at } },
    games: { id: { key, shops: { enter: { name, price, stock, at, url, delivery, detail } }, history: [[day, shop, cents]],
                   digital: { steam | fanatical | ps | nintendo: an offer as in prices.json } } } }
key is the title and platforms the prices were looked up for, so a game that's new or has changed since can be told apart.

Physical copies: Gameshop Enter, a Dutch shop that posts to Ireland and publishes a price search for programs to use
(https://gameshopenter.com/.well-known/openapi.yaml; its robots.txt allows /api/agents/). Only a copy with the same
title on the same platform counts, and its price is the one anyone pays, not the one with a welcome code.
CeX: one request for each game that has a CeX link, and only with CEX_CHECK=on (prices.yml). It's
off until Aaron decides: CeX's price lookup answers and its robots.txt doesn't rule it out, but its website puts up
a bot check, and its terms couldn't be read (December 2026). Amazon, Smyths and Fangamer don't allow automatic price
checks in their terms, so the app only links to those. A shop that turns the check away is left alone for the day,
and its last prices stay.
Digital: Steam, Fanatical, PlayStation and Nintendo, the way scripts/prices.py does it, for the games that aren't on his to-play
lists already (games/pricelist.json; prices.py has those). A game here may carry the same pins as there (steam, ps,
find).

  python scripts/collecting.py [--new]                           # update the state repo (needs STATE_TOKEN)
  python scripts/collecting.py --list C.json --out P.json [--pricelist W.json]     # work on local files instead
The logs are public: this prints counts only, never titles.
"""
import argparse
import base64
import json
import os
import sys
import time
import urllib.parse

import prices

CEX_PAUSE = 3      # seconds between games
STORE_PLATFORMS = {"Switch": "Nintendo Switch", "Switch 2": "Nintendo Switch 2", "PS5": "PlayStation 5", "PS4": "PlayStation 4"}


def wanted(games):
    """The games still to buy: not taken off the list, and not on the shelf."""
    return [g for g in games.values() if not g.get("deleted") and not g.get("got")]


# ---------- CeX ----------
def cex_id(url):
    """https://ie.webuy.com/product-detail?id=711719469919&... -> 711719469919"""
    u = urllib.parse.urlsplit(url)
    if u.hostname != "ie.webuy.com":
        return None
    return (urllib.parse.parse_qs(u.query).get("id") or [None])[0]


def cex_offer(data):
    """Their answer for one product -> { name, price, stock }, or None if they don't list it any more."""
    found = (((data or {}).get("response") or {}).get("data") or {}).get("boxDetails") or []
    if not found or found[0].get("sellPrice") is None:
        return None
    box = found[0]
    return {"name": box.get("boxName") or "", "price": round(float(box["sellPrice"]) * 100), "stock": not (box.get("outOfStock") or box.get("outOfEcomStock"))}


def cex(games):
    """{ id: offer | None }; games not reached are left out."""
    out = {}
    for g in games:
        box = next(filter(None, map(cex_id, g.get("links") or [])), None)
        if not box:
            continue
        if out:
            time.sleep(CEX_PAUSE)
        out[g["id"]] = cex_offer(prices.fetch_json("https://wss2.cex.ie.webuy.io/v3/boxes/" + urllib.parse.quote(box, safe="") + "/detail"))
    return out


# ---------- Gameshop Enter ----------
ENTER_PAUSE = 1
ENTER_PLATFORMS = {
    "Switch": "Nintendo Switch", "Switch 2": "Nintendo Switch 2", "PS5": "PlayStation 5", "PS4": "PlayStation 4", "SNES": "Super Nintendo",
    "N64": "Nintendo 64", "GameCube": "GameCube", "Wii": "Wii", "Wii U": "Wii U", "Game Boy": "Game Boy", "GBA": "Game Boy Advance",
    "DS": "Nintendo DS", "3DS": "Nintendo 3DS", "Dreamcast": "Dreamcast"}


def enter_offer(data, title, platforms):
    """Their answer to a search -> the cheapest copy of exactly this game on one of these platforms, or None.
    It suggests other games when it hasn't got the one asked for."""
    if not data or not data.get("ok"):
        raise prices.StoreDown("catalogue unavailable")
    same = [r for r in data.get("results") or [] if r.get("inStock") and prices.same_title(r.get("name"), title)
            and any(prices.norm(r.get("platform")).endswith(prices.norm(p)) for p in platforms)]
    if not same:
        return None
    r = min(same, key=lambda r: r["price"])
    post = (r.get("delivery") or {}).get("shipping")
    return {"name": r["name"], "price": round(r["price"] * 100), "stock": True, "url": r["url"],
            "delivery": round(post * 100) if post is not None else None, "detail": r.get("completeness") or r.get("condition") or ""}


def enter(games):
    out = {}
    for g in games:
        platforms = [ENTER_PLATFORMS[p] for p in g.get("platforms") or [] if p in ENTER_PLATFORMS]
        found = []
        for platform in platforms:
            data = prices.fetch_json("https://gameshopenter.com/api/agents/search?" + urllib.parse.urlencode(
                {"q": g["title"], "platform": platform, "country": "IE", "language": "en", "limit": 20}))
            found.append(enter_offer(data, g["title"], [platform]))
            time.sleep(ENTER_PAUSE)
        if platforms:
            out[g["id"]] = min(filter(None, found), key=lambda o: o["price"], default=None)
    return out


SHOPS = {"enter": enter, **({"cex": cex} if os.environ.get("CEX_CHECK") == "on" else {})}


# ---------- digital ----------
def digital_list(games, pricelist):
    """The games prices.py doesn't have, in the shape it checks."""
    listed = {g["slug"] for g in pricelist} | {prices.norm(g["title"]) for g in pricelist}
    out = []
    for g in games:
        if g.get("slug") in listed or (g.get("slug") is not False and prices.norm(g["title"]) in listed):
            continue
        platforms = [STORE_PLATFORMS[p] for p in g.get("platforms") or [] if p in STORE_PLATFORMS]
        if platforms or g.get("find") or not g.get("platforms"):      # a retro cartridge isn't the game sold online under that name today, unless it says which is
            out.append({**{k: g[k] for k in ("steam", "ps", "find") if k in g}, "slug": g["id"], "title": g["title"], "platforms": platforms + ["Windows PC", "Nintendo Switch"]})
    return out


# ---------- today's file ----------
def key(g):
    return "|".join([g["title"], *(g.get("platforms") or [])])


def unread(games, old):
    """The games whose prices have never been looked up under this title and platform."""
    known = (old or {}).get("games") or {}
    return [g for g in games if (known.get(g["id"]) or {}).get("key") != key(g)]


def merge(games, old, shops, digital, day, only=None):
    """shops: { shop: { id: offer } | None if it was down }, digital: the same from prices.check().
    only: the ids that were looked up, when that wasn't all of them; the rest stay as they were."""
    old = old or {}
    data = {"checked": day, "shops": {s: v for s, v in (old.get("shops") or {}).items() if s in shops}, "games": {}}
    if only is not None:
        data["checked"] = old.get("checked") or day
    for shop, res in shops.items():
        if only is not None and shop in data["shops"]:
            continue
        data["shops"][shop] = {"ok": res is not None, "at": day if res is not None else (data["shops"].get(shop) or {}).get("at")}
    for g in games:
        was = (old.get("games") or {}).get(g["id"]) or {}
        if only is not None and g["id"] not in only:
            if was:
                data["games"][g["id"]] = was
            continue
        if was.get("key", key(g)) != key(g):      # it's another game or platform now
            was = {}
        entry = {"key": key(g), "shops": {}, "history": list(was.get("history") or []), "digital": {}}
        for shop, res in shops.items():
            before = (was.get("shops") or {}).get(shop)
            if res is None:
                if before:
                    entry["shops"][shop] = before
                continue
            got = res.get(g["id"])
            if not got:
                continue
            entry["shops"][shop] = {**got, "at": day}
            last = next((h for h in reversed(entry["history"]) if h[1] == shop), None)
            if not last or last[2] != got["price"]:
                entry["history"].append([day, shop, got["price"]])
        for store, res in digital.items():
            before = (was.get("digital") or {}).get(store)
            if res is None or (g["id"] in res and res[g["id"]] is None):      # not read today
                if before:
                    entry["digital"][store] = before
            elif res.get(g["id"]) and res[g["id"]][0] and res[g["id"]][0].get("price") is not None:
                entry["digital"][store] = {**res[g["id"]][0], "at": day}
        data["games"][g["id"]] = entry
    return data


def check(games, old, pricelist):
    shops = {}
    for shop, read in SHOPS.items():
        try:
            shops[shop] = read(games)
            print(f"{shop}: {sum(1 for o in shops[shop].values() if o)} of {len(shops[shop])} games found.")
        except (prices.StoreDown, KeyError, ValueError, TypeError, AttributeError) as e:
            print(f"::warning::{shop} couldn't be read ({type(e).__name__}: {e if isinstance(e, prices.StoreDown) else 'unexpected answer'}); its last prices stay.")
            shops[shop] = None
    known = {"games": {id: {"stores": e.get("digital") or {}} for id, e in ((old or {}).get("games") or {}).items()}}
    listed = digital_list(games, pricelist)
    return shops, prices.check({"games": listed}, known) if listed else {}


def read_state(name):
    status, got = prices.state(name)
    if status not in (200, 404):
        raise SystemExit(f"Couldn't read the state repository (HTTP {status}).")
    return (json.loads(base64.b64decode(got["content"])), got["sha"]) if status == 200 else (None, None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", help="a local collecting.json, instead of the state repository")
    ap.add_argument("--out", help="with --list: the local collecting-prices.json to update")
    ap.add_argument("--new", action="store_true", help="only the games that haven't been looked up yet")
    ap.add_argument("--pricelist", help="with --list: a local pricelist.json")
    args = ap.parse_args()
    local = lambda path: json.load(open(path, encoding="utf-8")) if path and os.path.exists(path) else None
    sha = None
    if args.list:
        listed, old, pricelist = local(args.list), local(args.out), local(args.pricelist)
    else:
        if not os.environ.get("STATE_TOKEN"):
            print("STATE_TOKEN secret not set; nothing to update.")
            return 1
        listed, _ = read_state("collecting.json")
        old, sha = read_state("collecting-prices.json")
        pricelist, _ = read_state("pricelist.json")
    games = wanted(listed or {})
    if not games:
        print("No games on the collecting list.")
        return 0
    day = prices.today()
    todo = unread(games, old) if args.new else games
    if not todo:
        print("Nothing new to look up.")
        return 0
    data = merge(games, old, *check(todo, old, (pricelist or {}).get("games") or []), day, {g["id"] for g in todo} if args.new else None)
    print(f"{sum(1 for g in data['games'].values() if g['shops'])} of {len(games)} games have a shop price, {sum(1 for g in data['games'].values() if g['digital'])} a digital one.")
    text = json.dumps(data, indent=1, ensure_ascii=False)
    if args.list:
        if args.out:
            open(args.out, "w", encoding="utf-8").write(text + "\n")
        else:
            print(text)
        return 0
    body = {"message": "Collecting prices", "content": base64.b64encode(text.encode()).decode(), **({"sha": sha} if sha else {})}
    status, _ = prices.state("collecting-prices.json", "PUT", body)
    print("Saved." if status in (200, 201) else f"Couldn't save (HTTP {status}).")
    return 0 if status in (200, 201) else 1


if __name__ == "__main__":
    sys.exit(main())

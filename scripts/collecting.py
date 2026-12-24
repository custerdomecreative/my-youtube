#!/usr/bin/env python3
"""Checks what the games on Aaron's collecting list cost, once a day, for Games > Collecting.

Reads games/collecting.json in the private state repository (kept by the app; site/col-data.js has its shape) and
writes games/collecting-prices.json there:
  { checked, shops: { cex: { ok, at } },
    games: { id: { shops: { cex: { name, price, stock, at } }, history: [[day, shop, cents]],
                   digital: { steam | ps | nintendo: an offer as in prices.json } } } }

Physical copies: CeX only, one request for each game that has a CeX link, and only with CEX_CHECK=on (prices.yml). It's
off until Aaron decides: CeX's price lookup answers and its robots.txt doesn't rule it out, but its website puts up
a bot check, and its terms couldn't be read (December 2026). Amazon, Smyths and Fangamer don't allow automatic price
checks in their terms, so the app only links to those. A shop that turns the check away is left alone for the day,
and its last prices stay.
Digital: Steam, PlayStation and Nintendo, the way scripts/prices.py does it, for the games that aren't on his to-play
lists already (games/pricelist.json; prices.py has those). A game here may carry the same pins as there (steam, ps,
find).

  python scripts/collecting.py                                   # update the state repo (needs STATE_TOKEN)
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


SHOPS = {"cex": cex} if os.environ.get("CEX_CHECK") == "on" else {}


# ---------- digital ----------
def digital_list(games, pricelist):
    """The games prices.py doesn't have, in the shape it checks."""
    listed = {g["slug"] for g in pricelist} | {prices.norm(g["title"]) for g in pricelist}
    out = []
    for g in games:
        if g.get("slug") in listed or (g.get("slug") is not False and prices.norm(g["title"]) in listed):
            continue
        platforms = [STORE_PLATFORMS[p] for p in g.get("platforms") or [] if p in STORE_PLATFORMS]
        if platforms or g.get("find"):      # a retro cartridge isn't the game sold online under that name today, unless it says which is
            out.append({**{k: g[k] for k in ("steam", "ps", "find") if k in g}, "slug": g["id"], "title": g["title"], "platforms": platforms + ["Windows PC", "Nintendo Switch"]})
    return out


# ---------- today's file ----------
def merge(games, old, shops, digital, day):
    """shops: { shop: { id: offer } | None if it was down }, digital: the same from prices.check()."""
    old = old or {}
    data = {"checked": day, "shops": {s: v for s, v in (old.get("shops") or {}).items() if s in shops}, "games": {}}
    for shop, res in shops.items():
        data["shops"][shop] = {"ok": res is not None, "at": day if res is not None else (data["shops"].get(shop) or {}).get("at")}
    for g in games:
        was = (old.get("games") or {}).get(g["id"]) or {}
        entry = {"shops": {}, "history": list(was.get("history") or []), "digital": {}}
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
    data = merge(games, old, *check(games, old, (pricelist or {}).get("games") or []), day)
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

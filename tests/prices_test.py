# The daily price check (scripts/prices.py): matching titles, reading each store's answers, and what counts as news.
# Run: python3 tests/prices_test.py
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import prices as w

G = {"slug": "a", "title": "Game A", "platforms": ["Windows PC", "PlayStation 5"]}
def found(price, store="steam", base=5000, release=None):
    return {"steam": {}, "ps": {}, "nintendo": {}, store: {"a": (w.offer(1, "Game A", "u", price, base), release)}}


class Titles(unittest.TestCase):
    def test_same(self):
        for a, b in [("Baldur's Gate III", "Baldur's Gate 3"), ("Star Wars Jedi: Survivor", "STAR WARS Jedi: Survivor™"), ("Mass Effect", "Mass Effect (2007)"),
                     ("Penny's Big Breakaway", "Penny’s Big Breakaway"), ("Pokémon Legends: Z-A", "Pokemon Legends: Z-A"), ("Mario & Luigi: Brothership", "Mario and Luigi: Brothership"),
                     ("Hades II", "Hades II – Nintendo Switch 2 Edition"), ("Dredge", "DREDGE PS4 & PS5")]:
            self.assertTrue(w.same_title(a, b), (a, b))

    def test_different(self):
        for a, b in [("Doom", "DOOM Eternal"), ("Grand Theft Auto", "Grand Theft Auto V"), ("Dredge", "DREDGE - The Iron Rig"), ("Final Fantasy XVI", "Final Fantasy XV"), ("", "")]:
            self.assertFalse(w.same_title(a, b), (a, b))

    def test_wants(self):
        self.assertEqual(w.wants(G, "steam"), "Game A")
        self.assertIsNone(w.wants(G, "nintendo"))
        self.assertIsNone(w.wants({**G, "steam": False}, "steam"))
        self.assertEqual(w.wants({**G, "platforms": ["Wii"], "find": {"nintendo": "Game A HD"}}, "nintendo"), "Game A HD")
        self.assertEqual(w.wants({**G, "platforms": ["Wii"], "steam": 5}, "steam"), "Game A")
        self.assertIsNone(w.wants(G, "ps"))                                       # needs its store page
        self.assertEqual(w.wants({**G, "ps": 1}, "ps"), "Game A")
        self.assertIsNone(w.wants({**G, "ps": 1, "status": "cancelled"}, "ps"))


class Stores(unittest.TestCase):
    def test_euros(self):
        self.assertEqual([w.euros(x) for x in ("€69.99", "€1,069.99", "Free", "Included", "", None)], [6999, 106999, 0, None, None, None])

    def test_ps(self):
        ids = {n: f"EP0000-PPSA0000{n}_00-GAMEA00000000000" for n in range(1, 7)}
        cache = {}
        def sell(n, name, base, now, cls="FULL_GAME", action="ADD_TO_CART", brand="NONE", **more):
            cache[f"Product:{ids[n]}"] = {"name": name, "storeDisplayClassification": cls}
            cache[f"GameCTA:{action}:ADD_TO_CART:{ids[n]}-E001:OUTRIGHT"] = {"price": {"basePrice": base, "discountedPrice": now, "serviceBranding": [brand], **more}}
        sell(1, "GAME A™ PS4 & PS5", "€69.99", "€34.99", endTime="1799452740000")
        sell(2, "Game A Gold Edition", "€99.99", "€19.99", cls="PREMIUM_EDITION")
        sell(3, "Game A Soundtrack", "€9.99", "€9.99", cls="ADD_ON_PACK")
        sell(4, "Something Else", "€4.99", "€4.99")
        cache[f"GameCTA:UPSELL_PS_PLUS_GAME_CATALOG:ADD_TO_CART:{ids[1]}-E001:"] = {"price": {"basePrice": "€69.99", "discountedPrice": "Included", "serviceBranding": ["PS_PLUS"], "isTiedToSubscription": True}}
        cache["Concept:1"] = {"releaseDate": {"type": "DAY_MONTH_YEAR", "value": "2020-01-01T00:00:00Z"}}
        page = "".join(f'<script type="application/json">{json.dumps({"cache": {k: v}})}</script>' for k, v in cache.items())
        data = w.ps_data(page)
        gold, plain = w.ps_offers(data, "Game A")           # the cheapest edition first, and only editions of the game
        self.assertEqual((gold["price"], gold["edition"], plain["price"], plain["cut"]), (1999, True, 3499, 50))
        self.assertEqual((plain["until"], plain["included"], plain.get("edition")), ("2027-01-08", True, None))
        self.assertEqual([o["id"] for o in w.ps_offers(data, "Game A", ids[1])], [ids[1]])
        self.assertEqual(w.ps_date(data), {"out": True})
        cache.clear(); sell(5, "Game A", "€69.99", "€69.99", action="PREORDER")
        self.assertEqual(w.ps_offers(cache, "Game A")[0]["price"], 6999)
        self.assertEqual(w.ps_data("<html></html>"), {})

    def test_nintendo(self):
        v = [{"id": "70010000000001", "name": "Game A", "url": "u", "date": "2020-01-01"}, {"id": "70010000000002", "name": "Game A – Nintendo Switch 2 Edition", "url": "u", "date": "2026-01-01"}]
        prices = {"70010000000001": {"regular_price": {"raw_value": "29.99"}, "discount_price": {"raw_value": "17.99", "end_datetime": "2027-01-10T22:59:59Z"}},
                  "70010000000002": {"regular_price": {"raw_value": "0"}}}
        o, rel = w.nintendo_offers(v, prices)
        self.assertEqual((o["price"], o["cut"], o["until"], rel), (1799, 40, "2027-01-10", {"out": True}))
        self.assertEqual(w.nintendo_offers([{**v[0], "date": "2088-12-31"}], {}), (None, {"date": "2088", "out": False}))

    def test_days(self):
        self.assertEqual(w.irish_day("2027-04-01T23:00:00Z"), "2027-04-02")       # midnight in Ireland, in summer time
        self.assertEqual(w.irish_day("2027-02-18T00:00:00Z"), "2027-02-18")

    def test_steam_date(self):
        self.assertEqual(w.steam_date({"coming_soon": True, "date": "4 Mar, 2027"}), {"date": "2027-03-04", "out": False})
        self.assertEqual(w.steam_date({"coming_soon": True, "date": "To be announced"}), {"text": "To be announced", "out": False})


class Changes(unittest.TestCase):
    wl = {"games": [{**G, "ps": 1}]}

    def test_first_day_is_not_news(self):
        d = w.merge(self.wl, None, found(2500), "2026-12-24")
        self.assertEqual(d["events"], [])
        self.assertEqual(d["games"]["a"]["history"], [["2026-12-24", "steam", 2500]])

    def test_drop_low_and_rise(self):
        d = w.merge(self.wl, None, found(5000), "2026-12-24")
        d = w.merge(self.wl, d, found(5000), "2026-12-25")
        self.assertEqual(len(d["games"]["a"]["history"]), 1)          # only changes are kept
        d = w.merge(self.wl, d, found(2500), "2026-12-26")
        self.assertEqual(d["events"], [{"day": "2026-12-26", "slug": "a", "type": "drop", "store": "steam", "from": 5000, "to": 2500}])
        d = w.merge(self.wl, d, found(5000), "2026-12-27")
        self.assertEqual(len(d["events"]), 1)
        self.assertEqual(d["games"]["a"]["low"], {"price": 2500, "store": "steam", "day": "2026-12-26"})
        self.assertEqual(w.merge(self.wl, d, found(5000), "2027-02-20")["events"], [])   # old news goes

    def test_store_down_keeps_prices(self):
        d = w.merge(self.wl, None, found(2500, "ps"), "2026-12-24")
        d = w.merge(self.wl, d, {"steam": {}, "ps": None, "nintendo": {}}, "2026-12-25")
        self.assertEqual(d["games"]["a"]["stores"]["ps"]["price"], 2500)
        self.assertEqual(d["games"]["a"]["stores"]["ps"]["at"], "2026-12-24")
        self.assertEqual(d["stores"]["ps"], {"ok": False, "at": "2026-12-24"})
        d = w.merge(self.wl, d, found(2500, "ps"), "2026-12-26")      # back again at the same price: no news
        self.assertEqual(d["events"], [])

    def test_release(self):
        wl = {"games": [{**G, "release": {"date": "2028", "text": "Aiming for 2028"}}]}
        none = {"steam": {}, "ps": {}, "nintendo": {}}
        d = w.merge(wl, None, none, "2026-12-24")
        self.assertEqual(d["games"]["a"]["release"]["date"], "2028")
        dated = found(None, release={"date": "2028-03-04", "out": False})
        d = w.merge(wl, d, dated, "2026-12-25")
        self.assertEqual(d["events"][-1], {"day": "2026-12-25", "slug": "a", "type": "date", "from": "2028", "to": "2028-03-04"})
        d = w.merge(self.wl, d, found(6000, release={"date": "2028-03-04", "out": False}), "2028-03-01")
        self.assertIn("release", d["games"]["a"])                 # a pre-order price doesn't make it out
        d = w.merge(self.wl, d, found(6000, release={"out": True}), "2028-03-04")
        self.assertEqual(d["events"], [{"day": "2028-03-04", "slug": "a", "type": "out"}])
        self.assertNotIn("release", d["games"]["a"])

    def test_release_dates_from_several_stores(self):
        rel = lambda day: {"a": (None, {"date": day, "out": False})}
        d = w.merge(self.wl, None, {"steam": rel("2028-02-12"), "ps": rel("2028-02-12"), "nintendo": rel("2028-02-10")}, "2026-12-24")
        self.assertEqual(d["games"]["a"]["release"]["date"], "2028-02-12")
        d = w.merge(self.wl, None, {**found(5000, release={"out": True}), "nintendo": rel("2027-03-18")}, "2026-12-24")
        self.assertNotIn("release", d["games"]["a"])              # out already elsewhere

    def test_ps_turns_us_away_part_way(self):
        page = '<script type="application/json">' + json.dumps({"cache": {"Concept:1": {"releaseDate": {"type": "YEAR", "value": "2088-12-31T00:00:00Z"}}}}) + "</script>"
        asked = []
        def fetch(url):
            asked.append(url)
            if url.endswith("/2"):
                raise w.StoreDown("HTTP 403")
            return page
        real, pause, w.fetch, w.PS_PAUSE = w.fetch, w.PS_PAUSE, fetch, 0
        try:
            got = w.ps([({"slug": s, "ps": n}, "Game") for s, n in (("a", 1), ("b", 1), ("c", 2), ("d", 3))], {})
        finally:
            w.fetch, w.PS_PAUSE = real, pause
        self.assertEqual(got["b"], (None, {"date": "2088", "out": False}))
        self.assertEqual((got["c"], got["d"], len(asked)), (None, None, 2))       # one page for both games, then no more knocking

    def test_one_page_not_read(self):
        d = w.merge(self.wl, None, found(2500, "ps"), "2026-12-24")
        d = w.merge(self.wl, d, {"steam": {}, "ps": {"a": None}, "nintendo": {}}, "2026-12-25")
        self.assertEqual(d["games"]["a"]["stores"]["ps"]["at"], "2026-12-24")

    def test_a_new_store_is_not_a_drop(self):
        d = w.merge(self.wl, None, found(2500), "2026-12-24")
        cheaper = {**found(2500), "fanatical": {"a": (w.offer("x", "Game A", "u", 2000, 5000), None)}}
        d = w.merge(self.wl, d, cheaper, "2026-12-25")
        self.assertEqual((w.best(d["games"]["a"]["stores"]), d["events"]), ((2000, "fanatical"), []))
        cheaper["fanatical"] = {"a": (w.offer("x", "Game A", "u", 1500, 5000), None)}
        d = w.merge(self.wl, d, cheaper, "2026-12-26")
        self.assertEqual([(e["store"], e["from"], e["to"]) for e in d["events"]], [("fanatical", 2000, 1500)])

    def test_same_price_goes_to_steam(self):
        self.assertEqual(w.best({"fanatical": {"price": 5}, "steam": {"price": 5}}), (5, "steam"))


class Fanatical(unittest.TestCase):
    def deal(self, amount, shop=6, currency="EUR", drm=61, **more):
        money = lambda n: {"amount": n / 100, "amountInt": n, "currency": currency}
        return {"shop": {"id": shop}, "price": money(amount), "regular": money(4000), "drm": [{"id": drm}] if drm else [], "url": "https://itad.link/1/", "expiry": None, **more}

    def test_offer(self):
        o = w.fanatical_offer(self.deal(1000, expiry="2027-01-04T23:30:00+01:00"))
        self.assertEqual((o["price"], o["base"], o["until"], o["url"]), (1000, 4000, "2027-01-04", "https://itad.link/1/"))
        self.assertIsNotNone(w.fanatical_offer(self.deal(1000, drm=None)))
        for no in (self.deal(1000, shop=35), self.deal(1000, currency="USD"), self.deal(1000, drm=99)):
            self.assertIsNone(w.fanatical_offer(no))

    def test_by_steam_number(self):
        asked = []
        def fetch_json(url, body=None, headers=None):
            asked.append((url, body))
            if "/lookup/" in url:
                return {"app/5": "id-5", "app/7": None}
            return [{"id": "id-5", "deals": [self.deal(1200), self.deal(1000)]}]
        real, w.fetch_json, os.environ["ITAD_KEY"] = w.fetch_json, fetch_json, "test"
        try:
            got = w.fanatical([({"slug": "a", "steam": 5}, "A"), ({"slug": "b"}, "B"), ({"slug": "c"}, "C")], {"b": 7})
        finally:
            w.fetch_json = real
            del os.environ["ITAD_KEY"]
        self.assertEqual(list(got), ["a"])
        self.assertEqual((got["a"][0]["price"], got["a"][0]["cut"]), (1000, 75))
        self.assertEqual([b for _, b in asked], [["app/5", "app/7"], ["id-5"]])

    def test_wants_the_steam_version(self):
        self.assertEqual(w.wants(G, "fanatical"), "Game A")
        self.assertIsNone(w.wants({**G, "steam": False}, "fanatical"))


if __name__ == "__main__":
    unittest.main()

# The release calendar (scripts/upcoming.py): reading IGDB's dates, what's left out, and what's notable; and the tracked
# games' prices (scripts/prices.py).
# Run: python3 tests/upcoming_test.py
import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts"))
import prices
import upcoming as u

TODAY = "2026-12-26"
def stamp(day):
    return int(dt.datetime.fromisoformat(day + "T00:00:00+00:00").timestamp())
def date(day, platform=6, region="worldwide", human=None):
    d = dt.date.fromisoformat(day)
    return {"date": stamp(day), "human": human or d.strftime("%b %d, %Y"), "platform": platform, "release_region": {"id": 8, "region": region}}
def game(id, hypes=5, **more):
    return {"id": id, "name": f"Game {id}", "slug": f"game-{id}", "hypes": hypes, **more}
def rows(g, *dates):
    return [{**d, "game": g} for d in dates]


class Dates(unittest.TestCase):
    def test_days(self):
        self.assertEqual(u.days([date("2027-01-27", 167, "north_america"), date("2027-01-28", 167, "europe"), date("2027-02-10", 48), date("2027-03-04", 508, "japan"), date("2027-01-01", 169)]),
                         {"ps": "2027-01-28", "switch": "2027-03-04"})
        self.assertEqual(u.days([{"date": stamp("2027-01-28"), "human": "Jan 28, 2027", "platform": 6}]), {"pc": "2027-01-28"})

    def test_loose(self):
        q, y = date("2027-09-30", human="Q3 2027"), date("2027-12-31", human="2027")
        self.assertEqual((u.days([q, y]), u.loose([y, q]), u.loose([date("2027-01-01")])), ({}, "Q3 2027", ""))

    def test_about(self):
        self.assertEqual(u.about("A short one.  Then more."), "A short one.")
        self.assertEqual(u.about(None), "")
        long = u.about("word " * 60)
        self.assertTrue(len(long) <= 110 and long.endswith("word…"))


class Build(unittest.TestCase):
    def build(self, found, wanted=(), games=()):
        return {g["id"]: g for g in u.build(found, set(wanted), list(games), TODAY)}

    def test_left_out(self):
        got = self.build(rows(game(1), date("2027-01-28")) + rows(game(2, game_type={"type": "DLC"}), date("2027-01-28")) + rows(game(3, version_parent=1), date("2027-01-28"))
                         + rows(game(4, game_type={"type": "Standalone Expansion"}), date("2027-01-28")) + rows(game(5, game_type={"type": "Expansion"}), date("2027-01-28")))
        self.assertEqual(sorted(got), [1, 4])
        self.assertEqual((got[1]["on"], got[1]["url"], got[1]["notable"]), ({"pc": "2027-01-28"}, "https://backloggd.com/games/game-1/", True))

    def test_port(self):
        got = self.build(rows(game(1, first_release_date=stamp("2025-05-19")), date("2027-01-26", 167)))
        self.assertEqual((got[1]["port"], got[1]["on"]), (True, {"ps": "2027-01-26"}))

    def test_notable_and_his(self):
        found = [r for i in range(1, 101) for r in rows(game(i, hypes=200 - i), date("2027-01-28"))] + rows(game(200, hypes=1), date("2027-02-01"))
        got = self.build(found, {99})
        self.assertEqual(sorted(i for i, g in got.items() if g.get("notable")), [*range(1, u.NOTABLE + 1), 200])
        self.assertEqual(sorted(got), [*range(1, u.EVERYTHING + 1), 99, 200])

    def test_his_games(self):
        his = [game(1, hypes=0, release_dates=[date("2027-04-02")]), game(2, first_release_date=stamp("2012-01-01"), release_dates=[date("2012-01-01")]),
               game(3, first_release_date=stamp("2026-11-28"), release_dates=[date("2026-11-28")]), game(4), game(5, release_dates=[date("2027-12-31", human="2027")])]
        got = self.build([], {1, 2, 3, 4, 5}, his)
        self.assertEqual({i: g.get("on") or g["text"] for i, g in got.items()}, {1: {"pc": "2027-04-02"}, 3: {"pc": "2026-11-28"}, 4: "No date yet", 5: "2027"})

    def test_ask(self):
        asked = []
        def ask(endpoint, query):
            asked.append((endpoint, query))
            return rows(game(1), date("2027-01-28")) if endpoint == "release_dates" else []
        self.assertEqual(len(u.collect(ask, {7, 3}, TODAY)), 1)
        self.assertEqual([e for e, _ in asked], ["release_dates", "games"])
        self.assertIn(f"date >= {stamp('2026-12-01')} & date < {stamp('2027-12-01')}", asked[0][1])
        self.assertIn("where id = (3,7);", asked[1][1])

    def test_wanted(self):
        self.assertEqual(u.wanted_ids({"games": [{"id": 1}, {"id": 2, "status": "cancelled"}, {"slug": "x"}]}, {"3": {"s": "track"}, "4": {"s": "pass"}, "5": {"s": "later"}, "hours": {"h": 7}}), {1, 3, 5})


class Tracked(unittest.TestCase):
    def test_prices(self):
        wanted = {"games": [{"id": 1, "slug": "a"}]}
        releases = {"games": [{"id": i, "slug": f"g{i}", "title": str(i), "on": {"pc": "2027-01-28", "ps": "2027-02-01"}} for i in (1, 2, 3)] + [{"id": 4, "slug": "g4", "title": "4", "text": "Q3 2027"}]}
        mine = {str(i): {"s": s} for i, s in ((1, "track"), (2, "later"), (3, "pass"), (4, "track"), (9, "later"), (10, ""))}
        old = {"extra": [{"id": i, "slug": f"g{i}", "title": str(i), "platforms": ["Windows PC"], "release": {"date": "2020-01-01"}} for i in (9, 10)]}
        got = {g["id"]: g for g in prices.tracked(wanted, old, releases, mine)}
        self.assertEqual(sorted(got), [2, 4, 9])
        self.assertEqual((got[4]["release"], got[9].get("release")), ({"text": "Q3 2027"}, None))
        self.assertEqual(got[2]["platforms"], ["Windows PC", "PlayStation 5"])
        self.assertEqual(prices.tracked(wanted, None, None, None), [])


if __name__ == "__main__":
    unittest.main()

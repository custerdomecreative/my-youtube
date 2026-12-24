"""scripts/collecting.py: CeX's answers, which games need a digital price, and what's kept when a shop is down."""
import os, sys
os.environ["CEX_CHECK"] = "on"
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import collecting as c
import prices

assert c.cex_id("https://ie.webuy.com/product-detail?id=0711719866039&categoryName=X") == "0711719866039"
assert c.cex_id("https://ie.webuy.com/product-detail?id=SSNESG332B") == "SSNESG332B"
assert c.cex_id("https://www.fangamer.eu/products/tunic?id=1") is None

box = lambda **k: {"response": {"ack": "Success", "data": {"boxDetails": [{"boxName": "Bloodborne", "sellPrice": 28, "outOfStock": 0, **k}]}}}
assert c.cex_offer(box()) == {"name": "Bloodborne", "price": 2800, "stock": True}
assert c.cex_offer(box(outOfStock=1))["stock"] is False
assert c.cex_offer(None) is None and c.cex_offer({"response": {"data": ""}}) is None

games = {
    "a": {"id": "a", "title": "Tunic", "platforms": ["Switch"], "ps": 1, "links": ["https://ie.webuy.com/product-detail?id=1"]},
    "b": {"id": "b", "title": "Bloodborne", "platforms": ["PS4"], "slug": "bloodborne"},
    "c": {"id": "c", "title": "Super Metroid", "platforms": ["SNES"]},
    "d": {"id": "d", "title": "BioShock", "platforms": ["PS3"], "slug": False, "find": {"nintendo": "BioShock Remastered"}},
    "e": {"id": "e", "title": "Gone", "platforms": ["PS4"], "deleted": True},
    "f": {"id": "f", "title": "Bought", "platforms": ["PS4"], "got": {"day": "2026-12-24"}},
}
want = c.wanted(games)
assert [g["id"] for g in want] == ["a", "b", "c", "d"]
need = c.digital_list(want, [{"slug": "bloodborne", "title": "Bloodborne"}, {"slug": "bioshock--4", "title": "BioShock"}])
assert [(g["slug"], g.get("ps")) for g in need] == [("a", 1), ("d", None)]      # a pin comes along; the new BioShock isn't this one

offer = lambda price: ({"id": 1, "name": "Tunic", "url": "u", "price": price, "base": price, "cut": 0}, None)
one = c.merge(want, None, {"cex": {"a": {"name": "Tunic", "price": 3000, "stock": True}}}, {"steam": {"a": offer(1000)}}, "2026-12-24")
assert one["games"]["a"]["history"] == [["2026-12-24", "cex", 3000]] and one["games"]["a"]["digital"]["steam"]["price"] == 1000
two = c.merge(want, one, {"cex": None}, {"steam": None}, "2026-12-25")
assert two["games"]["a"]["shops"]["cex"]["at"] == "2026-12-24" and two["games"]["a"]["digital"]["steam"]["at"] == "2026-12-24"
assert two["shops"]["cex"] == {"ok": False, "at": "2026-12-24"}
three = c.merge(want, two, {"cex": {"a": {"name": "Tunic", "price": 2500, "stock": False}}}, {}, "2026-12-26")
assert three["games"]["a"]["history"][-1] == ["2026-12-26", "cex", 2500]

# Gameshop Enter: only this game, on this platform, at the price without a code; it suggests others when it has none.
copy = lambda name, platform, price, **k: {"name": name, "platform": platform, "price": price, "salePrice": price - 2, "url": "u", "inStock": True, "delivery": {"shipping": 8.75}, "completeness": "In box", **k}
answer = {"ok": True, "results": [copy("Elden Ring", "PlayStation 5", 33.95), copy("Elden Ring", "PlayStation 5", 31.95), copy("Elden Ring", "PlayStation 4", 20), copy("Elden Ring Nightreign", "PlayStation 5", 10), copy("Elden Ring", "PlayStation 5", 5, inStock=False)]}
assert c.enter_offer(answer, "Elden Ring", ["PlayStation 5"]) == {"name": "Elden Ring", "price": 3195, "stock": True, "url": "u", "delivery": 875, "detail": "In box"}
assert c.enter_offer(answer, "Bloodborne", ["PlayStation 4"]) is None
try:
    c.enter_offer({"ok": False}, "x", ["y"]); raise SystemExit("a catalogue that's down isn't an empty one")
except prices.StoreDown:
    pass

# --new: only a game not looked up yet, or one whose title or platform has changed; the others are left as they were.
assert [g["id"] for g in c.unread(want, one)] == []
moved = [{**want[0], "platforms": ["PS5"]}, *want[1:], {"id": "g", "title": "New", "platforms": ["PS4"]}]
assert [g["id"] for g in c.unread(moved, one)] == ["a", "g"]
part = c.merge(moved, one, {"enter": {"g": {"name": "New", "price": 100, "stock": True}}}, {}, "2026-12-25", {"a", "g"})
assert part["games"]["g"]["shops"]["enter"]["price"] == 100 and part["games"]["a"]["history"] == [] and part["games"]["b"] == one["games"]["b"]
assert part["checked"] == "2026-12-24"

# A refusal stops at once, and is reported as the shop being down.
calls = []
def refuse(url):
    calls.append(url)
    raise prices.StoreDown("HTTP 403")
real, prices.fetch_json = prices.fetch_json, refuse
shops, _ = c.check([games["a"], {**games["a"], "id": "a2"}], None, [{"slug": "tunic", "title": "Tunic"}])
prices.fetch_json = real
assert shops == {"enter": None, "cex": None} and len(calls) == 2
print("collecting: ok")

"""Builds site/onthisday/MM.json: for each day of the month, video games first released on that day, from Wikidata.

Run by hand (or by the "On this day data" workflow) now and then: release dates of old games hardly change.
A game counts on a day only if it's the day it first came out anywhere, so a later release elsewhere, a port or
a re-release years later (Super Mario Galaxy on the Wii U eShop in 2015) doesn't. A game whose first
release is known only to the year or month is left out. Dates must be given to the day. Best known first, by how
many Wikipedias have an article on the game. Today picks one from games at least 10 years old.

  site/onthisday/12.json   { "24": [ { "title", "year", "wiki", "place", "links" } ], ... }
"""
import collections, json, os, sys, time, urllib.parse, urllib.request

ENDPOINT = "https://query.wikidata.org/sparql"
UA = "TheMarginOnThisDay/1.0 (https://github.com/custerdomecreative/my-youtube)"
PER_DAY = 12
OUT = os.path.join(os.path.dirname(__file__), "..", "site", "onthisday")


def sparql(query, tries=4):
    url = ENDPOINT + "?" + urllib.parse.urlencode({"query": query, "format": "json"})
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/sparql-results+json"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read().decode("utf-8"), strict=False)["results"]["bindings"]
        except Exception as e:  # timeouts and 429s: wait and try again
            print(f"  query failed ({e}), retry {i + 1}", file=sys.stderr)
            time.sleep(10 * (i + 1))
    raise SystemExit("Wikidata didn't answer")


def games(lo, hi):
    """Games with an English Wikipedia article and between lo and hi (exclusive) Wikipedias in all."""
    return sparql(f"""SELECT ?item ?links ?article ?title WHERE {{
  ?item wdt:P31 wd:Q7889; wikibase:sitelinks ?links. FILTER(?links >= {lo} && ?links < {hi})
  ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>.
  OPTIONAL {{ ?item rdfs:label ?title. FILTER(LANG(?title) = "en") }}
}}""")


def dates(lo, hi):
    return sparql(f"""SELECT ?item ?date ?prec ?placeName WHERE {{
  ?item wdt:P31 wd:Q7889; wikibase:sitelinks ?links. FILTER(?links >= {lo} && ?links < {hi})
  ?item p:P577 ?st. ?st psv:P577 [ wikibase:timeValue ?date; wikibase:timePrecision ?prec ].
  OPTIONAL {{ ?st pq:P291 ?place. ?place rdfs:label ?placeName. FILTER(LANG(?placeName) = "en") }}
}}""")


def main():
    info, when = {}, collections.defaultdict(list)
    for lo, hi in [(6, 9), (9, 14), (14, 25), (25, 1000)]:
        for b in games(lo, hi):
            qid = b["item"]["value"].rsplit("/", 1)[-1]
            wiki = urllib.parse.unquote(b["article"]["value"].split("/wiki/", 1)[-1])
            title = b.get("title", {}).get("value") or wiki.replace("_", " ")
            info[qid] = {"title": title, "wiki": wiki, "links": int(b["links"]["value"])}
        for b in dates(lo, hi):
            qid = b["item"]["value"].rsplit("/", 1)[-1]
            v = b["date"]["value"].lstrip("+")
            if v.startswith("-"):
                continue
            when[qid].append((v[:10], int(b["prec"]["value"]), b.get("placeName", {}).get("value", "")))
        print(f"sitelinks {lo}-{hi}: {len(info)} games, {len(when)} with dates", file=sys.stderr)
        time.sleep(3)

    days = collections.defaultdict(dict)   # "MM-DD" -> qid -> entry
    for qid, ds in when.items():
        if qid not in info:
            continue
        exact = [d[:10] for d, prec, _ in ds if prec >= 11]
        if not exact:
            continue
        first_day, first_year = min(exact), min(int(d[:4]) for d, _, _ in ds)
        if int(first_day[:4]) != first_year:   # known earlier only to the year (or month): its real day isn't known
            continue
        for d, prec, place in ds:
            if prec < 11 or d[:10] != first_day:
                continue
            key = d[5:10]
            e = days[key].get(qid)
            if e is None:
                e = days[key][qid] = {**info[qid], "year": first_year, "places": []}
            if place and place not in e["places"]:
                e["places"].append(place)

    os.makedirs(OUT, exist_ok=True)
    for m in range(1, 13):
        month = {}
        for key, byq in sorted(days.items()):
            if int(key[:2]) != m:
                continue
            top = sorted(byq.values(), key=lambda e: (-e["links"], e["year"]))[:PER_DAY]
            month[str(int(key[3:]))] = [{"title": e["title"], "year": e["year"], "wiki": e["wiki"],
                                         "place": ", ".join(e["places"][:2]) if len(e["places"]) <= 2 else "",
                                         "links": e["links"]} for e in top]
        with open(os.path.join(OUT, f"{m:02d}.json"), "w", encoding="utf-8") as f:
            json.dump(month, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{sum(len(v) for v in days.values())} game-days written", file=sys.stderr)


if __name__ == "__main__":
    main()

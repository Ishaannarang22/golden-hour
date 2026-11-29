"""Build extension/js/photos.js from a curated list of Wikimedia Commons files.

Run:  python3 -I tools/build_photos.py
Fetches size, author, license and 3840px / 960px thumbnail URLs for each file.
"""
import json, re, sys, time, html, urllib.request, urllib.parse, pathlib

UA = {"User-Agent": "GoldenHourDashboard/0.1 (personal new-tab dashboard)"}
API = "https://commons.wikimedia.org/w/api.php?"

# (file title, display location, category)
CURATED = [
    # Yosemite and national parks
    ("Tunnel View, Yosemite Valley, Yosemite NP - Diliff.jpg", "Tunnel View, Yosemite National Park", "parks"),
    ("Yosemite Falls from trail, Yosemite NP, CA, US - Diliff.jpg", "Yosemite Falls, Yosemite National Park", "waterfalls"),
    ("Half Dome from Glacier Point, Yosemite NP - Diliff.jpg", "Half Dome from Glacier Point, Yosemite", "parks"),
    ("Glacier Point at Sunset, Yosemite NP, CA, US - Diliff.jpg", "Glacier Point at sunset, Yosemite", "parks"),
    ("Valley View Yosemite August 2013 002.jpg", "Valley View, Yosemite National Park", "parks"),
    ("Yosemite National Park (CA, USA), Yosemite Valley, Tenaya Canyon -- 2022 -- 2800-4.jpg", "Tenaya Canyon, Yosemite", "parks"),
    ("Cliff Lake, Lassen Volcanic National Park-8179.jpg", "Cliff Lake, Lassen Volcanic National Park", "parks"),
    ("Anza-Borrego Desert State Park landscape - 2022-12.jpg", "Anza-Borrego Desert State Park", "desert"),
    # Waterfalls and greenery
    ("McWay Falls Big Sur May 2011 001.jpg", "McWay Falls, Big Sur", "waterfalls"),
    ("Waterfall in Russian Gulch State Park.jpg", "Russian Gulch State Park, Mendocino", "waterfalls"),
    ("Cataract Creek, Mount Tamalpais State Park (February 2019)-3444.jpg", "Cataract Creek, Mount Tamalpais", "greenery"),
    ("Bothe-Napa Valley State Park (01811).jpg", "Bothe-Napa Valley State Park", "greenery"),
    ("Bidwell Park on a foggy winter morning (2025)-L1000379.jpg", "Bidwell Park, Chico", "greenery"),
    ("Lang Ranch Oakbrook North Ranch Thousand Oaks May 2019 panorama 5.jpg", "Lang Ranch, Thousand Oaks", "greenery"),
    # Golden Gate and San Francisco
    ("Golden Gate Bridge as seen from Marshall’s Beach, March 2018.jpg", "Golden Gate Bridge from Marshall's Beach", "goldengate"),
    ("Golden Gate Bridge as seen from Battery East.jpg", "Golden Gate Bridge from Battery East", "goldengate"),
    ("GoldenGateBridge BakerBeach MC.jpg", "Golden Gate Bridge from Baker Beach", "goldengate"),
    ("The Bridge (August 2013).jpg", "Golden Gate Bridge, San Francisco", "goldengate"),
    ("Golden Gate Bridge as seen from Marshall’s Beach, October 2017.jpg", "Golden Gate Bridge at dusk", "goldengate"),
    ("View of San Francisco from Ina Coolbrith Park-01445.jpg", "Russian Hill, San Francisco", "sf"),
    ("View of the Ferry Building from Pier 1, San Francisco dllu.jpg", "Ferry Building, San Francisco", "sf"),
    ("San Francisco skyline of April 2017 seen from Treasure Island.jpg", "San Francisco from Treasure Island", "sf"),
    ("Ship in the SF Bay fog (40406).jpg", "Fog on San Francisco Bay", "sf"),
    ("Fort Point, September 2019-8795.jpg", "Fort Point, San Francisco", "sf"),
    ("Marin Headlands with Rodeo Beach.jpg", "Rodeo Beach, Marin Headlands", "coast"),
    ("Fort Baker and Angel Island.jpg", "Fort Baker and Angel Island", "sf"),
    # Sonoma and Napa
    ("Vineyards in Napa Valley 7.jpg", "Vineyards, Napa Valley", "wine"),
    ("Grapes, Dry Creek Valley-7705.jpg", "Dry Creek Valley, Sonoma County", "wine"),
    ("Schramsberg Vineyards, July 2019-7563+7565.jpg", "Schramsberg Vineyards, Calistoga", "wine"),
    ("Arched Rock as seen from Goat Rock Beach.jpg", "Arched Rock, Sonoma Coast", "coast"),
    ("Fog rolling over Arched Rock.jpg", "Fog over Arched Rock, Sonoma Coast", "coast"),
    ("Rocks and surf on Goat Rock Beach.jpg", "Goat Rock Beach, Sonoma Coast", "coast"),
    # Big Sur and the coast
    ("Bixby Creek Bridge, California, USA - May 2013.jpg", "Bixby Creek Bridge, Big Sur", "coast"),
    ("McWay cove 1.jpg", "McWay Cove, Big Sur", "coast"),
    ("Point Lobos 3.jpg", "Point Lobos State Natural Reserve", "coast"),
    ("Dead Cypress at 17-Mile Drive 2013.jpg", "17-Mile Drive, Pebble Beach", "coast"),
    ("Point Reyes Lighthouse in December 2019.jpg", "Point Reyes Lighthouse", "coast"),
    ("Coastline as seen from Chimney Rock, Point Reyes National Seashore.jpg", "Chimney Rock, Point Reyes National Seashore", "coast"),
    ("Pigeon Point Lighthouse (2016).jpg", "Pigeon Point Lighthouse, Pescadero", "coast"),
    ("Point Cabrillo Lighthouse, on an early morning in February.jpg", "Point Cabrillo Lighthouse, Mendocino", "coast"),
    ("Bowling Balls Beach 2.jpg", "Bowling Ball Beach, Mendocino", "coast"),
    ("Lost Coast.jpg", "The Lost Coast, Humboldt County", "coast"),
    ("Big wave breaking in Santa Cruz.jpg", "Santa Cruz", "coast"),
    ("Sunset at Coal Oil Point.jpg", "Coal Oil Point, Santa Barbara", "coast"),
    ("SantaBarbaraSunrise 4823.jpg", "Sunrise over Santa Barbara", "coast"),
    # Mountains and lakes
    ("Golden Hour at Emerald Bay.jpg", "Emerald Bay, Lake Tahoe", "lakes"),
    ("Lake Tahoe at morning - 7-2023.jpg", "Lake Tahoe", "lakes"),
    ("Mount Shasta as seen from Heart Lake in September 2020.jpg", "Mount Shasta from Heart Lake", "lakes"),
    ("North face of Mount Shasta at sunset-2175.jpg", "Mount Shasta at sunset", "lakes"),
    ("Gull Lake Mammoth September 2016 panorama.jpg", "Gull Lake, June Lake Loop", "lakes"),
    ("Donner Lake as seen from Donner Pass.jpg", "Donner Lake from Donner Pass", "lakes"),
    # Southern California
    ("Hollywood Sign.jpg", "Hollywood Sign, Los Angeles", "socal"),
    ("Skyscraper Los Angeles Downtown 2013.jpg", "Downtown Los Angeles", "socal"),
    ("Parlos Verdes Light House Aug 2012.JPG", "Point Vicente Lighthouse, Palos Verdes", "socal"),
    ("Point Mugu September 2013 006.jpg", "Point Mugu, Malibu Coast", "socal"),
    ("San Diego Reflecting Pond.jpg", "Balboa Park, San Diego", "socal"),
]

EXTRA_SEARCHES = [  # optional extras, filtered to featured pictures
    ("La Jolla", "socal"), ("Coronado", "socal"), ("Torrey Pines", "socal"),
    ("Joshua Tree", "desert"), ("Death Valley", "desert"), ("redwood", "greenery"),
]


def get(params):
    params = dict(params, format="json")
    req = urllib.request.Request(API + urllib.parse.urlencode(params), headers=UA)
    for attempt in range(5):
        try:
            return json.load(urllib.request.urlopen(req, timeout=30))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 * (attempt + 1))
                continue
            raise
    raise SystemExit("Commons kept rate-limiting; try again in a minute.")


def clean(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return html.unescape(re.sub(r"\s+", " ", s)).strip()


def info(titles):
    out = {}
    for i in range(0, len(titles), 40):
        chunk = titles[i:i + 40]
        d = get(dict(action="query", titles="|".join("File:" + t for t in chunk),
                     prop="imageinfo", iiprop="url|size|extmetadata", iiurlwidth=3840))
        norm = {n["to"]: n["from"] for n in d["query"].get("normalized", [])}
        for p in d["query"]["pages"].values():
            if "imageinfo" not in p:
                print("missing:", p.get("title"), file=sys.stderr)
                continue
            title = norm.get(p["title"], p["title"])[5:]
            out[title] = p["imageinfo"][0]
        time.sleep(2)
    return out


def extras():
    found = []
    for q, cat in EXTRA_SEARCHES:
        d = get(dict(action="query", generator="search", gsrnamespace=6, gsrlimit=10,
                     gsrsearch=f"{q} incategory:Featured_pictures_on_Wikimedia_Commons",
                     prop="imageinfo", iiprop="size"))
        for p in d.get("query", {}).get("pages", {}).values():
            ii = p["imageinfo"][0]
            r = ii["width"] / ii["height"]
            if ii["width"] >= 3000 and 1.3 <= r <= 2.4:
                found.append((p["title"][5:], q, cat))
        time.sleep(4)
    return found


def main():
    root = pathlib.Path(__file__).resolve().parent.parent
    curated = list(CURATED)
    if "--extras" in sys.argv:
        have = {c[0] for c in curated}
        for t, q, cat in extras():
            if t not in have:
                print("extra candidate:", t, file=sys.stderr)
        return
    meta = info([c[0] for c in curated])
    photos = []
    for title, label, cat in curated:
        ii = meta.get(title)
        if not ii:
            continue
        em = ii.get("extmetadata", {})
        thumb = ii.get("thumburl") or ii["url"]
        if ii["width"] <= 3840:
            thumb = ii["url"]
        preview = re.sub(r"/\d+px-", "/960px-", ii.get("thumburl", "")) or ii["url"]
        photos.append({
            "id": re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60],
            "title": label,
            "category": cat,
            "src": thumb,
            "preview": preview,
            "author": clean(em.get("Artist", {}).get("value")) or "Unknown",
            "license": clean(em.get("LicenseShortName", {}).get("value")),
            "page": ii["descriptionurl"],
            "w": ii["width"], "h": ii["height"],
        })
    js = ("// Generated by tools/build_photos.py from Wikimedia Commons. Do not edit by hand.\n"
          "export const PHOTOS = " + json.dumps(photos, indent=1, ensure_ascii=False) + ";\n")
    (root / "extension/js/photos.js").write_text(js)
    print(f"wrote {len(photos)} photos")


if __name__ == "__main__":
    main()

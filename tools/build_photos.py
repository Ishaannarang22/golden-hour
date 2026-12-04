"""Build extension/js/photos.js from a curated list of Wikimedia Commons files.

Run:  python3 -I tools/build_photos.py
Fetches size, author, license and 3840px / 960px thumbnail URLs for each file.
"""
import json, re, sys, time, html, urllib.request, urllib.parse, pathlib

UA = {"User-Agent": "GoldenHourDashboard/0.1 (personal new-tab dashboard)"}
MIN_WIDTH, MIN_HEIGHT = 3840, 2100
API = "https://commons.wikimedia.org/w/api.php?"

# (file title, display location, category), one list per state.
# Beauty first: golden or blue hour light, atmosphere, clean composition, calm enough to sit behind
# a clock. Check each at 100% for softness, noise and dust, and confirm the place on its Commons page.
CALIFORNIA = [
    # Parks
    ("California, United States (Unsplash kOlsTvm9imU).jpg", "Half Dome at sunset, Yosemite", "parks"),
    ("Half Dome Sunset (Unsplash).jpg", "Half Dome above the clouds, Yosemite", "parks"),
    ("Yosemite National Park's Half Dome at sunset (Unsplash).jpg", "Half Dome in last light, Yosemite", "parks"),
    ("Pink Clouds Over Yosemite (54139949675).jpg", "Half Dome from Glacier Point, Yosemite", "parks"),
    ("Three Brothers in Yosemite National Park.jpg", "Three Brothers, Yosemite", "parks"),
    ("Yosemite Sunset (45992696501).jpg", "Yosemite Valley meadow at sunset", "parks"),
    ("Peaceful landscape in Yosemite (Unsplash).jpg", "Yosemite Valley", "parks"),
    ("Yosemite NP - Flickr - Frank Wittig.jpg", "Sunlit river, Yosemite National Park", "parks"),
    ("Sunset beyond the fog (Unsplash).jpg", "Fog over Mount Tamalpais", "parks"),
    ("Whitebark pine forest.jpg", "John Muir Wilderness, Sierra Nevada", "parks"),
    # Waterfalls
    ("Cataract Creek, Mount Tamalpais State Park (February 2019)-3444.jpg", "Cataract Creek, Mount Tamalpais", "waterfalls"),
    ("Waterfall in Russian Gulch State Park.jpg", "Russian Gulch State Park, Mendocino", "waterfalls"),
    # Forests and greenery
    ("Rise and Shine (15523740261).jpg", "Redwood National Park", "greenery"),
    ("Blue haze over wooded slopes (Unsplash).jpg", "Blue ridges near Willow Creek, Humboldt County", "greenery"),
    ("Orange forest edge (Unsplash).jpg", "Glowing mist, Big Sur", "greenery"),
    # Golden Gate
    ("Golden Gate Bridge during blue hour (16 x 10).jpg", "Golden Gate Bridge at blue hour", "goldengate"),
    ("Golden Gate Bridge as seen from Marshall’s Beach, October 2017.jpg", "Golden Gate Bridge from Marshall's Beach", "goldengate"),
    ("Golden Gate Bridge as seen from Marshall’s Beach, March 2018.jpg", "Golden Gate Bridge and Marshall's Beach surf", "goldengate"),
    ("Golden Gate Bridge, North view.jpg", "Golden Gate Bridge in the fog", "goldengate"),
    # San Francisco
    ("San Francisco Bay Bridge Western Span at dusk dllu.jpg", "Bay Bridge at dusk, San Francisco", "sf"),
    ("View of the Ferry Building from Pier 1, San Francisco dllu.jpg", "Ferry Building, San Francisco", "sf"),
    # Coast
    ("California Coastal NM (8758500605).jpg", "Sea stack at sunset, California Coastal National Monument", "coast"),
    ("King Range National Conservation Area (18967494196).jpg", "King Range National Conservation Area", "coast"),
    ("King Range National Conservation Area (27305551170).jpg", "Clouds over the King Range", "coast"),
    ("King Range National Conservation Area (27305618810).jpg", "Wildflowers, King Range coast", "coast"),
    ("King Range National Conservation Area (27509747431).jpg", "King Range coast at sunset", "coast"),
    ("Chimney Rock Trail Point Reyes December 2016 009.jpg", "Point Reyes headlands at sunset", "coast"),
    ("Chimney Rock Trail Point Reyes December 2016 HDR 2.jpg", "Chimney Rock, Point Reyes", "coast"),
    ("Big Sur, United States (Unsplash CgmssbFdY7A).jpg", "Surf at dusk, Big Sur", "coast"),
    ("Big Sur, United States (Unsplash dpRTXG n8qk).jpg", "Big Sur coast", "coast"),
    ("Big Sur, United States (Unsplash znekTMMoBrM).jpg", "Sea of fog, Big Sur", "coast"),
    ("Big Sur in Fog (Unsplash).jpg", "Big Sur in the fog", "coast"),
    ("Ocean rock (Unsplash).jpg", "Pfeiffer Beach, Big Sur", "coast"),
    ("Winding road near the seaside in Big Sur (Unsplash).jpg", "Blue dusk, Big Sur", "coast"),
    ("McWay Waterfall Trail, Big Sur, United States (Unsplash).jpg", "McWay Cove, Big Sur", "coast"),
    ("BigSur2010-41 edited-1 copy.jpg", "Sunset above the fog, Big Sur", "coast"),
    ("Pigeon Point Lighthouse (2016).jpg", "Pigeon Point Lighthouse, Pescadero", "coast"),
    # Mountains and lakes
    ("Lake island in the autumn (Unsplash).jpg", "Emerald Bay, Lake Tahoe", "lakes"),
    ("Lake Tahoe at morning - 7-2023.jpg", "Speedboat Beach, Lake Tahoe", "lakes"),
    ("Lakeside Beach, Lake Tahoe 03.jpg", "Lakeside Beach, Lake Tahoe", "lakes"),
    ("Fallen Leaf Lake, United States (Unsplash).jpg", "Fallen Leaf Lake at dusk", "lakes"),
    ("Northstar-At-Tahoe, Truckee, United States (Unsplash).jpg", "Snowy pines near Truckee", "lakes"),
    ("Mono Lake Old Marina August 2013 012.jpg", "Old Marina, Mono Lake", "lakes"),
    ("Mono Lake South Tufa August 2013 014.jpg", "South Tufa, Mono Lake", "lakes"),
    ("Mono Lake South Tufa September 2016 005.jpg", "South Tufa at dusk, Mono Lake", "lakes"),
    ("Silver Lake Mammoth September 2016 001.jpg", "Silver Lake, June Lake Loop", "lakes"),
    ("Lake Mary Mammoth September 2016.jpg", "Lake Mary, Mammoth Lakes", "lakes"),
    ("Reflection Lake, Lassen Volcanic National Park, in June 2022-6049.jpg", "Reflection Lake, Lassen Volcanic National Park", "lakes"),
    ("Mount Shasta, North Face-2183.jpg", "Mount Shasta, north face", "lakes"),
    ("Bodie Hills (26720476210).jpg", "Bodie Hills at sunset", "lakes"),
    # Desert and wildflowers
    ("Death Valley California - just before sunrise (15881453069).jpg", "Dunes before sunrise, Death Valley", "desert"),
    ("Death Valley California (15880109218).jpg", "First light, Death Valley", "desert"),
    ("Zabriskie Point Death Valley December 2013 002.jpg", "Red Cathedral, Zabriskie Point, Death Valley", "desert"),
    ("Sunset in Joshua Tree (Unsplash).jpg", "Joshua trees at sunset", "desert"),
    ("Joshua Tree - The Blob Formation 2.jpg", "The Blob, Joshua Tree National Park", "desert"),
    ("Yuha Desert (27554201226).jpg", "Ocotillo at dusk, Yuha Desert", "desert"),
    ("Super Bloom 2017 at Carrizo Plain National Monument (34087687926).jpg", "Super bloom, Carrizo Plain", "desert"),
    ("Super Bloom 2017 at Carrizo Plain National Monument (33316806743).jpg", "Wildflowers, Carrizo Plain", "desert"),
    ("California Poppies blossom - Antelope Valley California Poppy Reserve3.jpg", "California poppies, Antelope Valley", "desert"),
    # Southern California
    ("Palm trees and water. (Unsplash).jpg", "Malibu at sunset", "socal"),
    ("El Matador State Beach, Malibu (Unsplash).jpg", "El Matador State Beach, Malibu", "socal"),
    ("Wisdom Tree, Los Angeles, United States (Unsplash).jpg", "Wisdom Tree, Los Angeles", "socal"),
    ("A night in Malibu (Unsplash).jpg", "Lone oak at night, Malibu", "socal"),
]

PENNSYLVANIA = [
    # Waterfalls
    ("Green Run (1) (14377629382).jpg", "Green Run, Clinton County", "waterfalls"),
    ("Adams Falls (1) (8213883793).jpg", "Adams Falls, Ricketts Glen State Park", "waterfalls"),
    ("West Branch Ketchum Run (5) (15514843733).jpg", "West Branch Ketchum Run, Loyalsock State Forest", "waterfalls"),
    ("West Branch Ketchum Run (12) (16130992211).jpg", "Autumn on Ketchum Run, Loyalsock State Forest", "waterfalls"),
    ("Fall Creek (Revisited) (1) (11659934673).jpg", "Fall Creek, Monroe County", "waterfalls"),
    ("Flickr - Nicholas T - Down 'n' Out.jpg", "Stairway Falls, Pike County", "waterfalls"),
    ("Devils Hole Creek (Revisited) (3) (28220173654).jpg", "Devils Hole Creek, Monroe County", "waterfalls"),
    ("Bushkill Falls, Pennsylvania (14953778802).jpg", "Bushkill Falls, Poconos", "waterfalls"),
    # Parks
    ("Pine Creek Pennsylvania Bend.jpg", "Pine Creek at dusk, Lycoming County", "parks"),
    ("West Branch Research and Demonstration Forest (3) (27478357723).jpg", "West Branch forest from the Ritchie Trail", "parks"),
    ("Flickr - Nicholas T - Wolf Rocks (3).jpg", "Sunbeams from Wolf Rocks, Appalachian Trail", "parks"),
    ("Pine Creek (14576906566).jpg", "Pine Creek, Tiadaghton State Forest", "parks"),
    ("Kalbfleisch Road Vista (10433274465).jpg", "Kalbfleisch Road Vista, Tiadaghton State Forest", "parks"),
    ("Vista (1) (9353800537).jpg", "Storm light, Loyalsock State Forest", "parks"),
    ("Delaware Water Gap aerial view.jpg", "Delaware Water Gap", "parks"),
    ("Flickr - Nicholas T - Golden Eagle Trail (2).jpg", "Pine Creek Gorge from the Golden Eagle Trail", "parks"),
    # Forests and greenery
    ("Autumn Tones (5) (9991491786).jpg", "Autumn forest near Fritz Run, Monroe County", "greenery"),
    ("Autumn Tones (2) (9991361845).jpg", "Autumn ferns, Monroe County", "greenery"),
    ("Watershed Forest (4) (9779211416).jpg", "Fern forest, Clinton County", "greenery"),
    ("Headwaters Pond (1) (9489668675).jpg", "Headwaters Pond, Monroe County", "greenery"),
    ("McMichael Creek (8013969868).jpg", "McMichael Creek, Monroe County", "greenery"),
    ("Hemlock Palustrine Forest (2) (8585827903).jpg", "Hemlock forest, Nescopeck State Park", "greenery"),
    ("Gore Vista Trail (2) (29661788474).jpg", "Quehanna Wild Area, Elk State Forest", "greenery"),
    ("Longwood Gardens Fountain - Longwood Gardens District.jpg", "Main Fountain, Longwood Gardens", "greenery"),
    # Mountains and lakes
    ("Tobyhanna Lake (1) (29474226403).jpg", "Tobyhanna Lake, Tobyhanna State Park", "lakes"),
    ("Flickr - Nicholas T - Beech Lake.jpg", "Beech Lake, Luzerne County", "lakes"),
    ("Flickr - Nicholas T - Fall.jpg", "Mill Pond, Monroe County", "lakes"),
    ("Flickr - Nicholas T - Warm 'n' Cool (1).jpg", "Frost at Minsi Lake, Northampton County", "lakes"),
    ("Stephen Foster Lake (2).jpg", "Stephen Foster Lake, Mount Pisgah State Park", "lakes"),
    ("Bender Swamp (1) (9991565616).jpg", "Bender Swamp, Tobyhanna State Park", "lakes"),
    # Farms and countryside
    ("Ruth Zimmerman Natural Area (Autumn Visit) (2) (15514370062).jpg", "Antietam Creek headwaters, Berks County", "farmland"),
    ("The beautiful landscape of Valley Forge shows bright autumn colors in the meadows and the forests. (ad6229a7-0b51-4711-87d6-47406522249d).jpg", "Valley Forge meadow in autumn", "farmland"),
    ("Aughanbaugh Road Vista (Revisited) (6) (10395426296).jpg", "West Branch Susquehanna Valley", "farmland"),
    ("Penns Valley October 2021 008.jpg", "Penns Valley, Centre County", "farmland"),
    # Philadelphia
    ("Benjamin Franklin Bridge, Philadelphia (49055788621).jpg", "Benjamin Franklin Bridge, Philadelphia", "philly"),
    ("Philadelphia skyline panorama.jpg", "Philadelphia skyline at sunset", "philly"),
    ("Philadelphia from the Delaware River.jpg", "Philadelphia from the Delaware River", "philly"),
    ("Philadelphia from Spring Garden Street Bridge July 2016.jpg", "Philadelphia from the Spring Garden Street Bridge", "philly"),
    # Pittsburgh
    ("Downtown Pittsburgh from Duquesne Incline in the morning.jpg", "Pittsburgh from the Duquesne Incline", "pittsburgh"),
]

CURATED = [(*c, "ca") for c in CALIFORNIA] + [(*c, "pa") for c in PENNSYLVANIA]

EXTRA_SEARCHES = [  # optional extras, filtered to featured pictures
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


def unfit(w, h):
    """Why a photo can't fill the screen sharply, or None. Panoramas and portrait shots get
    cropped and stretched; small files look soft on a large display."""
    if w < MIN_WIDTH or h < MIN_HEIGHT:
        return f"{w}x{h} is smaller than {MIN_WIDTH}x{MIN_HEIGHT}"
    if not 1.3 <= w / h <= 2.0:
        return f"{w}x{h} is too wide or too tall for a screen"
    return None


def clean(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    return html.unescape(re.sub(r"\s+", " ", s)).strip()


def author(artist):
    """Photographer's name, without the Unsplash handle Commons puts after it."""
    name = clean(re.sub(r"<a[^>]*unsplash\.com/@[^>]*>.*?</a>", "", artist or ""))
    return name or clean(artist) or "Unknown"


def info(titles):
    out = {}
    for i in range(0, len(titles), 40):
        chunk = titles[i:i + 40]
        d = get(dict(action="query", titles="|".join("File:" + t for t in chunk),
                     prop="imageinfo", iiprop="url|size|extmetadata", iiurlwidth=960))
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
    photos, problems = [], []
    for title, label, cat, state in curated:
        ii = meta.get(title)
        if not ii:
            problems.append(f"{title}: not found on Commons")
            continue
        em = ii.get("extmetadata", {})
        why = unfit(ii["width"], ii["height"])
        if why:
            problems.append(f"{title}: {why}")
            continue
        preview = ii["thumburl"]
        src = preview.replace("/960px-", "/3840px-") if ii["width"] > 3840 else ii["url"]
        photos.append({
            "id": re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60],
            "title": label,
            "category": cat,
            "state": state,
            "src": src,
            "preview": preview,
            "author": author(em.get("Artist", {}).get("value")),
            "license": clean(em.get("LicenseShortName", {}).get("value")),
            "page": ii["descriptionurl"],
            "w": ii["width"], "h": ii["height"],
        })
    if problems:
        raise SystemExit("Nothing written. Fix these entries:\n" + "\n".join(problems))
    js = ("// Generated by tools/build_photos.py from Wikimedia Commons. Do not edit by hand.\n"
          "export const PHOTOS = " + json.dumps(photos, indent=1, ensure_ascii=False) + ";\n")
    (root / "extension/js/photos.js").write_text(js)
    print(f"wrote {len(photos)} photos")


if __name__ == "__main__":
    main()

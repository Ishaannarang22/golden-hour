"""Build extension/js/photos.js from a curated list of Wikimedia Commons files.

Run:  python3 -I tools/build_photos.py
Fetches size, author, license and 3840px / 960px thumbnail URLs for each file.
"""
import json, re, sys, time, html, urllib.request, urllib.parse, pathlib

UA = {"User-Agent": "GoldenHourDashboard/0.1 (personal new-tab dashboard)"}
API = "https://commons.wikimedia.org/w/api.php?"

# (file title, display location, category), one list per state.
# Only vivid, colorful photos: rank candidates with tools/score_photos.swift and check them by eye.
CALIFORNIA = [
    # Yosemite and national parks
    ("Valley View Yosemite August 2013 002.jpg", "Valley View, Yosemite National Park", "parks"),
    # Waterfalls and greenery
    ("McWay Falls Big Sur May 2011 001.jpg", "McWay Falls, Big Sur", "waterfalls"),
    ("Waterfall in Russian Gulch State Park.jpg", "Russian Gulch State Park, Mendocino", "waterfalls"),
    ("Lang Ranch Oakbrook North Ranch Thousand Oaks May 2019 panorama 5.jpg", "Lang Ranch, Thousand Oaks", "greenery"),
    # Golden Gate and San Francisco
    ("Golden Gate Bridge as seen from Marshall’s Beach, March 2018.jpg", "Golden Gate Bridge from Marshall's Beach", "goldengate"),
    ("Golden Gate Bridge as seen from Battery East.jpg", "Golden Gate Bridge from Battery East", "goldengate"),
    ("GoldenGateBridge BakerBeach MC.jpg", "Golden Gate Bridge from Baker Beach", "goldengate"),
    ("The Bridge (August 2013).jpg", "Golden Gate Bridge, San Francisco", "goldengate"),
    ("Golden Gate Bridge as seen from Marshall’s Beach, October 2017.jpg", "Golden Gate Bridge at dusk", "goldengate"),
    ("View of San Francisco from Ina Coolbrith Park-01445.jpg", "Russian Hill, San Francisco", "sf"),
    ("View of the Ferry Building from Pier 1, San Francisco dllu.jpg", "Ferry Building, San Francisco", "sf"),
    ("Marin Headlands with Rodeo Beach.jpg", "Rodeo Beach, Marin Headlands", "coast"),
    ("Fort Baker and Angel Island.jpg", "Fort Baker and Angel Island", "sf"),
    # Sonoma and Napa
    ("Vineyards in Napa Valley 7.jpg", "Vineyards, Napa Valley", "wine"),
    ("Grapes, Dry Creek Valley-7705.jpg", "Dry Creek Valley, Sonoma County", "wine"),
    ("Arched Rock as seen from Goat Rock Beach.jpg", "Arched Rock, Sonoma Coast", "coast"),
    # Big Sur and the coast
    ("Bixby Creek Bridge, California, USA - May 2013.jpg", "Bixby Creek Bridge, Big Sur", "coast"),
    ("McWay cove 1.jpg", "McWay Cove, Big Sur", "coast"),
    ("Point Lobos 3.jpg", "Point Lobos State Natural Reserve", "coast"),
    ("Point Reyes Lighthouse in December 2019.jpg", "Point Reyes Lighthouse", "coast"),
    ("Coastline as seen from Chimney Rock, Point Reyes National Seashore.jpg", "Chimney Rock, Point Reyes National Seashore", "coast"),
    ("Pigeon Point Lighthouse (2016).jpg", "Pigeon Point Lighthouse, Pescadero", "coast"),
    ("Point Cabrillo Lighthouse, on an early morning in February.jpg", "Point Cabrillo Lighthouse, Mendocino", "coast"),
    ("Bowling Balls Beach 2.jpg", "Bowling Ball Beach, Mendocino", "coast"),
    ("Sunset at Coal Oil Point.jpg", "Coal Oil Point, Santa Barbara", "coast"),
    # Mountains and lakes
    ("Golden Hour at Emerald Bay.jpg", "Emerald Bay, Lake Tahoe", "lakes"),
    ("Lake Tahoe at morning - 7-2023.jpg", "Lake Tahoe", "lakes"),
    ("Mount Shasta as seen from Heart Lake in September 2020.jpg", "Mount Shasta from Heart Lake", "lakes"),
    ("North face of Mount Shasta at sunset-2175.jpg", "Mount Shasta at sunset", "lakes"),
    ("Gull Lake Mammoth September 2016 panorama.jpg", "Gull Lake, June Lake Loop", "lakes"),
    ("Donner Lake as seen from Donner Pass.jpg", "Donner Lake from Donner Pass", "lakes"),
    # Southern California
    ("Hollywood Sign.jpg", "Hollywood Sign, Los Angeles", "socal"),
    ("Parlos Verdes Light House Aug 2012.JPG", "Point Vicente Lighthouse, Palos Verdes", "socal"),
    ("San Diego Reflecting Pond.jpg", "Balboa Park, San Diego", "socal"),
    # More from the Sierra, the desert and the redwoods
    ("Yosemite National Park (CA, USA), Yosemite Valley, Mirror Lake -- 2022 -- 2823.jpg", "Mirror Lake and Half Dome, Yosemite", "parks"),
    ("Yosemite National Park (California, USA), Yosemite Valley (Yosemite Tunnel) -- 2012 -- 4628.jpg", "Yosemite Valley from Tunnel View", "parks"),
    ("Chaos Crags and Lassen Peak at Manzanita Lake.jpg", "Lassen Peak from Manzanita Lake", "parks"),
    ("Fin Dome. Rae Lakes, Kings Canyon National Park, California.jpg", "Fin Dome, Rae Lakes, Kings Canyon", "parks"),
    ("Mono Lake South Tufa September 2016 002.jpg", "South Tufa, Mono Lake", "parks"),
    # Mountains and lakes
    ("Lake Mary Mammoth September 2016.jpg", "Lake Mary, Mammoth Lakes", "lakes"),
    ("Silver Lake Mammoth September 2016 003.jpg", "Silver Lake, June Lake Loop", "lakes"),
    # Waterfalls
    ("Cataract Falls, Mount Tamalpais Watershed.jpg", "Cataract Falls, Mount Tamalpais", "waterfalls"),
    # Desert and wildflowers
    ("Zabriskie Point Death Valley December 2013 002.jpg", "Zabriskie Point, Death Valley", "desert"),
    ("Joshua Tree National Park December 2013 003.jpg", "Joshua Tree National Park", "desert"),
    ("Joshua Tree National Park (California, USA) -- 2012 -- 5673.jpg", "Cholla and Joshua trees, Joshua Tree National Park", "desert"),
    ("Mesquite Flat Sand Dunes Death Valley December 2013.jpg", "Mesquite Flat Sand Dunes, Death Valley", "desert"),
    ("In Anza Borego desert, Scott Foubister (15964431578).jpg", "Anza-Borrego Desert State Park", "desert"),
    ("2017-03-11 USA, CA, Anza-Borrego DSC 1374 DxO.jpg", "Palm oasis, Anza-Borrego Desert", "desert"),
    ("Fontspoint02262006.JPG", "Fonts Point, Anza-Borrego Desert", "desert"),
    ("CARRIZO BADLANDS OVERLOOK CAMPSITE (1-8-2017) anza-borrego state park, san diego co, ca -7 (32286325116).jpg", "Carrizo Badlands, Anza-Borrego Desert", "desert"),
    ("Massive outbreak of California poppies1.jpg", "Poppy fields, Antelope Valley", "desert"),
    ("California Poppies blossom - Antelope Valley California Poppy Reserve3.jpg", "California poppies, Antelope Valley", "desert"),
    # Forests and greenery
    ("Bigbasin sunset.jpg", "Sunset over Big Basin Redwoods", "greenery"),
    ("Giant Log Across the Creek (15303051357).jpg", "Prairie Creek Redwoods State Park", "greenery"),
    ("Rise and Shine (15523740261).jpg", "Redwood National Park", "greenery"),
    ("Sequoia sempervirens Big Basin Redwoods State Park 5.jpg", "Coast redwoods, Big Basin", "greenery"),
    ("North Fork of the Smith River near Hiouchi Ca...;.JPG", "Smith River near Hiouchi", "greenery"),
    ("Stout Memorial Grove in Jedediah Smith Redwoods State Park in 2011 (22).JPG", "Stout Grove, Jedediah Smith Redwoods", "greenery"),
    ("Freshness (Muir Woods National Monument).jpg", "Muir Woods National Monument", "greenery"),
    ("Newton B Drury Scenic Byway - Redwood National Forest (35734205073).jpg", "Newton B. Drury Scenic Parkway, Redwood National Park", "greenery"),
    ("Avenue of Giants.jpg", "Avenue of the Giants, Humboldt Redwoods", "greenery"),
    ("Yosemite National Park (CA, USA), Mariposa Grove of Giant Sequoias -- 2022 -- 2738.jpg", "Mariposa Grove of Giant Sequoias, Yosemite", "greenery"),
]

PENNSYLVANIA = [
    # Waterfalls
    ("Bushkill Falls, Pennsylvania (14953778802).jpg", "Bushkill Falls, Poconos", "waterfalls"),
    ("EM DSC 0790 (2728611765).jpg", "Bushkill Falls, Poconos", "waterfalls"),
    ("Cucumber Falls - HDR (20448423264).jpg", "Cucumber Falls, Ohiopyle State Park", "waterfalls"),
    ("Riffle Run (2) (13962524894).jpg", "Riffle Run, Pine Creek Valley", "waterfalls"),
    ("Classic View of Fallingwater National Historic Landmark.jpg", "Fallingwater, Mill Run", "waterfalls"),
    # Parks
    ("Appalachian Trail- Totts Gap to Mount Minsi (10) (10355537623).jpg", "Appalachian Trail, Delaware Water Gap", "parks"),
    ("Appalachian Trail- Totts Gap to Mount Minsi (20) (10355280153).jpg", "Mount Tammany from Mount Minsi, Delaware Water Gap", "parks"),
    ("Delaware Water Gap aerial view.jpg", "Delaware Water Gap", "parks"),
    ("Flickr - Nicholas T - Golden Eagle Trail (2).jpg", "Pine Creek Gorge from the Golden Eagle Trail", "parks"),
    ("Bob Webber Trail (5) (14571578026).jpg", "Pine Creek Valley from the Bob Webber Trail", "parks"),
    ("Half Dome Trail (5) (13958748182).jpg", "Pine Creek Gorge from Half Dome", "parks"),
    # Forests and greenery
    ("Gore Vista Trail (2) (29661788474).jpg", "Quehanna Wild Area, Elk State Forest", "greenery"),
    ("Appalachian Trail- Totts Gap to Mount Minsi (2) (10355544225).jpg", "Totts Gap Road, Monroe County", "greenery"),
    ("Flickr - Nicholas T - Quiet Road.jpg", "Route 414, Lycoming County", "greenery"),
    ("Evergreen Trail (1) (8213878143).jpg", "Evergreen Trail, Ricketts Glen State Park", "greenery"),
    ("Tulips at Longwood Gardens.jpg", "Tulips, Longwood Gardens", "greenery"),
    ("Field of African Marigold Flowers - Moonsong Deep Orange.jpg", "Marigolds, Longwood Gardens", "greenery"),
    ("Longwood 2012 10 20 1428 (8678538695).jpg", "Fountains in autumn, Longwood Gardens", "greenery"),
    ("Conservatory - Longwood Gardens - DSC01096.JPG", "Conservatory, Longwood Gardens", "greenery"),
    # Mountains and lakes
    ("Flickr - Nicholas T - Lakeside (1).jpg", "Hunters Lake, Sullivan County", "lakes"),
    ("Moraine State Park in Fall 04.JPG", "Lake Arthur, Moraine State Park", "lakes"),
    ("Flickr - Nicholas T - Bowmans Marsh (2).jpg", "Bowmans Marsh, Luzerne County", "lakes"),
    ("Bender Swamp (1) (9991565616).jpg", "Bender Swamp, Tobyhanna State Park", "lakes"),
    ("Tobyhanna Lake (1) (29474226403).jpg", "Tobyhanna Lake, Tobyhanna State Park", "lakes"),
    ("Solar eclipse IMG 1812 (51575891275).jpg", "Sunset over Lake Erie, Presque Isle", "lakes"),
    ("Presque Isle State Park, Millcreek Twp, Erie County, Pennsylvania - 20210904 - 04 - Leslie Beach looking northeast.jpg", "Leslie Beach, Presque Isle State Park", "lakes"),
    ("Misty Morning on the Wallenpaupack (50619335426).jpg", "Lake Wallenpaupack, Poconos", "lakes"),
    # Farms and countryside
    ("Flickr - Nicholas T - Country Drive.jpg", "Sugar Valley, Clinton County", "farmland"),
    ("Ruth Zimmerman Natural Area (Autumn Visit) (1) (15491581736).jpg", "Antietam Creek, Berks County", "farmland"),
    ("Gettysburg Railways & McLean Farm - 55052287471.jpg", "McLean Farm, Gettysburg", "farmland"),
    ("Witness Tree to the Gettysburg Address.jpg", "Witness Tree, Gettysburg", "farmland"),
    ("Technicolor Sky over Gettysburg.jpg", "Cemetery Ridge, Gettysburg", "farmland"),
    ("Sunrise in Valley Forge National Historical Park1.jpg", "Sunrise, Valley Forge", "farmland"),
    ("CSSP Last Light.jpg", "Cherry Springs State Park", "farmland"),
    # Philadelphia
    ("Philadelphia Museum of Art & Fairmount Water Works.jpg", "Art Museum and Fairmount Water Works, Philadelphia", "philly"),
    ("Philadelphia skyline panorama.jpg", "Philadelphia skyline at sunset", "philly"),
    ("Philadelphia skyline from South Street Bridge.jpg", "Philadelphia from the South Street Bridge", "philly"),
    ("Philadelphia from the Delaware River.jpg", "Philadelphia from the Delaware River", "philly"),
    ("Philadelphia Night Skyline (14146388982).jpg", "Philadelphia at night", "philly"),
    # Pittsburgh
    ("Pittsburgh (307375979).jpg", "Pittsburgh at night", "pittsburgh"),
    ("Pittsburgh WEO Night 1.jpg", "Pittsburgh from the West End Overlook", "pittsburgh"),
    ("Downtown Pittsburgh from Duquesne Incline 2 - May 20, 2012.jpg", "Downtown Pittsburgh from the Duquesne Incline", "pittsburgh"),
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
    for title, label, cat, state in curated:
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
            "state": state,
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

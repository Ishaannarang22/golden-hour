"""Build extension/js/photos.js from a curated list of Wikimedia Commons files.

Run:  python3 -I tools/build_photos.py
Fetches size, author, license and 3840px / 960px thumbnail URLs for each file.
"""
import hashlib, html, json, pathlib, re, sys, time, urllib.error, urllib.parse, urllib.request

UA = {"User-Agent": "GoldenHourPhotos/1.0 (photo list builder)"}
API = "https://commons.wikimedia.org/w/api.php?"
MIN_WIDTH, MIN_HEIGHT = 3840, 2100
LICENSES = re.compile(r"CC0|Public domain|CC BY(-SA)? \d\.\d( [a-z]{2,3})?")
KINDS = {"mountains", "lakes", "waterfalls", "forests", "coast", "desert", "countryside", "cities"}

# (file title, place, kind of scene), one list per part of the world. The ids of both are in extension/js/photochoice.js.
# Beauty first: strong light, atmosphere, clean composition, calm enough to sit behind a clock. No watermarks, logos or
# faces. Look at each one large for softness, noise and dust, and confirm the place on its Commons page.
# A photo's id comes from its file title, and people's favorites are saved by id.
AFRICA = [
    ("Cascade de Aïn Legradj à Bordj Bou Arreredj.jpg", "Aïn Legradj waterfall, Algeria", "waterfalls"),
    ("Ethiopia - Lake Assale.jpg", "Lake Assale, Ethiopia", "lakes"),
    ("Nosy Iranja, Madagascar, 2025-09-17, DD 21.jpg", "Nosy Iranja, Madagascar", "coast"),
    ("Moonlight in the Sahara.jpg", "Moonlight in the Sahara, Morocco", "desert"),
    ("Caravan in the desert.jpg", "Camel caravan in the Sahara, Morocco", "desert"),
    ("Duna en Sossusvlei, Namibia, 2018-08-06, DD 002.jpg", "Dune at Sossusvlei, Namibia", "desert"),
    ("198 Granite rock in La Digue Island at sunset Photo by Giles Laurent.jpg", "La Digue at sunset, Seychelles", "coast"),
    ("Port aux Princes.jpg", "Port aux Princes, Tunisia", "coast"),
    ("Collines Parc National de Bouhedma.jpg", "Bouhedma National Park, Tunisia", "countryside"),
    ("Vue aerienne d'ensemble de la Sebkha de Moknine - Tunisie.jpg", "Salt lake of Moknine, Tunisia", "lakes"),
    ("2018 01 (Blue) - Chaouen.jpg", "Blue steps in Chefchaouen, Morocco", "cities"),
    ("Ksar Aït Benhaddou, Marocco (أيت بن حدو، المغرب, ⴰⵢⵜ ⵃⴰⴷⴷⵓ).jpg", "Aït Benhaddou, Morocco", "cities"),
    ("جسر وادي الكوف في ليبيا.jpg", "Wadi el Kuf Bridge above the clouds, Libya", "mountains"),
    ("Sunset on Baobabs (38598813956).jpg", "Avenue of the Baobabs, Madagascar", "forests"),
    ("Allee des Baobabs 07.JPG", "Baobabs near Morondava, Madagascar", "forests"),
    ("Aerial view of the village of Le Morne, Mauritius (53698113409).jpg", "Le Morne, Mauritius", "coast"),
    ("Cape Town Bo-Kaap 03.jpg", "Bo-Kaap, Cape Town, South Africa", "cities"),
    ("Cape Town Table Mountain 11.jpg", "Table Mountain across the bay, South Africa", "coast"),
    ("Mountain hill ridge (Unsplash).jpg", "Drakensberg ridge, Lesotho", "mountains"),
    ("Sunset in the drakensberge.jpg", "Drakensberg at sunset, South Africa", "mountains"),
    ("Köcherbaumwald Köcherbaumwald 07.jpg", "Quiver Tree Forest, Namibia", "forests"),
    ("Spitzkoppe-Crépuscule (2).jpg", "Moon over Spitzkoppe, Namibia", "desert"),
    ("Victoria Falls (38991794874).jpg", "Victoria Falls, Zambezi River", "waterfalls"),
    ("2009 Tanzania sunset.jpg", "Baobab at sunset, Tanzania", "countryside"),
    ("Mount Kenya Peaks.jpg", "Mount Kenya, Kenya", "mountains"),
    ("Okavango-delta-sunrise-april-2025.jpg", "Okavango Delta at sunrise, Botswana", "lakes"),
]

ASIA = [
    ("Padar Island, Komodo National Park, Indonesia, 20250822 0929 2659.jpg", "Padar Island, Komodo National Park, Indonesia", "coast"),
    ("Batok, view from Bromo volcano, Java, Indonesia, 20220820 0539 9409.jpg", "Mount Batok at sunrise, Java, Indonesia", "mountains"),
    ("Mount Fuji at sunset, March 2025.jpg", "Mount Fuji at sunset, Japan", "mountains"),
    ("Чинки плато Устюрт. Урочище Бозжыра.jpg", "Bozzhyra, Mangystau, Kazakhstan", "desert"),
    ("Himalayas, Ama Dablam, Nepal.jpg", "Ama Dablam, Nepal", "mountains"),
    ("Paints of sunrise on Langtang National Park.jpg", "Sunrise over Langtang National Park, Nepal", "mountains"),
    ("Wooden staircase steps in the forest of Hallasan Park Eorimok Trail at dusk on Jeju Island in South Korea.jpg", "Forest steps on Hallasan, Jeju Island, South Korea", "forests"),
    ("Morning at Tham Sakoen.jpg", "Morning mist at Tham Sakoen, Thailand", "countryside"),
    ("Cappadocia Aerial View Landscape.jpg", "Cappadocia from the air, Türkiye", "desert"),
    ("Duck ling ship hong kong.jpg", "Junk in Victoria Harbour, Hong Kong", "cities"),
    ("Tokyo Tower, Minato City.jpg", "Tokyo Tower at night, Japan", "cities"),
    ("Illuminated Woljeonggyo Bridge at blue hour in Gyeongju South Korea.jpg", "Woljeonggyo Bridge, Gyeongju, South Korea", "cities"),
    ("Skyline of the Central Business District of Singapore with Esplanade Bridge in the evening.jpg", "Singapore in the evening", "cities"),
    ("The Twins SE Asia 2019 (49171985716).jpg", "Petronas Towers, Kuala Lumpur, Malaysia", "cities"),
    ("Tea garden at Nagri in the Kangra Valley of Himachal Pradesh, India.jpg", "Tea gardens in the Kangra Valley, India", "countryside"),
    ("Petani padi.jpg", "Rice fields below Mount Agung, Bali, Indonesia", "countryside"),
    ("Kuang Si Falls and its emerald water pools in Luang Prabang province Laos.jpg", "Kuang Si Falls, Laos", "waterfalls"),
    ("Wooden walkway leading to a hut with straw roof at sunset with colorful sky in Vang Vieng Laos.jpg", "Vang Vieng at sunset, Laos", "countryside"),
    ("Coral Tree Monsoon Mallalli Falls Hassan Jun24 A7CR 01575.jpg", "Coral tree at Mallalli Falls, India", "waterfalls"),
    ("Ледяные парусники.jpg", "Ice on Lake Baikal, Russia", "lakes"),
    ("Chara Sands before it rains - Kalarsky District, Zabaykalsky Krai, Siberia.jpg", "Chara Sands, Siberia, Russia", "desert"),
    ("Sunset on Ha Long Bay Vietnam (15155023914).jpg", "Ha Long Bay at sunset, Vietnam", "coast"),
    ("Li River (43871411004).jpg", "Sunrise over the Li River, China", "mountains"),
    ("Zhangjiajie National Forest Park 张家界国家森林公园, Hunan, 2023 (52669865292).jpg", "Zhangjiajie National Forest Park, China", "forests"),
    ("Wadi Rum Protected Area, Wadi Rum Village, Jordan (Unsplash cHiZUnL20xo).jpg", "Wadi Rum, Jordan", "desert"),
    ("CSC 9327 (5607120056).jpg", "Bagan at sunset, Myanmar", "countryside"),
    ("Wonderfull Nusa Penida.jpg", "Kelingking Beach, Nusa Penida, Indonesia", "coast"),
    ("Rainbow Mountain in Zhangye National Geopark in Gansu Province in China.jpg", "Rainbow mountains of Zhangye, China", "desert"),
    ("Lake in Jiuzhaigou.jpg", "Jiuzhaigou Valley, China", "lakes"),
    ("Kalo Daha Lake of Ruby Valley.jpg", "Kalo Daha lake, Ruby Valley, Nepal", "lakes"),
    ("Панорама Плато Майдантал.jpg", "Maydantal Plateau, Uzbekistan", "mountains"),
]

EUROPE = [
    ("Múlafossur2.jpg", "Múlafossur, Faroe Islands", "waterfalls"),
    ("Roosa hommikuudu Tolkuse rabas.jpg", "Red morning over Tolkuse Bog, Estonia", "forests"),
    ("Hommik Viru rabas.jpg", "Boardwalk through Viru Bog, Estonia", "forests"),
    ("Pallastunturi and Hanhijärvi in Muonio, Lapland, Finland, 2023 September.jpg", "Pallas fells, Lapland, Finland", "lakes"),
    ("Czech Republic - landscape near Koryčany.jpg", "Poppies near Koryčany, Czechia", "countryside"),
    ("Manneporte en soir.jpg", "Cliffs of Étretat, France", "coast"),
    ("Haltern am See, Westruper Heide -- 2015 -- 8306-10.jpg", "Westruper Heide in bloom, Germany", "countryside"),
    ("Hintersee-Hochkalter.jpg", "Hintersee, Bavaria, Germany", "lakes"),
    ("Navagio, Zante 02.jpg", "Navagio Beach, Zakynthos, Greece", "coast"),
    ("Seljalandsfoss, Suðurland, Islandia, 2014-08-16, DD 201-203 HDR.JPG", "Seljalandsfoss, Iceland", "waterfalls"),
    ("Cypress tree alley at sunset in Asciano, Tuscany.jpg", "Cypress road near Asciano, Tuscany, Italy", "countryside"),
    ("Odles da Seceda da duman tl nibl Gherdëina.jpg", "Seceda, Dolomites, Italy", "mountains"),
    ("Lago di Carezza and Latemar, Carezza, Trentino-Alto Adige, Italy, 2025 October.jpg", "Lago di Carezza, Dolomites, Italy", "lakes"),
    ("View towards Segla from ridge at Hesten in Senja, Troms og Finnmark, Norway, 2022 August.jpg", "Segla, Senja, Norway", "mountains"),
    ("Kaplica Matki Boskiej Śnieżnej w Kacwinie, edited.jpg", "Winter near Kacwin, Tatra Mountains, Poland", "mountains"),
    ("Foggy Fanal forest in Seixal, Porto Moniz, Madeira, 2023 May.jpg", "Fanal Forest in the mist, Madeira, Portugal", "forests"),
    ("Matterhorn sunset 2016 (Unsplash).jpg", "Matterhorn at sunset, Switzerland", "mountains"),
    ("Найкращі миті життя.jpg", "Rhododendrons in the Carpathians, Ukraine", "mountains"),
    ("Рожевий ранок в Ґорґанах.jpg", "Pink morning in the Gorgany, Ukraine", "forests"),
    ("Pryor's Wood Bluebells 2017-04-26-4.jpg", "Bluebells in Pryor's Wood, England", "forests"),
    ("South over the Quiraing, Isle of Skye - 2.jpg", "Quiraing, Isle of Skye, Scotland", "mountains"),
    ("Durdle Door Overview.jpg", "Durdle Door, Dorset, England", "coast"),
    ("Notre-Dame de Paris and Île de la Cité at dusk 140516 1.jpg", "Notre-Dame at dusk, Paris, France", "cities"),
    ("Venezia - Punta della Dogana - 2024-09-24 07-52-02 001.jpg", "Gondola at sunrise, Venice, Italy", "cities"),
    ("2018 - Nyhavn on sunset.jpg", "Nyhavn, Copenhagen, Denmark", "cities"),
    ("Tallinna vanalinn päikesetõusu ajal.jpg", "Old Town in the mist, Tallinn, Estonia", "cities"),
    ("Casco viejo de Dubrovnik, Croacia, 2014-04-14, DD 07.JPG", "Dubrovnik, Croatia", "cities"),
    ("Litl-Toppøya by Reinefjorden and Festhæltinden in Moskenes, Nordland, Norway, 2022 June.jpg", "Reinefjorden, Lofoten, Norway", "coast"),
]

OCEANIA = [
    ("Milford Sound, New Zealand (Unsplash hRDv2AwvP7o).jpg", "Milford Sound, New Zealand", "coast"),
    ("UluruPinkSunrise.jpg", "Uluru at sunrise, Australia", "desert"),
    ("Bora-Bora French Polynesia - panoramio (10).jpg", "Green peaks and lagoon, French Polynesia", "coast"),
    ("Sunset Moorea Tahiti.JPG", "Moorea at sunset, French Polynesia", "coast"),
    ("Wanaka, New Zealand (Unsplash KonWFWUaAuk).jpg", "Lake Wānaka at dusk, New Zealand", "lakes"),
    ("Wanaka Tree (49545488493).jpg", "The Wānaka tree, New Zealand", "lakes"),
    ("Moeraki Boulders on a foggy day.jpg", "Moeraki Boulders, New Zealand", "coast"),
    ("Beach Bliss - Flickr - 3B's.jpg", "Whitehaven Beach, Australia", "coast"),
    ("Sydney Opera House and Harbour Bridge Dusk (2) 2019-06-21.jpg", "Sydney Opera House and Harbour Bridge, Australia", "cities"),
    ("Sydney Harbour Bridge, Sydney, Australia (Unsplash Ehklh 8z9s).jpg", "Sydney Harbour Bridge at dusk, Australia", "cities"),
    ("Dove Lake Tasmania Dusk.jpg", "Dove Lake and Cradle Mountain, Tasmania, Australia", "lakes"),
    ("Hooker Valley towards Aoraki Mount Cook at sunset.jpg", "Aoraki / Mount Cook at sunset, New Zealand", "mountains"),
    ("Lake Matheson reflection of Mount Tasman and Aoraki Mount Cook.jpg", "Lake Matheson, New Zealand", "lakes"),
    ("The road to Mt Cook. (Unsplash).jpg", "Road to Aoraki / Mount Cook, New Zealand", "mountains"),
    ("Edward Koorey 2015 (Unsplash).jpg", "Lupins at Lake Tekapo, New Zealand", "countryside"),
    ("Champagne Pool Wai-O-Tapu 1 (31112858123).jpg", "Champagne Pool, Wai-O-Tapu, New Zealand", "lakes"),
    ("Russell Falls 2.jpg", "Russell Falls, Tasmania, Australia", "waterfalls"),
    ("Princetown (AU), Port Campbell National Park, Twelve Apostles -- 2019 -- 0930.jpg", "Twelve Apostles, Australia", "coast"),
    ("Boundary Creek, Canterbury, New Zealand.jpg", "Boundary Creek at sunset, New Zealand", "countryside"),
    ("View from McQueens Pass towards Lyttelton Harbour, New Zealand.jpg", "Morning mist near Lyttelton, New Zealand", "countryside"),
    ("Le Ngauruhoe et le Ruapehu vus du sommet du Tongariro.jpg", "Mount Ngauruhoe, New Zealand", "mountains"),
    ("Sun getting through fog in the New Zealand bush, Bryant Range.jpg", "Sun through the fog, Bryant Range, New Zealand", "forests"),
    ("The Pinnacle, Grampians National Park Sunrise.jpg", "The Pinnacle, Grampians, Australia", "mountains"),
]

SOUTH_AMERICA = [
    ("Serranía de Hornocal up close near Humahuaca.jpg", "Serranía de Hornocal, Argentina", "mountains"),
    ("Llao Llao Peninsula.jpg", "Llao Llao, Bariloche, Argentina", "lakes"),
    ("Salar de Uyuni, Bolivia, 2016-02-04, DD 10-12 HDR.JPG", "Salar de Uyuni, Bolivia", "desert"),
    ("Parque Nacional dos Lençóis Maranhenses Paulo Cattelan (03).jpg", "Lençóis Maranhenses, Brazil", "desert"),
    ("Área de Proteção Ambiental da Baleia Franca Claudio Seelig (13).jpg", "Lagoon by the sea, Santa Catarina, Brazil", "coast"),
    ("Guaratiba morning.jpg", "Palms at Guaratiba, Bahia, Brazil", "coast"),
    ("Araucárias ao fundo Parque Nacional da Serra da Bocaina - denoise.jpg", "Araucaria trees in the mist, Serra da Bocaina, Brazil", "countryside"),
    ("Amanhecer no Hercules --.jpg", "Serra dos Órgãos at sunrise, Brazil", "mountains"),
    ("Oasis de Huacachina, Ica, Perú, 2015-07-29, DD 18.JPG", "Huacachina oasis, Peru", "desert"),
    ("Contrasts of Rio de Janeiro - Rocinha, Ipanema, and Mountains at Sunrise.jpg", "Rio de Janeiro at sunrise, Brazil", "cities"),
    ("Anfiteatro, Valle de la Luna, San Pedro de Atacama, Chile, 2016-02-01, DD 149.JPG", "Valle de la Luna, Atacama, Chile", "desert"),
    ("Piedras Rojas, salar de Aguas Calientes, Chile, 2016-02-08, DD 72.JPG", "Piedras Rojas, Atacama, Chile", "lakes"),
    ("Área de Proteção Ambiental da Baleia Franca Claudio Seelig (01).jpg", "Baleia Franca coast at sunrise, Brazil", "coast"),
    ("Cuernos del Paine in Torres del Paine National Park.jpg", "Cuernos del Paine, Chile", "mountains"),
    ("Machupicchu, 2026.jpg", "Machu Picchu in the clouds, Peru", "mountains"),
    ("DSC00132 Argentina Iguassu Falls Salto Dos Très Mosquétoros Rainbow Jump of Three Musketeers (11223397865).jpg", "Rainbow at Iguazu Falls, Argentina", "waterfalls"),
    ("Valle del Cocora junio 2025 13.jpg", "Wax palms in the Cocora Valley, Colombia", "forests"),
    ("Diego Jimenez 2017-05-14 (Unsplash).jpg", "Torres del Paine, Patagonia, Chile", "lakes"),
    ("Laguna 69, Yungay - Huaraz - Perú.jpg", "Laguna 69, Cordillera Blanca, Peru", "lakes"),
    ("Kaieteur Falls Aerial 02.jpg", "Kaieteur Falls, Guyana", "waterfalls"),
    ("SALTO ANGEL.jpg", "Angel Falls, Venezuela", "waterfalls"),
    ("Cerro Torre (5457586054).jpg", "Cerro Torre, Patagonia, Argentina", "mountains"),
    ("Color azul intenso por absorción selectiva en el Glaciar Perito Moreno.jpg", "Perito Moreno Glacier, Argentina", "lakes"),
    ("Purple dawn with Moai (49124667486).jpg", "Ahu Tongariki at dawn, Easter Island, Chile", "coast"),
    ("Rio de Janeiro just before the sunrise 2.jpg", "Sugarloaf Mountain before sunrise, Rio de Janeiro, Brazil", "cities"),
]

NORTH_AMERICA = [
    ("View from Volcano Pacaya, Guatemala.jpg", "Sunset from Pacaya, Guatemala", "mountains"),
    ("024 Aerial view of Jakobshavn Glacier at Disko Bay (Greenland) Photo by Giles Laurent.jpg", "Ilulissat Icefjord, Greenland", "coast"),
    ("Pachycereus pringlei forest.jpg", "Cardón forest, Sonora, Mexico", "desert"),
    ("Tetakawi in San Carlos.jpg", "Tetakawi, San Carlos, Mexico", "coast"),
    ("Québec city at night, view from Lévis city.jpg", "Québec City at night, Canada", "cities"),
    ("Rain over Grand Canyon.jpg", "Rain over the Grand Canyon, Arizona", "desert"),
    ("Lower Antelope Canyon November 2018 006.jpg", "Lower Antelope Canyon, Arizona", "desert"),
    ("PalouseHillsFromSteptoeButteMay2017-10.jpg", "Palouse hills, Washington", "countryside"),
    ("Yellowstone National Park (WY, USA), Grand Prismatic Spring -- 2022 -- 2519.jpg", "Grand Prismatic Spring, Yellowstone, Wyoming", "lakes"),
    ("Three Sisters from Police Creek.jpg", "Three Sisters, Alberta, Canada", "mountains"),
    ("Peyto Lake-Banff NP-Canada.jpg", "Peyto Lake, Alberta, Canada", "lakes"),
    ("Lonely tree at Fairy lake.jpg", "Fairy Lake, Vancouver Island, Canada", "lakes"),
    ("2024-11-17-Lower Manhattan-0593.jpg", "Lower Manhattan at dusk, New York", "cities"),
    ("Forrest Gump Point Monument Valley November 2018 001.jpg", "Monument Valley, Utah", "desert"),
    ("Caye Caulker Belize aerial (20688990128).jpg", "Caye Caulker, Belize", "coast"),
    ("AvMalecon-LaHabanaCuba-04735.jpg", "Malecón, Havana, Cuba", "cities"),
]

CALIFORNIA = [
    ("California, United States (Unsplash kOlsTvm9imU).jpg", "Half Dome at sunset, Yosemite", "mountains"),
    ("Half Dome Sunset (Unsplash).jpg", "Half Dome above the clouds, Yosemite", "mountains"),
    ("Yosemite National Park's Half Dome at sunset (Unsplash).jpg", "Half Dome in last light, Yosemite", "mountains"),
    ("Pink Clouds Over Yosemite (54139949675).jpg", "Half Dome from Glacier Point, Yosemite", "mountains"),
    ("Three Brothers in Yosemite National Park.jpg", "Three Brothers, Yosemite", "mountains"),
    ("Yosemite Sunset (45992696501).jpg", "Yosemite Valley meadow at sunset", "mountains"),
    ("Peaceful landscape in Yosemite (Unsplash).jpg", "Yosemite Valley", "mountains"),
    ("Yosemite NP - Flickr - Frank Wittig.jpg", "Sunlit river, Yosemite National Park", "lakes"),
    ("Sunset beyond the fog (Unsplash).jpg", "Fog over Mount Tamalpais", "mountains"),
    ("Whitebark pine forest.jpg", "John Muir Wilderness, Sierra Nevada", "mountains"),
    ("Cataract Creek, Mount Tamalpais State Park (February 2019)-3444.jpg", "Cataract Creek, Mount Tamalpais", "waterfalls"),
    ("Waterfall in Russian Gulch State Park.jpg", "Russian Gulch State Park, Mendocino", "waterfalls"),
    ("Rise and Shine (15523740261).jpg", "Redwood National Park", "forests"),
    ("Blue haze over wooded slopes (Unsplash).jpg", "Blue ridges near Willow Creek, Humboldt County", "mountains"),
    ("Orange forest edge (Unsplash).jpg", "Glowing mist, Big Sur", "forests"),
    ("Golden Gate Bridge during blue hour (16 x 10).jpg", "Golden Gate Bridge at blue hour", "cities"),
    ("Golden Gate Bridge as seen from Marshall’s Beach, October 2017.jpg", "Golden Gate Bridge from Marshall's Beach", "cities"),
    ("Golden Gate Bridge as seen from Marshall’s Beach, March 2018.jpg", "Golden Gate Bridge and Marshall's Beach surf", "cities"),
    ("Golden Gate Bridge, North view.jpg", "Golden Gate Bridge in the fog", "cities"),
    ("San Francisco Bay Bridge Western Span at dusk dllu.jpg", "Bay Bridge at dusk, San Francisco", "cities"),
    ("View of the Ferry Building from Pier 1, San Francisco dllu.jpg", "Ferry Building, San Francisco", "cities"),
    ("California Coastal NM (8758500605).jpg", "Sea stack at sunset, California Coastal National Monument", "coast"),
    ("King Range National Conservation Area (18967494196).jpg", "King Range National Conservation Area", "coast"),
    ("King Range National Conservation Area (27305551170).jpg", "Clouds over the King Range", "mountains"),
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
    ("Lake island in the autumn (Unsplash).jpg", "Emerald Bay, Lake Tahoe", "lakes"),
    ("Lake Tahoe at morning - 7-2023.jpg", "Speedboat Beach, Lake Tahoe", "lakes"),
    ("Lakeside Beach, Lake Tahoe 03.jpg", "Lakeside Beach, Lake Tahoe", "lakes"),
    ("Fallen Leaf Lake, United States (Unsplash).jpg", "Fallen Leaf Lake at dusk", "lakes"),
    ("Northstar-At-Tahoe, Truckee, United States (Unsplash).jpg", "Snowy pines near Truckee", "forests"),
    ("Mono Lake Old Marina August 2013 012.jpg", "Old Marina, Mono Lake", "lakes"),
    ("Mono Lake South Tufa August 2013 014.jpg", "South Tufa, Mono Lake", "lakes"),
    ("Mono Lake South Tufa September 2016 005.jpg", "South Tufa at dusk, Mono Lake", "lakes"),
    ("Silver Lake Mammoth September 2016 001.jpg", "Silver Lake, June Lake Loop", "lakes"),
    ("Lake Mary Mammoth September 2016.jpg", "Lake Mary, Mammoth Lakes", "lakes"),
    ("Reflection Lake, Lassen Volcanic National Park, in June 2022-6049.jpg", "Reflection Lake, Lassen Volcanic National Park", "lakes"),
    ("Mount Shasta, North Face-2183.jpg", "Mount Shasta, north face", "mountains"),
    ("Bodie Hills (26720476210).jpg", "Bodie Hills at sunset", "lakes"),
    ("Death Valley California - just before sunrise (15881453069).jpg", "Dunes before sunrise, Death Valley", "desert"),
    ("Death Valley California (15880109218).jpg", "First light, Death Valley", "desert"),
    ("Zabriskie Point Death Valley December 2013 002.jpg", "Red Cathedral, Zabriskie Point, Death Valley", "desert"),
    ("Sunset in Joshua Tree (Unsplash).jpg", "Joshua trees at sunset", "desert"),
    ("Joshua Tree - The Blob Formation 2.jpg", "The Blob, Joshua Tree National Park", "desert"),
    ("Yuha Desert (27554201226).jpg", "Ocotillo at dusk, Yuha Desert", "desert"),
    ("Super Bloom 2017 at Carrizo Plain National Monument (34087687926).jpg", "Super bloom, Carrizo Plain", "countryside"),
    ("Super Bloom 2017 at Carrizo Plain National Monument (33316806743).jpg", "Wildflowers, Carrizo Plain", "countryside"),
    ("California Poppies blossom - Antelope Valley California Poppy Reserve3.jpg", "California poppies, Antelope Valley", "countryside"),
    ("Palm trees and water. (Unsplash).jpg", "Malibu at sunset", "coast"),
    ("El Matador State Beach, Malibu (Unsplash).jpg", "El Matador State Beach, Malibu", "coast"),
    ("Wisdom Tree, Los Angeles, United States (Unsplash).jpg", "Wisdom Tree, Los Angeles", "countryside"),
    ("A night in Malibu (Unsplash).jpg", "Lone oak at night, Malibu", "countryside"),
]

PENNSYLVANIA = [
    ("Green Run (1) (14377629382).jpg", "Green Run, Clinton County", "waterfalls"),
    ("Adams Falls (1) (8213883793).jpg", "Adams Falls, Ricketts Glen State Park", "waterfalls"),
    ("West Branch Ketchum Run (5) (15514843733).jpg", "West Branch Ketchum Run, Loyalsock State Forest", "waterfalls"),
    ("West Branch Ketchum Run (12) (16130992211).jpg", "Autumn on Ketchum Run, Loyalsock State Forest", "waterfalls"),
    ("Fall Creek (Revisited) (1) (11659934673).jpg", "Fall Creek, Monroe County", "waterfalls"),
    ("Flickr - Nicholas T - Down 'n' Out.jpg", "Stairway Falls, Pike County", "waterfalls"),
    ("Devils Hole Creek (Revisited) (3) (28220173654).jpg", "Devils Hole Creek, Monroe County", "waterfalls"),
    ("Bushkill Falls, Pennsylvania (14953778802).jpg", "Bushkill Falls, Poconos", "waterfalls"),
    ("Pine Creek Pennsylvania Bend.jpg", "Pine Creek at dusk, Lycoming County", "lakes"),
    ("West Branch Research and Demonstration Forest (3) (27478357723).jpg", "West Branch forest from the Ritchie Trail", "forests"),
    ("Flickr - Nicholas T - Wolf Rocks (3).jpg", "Sunbeams from Wolf Rocks, Appalachian Trail", "mountains"),
    ("Pine Creek (14576906566).jpg", "Pine Creek, Tiadaghton State Forest", "lakes"),
    ("Kalbfleisch Road Vista (10433274465).jpg", "Kalbfleisch Road Vista, Tiadaghton State Forest", "forests"),
    ("Vista (1) (9353800537).jpg", "Storm light, Loyalsock State Forest", "forests"),
    ("Delaware Water Gap aerial view.jpg", "Delaware Water Gap", "lakes"),
    ("Flickr - Nicholas T - Golden Eagle Trail (2).jpg", "Pine Creek Gorge from the Golden Eagle Trail", "mountains"),
    ("Autumn Tones (5) (9991491786).jpg", "Autumn forest near Fritz Run, Monroe County", "forests"),
    ("Autumn Tones (2) (9991361845).jpg", "Autumn ferns, Monroe County", "forests"),
    ("Watershed Forest (4) (9779211416).jpg", "Fern forest, Clinton County", "forests"),
    ("Headwaters Pond (1) (9489668675).jpg", "Headwaters Pond, Monroe County", "forests"),
    ("Hemlock Palustrine Forest (2) (8585827903).jpg", "Hemlock forest, Nescopeck State Park", "forests"),
    ("Longwood Gardens Fountain - Longwood Gardens District.jpg", "Main Fountain, Longwood Gardens", "cities"),
    ("Tobyhanna Lake (1) (29474226403).jpg", "Tobyhanna Lake, Tobyhanna State Park", "lakes"),
    ("Flickr - Nicholas T - Beech Lake.jpg", "Beech Lake, Luzerne County", "lakes"),
    ("Flickr - Nicholas T - Fall.jpg", "Mill Pond, Monroe County", "lakes"),
    ("Flickr - Nicholas T - Warm 'n' Cool (1).jpg", "Frost at Minsi Lake, Northampton County", "lakes"),
    ("Bender Swamp (1) (9991565616).jpg", "Bender Swamp, Tobyhanna State Park", "lakes"),
    ("Ruth Zimmerman Natural Area (Autumn Visit) (2) (15514370062).jpg", "Antietam Creek headwaters, Berks County", "countryside"),
    ("The beautiful landscape of Valley Forge shows bright autumn colors in the meadows and the forests. (ad6229a7-0b51-4711-87d6-47406522249d).jpg", "Valley Forge meadow in autumn", "countryside"),
    ("Aughanbaugh Road Vista (Revisited) (6) (10395426296).jpg", "West Branch Susquehanna Valley", "countryside"),
    ("Penns Valley October 2021 008.jpg", "Penns Valley, Centre County", "countryside"),
    ("Benjamin Franklin Bridge, Philadelphia (49055788621).jpg", "Benjamin Franklin Bridge, Philadelphia", "cities"),
    ("Philadelphia skyline panorama.jpg", "Philadelphia skyline at sunset", "cities"),
    ("Philadelphia from the Delaware River.jpg", "Philadelphia from the Delaware River", "cities"),
    ("Philadelphia from Spring Garden Street Bridge July 2016.jpg", "Philadelphia from the Spring Garden Street Bridge", "cities"),
    ("Downtown Pittsburgh from Duquesne Incline in the morning.jpg", "Pittsburgh from the Duquesne Incline", "cities"),
]

# (region, area, photos). California and Pennsylvania were a choice of their own once, so their photos keep an area.
LISTS = [
    ("africa", None, AFRICA), ("asia", None, ASIA), ("europe", None, EUROPE), ("oceania", None, OCEANIA), ("south-america", None, SOUTH_AMERICA),
    ("north-america", None, NORTH_AMERICA), ("north-america", "california", CALIFORNIA), ("north-america", "pennsylvania", PENNSYLVANIA),
]


def get(params):
    req = urllib.request.Request(API + urllib.parse.urlencode(dict(params, format="json")), headers=UA)
    for _ in range(8):
        try:
            data = json.load(urllib.request.urlopen(req, timeout=60))
        except urllib.error.HTTPError as e:
            if e.code not in (429, 503):
                raise
            wait = int(e.headers.get("Retry-After") or 30) + 1
            print(f"Commons asked to wait {wait} s", file=sys.stderr)
            time.sleep(wait)
            continue
        if "error" in data:
            raise SystemExit("Commons: " + data["error"].get("info", "error"))
        return data
    raise SystemExit("Commons kept rate-limiting; try again in a few minutes.")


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
    """Photographer's name, without the Unsplash handle or the notes some Commons pages put around it."""
    name = clean(re.sub(r"<a[^>]*unsplash\.com/@[^>]*>.*?</a>", "", artist or "")) or clean(artist)
    name = re.sub(r"^This photo was taken by (.+?)\. Feel free .*", r"\1", name, flags=re.I)
    return re.split(r" (?:You are free to use|Camera location|This is a retouched picture)", name)[0]


def info(titles):
    out = {}
    for i in range(0, len(titles), 40):
        d = get(dict(action="query", titles="|".join("File:" + t for t in titles[i:i + 40]),
                     prop="imageinfo", iiprop="url|size|extmetadata", iiurlwidth=960))
        norm = {n["to"]: n["from"] for n in d["query"].get("normalized", [])}
        for p in d["query"]["pages"].values():
            if "imageinfo" in p:
                out[norm.get(p["title"], p["title"])[5:]] = p["imageinfo"][0]
        time.sleep(3)
    return out


def photo_id(title):
    """The file title in plain letters. Titles in other alphabets have hardly any, so theirs is a hash."""
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60]
    return slug if len(slug) > 11 else "photo-" + hashlib.md5(title.encode()).hexdigest()[:8]


def spread(photos):
    """Mix the regions evenly, so going from one photo to the next travels around the world."""
    left, out = {}, []
    for p in sorted(photos, key=lambda p: hashlib.md5(p["id"].encode()).hexdigest()):
        left.setdefault(p["region"], []).append(p)
    share = {r: len(ps) / len(photos) for r, ps in left.items()}
    while len(out) < len(photos):
        ready = [r for r in sorted(left) if left[r]]
        away = [r for r in ready if not out or r != out[-1]["region"]] or ready
        # the region furthest behind its share of the list so far
        due = max(away, key=lambda r: share[r] * (len(out) + 1) - sum(p["region"] == r for p in out))
        out.append(left[due].pop())
    return out


def main():
    entries = [(*photo, region, area) for region, area, photos in LISTS for photo in photos]
    meta = info([e[0] for e in entries])
    photos, problems, seen = [], [], set()
    for title, place, kind, region, area in entries:
        ii = meta.get(title)
        if not ii:
            problems.append(f"{title}: not found on Commons")
            continue
        em = ii.get("extmetadata", {})
        pid = photo_id(title)
        by = author(em.get("Artist", {}).get("value"))
        terms = clean(em.get("LicenseShortName", {}).get("value"))
        why = [unfit(ii["width"], ii["height"]),
               pid in seen and f"the id {pid} is taken",
               kind not in KINDS and f"{kind} is not a kind of scene",
               len(by) > 60 and f"the credit is more than a name: {by}",
               (not by or by.lower().startswith("unknown")) and "no photographer to credit",
               not LICENSES.fullmatch(terms) and f"the license {terms!r} is not one we use"]
        problems += [f"{title}: {w}" for w in why if w]
        seen.add(pid)
        preview = ii["thumburl"]
        photos.append({
            "id": pid,
            "title": place,
            "category": kind,
            "region": region,
            **({"area": area} if area else {}),
            "src": preview.replace("/960px-", "/3840px-") if ii["width"] > 3840 else ii["url"],
            "preview": preview,
            "author": by,
            "license": terms,
            "page": ii["descriptionurl"],
            "w": ii["width"], "h": ii["height"],
        })
    if problems:
        raise SystemExit("Nothing written. Fix these entries:\n" + "\n".join(problems))
    js = ("// Generated by tools/build_photos.py from Wikimedia Commons. Do not edit by hand.\n"
          "export const PHOTOS = " + json.dumps(spread(photos), indent=1, ensure_ascii=False) + ";\n")
    root = pathlib.Path(__file__).resolve().parent.parent
    (root / "extension/js/photos.js").write_text(js)
    print(f"wrote {len(photos)} photos")


if __name__ == "__main__":
    main()

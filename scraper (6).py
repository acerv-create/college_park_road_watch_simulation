import requests
from bs4 import BeautifulSoup
import json
import os
import re
import time
from datetime import datetime

SOURCES = {
    "purpleline": {
        "urls": ["https://www.purplelinemd.com/updates"],
        "label": "Purple Line MD Updates",
        "category": "driving",
        "default_status": "Caution",
        "color": "#F59E0B"
    },
    "dots": {
        "urls": [
            "https://dots.umd.edu/about-us/news-and-alerts",
            "https://dots.umd.edu/"
        ],
        "label": "UMD DOTS Alerts",
        "category": "driving",
        "default_status": "Delay",
        "color": "#3B82F6"
    },
    "facilities": {
        "urls": ["https://facilities.umd.edu/"],
        "label": "UMD Facilities Management",
        "category": "pedestrian",
        "default_status": "Caution",
        "color": "#F59E0B"
    },
    "alert": {
        "urls": ["https://alert.umd.edu/"],
        "label": "UMD Alert",
        "category": "driving",
        "default_status": "Closed",
        "color": "#E03A3E"
    }
}

INTERRUPTION_KEYWORDS = (
    "closure", "closed", "close", "detour", "reroute", "roadblock",
    "sidewalk", "walkway", "crosswalk", "footpath", "trail",
    "road", "lane", "street", "drive", "avenue", "ave", "boulevard", "blvd",
    "traffic shift", "lane shift", "blocked", "impassable", "restricted",
    "construction", "paving", "utility work", "trench", "excavation",
    "shuttle", "bus stop", "service alert", "disruption", "interruption",
    "emergency", "evacuation", "avoid area"
)

IGNORE_PHRASES = (
    "no active alerts", "no emergencies", "normal operations",
    "all systems normal", "skip to main", "privacy policy",
    "cookie", "subscribe", "sign up", "read more", "learn more"
)

# Fast local lookup for UMD buildings, lots, intersections, and College Park corridors
LANDMARK_COORDS = {
    "rossborough lane": (38.9838, -76.9355),
    "rossborough": (38.9838, -76.9355),
    "river road": (38.9795, -76.9295),
    "campus drive": (38.9880, -76.9435),
    "baltimore avenue": (38.9850, -76.9375),
    "baltimore ave": (38.9850, -76.9375),
    "route 1": (38.9850, -76.9375),
    "paint branch drive": (38.9908, -76.9395),
    "paint branch": (38.9908, -76.9395),
    "stadium drive": (38.9912, -76.9472),
    "regents drive": (38.9895, -76.9405),
    "presidential drive": (38.9918, -76.9455),
    "fieldhouse drive": (38.9922, -76.9430),
    "union lane": (38.9875, -76.9445),
    "library lane": (38.9862, -76.9442),
    "mowatt lane": (38.9822, -76.9448),
    "knox road": (38.9815, -76.9385),
    "college avenue": (38.9828, -76.9390),
    "college ave": (38.9828, -76.9390),
    "adelphi road": (38.9885, -76.9555),
    "university boulevard": (38.9965, -76.9370),
    "university blvd": (38.9965, -76.9370),
    "kenilworth avenue": (38.9788, -76.9210),
    "kenilworth ave": (38.9788, -76.9210),
    "stamp student union": (38.9881, -76.9447),
    "stamp": (38.9881, -76.9447),
    "mckeldin library": (38.9860, -76.9451),
    "mckeldin": (38.9860, -76.9451),
    "iribe": (38.9892, -76.9365),
    "xfinity center": (38.9955, -76.9415),
    "xfinity": (38.9955, -76.9415),
    "secu stadium": (38.9904, -76.9473),
    "eppley": (38.9935, -76.9450),
    "kim engineering": (38.9909, -76.9382),
    "clarice": (38.9906, -76.9502),
    "tawes": (38.9857, -76.9482),
    "hornbake": (38.9882, -76.9415),
    "lefrak": (38.9846, -76.9445),
    "tydings": (38.9845, -76.9428),
    "van munching": (38.9830, -76.9472),
    "college park metro": (38.9785, -76.9284),
    "metro": (38.9785, -76.9284),
    "lot 1": (38.9885, -76.9515),
    "lot 4": (38.9942, -76.9395),
    "lot 6": (38.9958, -76.9435),
    "lot 9": (38.9938, -76.9408),
    "lot 11": (38.9935, -76.9380),
    "lot z": (38.9888, -76.9495),
}

DEFAULT_CAMPUS_COORDS = (38.98715, -76.94345)
CACHE_FILE = "geocode_cache.json"

HEADERS = {
    "User-Agent": "CollegeParkRoadWatch/1.0 (https://github.com/acerv-create/college_park_road_watch_simulation)"
}

# Regex patterns to extract specific streets, buildings, intersections, and lots from notice text
LOCATION_PATTERNS = [
    # Intersections: "Campus Drive and Paint Branch Drive" / "Baltimore Ave & Rossborough Ln"
    re.compile(
        r"\b([A-Z][a-zA-Z0-9\s\-]{2,30}?(?:Drive|Dr|Road|Rd|Avenue|Ave|Lane|Ln|Street|St|Boulevard|Blvd|Way|Circle))\s+(?:and|&|at)\s+([A-Z][a-zA-Z0-9\s\-]{2,30}?(?:Drive|Dr|Road|Rd|Avenue|Ave|Lane|Ln|Street|St|Boulevard|Blvd|Way|Circle))\b"
    ),
    # Prepositional phrases: "on Campus Drive", "near McKeldin Library", "along River Road"
    re.compile(
        r"\b(?:on|along|near|at|around|between|outside|adjacent to|in front of)\s+([A-Z][a-zA-Z0-9\s\-'&]{3,45}?)(?=[,\.;:\)\]]|\s+(?:between|from|to|for|due|starting|beginning|through|until|will|is|are|has|have)\b|$)"
    ),
    # Explicit street/building/lot names anywhere in text
    re.compile(
        r"\b([A-Z][a-zA-Z0-9\s\-]{2,35}?(?:Drive|Dr|Road|Rd|Avenue|Ave|Lane|Ln|Street|St|Boulevard|Blvd|Hall|Building|Library|Center|Garage|Lot\s+[A-Z0-9]+))\b"
    ),
]


def load_geocode_cache():
    if os.path.exists(CACHE_FILE):
        try:
            with open(CACHE_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {}


def save_geocode_cache(cache):
    try:
        with open(CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(cache, f, indent=2)
    except Exception as e:
        print(f"Could not save geocode cache: {e}")


def extract_location_candidates(text):
    candidates = []
    seen = set()

    for idx, pattern in enumerate(LOCATION_PATTERNS):
        for match in pattern.finditer(text):
            if idx == 0:
                phrase = f"{match.group(1).strip()} & {match.group(2).strip()}"
            else:
                phrase = match.group(1).strip()

            phrase = re.sub(r"\s+", " ", phrase).strip(" ,.-")
            key = phrase.lower()
            if 4 <= len(phrase) <= 60 and key not in seen:
                seen.add(key)
                candidates.append(phrase)

    return candidates


def query_nominatim(place_query, cache):
    cache_key = place_query.lower().strip()
    if cache_key in cache:
        return tuple(cache[cache_key]) if cache[cache_key] else None

    try:
        params = {
            "format": "json",
            "q": f"{place_query}, College Park, MD",
            "viewbox": "-76.9680,39.0050,-76.9150,38.9720",
            "bounded": 1,
            "limit": 1
        }
        res = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params=params,
            headers=HEADERS,
            timeout=10
        )
        time.sleep(1.05)  # Respect Nominatim 1 req/sec rate limit
        if res.ok:
            results = res.json()
            if results:
                coords = (round(float(results[0]["lat"]), 5), round(float(results[0]["lon"]), 5))
                cache[cache_key] = list(coords)
                return coords
    except Exception as e:
        print(f"Nominatim lookup error for '{place_query}': {e}")

    cache[cache_key] = None
    return None


def infer_coordinates(text, cache):
    lower = text.lower()

    # 1. Check longest matching local UMD/College Park landmarks first
    for keyword in sorted(LANDMARK_COORDS.keys(), key=len, reverse=True):
        if keyword in lower:
            return LANDMARK_COORDS[keyword]

    # 2. Extract candidate place names/intersections and geocode via OpenStreetMap Nominatim
    for candidate in extract_location_candidates(text):
        coords = query_nominatim(candidate, cache)
        if coords:
            return coords

    return DEFAULT_CAMPUS_COORDS


def is_valid_interruption(text):
    lower = text.lower()
    if any(phrase in lower for phrase in IGNORE_PHRASES):
        return False
    return any(kw in lower for kw in INTERRUPTION_KEYWORDS)


def infer_status_and_color(text, default_status, default_color):
    lower = text.lower()
    if any(w in lower for w in ("closed", "closure", "roadblock", "blocked", "impassable", "emergency", "avoid area")):
        return "Closed", "#E03A3E"
    if any(w in lower for w in ("detour", "reroute", "shift", "sidewalk", "walkway", "crosswalk")):
        return "Detour", "#F59E0B"
    if any(w in lower for w in ("delay", "shuttle", "bus stop")):
        return "Delay", "#3B82F6"
    return default_status, default_color


def infer_category(text, default_category):
    lower = text.lower()
    has_ped = any(w in lower for w in ("sidewalk", "pedestrian", "walkway", "crosswalk", "footpath", "trail"))
    has_road = any(w in lower for w in ("road", "lane", "traffic", "driving", "detour", "shuttle", "bus"))
    if has_ped and not has_road:
        return "pedestrian"
    if has_road and not has_ped:
        return "driving"
    return default_category


def extract_items_from_soup(soup):
    items = []
    containers = soup.select(
        "article, .update-item, .news-item, .alert-item, .views-row, "
        ".alert, .banner, .node--type-alert, .callout, .announcement, "
        "[role='alert'], .emergency-alert, .site-alert"
    )
    for box in containers:
        heading = box.find(["h1", "h2", "h3", "h4", "strong", "a"])
        title = heading.get_text(" ", strip=True) if heading else ""
        paragraphs = [p.get_text(" ", strip=True) for p in box.find_all("p") if p.get_text(strip=True)]
        details = " ".join(paragraphs) if paragraphs else box.get_text(" ", strip=True)
        if not title and details:
            title = details[:90]
        if title:
            items.append((title, details))

    if not items:
        for tag in soup.select("h2, h3, h4, li a"):
            title = tag.get_text(" ", strip=True)
            parent_p = tag.find_next_sibling("p")
            details = parent_p.get_text(" ", strip=True) if parent_p else title
            if title:
                items.append((title, details))

    return items


def scrape_source(key, cfg, cache, used_coords):
    found = []
    seen_titles = set()

    for url in cfg["urls"]:
        try:
            res = requests.get(url, headers=HEADERS, timeout=12)
            if not res.ok:
                continue
            soup = BeautifulSoup(res.text, "html.parser")

            for noise in soup.select("nav, footer, script, style"):
                noise.decompose()

            for title, details in extract_items_from_soup(soup):
                clean_title = re.sub(r"\s+", " ", title).strip()
                clean_details = re.sub(r"\s+", " ", details).strip()

                if len(clean_title) < 8 or clean_title.lower() in seen_titles:
                    continue

                combined = f"{clean_title} {clean_details}"
                if not is_valid_interruption(combined):
                    continue

                seen_titles.add(clean_title.lower())
                lat, lng = infer_coordinates(combined, cache)

                # Slightly offset duplicate pins at identical coordinates so all markers remain clickable
                coord_key = (round(lat, 5), round(lng, 5))
                if coord_key in used_coords:
                    count = used_coords[coord_key]
                    lat = round(lat + (0.00018 * count), 5)
                    lng = round(lng + (0.00018 * count), 5)
                    used_coords[coord_key] = count + 1
                else:
                    used_coords[coord_key] = 1

                status, color = infer_status_and_color(combined, cfg["default_status"], cfg["color"])
                category = infer_category(combined, cfg["category"])

                found.append({
                    "id": f"{key}-{len(found)+1}",
                    "title": clean_title[:120],
                    "source": cfg["label"],
                    "category": category,
                    "status": status,
                    "severityColor": color,
                    "lat": lat,
                    "lng": lng,
                    "details": clean_details[:280],
                    "updated": datetime.now().strftime("Updated %b %d, %I:%M %p")
                })

                if len(found) >= 8:
                    break
        except Exception as e:
            print(f"Error scraping {cfg['label']} ({url}): {e}")

    return found


def update_all_notices():
    cache = load_geocode_cache()
    used_coords = {}
    all_notices = []

    for key, cfg in SOURCES.items():
        all_notices.extend(scrape_source(key, cfg, cache, used_coords))

    save_geocode_cache(cache)

    with open("notices.json", "w", encoding="utf-8") as f:
        json.dump(all_notices, f, indent=2)

    print(f"[{datetime.now()}] Wrote {len(all_notices)} live interruption notices to notices.json.")


if __name__ == "__main__":
    update_all_notices()

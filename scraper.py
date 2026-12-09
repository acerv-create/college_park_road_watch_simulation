import requests
from bs4 import BeautifulSoup
import json
import re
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

# Only keep entries explicitly describing road, sidewalk, transit, or campus access interruptions
INTERRUPTION_KEYWORDS = (
    "closure", "closed", "close", "detour", "reroute", "roadblock",
    "sidewalk", "walkway", "crosswalk", "footpath", "trail",
    "road", "lane", "street", "drive", "avenue", "ave", "boulevard", "blvd",
    "traffic shift", "lane shift", "blocked", "impassable", "restricted",
    "construction", "paving", "utility work", "trench", "excavation",
    "shuttle", "bus stop", "service alert", "disruption", "interruption",
    "emergency", "evacuation", "avoid area"
)

# Ignore boilerplate navigation or non-interruption status messages
IGNORE_PHRASES = (
    "no active alerts", "no emergencies", "normal operations",
    "all systems normal", "skip to main", "privacy policy",
    "cookie", "subscribe", "sign up", "read more", "learn more"
)

# College Park / UMD landmark coordinate lookup for geocoding scraped notices
LANDMARK_COORDS = [
    ("rossborough", (38.9838, -76.9355)),
    ("river road", (38.9795, -76.9295)),
    ("campus drive", (38.9880, -76.9435)),
    ("baltimore ave", (38.9850, -76.9375)),
    ("route 1", (38.9850, -76.9375)),
    ("paint branch", (38.9908, -76.9395)),
    ("stadium drive", (38.9912, -76.9472)),
    ("regents drive", (38.9895, -76.9405)),
    ("presidential", (38.9918, -76.9455)),
    ("fieldhouse", (38.9922, -76.9430)),
    ("union lane", (38.9875, -76.9445)),
    ("library lane", (38.9862, -76.9442)),
    ("mowatt", (38.9822, -76.9448)),
    ("knox", (38.9815, -76.9385)),
    ("college ave", (38.9828, -76.9390)),
    ("regents", (38.9895, -76.9405)),
    ("stamp", (38.9881, -76.9447)),
    ("mckeldin", (38.9860, -76.9451)),
    ("iribe", (38.9892, -76.9365)),
    ("xfinity", (38.9955, -76.9415)),
    ("metro", (38.9785, -76.9284)),
]

DEFAULT_CAMPUS_COORDS = (38.98715, -76.94345)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; CollegeParkRoadWatch/1.0)"
}


def is_valid_interruption(text):
    lower = text.lower()
    if any(phrase in lower for phrase in IGNORE_PHRASES):
        return False
    return any(kw in lower for kw in INTERRUPTION_KEYWORDS)


def infer_coordinates(text):
    lower = text.lower()
    for keyword, coords in LANDMARK_COORDS:
        if keyword in lower:
            return coords
    return DEFAULT_CAMPUS_COORDS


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
    # 1. Standard article / alert / Drupal / banner containers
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

    # 2. Fallback: scan standalone headings/links if no structured containers matched
    if not items:
        for tag in soup.select("h2, h3, h4, li a"):
            title = tag.get_text(" ", strip=True)
            parent_p = tag.find_next_sibling("p")
            details = parent_p.get_text(" ", strip=True) if parent_p else title
            if title:
                items.append((title, details))

    return items


def scrape_source(key, cfg):
    found = []
    seen_titles = set()

    for url in cfg["urls"]:
        try:
            res = requests.get(url, headers=HEADERS, timeout=12)
            if not res.ok:
                continue
            soup = BeautifulSoup(res.text, "html.parser")

            # Strip nav, header, and footer noise before parsing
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
                lat, lng = infer_coordinates(combined)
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
    all_notices = []
    for key, cfg in SOURCES.items():
        all_notices.extend(scrape_source(key, cfg))

    # Write exact live list (empty [] when zero interruptions exist — never add placeholders)
    with open("notices.json", "w", encoding="utf-8") as f:
        json.dump(all_notices, f, indent=2)

    print(f"[{datetime.now()}] Wrote {len(all_notices)} live interruption notices to notices.json.")


if __name__ == "__main__":
    update_all_notices()

extract_items_from_soup()

import requests
from bs4 import BeautifulSoup
import json
from datetime import datetime

SOURCES = {
    "purpleline": {
        "url": "https://www.purplelinemd.com/updates",
        "label": "Purple Line MD Updates",
        "category": "driving",
        "default_status": "Caution",
        "color": "#F59E0B"
    },
    "dots": {
        "url": "https://dots.umd.edu/about-us/news-and-alerts",
        "label": "UMD DOTS Alerts",
        "category": "driving",
        "default_status": "Delay",
        "color": "#3B82F6"
    },
    "facilities": {
        "url": "https://facilities.umd.edu/",
        "label": "UMD Facilities Management",
        "category": "pedestrian",
        "default_status": "Caution",
        "color": "#F59E0B"
    },
    "alert": {
        "url": "https://alert.umd.edu/",
        "label": "UMD Alert",
        "category": "driving",
        "default_status": "Closed",
        "color": "#E03A3E"
    }
}

DISRUPTION_KEYWORDS = (
    "closure", "closed", "detour", "construction", "road", "sidewalk",
    "lane", "shift", "alert", "emergency", "outage", "blocked",
    "shuttle", "delay", "work", "traffic", "pedestrian", "reroute"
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

def infer_coordinates(text):
    lower = text.lower()
    for keyword, coords in LANDMARK_COORDS:
        if keyword in lower:
            return coords
    return DEFAULT_CAMPUS_COORDS

def infer_status_and_color(text, default_status, default_color):
    lower = text.lower()
    if any(w in lower for w in ("closed", "closure", "blocked", "emergency")):
        return "Closed", "#E03A3E"
    if any(w in lower for w in ("detour", "reroute", "shift")):
        return "Detour", "#F59E0B"
    if "delay" in lower or "shuttle" in lower:
        return "Delay", "#3B82F6"
    return default_status, default_color

def infer_category(text, default_category):
    lower = text.lower()
    if any(w in lower for w in ("sidewalk", "pedestrian", "walkway", "crosswalk", "trail")):
        return "pedestrian"
    return default_category

def scrape_source(key, cfg):
    found = []
    try:
        res = requests.get(cfg["url"], headers=HEADERS, timeout=12)
        if not res.ok:
            return found
        soup = BeautifulSoup(res.text, "html.parser")
        seen_titles = set()

        candidates = soup.select(
            "article, .update-item, .news-item, .alert-item, .views-row, .alert, .banner, .node--type-alert"
        )
        for item in candidates:
            heading = item.find(["h1", "h2", "h3", "h4", "strong", "a"])
            if not heading:
                continue
            title = heading.get_text(" ", strip=True)
            if not title or len(title) < 6 or title.lower() in seen_titles:
                continue

            para = item.find("p")
            details = para.get_text(" ", strip=True) if para else title
            combined = f"{title} {details}"

            # Keep only genuine road/campus disruption notices
            if key != "alert" and not any(kw in combined.lower() for kw in DISRUPTION_KEYWORDS):
                continue

            seen_titles.add(title.lower())
            lat, lng = infer_coordinates(combined)
            status, color = infer_status_and_color(combined, cfg["default_status"], cfg["color"])
            category = infer_category(combined, cfg["category"])

            found.append({
                "id": f"{key}-{len(found)+1}",
                "title": title[:120],
                "source": cfg["label"],
                "category": category,
                "status": status,
                "severityColor": color,
                "lat": lat,
                "lng": lng,
                "details": details[:280],
                "updated": datetime.now().strftime("Updated %b %d, %I:%M %p")
            })
            if len(found) >= 5:
                break
    except Exception as e:
        print(f"Error scraping {cfg['label']}: {e}")
    return found

def update_all_notices():
    all_notices = []
    for key, cfg in SOURCES.items():
        all_notices.extend(scrape_source(key, cfg))

    with open("notices.json", "w", encoding="utf-8") as f:
        json.dump(all_notices, f, indent=2)

    print(f"[{datetime.now()}] Wrote {len(all_notices)} live notices to notices.json.")

if __name__ == "__main__":
    update_all_notices()

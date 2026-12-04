import requests
from bs4 import BeautifulSoup
import json
from datetime import datetime

SOURCES = {
    "purpleline": "https://www.purplelinemd.com/updates",
    "dots": "https://dots.umd.edu/about-us/news-and-alerts"
}

# Verified baseline closures/advisories used when live pages don't expose geocoded coordinates
BASELINE_NOTICES = [
    {
        "id": 1,
        "title": "Rossborough Lane Full Closure",
        "source": "Purple Line MD",
        "category": "driving",
        "status": "Closed",
        "severityColor": "#E03A3E",
        "lat": 38.9838,
        "lng": -76.9355,
        "details": "Long-term closure of Rossborough Lane between Baltimore Ave (US-1) and Diamondback Dr for drainage, roadway reconfiguration, and Baltimore Ave-UMD Station work.",
        "updated": "Active Closure"
    },
    {
        "id": 2,
        "title": "Campus Drive Traffic Shift (East)",
        "source": "Purple Line MD",
        "category": "driving",
        "status": "Caution",
        "severityColor": "#F59E0B",
        "lat": 38.9845,
        "lng": -76.9325,
        "details": "Temporary traffic shift on Campus Drive between Rossborough Lane and River Road. One lane each way and pedestrian pathway remain open.",
        "updated": "Active Shift"
    },
    {
        "id": 3,
        "title": "River Road Corridor Detours",
        "source": "Purple Line MD",
        "category": "pedestrian",
        "status": "Detour",
        "severityColor": "#F59E0B",
        "lat": 38.9795,
        "lng": -76.9295,
        "details": "Intermittent lane closures and pedestrian detours along the Purple Line alignment adjacent to River Road from College Park Metro to Kenilworth Ave.",
        "updated": "Active Notice"
    },
    {
        "id": 4,
        "title": "Campus Drive Live Rail Testing",
        "source": "UMD / Purple Line MD",
        "category": "pedestrian",
        "status": "Caution",
        "severityColor": "#3B82F6",
        "lat": 38.9882,
        "lng": -76.9425,
        "details": "Active Purple Line train testing along Campus Drive. Follow police and traffic control personnel at pedestrian crossings.",
        "updated": "Active Advisory"
    },
    {
        "id": 5,
        "title": "Paint Branch & Stadium Dr Work Zone",
        "source": "UMD Facilities",
        "category": "pedestrian",
        "status": "Caution",
        "severityColor": "#F59E0B",
        "lat": 38.9908,
        "lng": -76.9395,
        "details": "Construction activity near Paint Branch Drive and Stadium Drive (Zupnik Hall / Health & Human Sciences Complex). Watch for sidewalk shifts.",
        "updated": "Active Notice"
    }
]

def fetch_umd_dots():
    notices = []
    try:
        res = requests.get(SOURCES["dots"], timeout=10)
        soup = BeautifulSoup(res.text, 'html.parser')
        for item in soup.select('.news-item, .alert-item')[:3]:
            title = item.find(['h3', 'h4'])
            if title:
                notices.append({
                    "id": f"dots-{len(notices)+1}",
                    "title": title.get_text(strip=True),
                    "source": "UMD DOTS",
                    "category": "driving",
                    "status": "Delay",
                    "severityColor": "#3B82F6",
                    "lat": 38.9855,
                    "lng": -76.9360,
                    "details": "Active UMD DOTS transit or parking advisory.",
                    "updated": datetime.now().strftime("Checked %b %d")
                })
    except Exception as e:
        print(f"Error scraping DOTS: {e}")
    return notices

def update_all_notices():
    all_notices = list(BASELINE_NOTICES)
    all_notices.extend(fetch_umd_dots())

    with open('notices.json', 'w', encoding='utf-8') as f:
        json.dump(all_notices, f, indent=2)
    print(f"[{datetime.now()}] Successfully updated notices.json with {len(all_notices)} records.")

if __name__ == "__main__":
    update_all_notices()

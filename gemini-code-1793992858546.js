let activeMode = 'all';
let map, pathLayerGroup;
let notices = []; // Dynamic container for live notices

document.addEventListener('DOMContentLoaded', () => {
  map = L.map('map').setView([38.98715, -76.94345], 15);

    // Tap/click map to drop pinpoints immediately (auto-resets on 3rd tap)
  map.on('click', (e) => {
    if (pins.length >= 2) clearRouting();
    const label = pins.length === 0 ? 'Start' : 'Destination';
    pins.push(L.marker(e.latlng).addTo(map).bindPopup(label).openPopup());
    if (pins.length === 2) drawShortestRoute();
  });

  // Recalculate immediately if user switches Walk <-> Drive while pins are placed
  document.getElementById('travel-mode').addEventListener('change', () => {
    if (pins.length === 2) drawShortestRoute();
  });

  document.getElementById('clear-route').addEventListener('click', clearRouting);
  document.getElementById('search-btn').addEventListener('click', searchBuilding);
  document.getElementById('bldg-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') searchBuilding();
  });

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  pathLayerGroup = L.layerGroup().addTo(map);

  // Load live JSON output from scraper
  fetchLiveNotices();
  fetchCampusPaths();

  setTimeout(() => map.invalidateSize(), 300);
});

function fetchLiveNotices() {
  fetch('notices.json')
    .then(res => res.json())
    .then(data => {
      notices = data;
      renderNotices();
      renderMapMarkers();
    })
    .catch(err => {
      console.warn("Could not load dynamic notices.json:", err);
    });
}

const ORS_KEY = eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImI0MTU3YmJhZmIyYjQ5M2U4MzExYWNmZjgwMjU1Yjk2IiwiaCI6Im11cm11cjY0In0=;
let pins = [], routeLayer = null;

function clearRouting() {
  pins.forEach(p => map.removeLayer(p));
  pins = [];
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
}

async function drawShortestRoute() {
  if (routeLayer) map.removeLayer(routeLayer);
  const profile = document.getElementById('travel-mode').value; // 'foot-walking' prioritizes sidewalks/footways; 'driving-car' uses roads only

  // ~35m exclusion polygons around every active warning/notice so routes detour around them
  const avoidPolys = (typeof notices !== 'undefined' ? notices : [])
    .filter(n => n.lat && n.lng)
    .map(n => {
      const d = 0.00032;
      return [[[n.lng-d, n.lat-d], [n.lng+d, n.lat-d], [n.lng+d, n.lat+d], [n.lng-d, n.lat+d], [n.lng-d, n.lat-d]]];
    });

  const res = await fetch(`https://api.openrouteservice.org/v2/directions/${profile}/geojson`, {
    method: 'POST',
    headers: { 'Authorization': ORS_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      coordinates: pins.map(p => [p.getLatLng().lng, p.getLatLng().lat]),
      preference: 'shortest', // Forces shortest distance path
      options: avoidPolys.length ? { avoid_polygons: { type: 'MultiPolygon', coordinates: avoidPolys } } : {}
    })
  });

  const data = await res.json();
  if (data.features) {
    routeLayer = L.geoJSON(data, { style: { color: '#22c55e', weight: 5, opacity: 0.9 } }).addTo(map);
    map.fitBounds(routeLayer.getBounds(), { padding: [50, 50] });
  }
}

async function searchBuilding() {
  const q = document.getElementById('bldg-search').value.trim();
  if (!q) return;
  // Bounded to College Park viewbox so campus buildings rank first
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q + ' College Park MD')}&viewbox=-76.968,39.005,-76.915,38.972&bounded=1&limit=1`;
  const results = await (await fetch(url)).json();
  if (results[0]) {
    map.flyTo([+results[0].lat, +results[0].lon], 18);
  }
}

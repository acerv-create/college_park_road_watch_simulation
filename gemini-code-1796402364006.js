let activeMode = 'all';
let map, pathLayerGroup;
let notices = []; // Dynamic container for live notices

document.addEventListener('DOMContentLoaded', () => {
  // 1. Lock map bounds & zoom to College Park / UMD
  const collegeParkBounds = L.latLngBounds(
    [38.9720, -76.9680],
    [39.0050, -76.9150]
  );

  map = L.map('map', {
    center: [38.98715, -76.94345],
    zoom: 15,
    minZoom: 14,
    maxZoom: 19,
    maxBounds: collegeParkBounds,
    maxBoundsViscosity: 1.0
  });
  map.setMinZoom(14);
  map.setMaxBounds(collegeParkBounds);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    minZoom: 14,
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  // 2. Campus Search & Shortest-Path Routing
  const ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImI0MTU3YmJhZmIyYjQ5M2U4MzExYWNmZjgwMjU1Yjk2IiwiaCI6Im11cm11cjY0In0=';
  const CP_BBOX = '38.9720,-76.9680,39.0050,-76.9150';

  let campusBuildings = [];
  let startMarker = null, endMarker = null, routeLayer = null;

  // Auto-index every named building & landmark on the map
  async function loadMapBuildingNames() {
    const query = `[out:json][timeout:10];(nwr["building"]["name"](${CP_BBOX});nwr["amenity"]["name"](${CP_BBOX}););out center;`;
    const mirrors = [
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass-api.de/api/interpreter'
    ];

    for (const url of mirrors) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(query)
        });
        if (!res.ok) continue;
        const data = await res.json();
        const seen = new Set();
        const datalist = document.getElementById('umd-locations');

        data.elements.forEach(el => {
          const name = el.tags?.name;
          const lat = el.lat ?? el.center?.lat;
          const lng = el.lon ?? el.center?.lon;
          if (name && lat && lng && !seen.has(name)) {
            seen.add(name);
            campusBuildings.push({ name, coords: [lat, lng] });
            if (datalist) {
              const opt = document.createElement('option');
              opt.value = name;
              datalist.appendChild(opt);
            }
          }
        });
        return;
      } catch (_) { /* Try next mirror */ }
    }
  }
  loadMapBuildingNames();

  // Resolve searched building name from map index or Nominatim College Park fallback
  async function resolveCampusLocation(query) {
    const clean = query.trim().toLowerCase();
    if (!clean) return null;

    const match =
      campusBuildings.find(b => b.name.toLowerCase() === clean) ||
      campusBuildings.find(b => b.name.toLowerCase().includes(clean));
    if (match) return match;

    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&viewbox=-76.968,39.005,-76.915,38.972&bounded=1&limit=1`;
      const results = await (await fetch(url)).json();
      if (results[0]) {
        return { name: results[0].display_name.split(',')[0], coords: [+results[0].lat, +results[0].lon] };
      }
    } catch (_) {}
    return null;
  }

  function clearRouting() {
    if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
    if (endMarker) { map.removeLayer(endMarker); endMarker = null; }
    if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
    const sInput = document.getElementById('start-input');
    const eInput = document.getElementById('end-input');
    if (sInput) sInput.value = '';
    if (eInput) eInput.value = '';
  }

  // Draw shortest path in red (#ef4444) while detouring around active notices
  async function drawShortestRoute() {
    if (!startMarker || !endMarker) return;
    if (routeLayer) map.removeLayer(routeLayer);

    const modeEl = document.getElementById('travel-mode');
    const profile = modeEl ? modeEl.value : 'foot-walking';

    const avoidPolys = (typeof notices !== 'undefined' ? notices : [])
      .filter(n => n.lat && n.lng)
      .map(n => {
        const d = 0.00032;
        return [[[n.lng - d, n.lat - d], [n.lng + d, n.lat - d], [n.lng + d, n.lat + d], [n.lng - d, n.lat + d], [n.lng - d, n.lat - d]]];
      });

    const s = startMarker.getLatLng(), e = endMarker.getLatLng();
    try {
      const res = await fetch(`https://api.openrouteservice.org/v2/directions/${profile}/geojson`, {
        method: 'POST',
        headers: { 'Authorization': ORS_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coordinates: [[s.lng, s.lat], [e.lng, e.lat]],
          preference: 'shortest',
          options: avoidPolys.length ? { avoid_polygons: { type: 'MultiPolygon', coordinates: avoidPolys } } : {}
        })
      });

      const data = await res.json();
      if (data.features) {
        routeLayer = L.geoJSON(data, { style: { color: '#ef4444', weight: 5, opacity: 0.95 } }).addTo(map);
        map.fitBounds(routeLayer.getBounds(), { padding: [70, 70] });
      } else {
        console.error('ORS routing response:', data);
      }
    } catch (err) {
      console.error('Routing request failed:', err);
    }
  }

  async function handleGo() {
    const startVal = document.getElementById('start-input')?.value || '';
    const endVal = document.getElementById('end-input')?.value || '';

    const startLoc = await resolveCampusLocation(startVal);
    if (startLoc) {
      if (startMarker) map.removeLayer(startMarker);
      startMarker = L.marker(startLoc.coords).addTo(map).bindPopup(`Start: ${startLoc.name}`).openPopup();
      map.flyTo(startLoc.coords, 17);
    }

    const endLoc = await resolveCampusLocation(endVal);
    if (endLoc) {
      if (endMarker) map.removeLayer(endMarker);
      endMarker = L.marker(endLoc.coords).addTo(map).bindPopup(`Destination: ${endLoc.name}`).openPopup();
    }

    if (startMarker && endMarker) await drawShortestRoute();
  }

  // Tap/click map to set Start then Destination
  map.on('click', (e) => {
    if (startMarker && endMarker) clearRouting();
    if (!startMarker) {
      startMarker = L.marker(e.latlng).addTo(map).bindPopup('Start (Pinned)').openPopup();
      const sInput = document.getElementById('start-input');
      if (sInput) sInput.value = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
    } else {
      endMarker = L.marker(e.latlng).addTo(map).bindPopup('Destination (Pinned)').openPopup();
      const eInput = document.getElementById('end-input');
      if (eInput) eInput.value = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
      drawShortestRoute();
    }
  });

  // Bind UI buttons and inputs safely
  document.getElementById('go-btn')?.addEventListener('click', handleGo);
  document.getElementById('clear-btn')?.addEventListener('click', clearRouting);
  document.getElementById('travel-mode')?.addEventListener('change', () => {
    if (startMarker && endMarker) drawShortestRoute();
  });
  ['start-input', 'end-input'].forEach(id => {
    document.getElementById(id)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleGo();
    });
  });

  pathLayerGroup = L.layerGroup().addTo(map);

  // Load live JSON output from scraper
  fetchLiveNotices();

  setTimeout(() => map.invalidateSize(), 300);
});

function fetchLiveNotices() {
  fetch('notices.json')
    .then(res => res.json())
    .then(data => {
      notices = data;
      if (typeof renderNotices === 'function') renderNotices();
      if (typeof renderMapMarkers === 'function') renderMapMarkers();
    })
    .catch(err => {
      console.warn('Could not load dynamic notices.json:', err);
    });
}
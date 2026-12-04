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

  //routing??

  // --- CAMPUS SEARCH & SHORTEST-PATH ROUTING ---
  const ORS_KEY = 'YOUR_FREE_ORS_API_KEY'; // <-- Replace with your actual OpenRouteService key
  const CP_BBOX = '38.9720,-76.9680,39.0050,-76.9150';

  let campusBuildings = [];
  let startMarker = null, endMarker = null, routeLayer = null;

  // 1. Zero Manual Coordinates: auto-index every named building/landmark on the map
  async function loadMapBuildingNames() {
    const query = `[out:json][timeout:10];(nwr["building"]["name"](${CP_BBOX});nwr["amenity"]["name"](${CP_BBOX}););out center;`;
    const mirrors = [
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass-api.de/api/interpreter'
    ];

    for (const url of mirrors) {
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query) });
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
            const opt = document.createElement('option');
            opt.value = name;
            datalist.appendChild(opt);
          }
        });
        return;
      } catch (_) {}
    }
  }
  loadMapBuildingNames();

  // 2. Instant Autocomplete + Partial Matching + Nominatim College Park Fallback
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
    document.getElementById('start-input').value = '';
    document.getElementById('end-input').value = '';
  }

  // 3. Shortest Path in Red (#ef4444) avoiding road warnings
  async function drawShortestRoute() {
    if (!startMarker || !endMarker) return;
    if (routeLayer) map.removeLayer(routeLayer);

    const profile = document.getElementById('travel-mode').value;
    const avoidPolys = (typeof notices !== 'undefined' ? notices : [])
      .filter(n => n.lat && n.lng)
      .map(n => {
        const d = 0.00032;
        return [[[n.lng-d, n.lat-d], [n.lng+d, n.lat-d], [n.lng+d, n.lat+d], [n.lng-d, n.lat+d], [n.lng-d, n.lat-d]]];
      });

    const s = startMarker.getLatLng(), e = endMarker.getLatLng();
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
      alert('Route error: Check that your OpenRouteService API key is pasted into ORS_KEY.');
    }
  }

  async function handleGo() {
    const startLoc = await resolveCampusLocation(document.getElementById('start-input').value);
    if (startLoc) {
      if (startMarker) map.removeLayer(startMarker);
      startMarker = L.marker(startLoc.coords).addTo(map).bindPopup(`Start: ${startLoc.name}`).openPopup();
      map.flyTo(startLoc.coords, 17);
    }

    const endLoc = await resolveCampusLocation(document.getElementById('end-input').value);
    if (endLoc) {
      if (endMarker) map.removeLayer(endMarker);
      endMarker = L.marker(endLoc.coords).addTo(map).bindPopup(`Destination: ${endLoc.name}`).openPopup();
    }

    if (startMarker && endMarker) await drawShortestRoute();
  }

  map.on('click', (e) => {
    if (startMarker && endMarker) clearRouting();
    if (!startMarker) {
      startMarker = L.marker(e.latlng).addTo(map).bindPopup('Start (Pinned)').openPopup();
      document.getElementById('start-input').value = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
    } else {
      endMarker = L.marker(e.latlng).addTo(map).bindPopup('Destination (Pinned)').openPopup();
      document.getElementById('end-input').value = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
      drawShortestRoute();
    }
  });

  document.getElementById('go-btn').addEventListener('click', handleGo);
  document.getElementById('clear-btn').addEventListener('click', clearRouting);
  document.getElementById('travel-mode').addEventListener('change', () => {
    if (startMarker && endMarker) drawShortestRoute();
  });
  ['start-input', 'end-input'].forEach(id => {
    document.getElementById(id).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleGo();
    });
  });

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
// within document (EDITS HERE)

  const ORS_KEY = 'YOUR_FREE_ORS_API_KEY'; // Paste your ORS key here
  const CP_BBOX = '38.9720,-76.9680,39.0050,-76.9150'; // Matches your College Park bounds

  let campusBuildings = []; // Auto-populated from the map's OpenStreetMap data
  let startMarker = null, endMarker = null, routeLayer = null;

  // Change any existing Overpass footpath layer on the map to red
  if (typeof pathLayerGroup !== 'undefined') {
    pathLayerGroup.eachLayer(layer => {
      if (layer.setStyle) layer.setStyle({ color: '#ef4444' });
    });
  }

  // 1. Auto-load all named buildings/places visible on the College Park map
   async function loadMapBuildingNames() {
    const query = `[out:json][timeout:10];(nwr["building"]["name"](${CP_BBOX});nwr["amenity"]["name"](${CP_BBOX}););out center;`;
    const endpoints = [
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass-api.de/api/interpreter'
     ];

    for (const url of endpoints) {
      try {
      const res = await fetch(url, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(query)
        });
        if (!res.ok) continue; // Skip if 502/504 and try next mirror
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
            const opt = document.createElement('option');
            opt.value = name;
            datalist.appendChild(opt);
          }
        });
        return; // Stop once a mirror succeeds
      } catch (_) { /* Try next mirror */ }
    }
    console.warn('Overpass mirrors busy; live Nominatim building search remains active.');
  }
  loadMapBuildingNames();

  // 2. Find any searched name directly from map features (with Nominatim backup)
  async function resolveCampusLocation(query) {
    const clean = query.trim().toLowerCase();
    if (!clean) return null;
  
    // Check exact or partial match against names loaded directly from the map
    const match =
      campusBuildings.find(b => b.name.toLowerCase() === clean) ||
      campusBuildings.find(b => b.name.toLowerCase().includes(clean));
    if (match) return match;

    // Fallback to live OpenStreetMap search strictly inside College Park bounds
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&viewbox=-76.968,39.005,-76.915,38.972&bounded=1&limit=1`;
    const results = await (await fetch(url)).json();
    if (results[0]) {
      return { name: results[0].display_name.split(',')[0], coords: [+results[0].lat, +results[0].lon] };
    }
    return null;
  }
  
  function clearRouting() {
    if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
    if (endMarker) { map.removeLayer(endMarker); endMarker = null; }
    if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
    document.getElementById('start-input').value = '';
    document.getElementById('end-input').value = '';
  }

  async function drawShortestRoute() {
    if (!startMarker || !endMarker) return;
    if (routeLayer) map.removeLayer(routeLayer);

    const profile = document.getElementById('travel-mode').value;
    const avoidPolys = (typeof notices !== 'undefined' ? notices : [])
      .filter(n => n.lat && n.lng)
      .map(n => {
        const d = 0.00032;
        return [[[n.lng-d, n.lat-d], [n.lng+d, n.lat-d], [n.lng+d, n.lat+d], [n.lng-d, n.lat+d], [n.lng-d, n.lat-d]]];
      });

    const s = startMarker.getLatLng(), e = endMarker.getLatLng();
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
      map.fitBounds(routeLayer.getBounds(), { padding: [60, 60] });
    } else {
      alert('Could not find a clear route—check your ORS API key or active road closures.');
    }
  }

  async function handleGo() {
    const startLoc = await resolveCampusLocation(document.getElementById('start-input').value);
    if (startLoc) {
      if (startMarker) map.removeLayer(startMarker);
      startMarker = L.marker(startLoc.coords).addTo(map).bindPopup(`Start: ${startLoc.name}`).openPopup();
      map.flyTo(startLoc.coords, 17);
    }

    const endLoc = await resolveCampusLocation(document.getElementById('end-input').value);
    if (endLoc) {
      if (endMarker) map.removeLayer(endMarker);
      endMarker = L.marker(endLoc.coords).addTo(map).bindPopup(`Destination: ${endLoc.name}`).openPopup();
    }

    if (startMarker && endMarker) await drawShortestRoute();
  }

  map.on('click', (e) => {
    if (startMarker && endMarker) clearRouting();
    if (!startMarker) {
      startMarker = L.marker(e.latlng).addTo(map).bindPopup('Start (Pinned)').openPopup();
      document.getElementById('start-input').value = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
    } else {
      endMarker = L.marker(e.latlng).addTo(map).bindPopup('Destination (Pinned)').openPopup();
      document.getElementById('end-input').value = `${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`;
      drawShortestRoute();
    }
  });

  document.getElementById('go-btn').addEventListener('click', handleGo);
  document.getElementById('clear-btn').addEventListener('click', clearRouting);
  document.getElementById('travel-mode').addEventListener('change', () => {
    if (startMarker && endMarker) drawShortestRoute();
  });
  ['start-input', 'end-input'].forEach(id => {
    document.getElementById(id).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleGo();
    });
  });

  
}

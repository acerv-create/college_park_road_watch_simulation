const CAMPUS_CENTER = [38.98715, -76.94345];
const ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImI0MTU3YmJhZmIyYjQ5M2U4MzExYWNmZjgwMjU1Yjk2IiwiaCI6Im11cm11cjY0In0=';
const CP_BBOX = '38.9720,-76.9680,39.0050,-76.9150';

let activeMode = 'all';
let map, noticeMarkerGroup;
let campusBuildings = [];
let startMarker = null, endMarker = null, routeLayer = null;

// Fallback dataset (used only if notices.json cannot be fetched over HTTP)
const FALLBACK_NOTICES = [
  {
    id: 1,
    title: "Rossborough Lane Full Closure",
    source: "Purple Line MD",
    category: "driving",
    status: "Closed",
    severityColor: "#E03A3E",
    lat: 38.9838,
    lng: -76.9355,
    details: "Long-term closure of Rossborough Lane between Baltimore Ave (US-1) and Diamondback Dr for drainage, roadway reconfiguration, and Baltimore Ave-UMD Station work.",
    updated: "Active Closure"
  },
  {
    id: 2,
    title: "Campus Drive Traffic Shift (East)",
    source: "Purple Line MD",
    category: "driving",
    status: "Caution",
    severityColor: "#F59E0B",
    lat: 38.9845,
    lng: -76.9325,
    details: "Temporary traffic shift on Campus Drive between Rossborough Lane and River Road. One lane each way and pedestrian pathway remain open.",
    updated: "Active Shift"
  },
  {
    id: 3,
    title: "River Road Corridor Detours",
    source: "Purple Line MD",
    category: "pedestrian",
    status: "Detour",
    severityColor: "#F59E0B",
    lat: 38.9795,
    lng: -76.9295,
    details: "Intermittent lane closures and pedestrian detours along the Purple Line alignment adjacent to River Road from College Park Metro to Kenilworth Ave.",
    updated: "Active Notice"
  },
  {
    id: 4,
    title: "Campus Drive Live Rail Testing",
    source: "UMD / Purple Line MD",
    category: "pedestrian",
    status: "Caution",
    severityColor: "#3B82F6",
    lat: 38.9882,
    lng: -76.9425,
    details: "Active Purple Line train testing along Campus Drive. Follow police and traffic control personnel at pedestrian crossings.",
    updated: "Active Advisory"
  },
  {
    id: 5,
    title: "Paint Branch & Stadium Dr Work Zone",
    source: "UMD Facilities",
    category: "pedestrian",
    status: "Caution",
    severityColor: "#F59E0B",
    lat: 38.9908,
    lng: -76.9395,
    details: "Construction activity near Paint Branch Drive and Stadium Drive (Zupnik Hall / Health & Human Sciences Complex). Watch for sidewalk shifts.",
    updated: "Active Notice"
  }
];

let notices = [...FALLBACK_NOTICES];

// Fetch live updates from notices.json with cache-busting
async function fetchLiveNotices() {
  try {
    const res = await fetch(`notices.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const liveData = await res.json();
    if (Array.isArray(liveData)) {
      notices = liveData;
      renderNotices();
      renderMapMarkers();
    }
  } catch (err) {
    console.warn('Using built-in campus notices fallback:', err);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const collegeParkBounds = L.latLngBounds(
    [38.9720, -76.9680],
    [39.0050, -76.9150]
  );

  map = L.map('map', {
    center: CAMPUS_CENTER,
    zoom: 15,
    minZoom: 14,
    maxZoom: 19,
    maxBounds: collegeParkBounds,
    maxBoundsViscosity: 1.0,
    zoomControl: false
  });

  map.setMinZoom(14);
  map.setMaxBounds(collegeParkBounds);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    minZoom: 14,
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  noticeMarkerGroup = L.layerGroup().addTo(map);

  renderNotices();
  renderMapMarkers();
  fetchLiveNotices();
  loadMapBuildingNames();

  // Tap/click map to drop Start and Destination pins immediately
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

  // Routing & Search Controls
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

  // Recenter & Mobile Drawer Controls
  document.getElementById('recenter-btn')?.addEventListener('click', () => {
    map.flyTo(CAMPUS_CENTER, 15, { duration: 1.2 });
  });

  document.getElementById('mobile-toggle-btn')?.addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    if (sidebar) {
      sidebar.classList.toggle('hidden');
      sidebar.classList.toggle('flex');
      setTimeout(() => map.invalidateSize(), 310);
    }
  });

  setTimeout(() => map.invalidateSize(), 300);
});

// 1. Auto-index all named buildings & landmarks inside College Park bounds
async function loadMapBuildingNames() {
  const query = `[out:json][timeout:10];(nwr["building"]["name"](${CP_BBOX});nwr["amenity"]["name"](${CP_BBOX}););out center;`;
  const mirrors = [
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass-api.de/api/interpreter'
  ];
  const statusEl = document.getElementById('building-count');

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
      if (statusEl) statusEl.textContent = `${campusBuildings.length} Buildings Indexed`;
      return;
    } catch (_) {}
  }
  if (statusEl) statusEl.textContent = 'Live Search Active';
}

// 2. Resolve typed building name (Exact -> Partial -> Nominatim College Park Fallback)
async function resolveCampusLocation(query) {
  const clean = query.trim().toLowerCase();
  if (!clean) return null;

  const coordMatch = clean.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
  if (coordMatch) {
    return { name: 'Pinned Location', coords: [parseFloat(coordMatch[1]), parseFloat(coordMatch[2])] };
  }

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

// 3. Draw shortest path in red (#ef4444) while detouring around Closed roadblocks
async function drawShortestRoute() {
  if (!startMarker || !endMarker) return;
  if (routeLayer) map.removeLayer(routeLayer);

  const profile = document.getElementById('travel-mode')?.value || 'foot-walking';
  const avoidPolys = notices
    .filter(n => n.lat && n.lng && n.status === 'Closed')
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
      map.fitBounds(routeLayer.getBounds(), { padding: [80, 80] });
    } else {
      alert('Unable to calculate a clear route between those points.');
    }
  } catch (err) {
    console.error('Routing error:', err);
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
    if (!startLoc) map.flyTo(endLoc.coords, 17);
  }

  if (startMarker && endMarker) {
    await drawShortestRoute();
  }
}

// Render Active Notices in Sidebar
function renderNotices() {
  const container = document.getElementById('notices-list');
  const badge = document.getElementById('notice-badge');
  if (!container || !badge) return;
  container.innerHTML = '';

  const filtered = notices.filter(n => activeMode === 'all' || n.category === activeMode);
  badge.textContent = `${filtered.length} Active`;

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="text-center py-8 text-slate-500 text-xs">
        No active disruptions found for this mode.
      </div>
    `;
    return;
  }

  filtered.forEach(notice => {
    const card = document.createElement('div');
    card.className = "bg-slate-900 border border-slate-800 p-3.5 rounded-xl hover:border-slate-700 transition cursor-pointer space-y-1.5 shadow-sm group";
    
    card.onclick = () => {
      map.flyTo([notice.lat, notice.lng], 17, { duration: 1.2 });
      noticeMarkerGroup.eachLayer(layer => {
        if (layer.getLatLng().lat === notice.lat && layer.getLatLng().lng === notice.lng) {
          layer.openPopup();
        }
      });
    };

    const statusBg = notice.status === 'Closed' ? 'bg-red-950/90 text-red-300 border-red-800' : 
                     notice.status === 'Detour' ? 'bg-amber-950/90 text-amber-300 border-amber-800' : 
                     'bg-blue-950/90 text-blue-300 border-blue-800';

    card.innerHTML = `
      <div class="flex justify-between items-start">
        <h4 class="font-bold text-xs text-slate-200 group-hover:text-amber-400 transition">${notice.title}</h4>
        <span class="text-[9px] px-1.5 py-0.5 rounded font-extrabold uppercase border ${statusBg}">${notice.status}</span>
      </div>
      <p class="text-[11px] text-slate-400 leading-snug">${notice.details}</p>
      <div class="flex justify-between items-center text-[10px] text-slate-500 font-semibold pt-1">
        <span class="uppercase tracking-wider">Source: ${notice.source}</span>
        <span>${notice.updated || 'Active'}</span>
      </div>
    `;
    container.appendChild(card);
  });
}

// Render Custom Leaflet Markers on Map
function renderMapMarkers() {
  if (!noticeMarkerGroup) return;
  noticeMarkerGroup.clearLayers();
  const filtered = notices.filter(n => activeMode === 'all' || n.category === activeMode);

  filtered.forEach(n => {
    const color = n.severityColor || (n.status === 'Closed' ? '#E03A3E' : n.status === 'Detour' ? '#F59E0B' : '#3B82F6');
    const markerIcon = L.divIcon({
      className: 'custom-map-pin',
      html: `
        <div class="relative flex items-center justify-center">
          <div class="w-7 h-7 rounded-full border-2 border-slate-900 shadow-xl flex items-center justify-center font-bold text-xs text-white" style="background-color: ${color}">
            ${n.status === 'Closed' ? '!' : n.category === 'pedestrian' ? '🚶' : '🚗'}
          </div>
        </div>
      `,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });

    const popupContent = `
      <div class="p-1 space-y-1">
        <div class="font-bold text-sm text-slate-100">${n.title}</div>
        <div class="flex items-center space-x-2 text-xs">
          <span class="px-2 py-0.5 rounded text-white font-bold text-[10px] uppercase" style="background-color: ${color}">${n.status}</span>
          <span class="text-slate-400 text-[11px]">${n.source}</span>
        </div>
        <p class="text-xs text-slate-300 pt-1 leading-snug">${n.details}</p>
      </div>
    `;

    const marker = L.marker([n.lat, n.lng], { icon: markerIcon });
    marker.bindPopup(popupContent);
    noticeMarkerGroup.addLayer(marker);
  });
}

// Handle Travel Mode Button Toggles
function setMode(mode) {
  activeMode = mode;

  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.className = "mode-btn py-2 px-3 rounded-lg text-xs font-semibold border transition-all border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800 flex items-center justify-center space-x-1";
  });

  const activeBtn = document.getElementById(`btn-${mode}`);
  if (activeBtn) {
    activeBtn.className = "mode-btn py-2 px-3 rounded-lg text-xs font-bold border transition-all border-amber-400 bg-amber-400/10 text-amber-300 shadow-sm flex items-center justify-center space-x-1";
  }

  renderNotices();
  renderMapMarkers();
}

const CAMPUS_CENTER = [38.98715, -76.94345];
const ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImI0MTU3YmJhZmIyYjQ5M2U4MzExYWNmZjgwMjU1Yjk2IiwiaCI6Im11cm11cjY0In0=';
const CP_BBOX = '38.9720,-76.9680,39.0050,-76.9150';

// NEW: how each travel mode is drawn and routed (walking = dashed green, driving = solid blue)
const ROUTE_STYLES = {
  pedestrian: { label: 'Walk',  icon: '🚶', profile: 'foot-walking', color: '#22c55e', dash: '8,8' },
  driving:    { label: 'Drive', icon: '🚗', profile: 'driving-car',  color: '#3b82f6', dash: null }
};
// NEW: notice statuses that routes should go around ("Caution" and "Delay" are drawn but not avoided)
const AVOID_STATUSES = ['Closed', 'Detour'];
// NEW: default size of the avoid-zone around a notice pin (meters from the pin to each edge)
const DEFAULT_AVOID_RADIUS_M = 35;

let activeMode = 'all';
let map, noticeMarkerGroup;
let campusBuildings = [];
let startMarker = null, endMarker = null, routeLayer = null;
let routeInfo = null;      // NEW: distance/time summary box
let routeRequestId = 0;    // NEW: ignores results from outdated route requests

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
  routeRequestId++; // NEW: cancels any route that is still loading
  if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
  if (endMarker) { map.removeLayer(endMarker); endMarker = null; }
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
  if (routeInfo) { map.removeControl(routeInfo); routeInfo = null; }
  const sInput = document.getElementById('start-input');
  const eInput = document.getElementById('end-input');
  if (sInput) sInput.value = '';
  if (eInput) eInput.value = '';
}

// NEW: build the "avoid" zones for one travel mode from the active notices.
// A notice is avoided when its status is in AVOID_STATUSES and it belongs to that mode
// (category === mode, or the mode is listed in notice.avoidModes). Optional per-notice fields
// (e.g. in notices.json): avoid:false to skip, radius:<meters>, polygon:[[lat,lng],...] for an exact shape.
function buildAvoidPolygons(mode) {
  return notices
    .filter(n => n.lat && n.lng && n.avoid !== false && AVOID_STATUSES.includes(n.status) &&
                 (n.category === mode || (n.avoidModes || []).includes(mode)))
    .map(n => {
      if (Array.isArray(n.polygon) && n.polygon.length >= 3) {
        const ring = n.polygon.map(([la, lo]) => [lo, la]);
        ring.push(ring[0]);
        return [ring];
      }
      const m = n.radius || DEFAULT_AVOID_RADIUS_M;
      const dLat = m / 111320;
      const dLng = m / (111320 * Math.cos(n.lat * Math.PI / 180));
      return [[[n.lng - dLng, n.lat - dLat], [n.lng + dLng, n.lat - dLat], [n.lng + dLng, n.lat + dLat], [n.lng - dLng, n.lat + dLat], [n.lng - dLng, n.lat - dLat]]];
    });
}

// NEW: request one route from OpenRouteService; if the avoid-zones make the route impossible
// (e.g. the start/end sits inside one), retry without them and flag it.
async function fetchORSRoute(mode, s, e) {
  const request = async (polys) => {
    const res = await fetch(`https://api.openrouteservice.org/v2/directions/${ROUTE_STYLES[mode].profile}/geojson`, {
      method: 'POST',
      headers: { 'Authorization': ORS_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        coordinates: [[s.lng, s.lat], [e.lng, e.lat]],
        preference: 'shortest',
        options: polys.length ? { avoid_polygons: { type: 'MultiPolygon', coordinates: polys } } : {}
      })
    });
    const data = await res.json();
    if (!data.features) throw new Error(data.error?.message || 'No route found');
    return data;
  };

  const avoidPolys = buildAvoidPolygons(mode);
  try {
    return { data: await request(avoidPolys), avoided: avoidPolys.length, fallback: false };
  } catch (err) {
    if (!avoidPolys.length) throw err;
    return { data: await request([]), avoided: 0, fallback: true };
  }
}

// NEW: small distance/time box (bottom-left, above the zoom buttons)
function showRouteSummary(rows) {
  if (routeInfo) { map.removeControl(routeInfo); routeInfo = null; }
  if (!rows.length) return;
  routeInfo = L.control({ position: 'bottomleft' });
  routeInfo.onAdd = () => {
    const div = L.DomUtil.create('div', 'bg-slate-950/90 backdrop-blur border border-slate-800 rounded-xl p-2.5 text-xs text-slate-200 space-y-1 shadow-2xl');
    div.innerHTML = rows.map(r => `<div><span class="font-bold" style="color:${r.color}">${r.icon} ${r.label}</span> ${r.text}</div>`).join('');
    L.DomEvent.disableClickPropagation(div);
    return div;
  };
  routeInfo.addTo(map);
}

// 3. Draw routes synced to the sidebar mode buttons, going around closures/detours.
//    All Modes = walking (dashed green) + driving (solid blue); Walk or Drive = just that one.
async function drawShortestRoute() {
  if (!startMarker || !endMarker) return;
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
  if (routeInfo) { map.removeControl(routeInfo); routeInfo = null; }

  const requestId = ++routeRequestId;
  const modes = activeMode === 'all' ? ['driving', 'pedestrian'] : [activeMode];
  const s = startMarker.getLatLng(), e = endMarker.getLatLng();

  const results = await Promise.allSettled(modes.map(m => fetchORSRoute(m, s, e)));
  if (requestId !== routeRequestId) return; // a newer request (or Clear) replaced this one

  routeLayer = L.featureGroup().addTo(map);
  const rows = [];

  results.forEach((r, i) => {
    const st = ROUTE_STYLES[modes[i]];
    if (r.status !== 'fulfilled') {
      console.error('Routing error:', r.reason);
      rows.push({ ...st, text: 'no route found' });
      return;
    }
    const { data, avoided, fallback } = r.value;
    const feature = data.features[0];
    const latlngs = feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const miles = (feature.properties.summary.distance * 0.000621371).toFixed(1);
    const mins = Math.max(1, Math.round(feature.properties.summary.duration / 60));
    const note = fallback ? ' ⚠ could not avoid closures' : avoided ? ` ✓ avoids ${avoided} notice${avoided > 1 ? 's' : ''}` : '';

    // bubblingMouseEvents:false so tapping a route line doesn't drop a new pin
    L.polyline(latlngs, { color: st.color, weight: 5, opacity: 0.95, dashArray: st.dash, bubblingMouseEvents: false })
      .bindPopup(`${st.icon} ${st.label}: ${miles} mi · ${mins} min`)
      .addTo(routeLayer);
    rows.push({ ...st, text: `${miles} mi · ${mins} min${note}` });
  });

  if (routeLayer.getLayers().length) {
    map.fitBounds(routeLayer.getBounds(), { padding: [80, 80] });
    showRouteSummary(rows);
  } else {
    alert('Unable to calculate a clear route between those points.');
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

// Handle Travel Mode Button Toggles (also recalculates active route)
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

  if (startMarker && endMarker) {
    drawShortestRoute();
  }
}

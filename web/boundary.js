// Property-line map for the Landowners tab. Draws the owner's parcels (yellow) and the
// neighbors (white) live from the county's public parcel map, over USGS satellite imagery.
// Leaflet (BSD-2) is vendored in web/vendor/leaflet and only loaded the first time a map opens.
import { featureMatchesPid, parcelOids, parcelWhere } from './parcelQuery.js';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services';
let L = null, map = null, group = null, me = null, layersP = null, openId = 0;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = 'vendor/leaflet/leaflet.css';
  document.head.append(css);
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'vendor/leaflet/leaflet.js';
    s.onload = () => ok(window.L); s.onerror = () => fail(new Error('map library did not load'));
    document.head.append(s);
  });
}

// South Carolina's own statewide aerial survey (SC Revenue & Fiscal Affairs Office, flown winter 2023, about
// 6-inch detail). Leaf-off, so hardwoods show gray-brown and pines stay green. Public tiles hosted by Esri.
const SC_2023 = 'https://tiles.arcgis.com/tiles/RvqSyw3diI7dTKo5/arcgis/rest/services/SC_2023_RGB/MapServer/tile/{z}/{y}/{x}';
let base = null;
function initMap() {
  base = {
    'SC 2023 winter (sharpest)': L.tileLayer(SC_2023, { maxZoom: 20, maxNativeZoom: 19, attribution: 'SC RFA statewide imagery 2023' }),
    'Satellite (USGS, summer)': L.tileLayer(`${USGS}/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, maxNativeZoom: 16, attribution: 'USGS National Map' }),
    Topo: L.tileLayer(`${USGS}/USGSTopo/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 19, maxNativeZoom: 16, attribution: 'USGS National Map' }),
  };
  map = L.map('mapBox', { layers: [base['Satellite (USGS, summer)']], zoomControl: true, attributionControl: true });
  L.control.layers(base, null, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: true, metric: false }).addTo(map);
  group = L.layerGroup().addTo(map);
}
// SC land opens on the state's 2023 imagery; Georgia stays on USGS (the SC layer is blank outside SC).
function pickBase(state) {
  const want = base[state === 'SC' ? 'SC 2023 winter (sharpest)' : 'Satellite (USGS, summer)'];
  for (const layer of Object.values(base)) if (layer !== want && map.hasLayer(layer)) map.removeLayer(layer);
  if (!map.hasLayer(want)) map.addLayer(want);
}

// ArcGIS rings -> Leaflet lat/lon rings (the SVG even-odd fill handles holes and multi-part parcels).
const rings = (g) => (g?.rings || []).map((r) => r.map(([x, y]) => [y, x]));
function center(rs) {
  let a = 0, x = 0, y = 0;
  for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][1] * r[i][0] - r[i][1] * r[j][0];
    a += f; x += (r[j][1] + r[i][1]) * f; y += (r[j][0] + r[i][0]) * f;
  }
  return a ? [y / (3 * a), x / (3 * a)] : rs[0]?.[0];
}
const km = (a, b) => Math.hypot((a[0] - b[0]) * 111, (a[1] - b[1]) * 111 * Math.cos((a[0] * Math.PI) / 180));

async function query(url, params) {
  const q = new URLSearchParams({ f: 'json', outSR: '4326', returnGeometry: 'true', ...params });
  const r = await fetch(`${url}/query?${q}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'county map error');
  return j;
}
const oidOf = (j) => j.objectIdFieldName || (j.fields || []).find((f) => f.type === 'esriFieldTypeOID')?.name;

function addShape(found, seen, pieces, p, feat, of) {
  const rs = rings(feat.geometry);
  if (!rs.length) return;
  const oid = of ? feat.attributes?.[of] : null;
  const key = oid != null ? `${String(p.id)}:${oid}` : null;
  if (key && seen.has(key)) return;
  if (key) seen.add(key);
  const prev = found.get(p);
  found.set(p, prev ? prev.concat(rs) : rs);
  pieces.push(rs);
}

// Find this owner's parcels: stored object ids (all pieces when oids is present), then every
// county feature with the same parcel number, then the parcel's map point if the county
// renumbered its features since the last refresh.
async function ownerParcels(url, parcels, idFields = []) {
  const found = new Map();
  const pieces = [];
  const seen = new Set();
  const ids = [...new Set(parcels.flatMap(parcelOids))];
  if (ids.length) {
    const j = await query(url, { objectIds: ids.join(','), outFields: '*' });
    const of = oidOf(j);
    for (const f of j.features || []) {
      const oid = f.attributes?.[of];
      const p = parcels.find((x) => parcelOids(x).some((id) => String(id) === String(oid)));
      const rs = rings(f.geometry);
      if (!p || !rs.length) continue;
      // A stale object id can point at a different property; parcel-number lookup below still fills those in.
      if (p.lat != null && km(center(rs), [p.lat, p.lon]) > 3) continue;
      addShape(found, seen, pieces, p, f, of);
    }
  }
  if (idFields.length) {
    await Promise.all(parcels.filter((p) => p.id).map(async (p) => {
      const where = parcelWhere(idFields, p.id);
      if (!where) return;
      try {
        const j = await query(url, { where, outFields: '*' });
        const of = oidOf(j);
        for (const f of j.features || []) {
          if (!featureMatchesPid(f.attributes, idFields, p.id)) continue;
          addShape(found, seen, pieces, p, f, of);
        }
      } catch { /* oid / point lookup still used */ }
    }));
  }
  await Promise.all(parcels.filter((p) => !found.has(p) && p.lat != null).map(async (p) => {
    try {
      const j = await query(url, { geometry: `${p.lon},${p.lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: '*' });
      addShape(found, seen, pieces, p, j.features?.[0] || {}, oidOf(j));
    } catch { /* drawn as a pin below */ }
  }));
  found.pieces = pieces;
  return found;
}

async function neighbors(url, b, mine) {
  const pad = 0.6;
  const dy = (b.getNorth() - b.getSouth()) * pad + 0.003, dx = (b.getEast() - b.getWest()) * pad + 0.004;
  const j = await query(url, {
    geometry: [b.getWest() - dx, b.getSouth() - dy, b.getEast() + dx, b.getNorth() + dy].join(','),
    geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    outFields: '', maxAllowableOffset: '0.00003', resultRecordCount: '500',
  });
  const out = [];
  for (const f of j.features || []) {
    const rs = rings(f.geometry);
    if (!rs.length) continue;
    const c = center(rs);
    if (mine.some((m) => km(center(m), c) < 0.01)) continue;
    out.push(rs);
  }
  return out;
}

const gmaps = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;

export async function openBoundary(l) {
  const id = ++openId;
  const dlg = $('#mapDialog');
  $('#mapTitle').textContent = l.owner;
  $('#mapSub').textContent = `${l.acres.toLocaleString('en-US')} ac · ${l.county} Co., ${l.state}`;
  $('#mapMsg').textContent = 'Loading property lines…';
  $('#mapGoogle').href = l.center ? gmaps(l.center.lat, l.center.lon) : '#';
  if (!dlg.open) dlg.showModal();
  try {
    L = await loadLeaflet();
    if (!map) initMap();
  } catch (e) { $('#mapMsg').textContent = `Couldn't load the map (${e.message}).`; return; }
  if (me) { me.remove(); me = null; }
  pickBase(l.state);
  group.clearLayers();
  map.invalidateSize();
  const pts = l.parcels.filter((p) => p.lat != null).map((p) => [p.lat, p.lon]);
  if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.5), { maxZoom: 15 });
  else if (l.center) map.setView([l.center.lat, l.center.lon], 14);

  layersP ??= fetch('data/parcel-layers.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const layer = (await layersP)[l.countyId] || {};
  const url = layer.url;
  if (!url) { pins(l.parcels); $('#mapMsg').textContent = "This county's map isn't linked. Pins show each parcel's center."; return; }

  let found;
  try { found = await ownerParcels(url, l.parcels, layer.id || []); } catch (e) { found = new Map(); }
  if (id !== openId) return;
  const mine = found.pieces?.length ? found.pieces : [...found.values()];
  const drawn = L.featureGroup();
  for (const [p, rs] of found) {
    L.polygon(rs, { color: '#ffeb3b', weight: 3, fillColor: '#ffeb3b', fillOpacity: 0.12 })
      .bindTooltip(`Parcel ${esc(p.id)} · ${p.acres} ac`, { sticky: true }).addTo(drawn);
  }
  const missing = l.parcels.filter((p) => !found.has(p));
  drawn.addTo(group);
  pins(missing);
  if (mine.length) map.fitBounds(drawn.getBounds().pad(0.15));
  const parts = [`<b class="yl">Yellow</b> = this owner (${found.size} of ${l.parcels.length} parcel${l.parcels.length > 1 ? 's' : ''})`];
  if (missing.length) parts.push(`${missing.length} shown as pins (lines not found)`);
  $('#mapMsg').innerHTML = parts.join(' · ') + ' · loading neighbors…';
  if (!mine.length) { $('#mapMsg').textContent = "Couldn't get property lines from the county map right now. Pins show each parcel's center."; return; }

  try {
    const nb = await neighbors(url, drawn.getBounds(), mine);
    if (id !== openId) return;
    const ng = L.layerGroup(nb.map((rs) => L.polygon(rs, { color: '#fff', weight: 1.2, opacity: 0.8, fill: false, interactive: false })));
    ng.addTo(group);
    drawn.bringToFront();
    $('#mapMsg').innerHTML = parts.join(' · ') + ' · white = neighbors. Lines are the county tax map: close, not a survey.';
  } catch {
    $('#mapMsg').innerHTML = parts.join(' · ') + '. Lines are the county tax map: close, not a survey.';
  }
}

function pins(ps) {
  for (const p of ps) if (p.lat != null) {
    L.circleMarker([p.lat, p.lon], { radius: 7, color: '#ffeb3b', weight: 2, fillOpacity: 0.5 }).bindTooltip(`Parcel ${esc(p.id)} · ${p.acres} ac`).addTo(group);
  }
}

$('#mapMe').onclick = () => {
  if (!navigator.geolocation || !map) return;
  $('#mapMe').disabled = true;
  navigator.geolocation.getCurrentPosition((pos) => {
    $('#mapMe').disabled = false;
    const ll = [pos.coords.latitude, pos.coords.longitude];
    if (me) me.remove();
    me = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 2, fillColor: '#2196f3', fillOpacity: 1 }).bindTooltip('You').addTo(map);
    map.panTo(ll);
  }, () => { $('#mapMe').disabled = false; $('#mapMsg').textContent = 'Location not available (check location permission).'; }, { enableHighAccuracy: true, timeout: 15000 });
};
$('#mapClose').onclick = () => $('#mapDialog').close();

// ---------- printable parcel map (back of the letter) ----------
// A USGS satellite snapshot with the owner's parcels outlined, as HTML for the print page.
const merc = ([lat, lon]) => [lon * 20037508.34 / 180, Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) * 6378137];
export async function parcelMapHtml(l, { w = 900, h = 600 } = {}) {
  layersP ??= fetch('data/parcel-layers.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const layer = (await layersP)[l.countyId] || {};
  const url = layer.url;
  let shapes = [];
  if (url) { try { shapes = [...(await ownerParcels(url, l.parcels, layer.id || [])).values()].flat(); } catch { /* pins only */ } }
  const pins = l.parcels.filter((p) => p.lat != null).map((p) => [p.lat, p.lon]);
  const pts = shapes.length ? shapes.flat() : pins;
  if (!pts.length) return '';
  const xy = pts.map(merc);
  let [x0, y0, x1, y1] = [Math.min(...xy.map((p) => p[0])), Math.min(...xy.map((p) => p[1])), Math.max(...xy.map((p) => p[0])), Math.max(...xy.map((p) => p[1]))];
  const pad = Math.max(x1 - x0, y1 - y0) * 0.25 + 250; // meters
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  // Match the picture's shape so nothing stretches.
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let bw = x1 - x0, bh = y1 - y0;
  if (bw / bh > w / h) bh = bw * h / w; else bw = bh * w / h;
  x0 = cx - bw / 2; x1 = cx + bw / 2; y0 = cy - bh / 2; y1 = cy + bh / 2;
  const px = ([lat, lon]) => { const [x, y] = merc([lat, lon]); return [((x - x0) / bw * w).toFixed(1), ((y1 - y) / bh * h).toFixed(1)]; };
  const img = `${USGS}/USGSImageryOnly/MapServer/export?bbox=${x0},${y0},${x1},${y1}&bboxSR=3857&imageSR=3857&size=${w},${h}&format=jpg&f=image`;
  // In South Carolina, lay the state's 2023 six-inch aerial tiles over the USGS picture (sharper; USGS shows where a tile is missing).
  let tiles = '';
  if (l.state === 'SC') {
    const R = 20037508.34, z = Math.min(19, Math.ceil(Math.log2((156543.03392 * w * 2) / bw)));
    const span = (2 * R) / 2 ** z;
    const tx0 = Math.floor((x0 + R) / span), tx1 = Math.floor((x1 + R) / span), ty0 = Math.floor((R - y1) / span), ty1 = Math.floor((R - y0) / span);
    const parts = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const left = ((tx * span - R - x0) / bw) * 100, top = ((y1 - (R - ty * span)) / bh) * 100;
      parts.push(`<img src="${SC_2023.replace('{z}', z).replace('{y}', ty).replace('{x}', tx)}" alt="" onerror="this.remove()" style="left:${left.toFixed(3)}%;top:${top.toFixed(3)}%;width:${((span / bw) * 100).toFixed(3)}%;height:${((span / bh) * 100).toFixed(3)}%">`);
    }
    if (parts.length <= 120) tiles = `<div class="tiles">${parts.join('')}</div>`;
  }
  const paths = shapes.map((r) => `<path d="M${r.map(px).map((p) => p.join(',')).join('L')}Z"/>`).join('');
  const dots = shapes.length ? '' : pins.map((p) => { const [x, y] = px(p); return `<circle cx="${x}" cy="${y}" r="14"/>`; }).join('');
  const miles = (bw / 1609.34 * Math.cos((cy / 6378137) ? Math.atan(Math.sinh(cy / 6378137)) : 0)).toFixed(1);
  return `<figure class="pmap"><div class="pmap-box" style="aspect-ratio:${w}/${h}"><img src="${esc(img)}" alt="">${tiles}<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${paths}${dots}</svg></div></figure>`;
}

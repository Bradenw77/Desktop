// Aerial imagery helpers for the Property lines map. Kept free of Leaflet/DOM so
// the date pickers and tile URLs can be unit-tested.

export const NAIP_SERVER = 'https://apps.geo.fpac.usda.gov/geo-imagery/rest/services/naip/conus_naip/ImageServer';
export const ESRI_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const ESRI_META = 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/0';
export const SC_2023 = 'https://tiles.arcgis.com/tiles/RvqSyw3diI7dTKo5/arcgis/rest/services/SC_2023_RGB/MapServer/tile/{z}/{y}/{x}';
export const S2_STAC = 'https://earth-search.aws.element84.com/v1/search';
export const S2_TILER = 'https://titiler.xyz/cog/tiles/WebMercatorQuad/{z}/{x}/{y}.png';
export const PC_STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';

export const IMAGERY_LAYERS = [
  { id: 'naip', label: 'NAIP 2025' },
  { id: 'esri', label: 'Esri' },
  { id: 'sc2023', label: 'SC Winter', scOnly: true },
  { id: 's2', label: 'Sentinel-2' },
];

export function layersForState(state) {
  return IMAGERY_LAYERS.filter((layer) => !layer.scOnly || state === 'SC');
}

export function formatDay(value) {
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function ymdToUtc(n) {
  const s = String(n ?? '');
  if (!/^\d{8}$/.test(s)) return null;
  const dt = new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function tileBBox3857(x, y, z) {
  const R = 20037508.342789244;
  const span = (2 * R) / 2 ** z;
  const xmin = -R + x * span;
  const ymax = R - y * span;
  return [xmin, ymax - span, xmin + span, ymax];
}

export function naipTileUrl(x, y, z, size = 256) {
  const [xmin, ymin, xmax, ymax] = tileBBox3857(x, y, z);
  const q = new URLSearchParams({
    f: 'image', format: 'jpg', bbox: `${xmin},${ymin},${xmax},${ymax}`,
    bboxSR: '3857', imageSR: '3857', size: `${size},${size}`,
  });
  return `${NAIP_SERVER}/exportImage?${q}`;
}

export function pickNaipCapture(features, state) {
  const dated = (features || [])
    .map((f) => f.attributes || f)
    .filter((a) => a?.year_ts && a?.QQDATE);
  if (!dated.length) return null;
  const same = state ? dated.filter((a) => a.ST === state) : dated;
  const pool = (same.length ? same : dated).slice().sort((a, b) => (b.QQDATE || 0) - (a.QQDATE || 0));
  const hit = pool[0];
  return { year: hit.year_ts, date: new Date(hit.QQDATE), state: hit.ST, name: hit.Name };
}

export function pickEsriCapture(features) {
  const rows = (features || [])
    .map((f) => f.attributes || f)
    .filter((a) => a && a.SRC_DATE && a.SRC_DATE !== 'Null');
  if (!rows.length) return null;
  const hi = rows.filter((a) => Number(a.MaxMapLevel) >= 12 || a.MinMapLevel == null);
  const pool = (hi.length ? hi : rows).slice().sort((a, b) => Number(b.SRC_DATE) - Number(a.SRC_DATE));
  const hit = pool[0];
  const date = ymdToUtc(hit.SRC_DATE) || (hit.SRC_DATE2 ? new Date(hit.SRC_DATE2) : null);
  if (!date || Number.isNaN(date.getTime())) return null;
  return { date, source: hit.NICE_NAME || hit.NICE_DESC || '', resolution: hit.SRC_RES };
}

export function pickSentinelScene(features, { maxCloud = 20, fallbackCloud = 45 } = {}) {
  const scenes = (features || []).map((f) => ({
    id: f.id,
    datetime: f.properties?.datetime,
    cloud: f.properties?.['eo:cloud_cover'],
    visual: f.assets?.visual?.href || f.assets?.rendered_preview?.href,
    bbox: f.bbox,
  })).filter((s) => s.visual && s.datetime);
  scenes.sort((a, b) => String(b.datetime).localeCompare(String(a.datetime)));
  return scenes.find((s) => (s.cloud ?? 100) <= maxCloud)
    || scenes.find((s) => (s.cloud ?? 100) <= fallbackCloud)
    || scenes[0]
    || null;
}

export function recentWindow(days = 90, now = new Date()) {
  const end = new Date(now);
  const start = new Date(end.getTime() - days * 86400000);
  return `${start.toISOString()}/${end.toISOString()}`;
}

export function sentinelTileUrl(visualHref) {
  const q = new URLSearchParams({ url: visualHref, color_formula: 'gamma rgb 1.8' });
  return `${S2_TILER}?${q}`;
}

export function pcTileUrl(itemId) {
  return `https://planetarycomputer.microsoft.com/api/data/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(itemId)}/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?assets=visual`;
}

async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'imagery metadata error');
  return j;
}

export async function fetchNaipCapture(lat, lon, state) {
  const q = new URLSearchParams({
    f: 'json',
    geometry: JSON.stringify({ x: lon, y: lat, spatialReference: { wkid: 4326 } }),
    geometryType: 'esriGeometryPoint',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'Name,year_ts,ST,QQDATE',
    returnGeometry: 'false',
    where: 'year_ts IS NOT NULL',
  });
  const j = await getJSON(`${NAIP_SERVER}/query?${q}`);
  return pickNaipCapture(j.features, state);
}

export async function fetchEsriCapture(lat, lon) {
  const q = new URLSearchParams({
    f: 'json',
    where: '1=1',
    outFields: 'SRC_DATE,SRC_DATE2,SRC_RES,NICE_NAME,NICE_DESC,MinMapLevel,MaxMapLevel',
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: 'false',
  });
  const j = await getJSON(`${ESRI_META}/query?${q}`);
  return pickEsriCapture(j.features);
}

export async function fetchSentinelScene(lat, lon, { days = 90 } = {}) {
  const pad = 0.02;
  const q = new URLSearchParams({
    collections: 'sentinel-2-l2a',
    bbox: `${lon - pad},${lat - pad},${lon + pad},${lat + pad}`,
    datetime: recentWindow(days),
    limit: '20',
  });
  const j = await getJSON(`${S2_STAC}?${q}`);
  const scene = pickSentinelScene(j.features);
  if (scene) return { ...scene, tiler: 'earth-search' };
  return fetchPcSentinelScene(lat, lon, { days });
}

export async function fetchPcSentinelScene(lat, lon, { days = 90 } = {}) {
  const pad = 0.02;
  const j = await getJSON(PC_STAC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      collections: ['sentinel-2-l2a'],
      bbox: [lon - pad, lat - pad, lon + pad, lat + pad],
      datetime: recentWindow(days),
      limit: 20,
      sortby: [{ field: 'datetime', direction: 'desc' }],
    }),
  });
  const scene = pickSentinelScene(j.features);
  return scene ? { ...scene, tiler: 'planetary-computer' } : null;
}

export function sceneTileUrl(scene) {
  if (!scene) return '';
  if (scene.tiler === 'planetary-computer') return pcTileUrl(scene.id);
  return sentinelTileUrl(scene.visual);
}

export function vintageLabel(layerId, info) {
  if (layerId === 'naip') {
    if (info?.date) return `Flown ${formatDay(info.date)}`;
    return 'USDA 2025 aerial';
  }
  if (layerId === 'esri') {
    if (info?.date) return `Captured ${formatDay(info.date)}`;
    return 'Capture date unavailable';
  }
  if (layerId === 'sc2023') return 'Winter 2023 · leaf-off 6-inch';
  if (layerId === 's2') {
    if (info?.datetime) {
      const cloud = info.cloud != null ? ` · ${Math.round(info.cloud)}% cloud` : '';
      return `Pass ${formatDay(info.datetime)}${cloud}`;
    }
    return info?.error || 'Looking up latest pass…';
  }
  return '';
}

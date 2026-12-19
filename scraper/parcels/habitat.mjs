// Habitat read for one parcel polygon: NLCD land cover (Esri-hosted USGS Annual NLCD, 30 m) and
// USGS NHD streams crossing the parcel. Each 30 m pixel is 0.2224 acres.
import { getJSON } from './arcgis.mjs';

const NLCD = 'https://di-nlcd.img.arcgis.com/arcgis/rest/services/USA_NLCD_Annual_LandCover/ImageServer';
const NHD = 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/6';

export const NLCD_CLASSES = {
  11: 'water', 21: 'developed', 22: 'developed', 23: 'developed', 24: 'developed', 31: 'barren',
  41: 'hardwoods', 42: 'pines', 43: 'mixed woods', 52: 'shrub/cutover', 71: 'grass', 81: 'pasture/hay', 82: 'crops',
  90: 'wooded swamp', 95: 'marsh',
};

export async function landCover(geom) {
  const g = JSON.stringify({ ...geom, spatialReference: { wkid: 4326 } });
  const j = await getJSON(`${NLCD}/computeHistograms`, { geometry: g, geometryType: 'esriGeometryPolygon', f: 'json' });
  const h = j.histograms?.[0];
  if (!h) return null;
  const start = Math.round(h.min + 0.5);
  const groups = {};
  let total = 0;
  h.counts.forEach((n, i) => {
    const cls = NLCD_CLASSES[start + i];
    if (!n || !cls) return;
    groups[cls] = (groups[cls] || 0) + n;
    total += n;
  });
  if (!total) return null;
  const pct = {};
  for (const [k, v] of Object.entries(groups)) pct[k] = Math.round((v / total) * 100);
  return pct;
}

export async function streams(geom) {
  const g = JSON.stringify({ ...geom, spatialReference: { wkid: 4326 } });
  const j = await getJSON(`${NHD}/query`, {
    geometry: g, geometryType: 'esriGeometryPolygon', spatialRel: 'esriSpatialRelIntersects', inSR: '4326',
    outFields: 'gnis_name,ftype', returnGeometry: 'false', f: 'json',
  });
  const names = new Set();
  let count = 0;
  for (const f of j.features || []) {
    const ft = f.attributes.ftype ?? f.attributes.FTYPE;
    if (ft === 558) continue; // artificial path through a lake or river polygon
    count++;
    const n = f.attributes.gnis_name ?? f.attributes.GNIS_NAME;
    if (n) names.add(n);
  }
  for (const f of j.features || []) {
    const n = f.attributes.gnis_name ?? f.attributes.GNIS_NAME;
    if (n && /river/i.test(n)) names.add(n);
  }
  return { count, names: [...names].slice(0, 4) };
}

export async function habitatFor(geom) {
  const [cover, water] = await Promise.all([landCover(geom).catch(() => null), streams(geom).catch(() => null)]);
  return { cover, water, at: new Date().toISOString().slice(0, 10) };
}

// Combine several parcels' readings, weighted by acres.
export function combineCover(parts) {
  const acc = {};
  let w = 0;
  for (const { cover, acres } of parts) {
    if (!cover) continue;
    for (const [k, v] of Object.entries(cover)) acc[k] = (acc[k] || 0) + v * acres;
    w += acres;
  }
  if (!w) return null;
  const out = {};
  for (const [k, v] of Object.entries(acc)) {
    const p = Math.round(v / w);
    if (p > 0) out[k] = p;
  }
  return out;
}

export function woodsPct(c) {
  if (!c) return null;
  return (c.hardwoods || 0) + (c.pines || 0) + (c['mixed woods'] || 0) + (c['wooded swamp'] || 0) + (c['shrub/cutover'] || 0);
}

// Hunting-habitat groups. NLCD calls recently cut pine "grass" or "shrub", so both count as clear-cut/young growth.
export function habitatMix(c) {
  if (!c) return null;
  const g = (k) => c[k] || 0;
  return {
    pines: g('pines'),
    hard: g('hardwoods') + g('mixed woods') + g('wooded swamp'),
    fields: g('crops') + g('pasture/hay'),
    cut: g('shrub/cutover') + g('grass'),
  };
}

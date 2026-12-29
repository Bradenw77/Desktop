// ThinkGIS (WTH) parcel maps, used where a county publishes parcels here instead of ArcGIS REST.
// Allendale County SC: https://allendalesc.wthgis.com  parcels layer dsid 1338.
import { setTimeout as sleep } from 'node:timers/promises';

const UA = 'lease-scout-landowners/1.0 (+https://github.com/Bradenw77/Desktop)';
const WINDOW_ZOOM = 19;

async function getText(url, { tries = 4, timeout = 60000 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal }).finally(() => clearTimeout(t));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      err = e;
      await sleep(800 * (i + 1));
    }
  }
  throw err;
}

export function windowPointToLonLat(wx, wy) {
  const x = wx / (2 ** WINDOW_ZOOM);
  const y = wy / (2 ** WINDOW_ZOOM);
  const lon = (x - 128) / (256 / 360);
  const latRadians = (y - 128) / (-(256 / (2 * Math.PI)));
  const lat = (2 * Math.atan(Math.exp(latRadians)) - Math.PI / 2) / (Math.PI / 180);
  return [lon, lat];
}

// ThinkGIS poly strings are delta-encoded window coordinates at zoom 19.
export function parseThinkGisPoly(geomStr) {
  const parts = String(geomStr || '').split(',');
  if (parts.length < 6) return null;
  const pointCount = Math.floor((parts.length - 2) / 2);
  const xs = [Number(parts[2])];
  const ys = [Number(parts[3])];
  if (!Number.isFinite(xs[0]) || !Number.isFinite(ys[0])) return null;
  for (let i = 1; i < pointCount; i++) {
    xs.push(xs[i - 1] + Number(parts[2 + i * 2]));
    ys.push(ys[i - 1] + Number(parts[3 + i * 2]));
  }
  const ring = xs.map((x, i) => windowPointToLonLat(x, ys[i]));
  if (ring.length < 3) return null;
  const [fx, fy] = ring[0], [lx, ly] = ring[ring.length - 1];
  if (fx !== lx || fy !== ly) ring.push([fx, fy]);
  return ring;
}

export function parseThinkGisFeature(xml) {
  const fields = {};
  for (const m of String(xml).matchAll(/class=ftrfld>(.*?)<\/td><td class=ftrval>(.*?)<\/td>/g)) {
    const key = m[1].replace(/<[^>]+>/g, '').trim();
    const val = m[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
    fields[key] = val;
  }
  const rings = [...String(xml).matchAll(/<poly>(.*?)<\/poly>/g)].map((m) => parseThinkGisPoly(m[1])).filter(Boolean);
  return { fields, geometry: rings.length ? { rings } : null };
}

function parseIndexHeader(xml) {
  const raw = (String(xml).match(/<bigTable><!\[CDATA\[(.*?)\]\]>/) || [])[1] || '';
  const parts = raw.split('|');
  const count = Number(parts[2]) || 0;
  const fields = [];
  for (let i = 4; i < parts.length; i += 2) fields.push(parts[i]);
  return { count, fields };
}

function parseFeatureRows(text, fields) {
  const rows = [];
  for (const rec of String(text).split('\x1e')) {
    if (!rec.trim()) continue;
    const cols = rec.split('\x1f');
    const oid = Number(cols[1]);
    if (!Number.isFinite(oid)) continue;
    const a = { OBJECTID: oid };
    fields.forEach((name, i) => { a[name] = (cols[i + 2] ?? '').trim(); });
    rows.push({ oid, a, c: null });
  }
  return rows;
}

export async function queryAllThinkGis(county) {
  const base = county.url.replace(/\/$/, '');
  const dsid = county.dsid;
  const header = parseIndexHeader(await getText(`${base}/tgis/index.ashx?action=layerIndex&dsid=${dsid}`));
  const byOid = new Map();
  const page = 500;
  for (let i1 = 0; i1 < Math.max(header.count, 1) + page; i1 += page) {
    const text = await getText(`${base}/tgis/index.ashx?action=getFtrs&dsid=${dsid}&i1=${i1}&cnt=${page}`);
    const rows = parseFeatureRows(text, header.fields);
    if (!rows.length) break;
    for (const row of rows) byOid.set(row.oid, row);
    if (rows.length < page && byOid.size >= header.count) break;
  }
  return { rows: [...byOid.values()], oidField: 'OBJECTID', info: { editingInfo: null, thinkgisCount: header.count } };
}

export async function geometriesThinkGis(county, ids) {
  const base = county.url.replace(/\/$/, '');
  const dsid = county.dsid;
  const map = new Map();
  for (const id of ids) {
    try {
      const xml = await getText(`${base}/tgis/getftr.aspx?D=${dsid}&F=${id}&Z=0`);
      const feat = parseThinkGisFeature(xml);
      if (feat.geometry) map.set(id, feat.geometry);
    } catch { /* skip a missing feature */ }
  }
  return map;
}

export async function featureByParcelThinkGis(county, pid) {
  const base = county.url.replace(/\/$/, '');
  const q = encodeURIComponent(String(pid || '').trim());
  if (!q) return null;
  const text = await getText(`${base}/tgis/search.ashx?S=${q}&M=${county.mapId}&U=${Date.now()}`);
  const hit = text.split(/\r?\n/).map((ln) => ln.split('\x1f')).find((p) => p.length >= 3 && String(p[1]) === String(county.dsid));
  if (!hit) return null;
  const xml = await getText(`${base}/tgis/getftr.aspx?D=${county.dsid}&F=${hit[2]}&Z=0`);
  return parseThinkGisFeature(xml);
}

// Approximate acres from WGS84 rings (good enough to size a hunting tract).
export function ringAcres(rings) {
  let area = 0;
  for (const ring of rings || []) {
    if (!ring || ring.length < 4) continue;
    const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const mLat = 111320, mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      a += (ring[j][0] * mLon) * (ring[i][1] * mLat) - (ring[i][0] * mLon) * (ring[j][1] * mLat);
    }
    area += Math.abs(a) / 2;
  }
  return area / 4046.8564224;
}

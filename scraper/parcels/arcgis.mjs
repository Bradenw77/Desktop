// Minimal ArcGIS REST client: paged attribute queries and geometry by object id, with retries.
import { setTimeout as sleep } from 'node:timers/promises';

const UA = 'lease-scout-landowners/1.0 (+https://github.com/Bradenw77/Desktop)';

export async function getJSON(url, body, { tries = 4, timeout = 60000 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout); // covers the whole response, body included
      const j = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { 'User-Agent': UA, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        body: body ? new URLSearchParams(body).toString() : undefined,
        signal: ctl.signal,
      }).then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); }).finally(() => clearTimeout(t));
      if (j.error) throw new Error(`ArcGIS ${j.error.code}: ${j.error.message} ${(j.error.details || []).join(' ')}`);
      return j;
    } catch (e) {
      err = e;
      await sleep(1500 * (i + 1));
    }
  }
  throw err;
}

export async function layerInfo(url) {
  return getJSON(`${url}?f=json`);
}

// All rows matching `where`, attributes plus a WGS84 centroid.
export async function queryAll(url, { where = '1=1', outFields = '*', pageSize, extra = {} } = {}) {
  const info = await layerInfo(url);
  const oid = info.objectIdField || (info.fields || []).find((f) => f.type === 'esriFieldTypeOID')?.name || 'OBJECTID';
  const size = Math.min(pageSize || info.maxRecordCount || 1000, 2000);
  const out = [];
  for (let offset = 0; ; offset += size) {
    const j = await getJSON(`${url}/query`, {
      where, outFields, returnGeometry: 'false', ...(/\/MapServer\//.test(url) ? {} : { returnCentroid: 'true' }), outSR: '4326',
      orderByFields: oid, resultOffset: String(offset), resultRecordCount: String(size), f: 'json', ...extra,
    });
    for (const f of j.features || []) out.push({ oid: f.attributes[oid], a: f.attributes, c: f.centroid || null });
    if (!(j.features || []).length || !(j.exceededTransferLimit || (j.features || []).length === size)) break;
  }
  return { rows: out, oidField: oid, info };
}

// Simplified polygons (WGS84) for the given object ids.
export async function geometries(url, oidField, ids, { offset = 0.0002 } = {}) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const j = await getJSON(`${url}/query`, {
      objectIds: chunk.join(','), outFields: oidField, returnGeometry: 'true', outSR: '4326',
      maxAllowableOffset: String(offset), geometryPrecision: '5', f: 'json',
    });
    for (const f of j.features || []) map.set(f.attributes[oidField], f.geometry);
  }
  return map;
}

// Centroid of a polygon's largest ring (fallback when the service gives no centroid).
export function ringCentroid(geom) {
  const ring = (geom?.rings || []).reduce((a, r) => (r.length > (a?.length || 0) ? r : a), null);
  if (!ring) return null;
  let x = 0, y = 0;
  for (const [px, py] of ring) { x += px; y += py; }
  return { x: x / ring.length, y: y / ring.length };
}

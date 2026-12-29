#!/usr/bin/env node
// Backyard bowhunting finder: homes on 2-99 acres with woods on the lot, inside town or city limits,
// in the same counties as the landowner finder. Writes the list ENCRYPTED with the same passphrase.
//
//   LEADS_PASSPHRASE=... node scraper/parcels/homes.mjs [--only sc-bamberg,sc-barnwell] [--plain /tmp/homes.json]
//
// Town limits: US Census TIGERweb incorporated places. Land cover: USGS NLCD. Owner data: each county's public parcel layer.
// Output: data/homes.enc.json (encrypted), data/homes-meta.json (counts only), cache/homes.json (cover per parcel; no owner info).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { queryAll, geometries, ringCentroid, getJSON } from './arcgis.mjs';
import { queryAllThinkGis, geometriesThinkGis, ringAcres } from './thinkgis.mjs';
import { classifyOwner, titleCase, ownerKey, buildMail } from './owners.mjs';
import { landCover, woodsPct, combineCover } from './habitat.mjs';
import { clusterParcels } from './cluster.mjs';
import { locate, miles } from './geo.mjs';
import { homeEvidence, siteAddress, scoreHome } from './homeScore.mjs';
import { encryptJSON, decryptJSON } from './crypto.mjs';
import { notifyCounts } from '../lib/alert.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const parcelsCfg = JSON.parse(await readFile(path.join(ROOT, 'config/parcels.json'), 'utf8'));
const cfg = JSON.parse(await readFile(path.join(ROOT, 'config/homes.json'), 'utf8'));
const only = opt('--only')?.split(',');
const counties = parcelsCfg.counties.filter((c) => cfg.counties[c.id] && (!only || only.includes(c.id)));
const passphrase = process.env.LEADS_PASSPHRASE;
const plainOut = opt('--plain');
if (plainOut && path.resolve(plainOut).startsWith(ROOT + path.sep)) throw new Error('--plain must point outside the repository');
if (!passphrase && !plainOut) { console.log('LEADS_PASSPHRASE is not set: nothing to write.'); process.exit(0); }

const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Current/MapServer';
const FIPS = { SC: '45', GA: '13' };
const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const pick = (a, names = []) => { for (const n of names) { const v = T(a[n]); if (v && v !== 'None' && v !== '0') return v; } return ''; };
const joinF = (a, names = []) => names.map((n) => T(a[n])).filter((v) => v && v !== 'None').join(' ');
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : 0; };
const acresOf = (a, names) => { for (const n of names || []) { const v = num(a[n]); if (v > 0) return v; } return num(a?._acres); };

const zipKey = (v) => String(v ?? '').replace(/\.0$/, '').trim();
const zipOwner = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

async function fillHomesZip(res, lookup) {
  const extra = await queryAll(lookup.url, { where: '1=1' });
  const byKey = new Map();
  for (const row of extra.rows) {
    const key = zipKey(row.a[lookup.key]);
    const zip = String(row.a[lookup.zip] ?? '').trim();
    if (!key || !zip || zip === '0') continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push({ zip, owner: lookup.owner ? zipOwner(row.a[lookup.owner]) : '' });
  }
  for (const row of res.rows) {
    const key = zipKey(row.a[lookup.parcelKey]);
    if (!key || String(row.a[lookup.as || 'ZIP'] ?? '').trim()) continue;
    const cands = byKey.get(key) || [];
    const want = lookup.parcelOwner ? zipOwner(row.a[lookup.parcelOwner]) : '';
    const hit = lookup.parcelOwner ? cands.find((c) => c.owner && c.owner === want) : cands[0];
    if (hit) row.a[lookup.as || 'ZIP'] = hit.zip;
  }
}

async function fillHomesAcres(county, res) {
  const geo = await geometries(county.url, res.oidField, res.rows.map((r) => r.oid));
  for (const row of res.rows) {
    const gm = geo.get(row.oid);
    if (!gm) continue;
    if (!(acresOf(row.a, county.fields.acres) > 0)) row.a._acres = Math.round(ringAcres(gm.rings) * 10) / 10;
    if (!row.c) row.c = ringCentroid(gm);
  }
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPoly = (x, y, g) => (g.rings || []).reduce((n, r) => n + (inRing(x, y, r) ? 1 : 0), 0) % 2 === 1;

async function countyShape(c) {
  const name = c.name.replace(/^Macon-/, '');
  const j = await getJSON(`${TIGER}/82/query`, { where: `STATE='${FIPS[c.state]}' AND BASENAME='${name}'`, outFields: 'NAME', returnGeometry: 'true', outSR: '4326', maxAllowableOffset: '0.005', f: 'json' });
  return j.features?.[0]?.geometry;
}
async function townsIn(shape) {
  const j = await getJSON(`${TIGER}/28/query`, {
    geometry: JSON.stringify({ ...shape, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolygon', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: 'BASENAME,NAME,GEOID', returnGeometry: 'true', outSR: '4326', maxAllowableOffset: '0.0003', f: 'json',
  });
  return (j.features || []).map((f) => ({ name: f.attributes.BASENAME, full: f.attributes.NAME, geoid: f.attributes.GEOID, geom: f.geometry }));
}


async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}

const cachePath = path.join(ROOT, 'cache/homes.json');
const cache = existsSync(cachePath) ? JSON.parse(await readFile(cachePath, 'utf8')) : {};
const fresh = (e) => e && e.at && (Date.now() - Date.parse(e.at)) / 864e5 < 365;
const encPath = path.join(ROOT, 'data/homes.enc.json');
let prevSeen = new Map();
if (passphrase && existsSync(encPath)) {
  try { prevSeen = new Map(decryptJSON(JSON.parse(await readFile(encPath, 'utf8')), passphrase).homes.map((h) => [h.id, h.firstSeen])); } catch { /* new passphrase or first run */ }
}
const today = new Date().toISOString().slice(0, 10);

const homes = [];
const meta = { generated: new Date().toISOString(), counties: [], excluded: {} };
const skip = (why) => { meta.excluded[why] = (meta.excluded[why] || 0) + 1; };

for (const county of counties) {
  const t0 = Date.now();
  const F = county.fields;
  const H = cfg.counties[county.id];
  const stats = { id: county.id, name: county.name, state: county.state, towns: 0, lots: 0, homes: 0, viewer: county.viewer };
  try {
    const shape = await countyShape(county);
    if (!shape) throw new Error('county outline not found');
    const towns = await townsIn(shape);
    stats.towns = towns.length;
    const where = county.where && county.where !== '1=1' ? `${F.acres[0]} >= ${cfg.minAcres}` : '1=1';
    const owners = new Map();
    const seen = new Set();
    let oidField = 'OBJECTID';
    const countyRows = county.source === 'thinkgis' ? await queryAllThinkGis(county) : null;
    if (countyRows && (county.acresFromGeometry || county.source === 'thinkgis')) {
      const geo = await geometriesThinkGis(county, countyRows.rows.filter((r) => (acresOf(r.a, F.acres) || 0) >= cfg.minAcres).map((r) => r.oid));
      for (const row of countyRows.rows) {
        const gm = geo.get(row.oid);
        if (!gm) continue;
        if (!(acresOf(row.a, F.acres) > 0) && county.acresFromGeometry) row.a._acres = Math.round(ringAcres(gm.rings) * 10) / 10;
        if (!row.c) row.c = ringCentroid(gm);
      }
    }
    for (const town of towns) {
      const res = countyRows || await queryAll(county.url, {
        where,
        extra: { geometry: JSON.stringify({ ...town.geom, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolygon', inSR: '4326', spatialRel: 'esriSpatialRelIntersects' },
      });
      oidField = res.oidField;
      if (county.zipLookup) await fillHomesZip(res, county.zipLookup);
      if (county.acresFromGeometry) await fillHomesAcres(county, res);
      for (const { oid, a, c: c0 } of res.rows) {
        const acres = acresOf(a, F.acres);
        if (acres < cfg.minAcres || acres > cfg.maxAcres) continue;
        const c = c0 || (F.lat && num(a[F.lat[0]]) ? { y: num(a[F.lat[0]]), x: -Math.abs(num(a[F.lon[0]])) } : null);
        if (c && !inPoly(c.x, c.y, town.geom)) continue; // touches the town line but sits outside it
        const pid = pick(a, F.id).replace(/[.\s]+$/, '') || String(oid);
        if (county.idPattern && !new RegExp(county.idPattern).test(pid)) continue;
        if (seen.has(pid)) continue;
        seen.add(pid);
        stats.lots++;
        const owner = joinF(a, F.owner);
        const cls = classifyOwner(owner);
        if (cls.exclude) { skip(cls.exclude); continue; }
        if (!['individual', 'trust', 'estate'].includes(cls.type) || cls.tags.includes('developer')) { skip('business-owned'); continue; }
        const { mail, careOf } = buildMail(a, F, county, { pick, joinF });
        const key = ownerKey(owner, mail);
        if (!owners.has(key)) owners.set(key, { owner, careOf: pick(a, F.careOf) || careOf, mail, cls, town, parcels: [] });
        owners.get(key).parcels.push({
          oid, id: pid, acres: Math.round(acres * 10) / 10, lat: c?.y, lon: c?.x, link: pick(a, F.link),
          site: siteAddress(a, H), home: homeEvidence(a, H, mail?.street), key: `${county.id}:${pid}:${Math.round(acres * 10)}`,
        });
      }
    }

    // Same owner's lots next to each other count as one place.
    const cand = [];
    for (const g of owners.values()) {
      for (const ps of clusterParcels(g.parcels, cfg.groupGapMi)) {
        const total = ps.reduce((s, p) => s + p.acres, 0);
        if (total > cfg.maxAcres) { skip(`over ${cfg.maxAcres} acres`); continue; }
        cand.push({ g, ps, total });
      }
    }

    const need = cand.flatMap((x) => x.ps).filter((p) => !fresh(cache[p.key]));
    if (need.length) {
      const geo = county.source === 'thinkgis'
        ? await geometriesThinkGis(county, need.map((p) => p.oid))
        : await geometries(county.url, oidField, need.map((p) => p.oid), { offset: 0.00005 });
      let done = 0;
      await pool(need, 12, async (p) => {
        const gm = geo.get(p.oid);
        if (!gm) return;
        if (p.lat == null) { const c = ringCentroid(gm); if (c) { p.lat = c.y; p.lon = c.x; } }
        try { cache[p.key] = { cover: await landCover(gm), at: today, lat: p.lat, lon: p.lon }; } catch {}
        if (++done % 200 === 0) { console.log(`  ${county.name}: land cover ${done}/${need.length}`); await writeFile(cachePath, JSON.stringify(cache)); }
      });
    }

    for (const { g, ps, total } of cand) {
      for (const p of ps) { const h = cache[p.key]; if (h && p.lat == null) { p.lat = h.lat; p.lon = h.lon; } }
      const cover = combineCover(ps.map((p) => ({ cover: cache[p.key]?.cover, acres: p.acres })));
      if (!cover) { skip('no land cover reading'); continue; }
      const woods = woodsPct(cover);
      const woodsAc = Math.round((woods / 100) * total * 10) / 10;
      if (woodsAc < cfg.minWoodsAcres) { skip('under 1 acre of woods'); continue; }
      const big = ps.reduce((a, p) => (p.acres > a.acres ? p : a), ps[0]);
      // Who lives where. lives: 'yes' = on the lot (tax record or same address); 'nearby' = mail goes to this
      // town or within about 2 miles; 'away' = lives elsewhere; 'unknown' = county data has no owner address.
      // Lots with a home are kept whoever owns them; a wooded lot with no home is added when the owner lives nearby.
      const ev = ps.map((p) => p.home).filter(Boolean);
      const house = ev.find((h) => !h.lives) || ev[0] || ((cover.developed || 0) >= 5 ? { how: 'cleared or built spot on the lot (satellite)' } : null);
      let home;
      if (ev.find((h) => h.lives)) home = { lives: 'yes', how: ev.find((h) => h.lives).how };
      else if (g.mail) {
        const at = locate(g.mail);
        const d = at && big.lat != null ? miles(at, [big.lat, big.lon]) : null;
        const inTown = (g.mail.city && g.mail.city.toUpperCase() === g.town.name.toUpperCase()) || (d != null && d <= 2);
        if (inTown) home = { lives: 'nearby', how: house ? `owner lives in ${g.town.name} · ${house.how}` : `owner lives in ${g.town.name} · wooded lot, no house` };
        else if (house) home = { lives: 'away', how: `owner lives ${d != null ? `${Math.round(d)} mi away` : 'elsewhere'}${g.mail.city ? ` (${g.mail.city}${g.mail.state ? `, ${g.mail.state}` : ''})` : ''} · ${house.how}` };
      } else if (house) home = { lives: 'unknown', how: `${house.how} · county data doesn’t show where the owner lives` };
      if (!home) { skip('no home, owner lives elsewhere'); continue; }
      let sc = 0; const names = new Set();
      for (const p of ps) { const w = cache[p.key]?.water; if (w) { sc += w.count; w.names.forEach((n) => names.add(n)); } }
      const h = {
        id: `${county.id}:h${createHash('sha1').update(`${ownerKey(g.owner, g.mail)}|${ps.map((p) => p.id).sort()[0]}`).digest('hex').slice(0, 10)}`,
        county: county.name, countyId: county.id, state: county.state, town: g.town.name, townFull: g.town.full,
        owner: titleCase(g.owner), careOf: g.careOf ? titleCase(g.careOf) : '', ownerType: g.cls.type, tags: g.cls.tags,
        mail: g.mail, site: titleCase(big.site || ''), acres: Math.round(total * 10) / 10,
        parcels: ps.map(({ oid, id, acres, lat, lon, link }) => ({ oid, id, acres, lat: lat && +lat.toFixed(5), lon: lon && +lon.toFixed(5), ...(link ? { link } : {}) })),
        center: big.lat != null ? { lat: +big.lat.toFixed(5), lon: +big.lon.toFixed(5) } : null,
        cover, woods, woodsAc, streams: sc || names.size ? { count: sc, names: [...names].slice(0, 3) } : null,
        home, viewer: county.viewer, note: county.note || null,
      };
      h.firstSeen = prevSeen.get(h.id) || today;
      Object.assign(h, scoreHome(h));
      homes.push(h);
      stats.homes++;
    }
  } catch (e) {
    console.error(`! ${county.name}: ${e.message}`);
    stats.error = e.message;
  }
  meta.counties.push(stats);
  console.log(`✓ ${county.name} ${county.state}: ${stats.towns} towns, ${stats.lots} lots of ${cfg.minAcres}-${cfg.maxAcres} ac, ${stats.homes} homes with woods (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

await mkdir(path.dirname(cachePath), { recursive: true });
await writeFile(cachePath, JSON.stringify(cache));
homes.sort((a, b) => b.score - a.score || b.woodsAc - a.woodsAc);
meta.total = homes.length;
meta.newCount = prevSeen.size ? homes.filter((h) => !prevSeen.has(h.id)).length : 0;
const payload = { generated: meta.generated, homes };
if (plainOut) await writeFile(plainOut, JSON.stringify(payload, null, 1));
if (passphrase) {
  if (only) console.log('(--only run: not overwriting data/homes.enc.json)');
  else {
    await writeFile(encPath, JSON.stringify(encryptJSON(payload, passphrase)));
    await writeFile(path.join(ROOT, 'data/homes-meta.json'), JSON.stringify(meta, null, 1) + '\n');
    await notifyCounts('Backyard bow lots', meta.newCount, 'bow');
  }
}
console.log(`Homes: ${homes.length} (${meta.newCount} new). Excluded:`, meta.excluded);

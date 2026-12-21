#!/usr/bin/env node
// Landowner finder: pulls public county parcel layers, keeps private owners' pieces of 100-400 acres (one tract, or 15+ acre tracts of the same owner within about 2 miles of each other, added together),
// reads habitat (NLCD land cover + NHD streams), scores each owner, and writes the leads ENCRYPTED.
//
//   LEADS_PASSPHRASE=... node scraper/parcels/run.mjs [--only sc-orangeburg,ga-bibb] [--no-habitat]
//                                                    [--plain /tmp/leads.json]  (plaintext copy, never inside the repo)
//
// Output: data/leads.enc.json (encrypted), data/leads-meta.json (counts only, no names),
//         cache/habitat.json (land cover per parcel id; public, non-personal).
import { clusterParcels } from './cluster.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { queryAll, geometries, ringCentroid } from './arcgis.mjs';
import { classifyOwner, parseCityStateZip, zip5, titleCase, ownerKey, STATE_ABBR } from './owners.mjs';
import { locate, miles, nearestPlace, placesIn } from './geo.mjs';
import { habitatFor, combineCover, woodsPct } from './habitat.mjs';
import { buildingsOn, sumBuildings } from './buildings.mjs';
import { roadAccess } from './access.mjs';
import { scoreLead, absenteeBand } from './score.mjs';
import { encryptJSON, decryptJSON } from './crypto.mjs';
import { notifyCounts } from '../lib/alert.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

const cfg = JSON.parse(await readFile(path.join(ROOT, 'config/parcels.json'), 'utf8'));
const only = opt('--only')?.split(',');
const counties = cfg.counties.filter((c) => !only || only.includes(c.id));
const passphrase = process.env.LEADS_PASSPHRASE;
const plainOut = opt('--plain');
if (plainOut && path.resolve(plainOut).startsWith(ROOT + path.sep)) throw new Error('--plain must point outside the repository');
if (!passphrase && !plainOut) {
  console.log('LEADS_PASSPHRASE is not set: nothing to write. Add it as an Actions secret to refresh landowner leads.');
  process.exit(0);
}

const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const pick = (a, names = []) => { for (const n of names) { const v = T(a[n]); if (v && v !== 'None' && v !== '0') return v; } return ''; };
const joinF = (a, names = []) => names.map((n) => T(a[n])).filter((v) => v && v !== 'None').join(' ');
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : 0; };
const acresOf = (a, names) => { for (const n of names) { const v = num(a[n]); if (v > 0) return v; } return 0; };

// ---- habitat cache ----
const cachePath = path.join(ROOT, 'cache/habitat.json');
const cache = existsSync(cachePath) ? JSON.parse(await readFile(cachePath, 'utf8')) : {};
const CACHE_DAYS = 365;
const used = new Set();
const fresh = (e) => e && e.at && (Date.now() - Date.parse(e.at)) / 864e5 < CACHE_DAYS;

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}

const leads = [];
const meta = { generated: new Date().toISOString(), counties: [], excluded: {}, manualCounties: cfg.manualCounties };

for (const county of counties) {
  const t0 = Date.now();
  const F = county.fields;
  let res;
  try {
    res = await queryAll(county.url, { where: county.where || '1=1' });
  } catch (e) {
    console.error(`! ${county.name}: ${e.message}`);
    meta.counties.push({ id: county.id, name: county.name, state: county.state, error: e.message });
    continue;
  }
  const lastEdit = res.info.editingInfo?.dataLastEditDate;
  // Parcels >= parcelMinAcres, grouped by owner.
  const owners = new Map();
  const seen = new Set(); // some county layers list a parcel twice (current and next tax year)
  for (const { oid, a, c: c0 } of res.rows) {
    const c = c0 || (F.lat && num(a[F.lat[0]]) ? { y: num(a[F.lat[0]]), x: -Math.abs(num(a[F.lon[0]])) } : null);
    const acres = acresOf(a, F.acres);
    if (acres < cfg.parcelMinAcres) continue;
    const pid = pick(a, F.id).replace(/[.\s]+$/, '');
    if (pid && seen.has(pid)) continue;
    seen.add(pid);
    const owner = joinF(a, F.owner);
    let mail = null;
    if (!county.noMail) {
      const street = joinF(a, F.mailStreet);
      let city = pick(a, F.mailCity), state = pick(a, F.mailState).toUpperCase(), zip = zip5(pick(a, F.mailZip));
      if (F.mailCityStateZip) {
        const p = parseCityStateZip(pick(a, F.mailCityStateZip));
        city = city || p.city; state = state || p.state; zip = p.zip || zip;
      }
      if (state && !STATE_ABBR.has(state)) state = '';
      if (street || city) mail = { street: titleCase(street), city: titleCase(city), state, zip };
    }
    const key = ownerKey(owner, mail);
    if (!owners.has(key)) owners.set(key, { owner, careOf: pick(a, F.careOf), mail, parcels: [], landClass: new Set() });
    const g = owners.get(key);
    g.parcels.push({ oid, id: pick(a, F.id).replace(/[.\s]+$/, ''), acres: Math.round(acres * 10) / 10, lat: c?.y, lon: c?.x, link: pick(a, F.link) });
    const lc = pick(a, F.landClass);
    if (lc) g.landClass.add(lc);
  }

  const stats = { id: county.id, name: county.name, state: county.state, region: county.region, parcels: res.rows.length, owners: owners.size, leads: 0, viewer: county.viewer, note: county.note || null, dataDate: lastEdit ? new Date(lastEdit).toISOString().slice(0, 10) : null };
  const cand = [];
  for (const g of owners.values()) {
    const cls = classifyOwner(g.owner);
    const ownerTotal = g.parcels.reduce((s, p) => s + p.acres, 0);
    let why = cls.exclude;
    if (!why && ownerTotal > cfg.bigHolderAcres) why = 'large holder (1,500+ acres)';
    if (why) { meta.excluded[why] = (meta.excluded[why] || 0) + 1; continue; }
    // Locations from the layer, or from the cache of earlier runs, so tracts can be grouped by distance.
    for (const p of g.parcels) {
      p.key = `${county.id}:${p.id || p.oid}:${Math.round(p.acres)}`;
      if (p.lat == null && cache[p.key]?.lat != null) { p.lat = cache[p.key].lat; p.lon = cache[p.key].lon; }
    }
    // One lead per set of tracts you could lease together: same owner, within about 2 miles of each other.
    // A group over the limit is split into the tracts that actually touch, so those still count.
    const pieces = clusterParcels(g.parcels).flatMap((ps) =>
      ps.reduce((t, p) => t + p.acres, 0) > cfg.leadAcres.stretchMax ? clusterParcels(ps, 0.25) : [ps]);
    pieces.forEach((parcels, i) => {
      const total = parcels.reduce((s, p) => s + p.acres, 0);
      let w = null;
      if (total < cfg.leadAcres.min) w = `under ${cfg.leadAcres.min} acres`;
      else if (total > cfg.leadAcres.stretchMax) w = `over ${cfg.leadAcres.stretchMax} acres`;
      if (w) { meta.excluded[w] = (meta.excluded[w] || 0) + 1; return; }
      cand.push({ g: { ...g, parcels }, total, cls, piece: i });
    });
  }

  // Geometry + habitat for candidate parcels.
  const need = [];
  for (const { g } of cand) for (const p of g.parcels) {
    used.add(p.key);
    const e = cache[p.key];
    if (p.acres >= cfg.habitatMinParcelAcres && (!fresh(e) || !e.road || !e.bld) && !flag('--no-habitat')) need.push(p);
  }
  if (need.length) {
    const geo = await geometries(county.url, res.oidField, need.map((p) => p.oid));
    let done = 0;
    await pool(need, 8, async (p) => {
      const gm = geo.get(p.oid);
      if (!gm) return;
      if (p.lat == null) { const c = ringCentroid(gm); if (c) { p.lat = c.y; p.lon = c.x; } }
      try {
        const old = cache[p.key];
        const hab = fresh(old) ? { cover: old.cover, water: old.water, at: old.at } : await habitatFor(gm);
        const road = old?.road || (await roadAccess(gm).catch(() => null));
        const bld = old?.bld || (await buildingsOn(gm).catch(() => null));
        cache[p.key] = { ...hab, road, bld, lat: p.lat ?? old?.lat, lon: p.lon ?? old?.lon };
      } catch {}
      if (++done % 200 === 0) {
        console.log(`  ${county.name}: habitat ${done}/${need.length}`);
        await writeFile(cachePath, JSON.stringify(cache));
      }
    });
  }

  for (const { g, total, cls, piece } of cand) {
    for (const p of g.parcels) {
      const h = cache[p.key];
      if (h && p.lat == null) { p.lat = h.lat; p.lon = h.lon; }
    }
    const big = g.parcels.reduce((a, p) => (p.acres > a.acres ? p : a), g.parcels[0]);
    const center = big.lat != null ? [big.lat, big.lon] : null;
    const home = g.mail ? locate(g.mail) : null;
    const distanceMi = center && home ? Math.round(miles(center, home)) : null;
    const outOfState = !!(g.mail?.state && g.mail.state !== county.state);
    const cover = combineCover(g.parcels.map((p) => ({ cover: cache[p.key]?.cover, acres: p.acres })));
    const names = new Set(); let count = 0;
    for (const p of g.parcels) { const w = cache[p.key]?.water; if (w) { count += w.count; w.names.forEach((n) => names.add(n)); } }
    // Access: best of the owner's parcels (a public road on any of them counts).
    const rk = { road: 3, track: 2, none: 1 };
    let access = null; const roadNames = new Set();
    for (const p of g.parcels) {
      const r = cache[p.key]?.road;
      if (!r) continue;
      if (!access || rk[r.access] > rk[access]) access = r.access;
      r.roads.forEach((n) => roadNames.add(n));
    }
    const town = center ? nearestPlace(center[0], center[1], county.state) : null;
    const lead = {
      // The owner's biggest piece keeps the id earlier versions used, so outreach notes stay attached.
      id: `${county.id}:${createHash('sha1').update(ownerKey(g.owner, g.mail)).digest('hex').slice(0, 10)}${piece ? `-${piece + 1}` : ''}`,
      county: county.name, countyId: county.id, state: county.state, region: county.region,
      owner: titleCase(g.owner), careOf: g.careOf ? titleCase(g.careOf) : '', ownerType: cls.type, tags: cls.tags,
      mail: g.mail, distanceMi, absentee: absenteeBand(distanceMi, outOfState),
      acres: Math.round(total), parcels: g.parcels.map(({ oid, id, acres, lat, lon, link }) => ({ oid, id, acres, lat: lat && +lat.toFixed(5), lon: lon && +lon.toFixed(5), ...(link ? { link } : {}) })),
      center: center && { lat: +center[0].toFixed(5), lon: +center[1].toFixed(5) },
      cover, woods: woodsPct(cover), streams: count || names.size ? { count, names: [...names].slice(0, 4) } : null,
      access: access ? { type: access, roads: [...roadNames].slice(0, 3) } : null,
      buildings: sumBuildings(g.parcels.map((p) => cache[p.key]?.bld)),
      town: town && { name: town.name, mi: Math.round(town.mi) },
      landClass: [...g.landClass].slice(0, 3), viewer: county.viewer, note: county.note || null,
    };
    Object.assign(lead, scoreLead(lead, cfg));
    leads.push(lead);
    stats.leads++;
  }
  meta.counties.push(stats);
  console.log(`✓ ${county.name} ${county.state}: ${res.rows.length} parcels, ${stats.leads} leads (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

// Drop cache entries for parcels that no longer qualify (full runs only, and only for counties that loaded).
const loaded = new Set(meta.counties.filter((c) => !c.error).map((c) => c.id));
if (!only) for (const k of Object.keys(cache)) if (!used.has(k) && loaded.has(k.split(':')[0])) delete cache[k];
await mkdir(path.dirname(cachePath), { recursive: true });
await writeFile(cachePath, JSON.stringify(cache));

leads.sort((a, b) => b.score - a.score || b.acres - a.acres);
meta.total = leads.length;
meta.byType = leads.reduce((m, l) => ((m[l.ownerType] = (m[l.ownerType] || 0) + 1), m), {});
meta.strong = leads.filter((l) => l.score >= 70).length;

const payload = { generated: meta.generated, leads };
// Parcel map layers so the app can draw property lines live from each county (public, no owner info).
await writeFile(path.join(ROOT, 'data/parcel-layers.json'), JSON.stringify(Object.fromEntries(cfg.counties.map((c) => [c.id, { url: c.url }])), null, 1) + '\n');
// Town list for the "near town" filter (public Census data, no owner info).
await writeFile(path.join(ROOT, 'data/places.json'), JSON.stringify({ source: 'US Census 2024 Gazetteer places (towns and CDPs)', places: placesIn(['SC', 'GA']) }) + '\n');
if (plainOut) await writeFile(plainOut, JSON.stringify(payload, null, 1));
if (passphrase) {
  if (only) {
    console.log('(--only run: not overwriting data/leads.enc.json)');
  } else {
    // Count owners that weren't in the last run, for the phone alert (count only: no names leave the job).
    let prevIds = null;
    try {
      const prev = decryptJSON(JSON.parse(await readFile(path.join(ROOT, 'data/leads.enc.json'), 'utf8')), passphrase);
      prevIds = new Set(prev.leads.map((l) => l.id));
      if (prev.me) payload.me = prev.me; // your name and your dad's for the letters, kept inside the encrypted file
    } catch {}
    meta.newCount = prevIds ? leads.filter((l) => !prevIds.has(l.id)).length : 0;
    await writeFile(path.join(ROOT, 'data/leads.enc.json'), JSON.stringify(encryptJSON(payload, passphrase)));
    await notifyCounts('landowners', meta.newCount, 'land');
    await writeFile(path.join(ROOT, 'data/leads-meta.json'), JSON.stringify(meta, null, 1) + '\n');
  }
}
console.log(`Leads: ${leads.length} (${meta.strong} scoring 70+). Excluded owners:`, meta.excluded);

#!/usr/bin/env node
// Land for sale: small hunting tracts (about 20-100 acres) in SC and GA from land brokerages whose
// robots.txt allows it. Plain HTTP only, one request at a time with a pause. Writes data/forsale.json
// (public listing info only) and reads USGS NLCD land cover around each listing's map point.
// Left out on purpose: LandWatch, Land.com, Land and Farm, AcreValue (block automated access),
// LandSearch (bot verification) and LandFlip (robots.txt bars crawlers).
//   node scraper/forsale/run.mjs [--no-habitat]
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { landCover } from '../parcels/habitat.mjs';
import { combineCover, woodsPct } from '../parcels/habitat.mjs';
import { nearestPlace } from '../parcels/geo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data/forsale.json');
const UA = 'lease-scout-landfinder/1.0 (+https://github.com/Bradenw77/Desktop)';
const MIN_AC = 20, MAX_AC = 100;
const STATES = [['SC', 'south-carolina', 'South Carolina'], ['GA', 'georgia', 'Georgia']];
const noHabitat = process.argv.includes('--no-habitat');

const ent = (s) => String(s ?? '').replace(/&amp;/g, '&').replace(/&#0?38;/g, '&').replace(/&#8217;|&#039;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&#8211;|&#8212;/g, '-').replace(/&hellip;|&#8230;/g, '…');
const text = (s) => ent(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const num = (s) => { const n = parseFloat(String(s ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : null; };
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

let last = 0;
async function get(url) {
  const wait = 1200 - (Date.now() - last);
  if (wait > 0) await sleep(wait);
  last = Date.now();
  for (let i = 0; i < 3; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 45000);
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: ctl.signal });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i === 2) throw e;
      await sleep(3000 * (i + 1));
    } finally { clearTimeout(t); }
  }
}

// ---------- Mossy Oak Properties: paged state lists, cards carry id, lat/lng, county, acres, price ----------
async function mossyOak() {
  const out = [];
  for (const [st, slug] of STATES) {
    for (let pg = 1; pg <= 40; pg++) {
      const html = await get(`https://www.mossyoakproperties.com/land-for-sale/${slug}/${pg > 1 ? `?pg=${pg}` : ''}`);
      if (!html) break;
      const cards = html.split('rs-listing-card rs-listing-item').slice(1);
      if (!cards.length) break;
      for (const c of cards) {
        const id = c.match(/data-listing-id="(\d+)"/)?.[1];
        const url = c.match(/href="(https:\/\/www\.mossyoakproperties\.com\/property\/[^"]+)"/)?.[1];
        if (!id || !url) continue;
        const body = text(c.slice(c.indexOf('rs-card-body')));
        const am = body.match(/([\d,.]+)\s*±?\s*Acres/i);
        const where = text(c.match(/class="location">([\s\S]*?)<\/div>/)?.[1]);
        const county = where.match(/^([A-Z][A-Za-z.' ]+?) County,\s*(SC|GA)/) || body.match(/\b(?:in\s+)?([A-Z][a-z]+(?: [A-Z][a-z]+)?) County,?\s*(SC|GA)\b/);
        out.push({
          id: `mossyoak:${id}`, source: 'Mossy Oak Properties', url,
          title: text(c.match(/class="card-title">([\s\S]*?)<\/div>/)?.[1]) || text(c.match(/title="([^"]+)"/)?.[1]),
          acres: num(am?.[1]), price: num(body.match(/\$\s?([\d,]+)/)?.[1]),
          county: county?.[1]?.trim() || null, state: county?.[2] || st,
          lat: num(c.match(/data-lat="([-\d.]+)"/)?.[1]), lon: -Math.abs(num(c.match(/data-lng="([-\d.]+)"/)?.[1]) || 0) || null,
          status: /under contract|pending/i.test(body) ? 'pending' : 'for sale',
          photo: c.match(/data-src="(https:\/\/images\.realstack\.com[^"]+)"/)?.[1] || null,
        });
      }
      if (!html.includes(`?pg=${pg + 1}`)) break;
    }
  }
  return out;
}

// ---------- UC Hunting Properties: state list, then the detail page for the map point ----------
async function ucHunting() {
  const out = [];
  for (const [st, slug] of STATES) {
    for (let pg = 1; pg <= 20; pg++) {
      const html = await get(`https://www.uchuntingproperties.com/properties/${slug}/${pg > 1 ? `page/${pg}/` : ''}`);
      if (!html) break;
      const cards = html.split('class="card property-card"').slice(1);
      if (!cards.length) break;
      for (const c of cards) {
        const url = c.match(/class="card-title"><a href="([^"]+)"/)?.[1];
        if (!url) continue;
        const title = text(c.match(/class="card-title"><a[^>]*>([\s\S]*?)<\/a>/)?.[1]);
        const loc = text(c.match(/class="card-location">([\s\S]*?)<\/div>/)?.[1]);
        const flag = text(c.match(/class="property-flag[^"]*">([\s\S]*?)<\/span>/)?.[1]);
        const acres = num(title.match(/([\d,.]+)\s*±?\s*Acres/i)?.[1]) ?? num(text(c).match(/([\d,.]+)\s*±?\s*(?:\+\/-\s*)?Acres/i)?.[1]);
        out.push({
          id: `uchunt:${url.replace(/\/$/, '').split('/').pop()}`, source: 'UC Hunting Properties', url, title, acres,
          price: num(text(c).match(/\$\s?([\d,]{4,})/)?.[1]),
          county: titleCase(url.split('/').slice(-3, -2)[0]?.replace(/-/g, ' ')) || loc.split(' ').pop() || null, state: st,
          city: loc.split(',')[0] || null,
          status: /pending|contract/i.test(flag) ? 'pending' : /sold/i.test(flag) ? 'sold' : 'for sale',
          photo: c.match(/data-src="([^"]+\.(?:jpe?g|png))"/)?.[1] || null,
        });
      }
      if (/pagination-next disabled/.test(html) || !html.includes(`/page/${pg + 1}/`)) break;
    }
  }
  return out;
}
async function ucDetail(l) {
  const html = await get(l.url);
  const m = html?.match(/maps\?q=(-?[\d.]+),(-?[\d.]+)/);
  if (m) { l.lat = +m[1]; l.lon = +m[2]; }
  if (!l.price) l.price = num(text(html || '').match(/\$\s?([\d,]{5,})/)?.[1]);
}

// ---------- Whitetail Properties: state page (newest 24), detail page for map point and price ----------
async function whitetail() {
  const out = [];
  for (const [st, slug] of STATES) {
    const html = await get(`https://www.whitetailproperties.com/hunting-land/${slug}`);
    if (!html) continue;
    for (const m of html.matchAll(/<div id="listing-card-(\d+)"[\s\S]*?href="([^"]+)"[\s\S]*?data-track-data="([^"]+)"([\s\S]*?)(?=<div id="listing-card-|<\/section>)/g)) {
      let d = {};
      try { d = JSON.parse(ent(m[3])); } catch {}
      const body = text(m[4]);
      out.push({
        id: `whitetail:${m[1]}`, source: 'Whitetail Properties', url: new URL(m[2], 'https://www.whitetailproperties.com').href,
        title: text(m[4].match(/listing-card__title[^>]*>([\s\S]*?)<\//)?.[1]) || null,
        acres: d.listing_acreage ?? num(body.match(/([\d,.]+)\s*acres/i)?.[1]),
        price: num(body.match(/\$\s?([\d,]+)/)?.[1]),
        county: titleCase((d.listing_county || '').replace(/ county$/i, '')) || null, state: st, zip: d.listing_zip || null,
        status: /pending|contract/i.test(d.listing_status || body) ? 'pending' : 'for sale',
        photo: m[4].match(/<img[^>]+src="([^"]+)"/)?.[1] || null,
      });
    }
  }
  return out;
}
async function whitetailDetail(l) {
  const html = await get(l.url);
  if (!html) return;
  const la = html.match(/"latitude":\s*(-?[\d.]+)/), lo = html.match(/"longitude":\s*(-?[\d.]+)/);
  if (la && lo) { l.lat = +la[1]; l.lon = +lo[1]; }
  if (!l.title) l.title = text(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]) || null;
  if (!l.price) l.price = num(html.match(/"price":\s*(\d+)/)?.[1]);
}


// ---------- LandHub: general land marketplace (owners, agents, auctions). County pages carry all
// listings as JSON; robots.txt allows these pages (only ?page= and search URLs are disallowed). ----------
const CFG = JSON.parse(await readFile(path.join(ROOT, 'config/parcels.json'), 'utf8'));
const EXTRA = [['Aiken', 'SC'], ['Calhoun', 'SC'], ['Clarendon', 'SC'], ['Allendale', 'SC']];
const LH_COUNTIES = [...new Map([...CFG.counties.map((c) => [c.name, c.state]), ...CFG.manualCounties.map((c) => [c.name, c.state]), ...EXTRA]
  .map(([n, st]) => [`${n.replace(/^Macon-/, '')}|${st}`, [n.replace(/^Macon-/, ''), st]])).values()];
const STATE_SLUG = { SC: 'south-carolina', GA: 'georgia' };
async function landHub() {
  const out = [], seen = new Set();
  for (const [county, st] of LH_COUNTIES) {
    const html = await get(`https://www.landhub.com/property-for-sale/${STATE_SLUG[st]}-land-for-sale/${county.toLowerCase().replace(/\s+/g, '-')}`);
    const m = html?.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) continue;
    let rows = [];
    try { rows = JSON.parse(m[1]).props.pageProps.dataFromServer || []; } catch {}
    const hrefs = [...html.matchAll(/href="(\/property\/[^"]+-(\d+))"/g)];
    for (const p of rows) {
      if (p.deleted || !/sale|auction/i.test(p.listing_type || '') || seen.has(p.id)) continue;
      seen.add(p.id); // a county page with few listings is padded with nearby ones: keep each once
      const href = hrefs.find((h) => h[2] === String(p.id))?.[1] || `/property/${p.id}`;
      let img = null;
      try { img = JSON.parse(p.image || '[]')[0]; } catch {}
      out.push({
        id: `landhub:${p.id}`, source: 'LandHub', url: `https://www.landhub.com${href}`, title: ent(p.title || ''),
        acres: num(p.acres), price: num(p.price) || null, county: p.county || county, state: /georgia/i.test(p.state) ? 'GA' : /south carolina/i.test(p.state) ? 'SC' : st, city: p.city || null, zip: p.zipcode || null,
        lat: num(p.latitude), lon: num(p.longitude) ? -Math.abs(num(p.longitude)) : null,
        status: /auction/i.test(p.listing_type) ? 'auction' : 'for sale', listed: (p.created_at || '').slice(0, 10) || null,
        photo: img ? (/^https?:/.test(img) ? img : `https://img.landhub.com/property/${p.id}/${img}`) : null,
      });
    }
  }
  return out;
}

// Circle of the listing's area around its map point: a stand-in for the boundary when reading land cover.
function circle(lat, lon, acres) {
  const r = Math.sqrt((acres * 4046.86) / Math.PI);
  const dLat = r / 111320, dLon = r / (111320 * Math.cos((lat * Math.PI) / 180));
  const ring = [];
  for (let i = 0; i <= 24; i++) { const a = (i / 24) * 2 * Math.PI; ring.push([+(lon + dLon * Math.cos(a)).toFixed(6), +(lat + dLat * Math.sin(a)).toFixed(6)]); }
  return { rings: [ring] };
}

const prev = await readFile(OUT, 'utf8').then(JSON.parse).catch(() => ({ listings: [] }));
const prevKept = prev.listings.filter((l) => !/^(mossyoak|whitetail):/.test(l.id));
const old = new Map(prevKept.map((l) => [l.id, l]));
const today = new Date().toISOString().slice(0, 10);
const sources = [];
let all = [];
// Mossy Oak Properties and Whitetail Properties are left out by request: their listings run expensive.
// The parsers stay below in case they're wanted again.
for (const [name, fn, detail] of [['LandHub', landHub], ['UC Hunting Properties', ucHunting, ucDetail]]) {
  const t0 = Date.now();
  try {
    let ls = (await fn()).filter((l) => l.acres >= MIN_AC && l.acres <= MAX_AC && l.status !== 'sold');
    for (const l of ls) {
      const o = old.get(l.id);
      if (o?.lat != null && l.lat == null) { l.lat = o.lat; l.lon = o.lon; }
      if (o?.price && !l.price) l.price = o.price;
      if (detail && (l.lat == null || !l.price)) await detail(l).catch(() => {});
    }
    sources.push({ name, ok: true, count: ls.length });
    all = all.concat(ls);
    console.log(`✓ ${name}: ${ls.length} listings ${MIN_AC}-${MAX_AC} ac (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  } catch (e) {
    console.error(`! ${name}: ${e.message}`);
    sources.push({ name, ok: false, error: e.message });
    // Keep yesterday's listings from a source that failed today rather than dropping them.
    all = all.concat(prev.listings.filter((l) => l.source === name));
  }
}

for (const l of all) {
  const o = old.get(l.id);
  l.firstSeen = o?.firstSeen || today;
  l.lastSeen = today;
  if (l.price && l.acres) l.perAcre = Math.round(l.price / l.acres);
  if (l.lat != null) {
    const town = nearestPlace(l.lat, l.lon, l.state);
    if (town) l.town = { name: town.name, mi: Math.round(town.mi) };
    if (o?.cover && o.lat === l.lat && o.acres === l.acres) { l.cover = o.cover; l.woods = o.woods; }
    else if (!noHabitat) {
      l.cover = await landCover(circle(l.lat, l.lon, l.acres)).catch(() => null);
      l.woods = l.cover ? woodsPct(combineCover([{ cover: l.cover, acres: l.acres }])) : null;
    }
  }
}
all.sort((a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || '') || a.acres - b.acres);
await writeFile(OUT, JSON.stringify({ generated: new Date().toISOString(), range: [MIN_AC, MAX_AC], sources, listings: all }, null, 1) + '\n');
console.log(`For sale: ${all.length} listings (${all.filter((l) => l.firstSeen === today).length} new today).`);
if (prev.listings.length) {
  const { notifyList } = await import('../lib/alert.mjs');
  const money = (n) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : 'price n/a');
  await notifyList('land for sale', all.filter((l) => !old.has(l.id)), 'sale', (l) => `${l.acres} ac, ${money(l.price)}${l.county ? `, ${l.county} Co. ${l.state}` : ''}: ${l.title}`);
}

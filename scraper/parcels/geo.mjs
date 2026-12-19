// ZIP and place centroids (US Census 2024 Gazetteer) for measuring how far an owner lives from the land.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ref');
let zips, places;

function load() {
  if (zips) return;
  zips = new Map();
  for (const l of readFileSync(path.join(REF, 'zcta.tsv'), 'utf8').split('\n')) {
    const [z, lat, lon] = l.split('\t');
    if (z) zips.set(z, [+lat, +lon]);
  }
  places = new Map();
  for (const l of readFileSync(path.join(REF, 'places.tsv'), 'utf8').split('\n')) {
    const [st, name, lat, lon] = l.split('\t');
    if (st) places.set(`${st}|${name}`, [+lat, +lon]);
  }
}

export function locate({ zip, city, state }) {
  load();
  if (zip && zips.has(zip)) return zips.get(zip);
  if (city && state) {
    const c = city.toUpperCase().replace(/[^A-Z ]/g, '').replace(/^(ST|SAINT) /, 'ST. ').trim();
    return places.get(`${state}|${c}`) || places.get(`${state}|${c.replace('ST. ', 'SAINT ')}`) || null;
  }
  return null;
}

export function miles([lat1, lon1], [lat2, lon2]) {
  const r = Math.PI / 180, R = 3958.8;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Closest Census place (town or community) to a point, same state.
export function nearestPlace(lat, lon, state) {
  load();
  let best = null;
  for (const [k, c] of places) {
    if (!k.startsWith(`${state}|`)) continue;
    const name = k.slice(3);
    if (/ COUNTY$/.test(name)) continue;
    const d = miles([lat, lon], c);
    if (!best || d < best.mi) best = { name: titleish(name), mi: d };
  }
  return best;
}

export function placesIn(states) {
  load();
  const out = [];
  for (const [k, [lat, lon]] of places) {
    const [st, name] = k.split('|');
    if (states.includes(st) && !/ COUNTY$/.test(name)) out.push([titleish(name), st, lat, lon]);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

const titleish = (s) => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());

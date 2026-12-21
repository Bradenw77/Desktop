// Weyerhaeuser Recreation: public JSON behind the "Find A Lease" map. No browser needed.
import { USER_AGENT } from '../lib/browser.mjs';

const BASE = 'https://recreation.weyerhaeuser.com';
const PAGE = `${BASE}/Leases/Search`;

async function getJson(path) {
  const r = await fetch(BASE + path, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${path} → HTTP ${r.status}`);
  return r.json();
}

// The leases array is empty out of season, so field names are matched loosely.
const pick = (o, ...keys) => {
  for (const k of keys) {
    const hit = Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase());
    if (hit && o[hit] != null && o[hit] !== '') return o[hit];
  }
  return null;
};

export function mapLease(x) {
  const loc = x.location || {};
  return {
    source: 'weyerhaeuser',
    key: pick(x, 'productId', 'id', 'name'),
    kind: 'lease',
    tract: true,
    title: `Weyerhaeuser ${pick(x, 'name', 'leaseName', 'title') || 'lease'}${loc.county ? ` – ${loc.county} Co., ${loc.stateAbbr || ''}` : ''}`,
    url: PAGE,
    state: loc.stateAbbr || loc.state || pick(x, 'state', 'stateAbbr'),
    county: loc.county || pick(x, 'county'),
    acres: Number(pick(x, 'acres', 'acreage', 'totalAcres')) || null,
    total: Number(pick(x, 'price', 'leasePrice', 'annualPrice', 'amount', 'cost')) || null,
    members: Number(pick(x, 'maxMembers', 'memberLimit', 'maxHunters')) || null,
    term: [pick(x, 'startDate', 'leaseStart'), pick(x, 'endDate', 'leaseEnd')].filter(Boolean).join(' to ') || null,
    text: [pick(x, 'description', 'notes', 'remarks')].filter(Boolean).join(' '),
  };
}

export function mapClub(x) {
  const loc = x.location || {};
  // Contact names, emails and phones are left out on purpose: open the source page to reach the club.
  return {
    source: 'weyerhaeuser',
    key: `club-${x.productId || x.id}`,
    kind: 'club',
    title: `${titleCase(x.clubName || 'Hunting club')} seeking members – ${loc.county} Co., ${loc.stateAbbr}`,
    url: PAGE,
    state: loc.stateAbbr,
    county: loc.county,
    acres: x.acres ? Math.round(x.acres) : null,
    text: `Club on Weyerhaeuser lease ${x.name || ''}. Open "Clubs Seeking Members" on the Find A Lease page for contact details.`,
  };
}

// One club sometimes holds two Weyerhaeuser leases in the same county, which came through as two cards.
// Merge them (same club name + county + state) into one listing with both acreages. The key reuses the
// smallest product id so it matches one of the cards already stored.
export function mergeClubs(clubs) {
  const groups = new Map();
  for (const x of clubs) {
    const loc = x.location || {};
    const k = [String(x.clubName || '').trim().toLowerCase(), String(loc.county || '').toLowerCase(), loc.stateAbbr].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  return [...groups.values()].map((xs) => {
    if (xs.length === 1) return mapClub(xs[0]);
    xs.sort((a, b) => String(a.productId || a.id).localeCompare(String(b.productId || b.id)));
    const one = mapClub(xs[0]);
    const acres = xs.map((x) => (x.acres ? Math.round(x.acres) : null));
    const known = acres.filter(Boolean);
    one.acres = known.length ? known.reduce((a, b) => a + b, 0) : null;
    one.text = `Club on ${xs.length} Weyerhaeuser leases in this county: ${xs.map((x, i) => `${x.name || 'lease'}${acres[i] ? ` (${acres[i].toLocaleString('en-US')} ac)` : ''}`).join(' and ')}. Open "Clubs Seeking Members" on the Find A Lease page for contact details.`;
    return one;
  });
}

const titleCase = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export async function scrape({ wanted }) {
  const [leases, clubs] = await Promise.all([getJson('/api/Catalog/leases'), getJson('/api/Catalog/clubs')]);
  const out = [...leases.map(mapLease), ...mergeClubs(clubs)];
  return out.filter((l) => wanted.includes(String(l.state || '').toUpperCase()));
}

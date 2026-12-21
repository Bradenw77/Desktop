// Backyard bowhunting lots: is someone's home on the lot, and how good is the woods behind it?
// Pure functions, so they can be tested without the network.

const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : 0; };

// Owner-occupied, homestead or legal-residence flags. GA tax rolls use S0 for "no homestead exemption".
const OCC = /^(1|Y|YES|TRUE|T|LR YES|S[1-9]|L[1-9]|H[1-9]?)\b/i;
// Property-use fields that say a home is on it.
const USE = /^(Y|YES)$|DWELL|RESID|MOBILE|SINGLE ?FAM|\bSFR\b|HOUSE/i;
const WORDS = /\b(RD|ROAD|ST|STREET|DR|DRIVE|LN|LANE|AVE|AVENUE|HWY|HIGHWAY|CIR|CIRCLE|CT|COURT|PL|PLACE|BLVD|WAY|TRL|TRAIL|PKWY|EXT|N|S|E|W|NORTH|SOUTH|EAST|WEST|GA|SC|US|STATE)\b/g;

// "1234 Old Barnwell Rd" -> { no: '1234', name: 'OLD BARNWELL' }
export function streetParts(s) {
  const t = T(s).toUpperCase().replace(/[.,#]/g, ' ');
  const m = t.match(/^(\d+)\s+(.+)$/);
  if (!m || m[1] === '0') return null;
  const name = m[2].replace(WORDS, ' ').replace(/\s+/g, ' ').trim();
  return name ? { no: m[1], name } : null;
}

// Same house number and the same first word of the street name.
export function sameAddress(a, b) {
  const x = streetParts(a), y = streetParts(b);
  return !!(x && y && x.no === y.no && x.name.split(' ')[0] === y.name.split(' ')[0]);
}

// Evidence that this lot is someone's home, strongest first.
// cfg: { occ: [fields], site: [fields joined], bldg: [numeric fields], use: [fields] }
export function homeEvidence(attrs, cfg = {}, mailStreet = '') {
  for (const f of cfg.occ || []) if (OCC.test(T(attrs[f]))) return { lives: true, how: 'owner lives there (tax record)' };
  const site = (cfg.site || []).map((f) => T(attrs[f])).filter(Boolean).join(' ');
  if (site && mailStreet && sameAddress(site, mailStreet)) return { lives: true, how: 'owner’s mail goes to this address' };
  for (const f of cfg.bldg || []) if (num(attrs[f]) > 0) return { lives: false, how: 'house on the tax record' };
  for (const f of cfg.use || []) if (USE.test(T(attrs[f]))) return { lives: false, how: 'residential lot' };
  return null;
}

export const siteAddress = (attrs, cfg = {}) => (cfg.site || []).map((f) => T(attrs[f])).filter((v) => v && v !== '0').join(' ');

// Score 0-100: woods acres matter most, then lot size, then whether the owner lives right there.
export function scoreHome(h) {
  const reasons = [];
  let s = 0;
  const w = h.woodsAc || 0;
  const ws = Math.min(40, Math.round(w * 6));
  s += ws; reasons.push(`~${w.toFixed(1)} acres of woods on the lot (+${ws})`);
  const a = h.acres;
  const as = a >= 25 ? 28 : a >= 10 ? 22 : a >= 5 ? 15 : 8;
  s += as; reasons.push(`${a} acres (+${as})`);
  const hard = (h.cover?.hardwoods || 0) + (h.cover?.['mixed woods'] || 0) + (h.cover?.['wooded swamp'] || 0);
  if (hard >= 30) { s += 8; reasons.push(`hardwoods ${hard}% (+8)`); }
  if (h.home?.lives) { s += 20; reasons.push('owner lives there: one knock on the door (+20)'); }
  else if (h.home?.how === 'house on the tax record' || h.home?.how === 'residential lot') { s += 10; reasons.push('a house is on it (+10)'); }
  if (h.streams) { s += 4; reasons.push('creek or branch (+4)'); }
  return { score: Math.min(100, s), reasons };
}

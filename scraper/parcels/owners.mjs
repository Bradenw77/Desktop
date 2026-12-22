// Owner classification, mailing-address parsing, and fuzzy owner grouping for county parcel records.
import { miles } from './geo.mjs';

const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Drop a manager / "care of" suffix so exclusion checks see the landowner, not who they mail through.
export function ownerWithoutCareOf(rawName) {
  const name = T(rawName).toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  const own = name.replace(/\s*(%|\bC\s*\/\s*O\b).*$/, '').trim();
  return own || name;
}

// Owners that are excluded outright: they are public, already leased through a company program,
// already a hunting club, or not a party that leases land for hunting.
const EXCLUDE = [
  ['government', /\b(COUNTY OF|CITY OF|TOWN OF|STATE OF|UNITED STATES|U ?S ?A|U S GOVT|GOVERNMENT|DEPT|DEPARTMENT|COMMISSION(ERS)?|AUTHORITY|BOARD OF|SCHOOL DIST(RICT)?|BOARD OF EDUCATION|HOUSING|UNIVERSITY|COLLEGE|MUNICIPAL|WATER (AND|&) SEWER|SEWER|AIRPORT|DNR|NATURAL RESOURCES|FORESTRY COMMISSION|PUBLIC SERVICE|FIRE DIST(RICT)?|SOIL (AND|&) WATER|CONSOLIDATED GOVT|MACON[- ]BIBB COUNTY|COUNTY COUNCIL)\b/],
  // Any "<NAME> COUNTY ..." owner (but not a business named for a county line or road), county offices,
  // school boards ("TWIGGS CO BD OF EDUCATION") and building authorities.
  ['government', /^[A-Z\- ]+ COUNTY\b(?!.*\b(LINE|ROAD|RD)\b)/],
  ['government', /\bCOUNTY (OF|COUNCIL|COMMISSION|TREASURER|GOVERNMENT)\b|\bBD OF EDUC(ATION)?\b|\bOFFICE BLDG AUTH|\b(CITY|TOWN) OF\b/],
  ['government', /^(SOUTH CAROLINA|GEORGIA|SC|GA) (STATE|DEPT|DEPARTMENT|PUBLIC|FORESTRY|DIVISION|DOT|DNR|PORTS|BOARD)\b/],
  ['utility', /\b(POWER CO|POWER COMPANY|POWER COOP|ELECTRIC|ELEC COOP|ENERGY|SANTEE COOPER|DOMINION ENERGY|DUKE ENERGY|SCANA|SOUTHERN COMPANY|RAILROAD|RAILWAY|R ?R CO|NORFOLK SOUTHERN|CSX|TELEPHONE|PIPELINE|GAS CO|NATURAL GAS|TRANSMISSION|SOLAR|CELLULAR|TOWER(S)? LLC|MARTIN MARIETTA|VULCAN|AGGREGATES|QUARR(Y|IES)|MINING|MATERIALS (CO|INC|LLC|COMPANY))\b/],
  ['church/nonprofit', /\b(CHURCH|CHAPEL|MINISTR(Y|IES)|CEMETERY|BAPTIST|METHODIST|DIOCESE|CONGREGATION|A ?M ?E CHURCH|ASSEMBLY OF GOD|PRESBYTERIAN|EPISCOPAL|LUTHERAN|CATHOLIC|MASONIC|LODGE NO|BOY SCOUTS|GIRL SCOUTS|SCOUTS OF AMERICA|COUNCIL,? INC|YMCA|CAMP MEETING)\b/],
  ['conservation', /\b(LAND TRUST|CONSERVANCY|CONSERVATION (TRUST|FUND|FOUNDATION)|DUCKS UNLIMITED|AUDUBON|WILDLIFE FEDERATION|OPEN SPACE|NATURE PRESERVE|LOWCOUNTRY LAND)\b/],
  ['timber company', /\b(WEYERHAEUSER|RAYONIER|LANGDALE|J ?M HUBER|BOWATER|ST JOE (CO|COMPANY|TIMBERLAND)|FOLEY TIMBER|POTLATCH|PLUM CREEK|MOLPUS|RESOURCE MANAGEMENT SERV|F ?& ?W FOREST|FOREST INVESTMENT ASSOC|HANCOCK (TIMBER|FOREST|NATURAL)|JOHN HANCOCK|MANULIFE|CAMPBELL GLOBAL|TIMBERVEST|CATCHMARK|INTERNATIONAL PAPER|WESTROCK|GEORGIA[- ]PACIFIC|KIMBERLY[- ]CLARK|ARAUCO|MEADWESTVACO|WESTVACO|SONOCO|ENVIVA|DOMTAR|RESOLUTE|GREEN DIAMOND|LARSON (&|AND)? ?MCGOWIN|WESTERVELT|AMERICAN FOREST MANAGEMENT|FORESTLAND GROUP|LYME (TIMBER|GREAT)|BTG PACTUAL|TIMBERLAND INVESTMENT|TIMBER FUND|TIMBERLANDS? (II|III|IV|FUND)|FOREST FUND|ORION TIMBER|RMK TIMBER|SOUTHERN TIMBERLANDS?|CONSERVATION FORESTRY|FORESTRY INVESTMENT|TIMBER (HOLDINGS|INVESTMENTS))\b/],
  ['hoa/poa', /\b(HOME ?OWNERS?|PROPERTY OWNERS?|OWNERS ASS(OC|N|OCIATION)|COMMUNITY ASS(OC|N|OCIATION)|NEIGHBORHOOD ASS(OC|N|OCIATION)|SUBDIVISION ASS(OC|N)|LANDOWNERS ASS(OC|N)|MASTER ASS(OC|N)|TOWNHOME|CONDOMINIUM)\b/],
  ['hunting club', /\b(HUNT(ING)? CLUB|HUNT CLUB|SPORTSM[AE]N'?S? CLUB|GAME CLUB|DEER CLUB|GUN CLUB|ROD (AND|&) GUN|HUNTING PRESERVE|HUNTING LODGE|OUTFITTERS?|SHOOTING (PRESERVE|CLUB)|WILDLIFE CLUB|HUNTING (LLC|INC|ASSOC))\b/],
];

// Bare HOA / POA are organizational only in community context. "Hoa Nguyen" is a person.
const HOA_ORG = /\b(ASSOC|ASSOCIATION|ASSN|INC|LLC|CORP|COMPANY|HOMEOWNERS?|OWNERS)\b/;
const HOA_PLACE = /\b(HILL|HILLS|RIDGE|RIVER|RIVERBEND|OAK|LAKE|CREEK|PLANTATION|ESTATES?|VILLAGE|PARK|POINT|LANDING|ACRES|FARMS?|CLUB|COMMUNITY|SUBDIVISION|SHORES?|POINTE|HARBOR|HARBOUR|COVE|BEND|CROSSING|PRESERVE)\b/;
function isHoaPoa(name) {
  const marked = name.replace(/\bP O A\b/g, 'POA').replace(/\bP OA\b/g, 'POA');
  if (!/\b(HOA|POA)\b/.test(marked)) return false;
  if (HOA_ORG.test(marked) || HOA_PLACE.test(marked)) return true;
  const tokens = marked.split(' ').filter(Boolean);
  const idx = tokens.findIndex((t) => t === 'HOA' || t === 'POA');
  if (idx < 0) return true;
  const rest = tokens.filter((_, i) => i !== idx);
  const personLike = rest.length >= 1 && rest.length <= 3
    && rest.every((t) => /^[A-Z]+$/.test(t) && t.length >= 2)
    && (idx === 0 || idx === tokens.length - 1);
  return !personLike;
}

const BUSINESS = /\b(LLC|L L C|L\.L\.C|INC|INCORPORATED|CORP|CORPORATION|CO(?![-\w])|COMPANY|LP|L P|LLP|LTD|LIMITED|PARTNERSHIP|PARTNERS|PTNRS|HOLDINGS?|PROPERTIES|PROPERTY|INVESTMENTS?|INVESTORS|ENTERPRISES?|GROUP|VENTURES?|ASSOCIATES|LAND|LANDS|CAPITAL|FUND|TRADING|PLLC|PC|PA|DEVELOPMENT|REALTY|FARMS?|PLANTATION|TIMBER|RANCH|MANAGEMENT|ASSETS|ACQUISITIONS|EQUITIES)\b/;
const TRUST = /\b(TRUST|TRUSTEES?|TR|TRS|TTEE|TTEES|REVOCABLE|IRREVOCABLE|LIVING TR|FAMILY TR)\b/;
const ESTATE = /\b(ESTATE|EST|HEIRS|ET AL|ETAL|ET UX|DECEASED|DEC'D|DECD)\b/;

export function classifyOwner(rawName) {
  const full = T(rawName).toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  if (!full || /^(UNKNOWN|NONE|N\/A|OWNER UNKNOWN)/.test(full)) return { type: 'unknown', exclude: 'no owner on record', tags: [] };
  // Named timber-company checks must see the landowner, not a C/O manager.
  const name = ownerWithoutCareOf(full);
  if (!name || /^(UNKNOWN|NONE|N\/A|OWNER UNKNOWN)/.test(name)) return { type: 'unknown', exclude: 'no owner on record', tags: [] };
  for (const [why, re] of EXCLUDE) if (re.test(name)) return { type: why, exclude: why, tags: [] };
  if (isHoaPoa(name)) return { type: 'hoa/poa', exclude: 'hoa/poa', tags: [] };
  const tags = [];
  if (/\bPLANTATION\b/.test(name)) tags.push('plantation');
  if (/\bFARMS?\b|\bRANCH\b|\bDAIRY\b/.test(name)) tags.push('farm');
  if (/\b(HOMES|BUILDERS?|DEVELOPMENT|DEVELOPERS|COMMUNITIES|REALTY|SUBDIVISION)\b/.test(name)) tags.push('developer');
  if (/\bTIMBER|FOREST(RY|S)?\b|\bPINE\b/.test(name)) tags.push('timber');
  if (/\b(HEIRS|ET AL|ETAL)\b/.test(name)) tags.push('several owners');
  // Timber companies are excluded; a family whose name has "Pine" in it, or a business named only for pines, is not.
  if (BUSINESS.test(name) && /\bTIMBER|\bFOREST(RY|S)?\b/.test(name)) return { type: 'timber company', exclude: 'timber company', tags };
  if (BUSINESS.test(name)) return { type: 'business', tags };
  if (TRUST.test(name)) return { type: 'trust', tags };
  if (ESTATE.test(name)) return { type: 'estate', tags };
  return { type: 'individual', tags };
}

export const STATE_ABBR = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR'.split(' '));

// "SUMMERVILLE SC 294842005", "LURAY SC", "MACON, GA 31210-1234"
export function parseCityStateZip(s) {
  const t = T(s).toUpperCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').replace(/\b([A-Z]) ([A-Z])(?=(\s+\d|$))/, '$1$2');
  const m = t.match(/^(.*?)\s+([A-Z]{2})\s*(\d{5})?(?:-?\d{4})?$/);
  if (m && STATE_ABBR.has(m[2])) return { city: m[1].trim(), state: m[2], zip: m[3] || '' };
  return { city: t, state: '', zip: '' };
}

export function zip5(z) {
  const m = String(z ?? '').match(/\d{5}/);
  return m ? m[0] : '';
}

// "183.68 Ac." and other county acre strings.
export function parseAcresValue(v) {
  const n = parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const looksLikeStreet = (s) => /\d/.test(s) || /\b(P\s*O\s*BOX|PO BOX|POST OFFICE BOX|RR\s*\d|HC\s*\d)\b/i.test(s);
const looksLikeCareOf = (s) => /^(C\s*\/\s*O|ATTN:?|%)\b/i.test(s);

// "150 ROBERSON MILL RD MILLEDGEVILLE, GA 31061" -> street + city/state/zip
export function splitCombinedMail(s) {
  const t = T(s);
  const m = t.match(/^(.*\d.*)\s+([A-Za-z][A-Za-z .'-]+?)\s*,?\s+([A-Za-z]{2})\s+(\d{5}(?:-?\d{4})?)$/);
  if (!m || !STATE_ABBR.has(m[3].toUpperCase())) return null;
  return { street: m[1].trim(), city: m[2].trim(), state: m[3].toUpperCase(), zip: zip5(m[4]) };
}

export function titleCase(s) {
  return T(s).toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\b(Llc|Lp|Llp|Inc|Po|Ii|Iii|Iv|Pc|Pllc|Usa)\b/g, (w) => w.toUpperCase())
    .replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());
}

// Key used to group parcels that belong to one owner within a county.
export function ownerKey(name, mail) {
  const n = T(name).toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ');
  return `${n}|${mail?.zip || mail?.city || ''}`;
}

const GEN_SUFFIX = new Set(['SR', 'JR', 'II', 'III', 'IV', '2ND', '3RD', '4TH']);
const ROLE_NOISE = /\b(CO TRUSTEES?|COTRUSTEES?|TRUSTEES?|TTEES?|LIVING TRUST|FAMILY TRUST|REVOCABLE|IRREVOCABLE|TRUST|ET AL|ETAL|ET UX)\b/g;
const STREET_CANON = {
  STREET: 'ST', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', AVENUE: 'AVE', HIGHWAY: 'HWY',
  CIRCLE: 'CIR', COURT: 'CT', PLACE: 'PL', BOULEVARD: 'BLVD', TRAIL: 'TRL', PARKWAY: 'PKWY',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', TERRACE: 'TER', SQUARE: 'SQ',
};

function collapseInitials(s) {
  const tok = s.split(' ').filter(Boolean);
  const out = [];
  let run = '';
  const flush = () => { if (run) { out.push(run); run = ''; } };
  for (const t of tok) {
    if (t.length === 1 && /[A-Z0-9]/.test(t)) run += t;
    else { flush(); out.push(t); }
  }
  flush();
  return out.join(' ');
}

// Canonical owner identity: punctuation, LLC/INC spelling, Trustee/Trust/ET AL noise.
// Generational suffixes stay, so "JOHN SMITH SR" and "JOHN SMITH JR" never collapse together.
export function normalizeOwnerName(raw) {
  let s = ownerWithoutCareOf(raw);
  s = s.replace(/[''`]/g, '');
  s = s.replace(/\./g, '');
  s = s.replace(/&/g, ' AND ');
  s = s.replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  s = collapseInitials(s);
  s = s.replace(/\bINCORPORATED\b/g, 'INC')
    .replace(/\bCORPORATION\b/g, 'CORP')
    .replace(/\bCOMPANY\b/g, 'CO')
    .replace(/\bLIMITED\b/g, 'LTD')
    .replace(/\bL L C\b/g, 'LLC')
    .replace(/\bL L P\b/g, 'LLP');
  const tokens = s.split(' ').filter(Boolean);
  // Pull a trailing generational suffix aside so role-noise stripping cannot eat nearby tokens.
  let gen = '';
  if (tokens.length && GEN_SUFFIX.has(tokens[tokens.length - 1])) gen = tokens.pop();
  s = tokens.join(' ').replace(ROLE_NOISE, ' ').replace(/\bTRS?\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) s = tokens.join(' ');
  if (gen) s = `${s} ${gen}`.trim();
  return s;
}

export function normalizeMailStreet(street) {
  let s = T(street).toUpperCase();
  if (!s) return '';
  s = s.replace(/[''`]/g, '').replace(/\./g, ' ').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  s = collapseInitials(s);
  s = s.replace(/\bPOST OFFICE BOX\b/g, 'PO BOX').replace(/\bP O BOX\b/g, 'PO BOX');
  s = s.split(' ').map((w) => STREET_CANON[w] || w).join(' ');
  return s;
}

function mailPlace(mail) {
  if (!mail) return '';
  return mail.zip || T(mail.city).toUpperCase() || '';
}

function hasMailIdentity(mail) {
  return !!(normalizeMailStreet(mail?.street) || mailPlace(mail));
}

// Same 2-mile "could lease together" gap the clustering step uses.
const GROUP_GAP_MI = 2;
const radiusMi = (acres) => Math.sqrt(Math.max(acres || 0, 0) / 640 / Math.PI);
function parcelsClose(a, b) {
  if (a?.lat == null || a?.lon == null || b?.lat == null || b?.lon == null) return false;
  return miles([a.lat, a.lon], [b.lat, b.lon]) <= radiusMi(a.acres) + radiusMi(b.acres) + GROUP_GAP_MI;
}

// Two parcel records are the same owner when the normalized names match and there is a
// second identity signal: same mailing street, same ZIP/city when a street is missing,
// a no-mail county roll, or nearby land when the streets disagree.
export function sameOwnerRecords(a, b) {
  const na = normalizeOwnerName(a.owner), nb = normalizeOwnerName(b.owner);
  if (!na || na !== nb) return false;
  const sa = normalizeMailStreet(a.mail?.street), sb = normalizeMailStreet(b.mail?.street);
  const pa = mailPlace(a.mail), pb = mailPlace(b.mail);
  if (sa && sb) {
    if (sa === sb) return true;
    // Same person can have a street address on one parcel and a PO box on another: keep them
    // together when the land is close enough to lease as one tract.
    return parcelsClose(a, b);
  }
  if (pa && pb && pa === pb) return true;
  if (!hasMailIdentity(a.mail) && !hasMailIdentity(b.mail)) return true; // Bamberg / Twiggs / Houston
  if (!hasMailIdentity(a.mail) || !hasMailIdentity(b.mail)) return true; // one side missing the address
  if (parcelsClose(a, b)) return true;
  return false;
}

function pickRepresentative(records) {
  return records.reduce((best, r) => {
    const score = (x) => (T(x.owner).length) + (x.mail?.street ? 20 : 0) + (x.mail?.zip ? 10 : 0) + (x.careOf ? 1 : 0);
    return score(r) > score(best) ? r : best;
  }, records[0]);
}

// Union-find grouping of parcel records that belong to the same owner.
// Each record: { owner, mail, careOf, landClass, acres, lat, lon, ...parcel fields }.
export function groupOwnerParcels(records) {
  const parent = records.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const buckets = new Map();
  records.forEach((r, i) => {
    const n = normalizeOwnerName(r.owner);
    if (!n) return;
    if (!buckets.has(n)) buckets.set(n, []);
    buckets.get(n).push(i);
  });
  for (const idxs of buckets.values()) {
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        if (sameOwnerRecords(records[idxs[a]], records[idxs[b]])) parent[find(idxs[a])] = find(idxs[b]);
      }
    }
  }
  const groups = new Map();
  records.forEach((r, i) => {
    const k = find(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  return [...groups.values()].map((members) => {
    const rep = pickRepresentative(members);
    const landClass = new Set();
    for (const m of members) if (m.landClass) landClass.add(m.landClass);
    return {
      owner: rep.owner,
      careOf: members.map((m) => m.careOf).find(Boolean) || '',
      mail: members.map((m) => m.mail).find((m) => m?.street && m?.zip) || members.map((m) => m.mail).find(Boolean) || null,
      parcels: members.map(({ owner, mail, careOf, landClass, ...p }) => p),
      landClass,
      legacyKeys: [...new Set(members.map((m) => ownerKey(m.owner, m.mail)))],
    };
  });
}

// Stable lead-id key after fuzzy grouping.
export function canonicalOwnerKey(name, mail) {
  return `${normalizeOwnerName(name)}|${normalizeMailStreet(mail?.street)}|${mailPlace(mail)}`;
}

// USPS 3-digit ZIP prefixes by state, used to check (or fill in) the state on a mailing address.
const ZIP3 = [
  [5, 5, 'NY'], [6, 9, 'PR'], [10, 27, 'MA'], [28, 29, 'RI'], [30, 38, 'NH'], [39, 49, 'ME'], [50, 59, 'VT'], [60, 69, 'CT'],
  [70, 89, 'NJ'], [100, 149, 'NY'], [150, 196, 'PA'], [197, 199, 'DE'], [200, 200, 'DC'], [201, 201, 'VA'], [202, 205, 'DC'],
  [206, 219, 'MD'], [220, 246, 'VA'], [247, 268, 'WV'], [270, 289, 'NC'], [290, 299, 'SC'], [300, 319, 'GA'], [320, 339, 'FL'],
  [341, 349, 'FL'], [350, 369, 'AL'], [370, 385, 'TN'], [386, 397, 'MS'], [398, 399, 'GA'], [400, 427, 'KY'], [430, 459, 'OH'],
  [460, 479, 'IN'], [480, 499, 'MI'], [500, 528, 'IA'], [530, 549, 'WI'], [550, 567, 'MN'], [569, 569, 'DC'], [570, 577, 'SD'],
  [580, 588, 'ND'], [590, 599, 'MT'], [600, 629, 'IL'], [630, 658, 'MO'], [660, 679, 'KS'], [680, 693, 'NE'], [700, 714, 'LA'],
  [716, 729, 'AR'], [730, 732, 'OK'], [733, 733, 'TX'], [734, 749, 'OK'], [750, 799, 'TX'], [800, 816, 'CO'], [820, 831, 'WY'],
  [832, 838, 'ID'], [840, 847, 'UT'], [850, 865, 'AZ'], [870, 884, 'NM'], [885, 885, 'TX'], [889, 898, 'NV'], [900, 961, 'CA'],
  [967, 968, 'HI'], [970, 979, 'OR'], [980, 994, 'WA'], [995, 999, 'AK'],
];
export function stateForZip(zip) {
  const z = zip5(zip);
  if (!z) return '';
  const p = +z.slice(0, 3);
  return ZIP3.find(([a, b]) => p >= a && p <= b)?.[2] || '';
}

// The owner's mailing address from a parcel record, shared by the landowner and bow-lot scrapers.
// A "C/O ..." first line becomes careOf when a second street line follows. The state is checked against
// the ZIP: a missing state is filled in from it, and a mismatch is flagged (the ZIP is usually the right one).
export function buildMail(a, F, county, { pick, joinF }) {
  if (county.noMail) return { mail: null, careOf: '' };
  let street = joinF(a, F.mailStreet), careOf = '';
  let lines = (F.mailStreet || []).map((n) => T(a[n])).filter((v) => v && v !== 'None');
  let city = pick(a, F.mailCity), state = pick(a, F.mailState).toUpperCase(), zip = county.badZip ? '' : zip5(pick(a, F.mailZip));
  if (F.mailCityStateZip) {
    const p = parseCityStateZip(pick(a, F.mailCityStateZip));
    city = city || p.city; state = state || p.state; zip = county.badZip ? '' : p.zip || zip;
  }
  // A trailing "CITY ST ZIP" line (Ocmulgee MAIL_AD_02) is the city line, not the street.
  if (lines.length > 1) {
    const tail = parseCityStateZip(lines[lines.length - 1]);
    if (tail.state) {
      city = city || tail.city; state = state || tail.state; zip = county.badZip ? '' : zip || tail.zip;
      lines = lines.slice(0, -1);
    }
  }
  if (lines.length === 1) {
    const combined = splitCombinedMail(lines[0]);
    if (combined) {
      street = combined.street;
      city = city || combined.city; state = state || combined.state; zip = county.badZip ? '' : zip || combined.zip;
      lines = [combined.street];
    }
  }
  if (lines.length > 1 && (looksLikeCareOf(lines[0]) || (!looksLikeStreet(lines[0]) && lines.slice(1).some(looksLikeStreet)))) {
    careOf = T(lines[0].replace(/^(C\s*\/\s*O|ATTN:?|%)\s*/i, ''));
    street = lines.slice(1).join(' ');
  } else if (lines.length) street = lines.join(' ');
  if (state && !STATE_ABBR.has(state)) state = '';
  if (!street && !city) return { mail: null, careOf };
  const mail = { street: titleCase(street), city: titleCase(city), state, zip };
  const zs = stateForZip(zip);
  if (!state && zs) mail.state = zs;
  else if (state && zs && zs !== state) { mail.stateFromZip = zs; mail.addrWarning = "state doesn't match ZIP"; }
  return { mail, careOf: careOf ? titleCase(careOf) : '' };
}
// The owner's state for "out of state": the ZIP's state when the two disagree.
export const mailState = (mail) => mail?.stateFromZip || mail?.state || '';

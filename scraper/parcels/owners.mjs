// Owner classification and mailing-address parsing for county parcel records.

const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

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
  ['hoa/poa', /\b(HOA|P ?O ?A|HOME ?OWNERS?|PROPERTY OWNERS?|OWNERS ASS(OC|N|OCIATION)|COMMUNITY ASS(OC|N|OCIATION)|NEIGHBORHOOD ASS(OC|N|OCIATION)|SUBDIVISION ASS(OC|N)|LANDOWNERS ASS(OC|N)|MASTER ASS(OC|N)|TOWNHOME|CONDOMINIUM)\b/],
  ['hunting club', /\b(HUNT(ING)? CLUB|HUNT CLUB|SPORTSM[AE]N'?S? CLUB|GAME CLUB|DEER CLUB|GUN CLUB|ROD (AND|&) GUN|HUNTING PRESERVE|HUNTING LODGE|OUTFITTERS?|SHOOTING (PRESERVE|CLUB)|WILDLIFE CLUB|HUNTING (LLC|INC|ASSOC))\b/],
];

const BUSINESS = /\b(LLC|L L C|L\.L\.C|INC|INCORPORATED|CORP|CORPORATION|CO(?![-\w])|COMPANY|LP|L P|LLP|LTD|LIMITED|PARTNERSHIP|PARTNERS|PTNRS|HOLDINGS?|PROPERTIES|PROPERTY|INVESTMENTS?|INVESTORS|ENTERPRISES?|GROUP|VENTURES?|ASSOCIATES|LAND|LANDS|CAPITAL|FUND|TRADING|PLLC|PC|PA|DEVELOPMENT|REALTY|FARMS?|PLANTATION|TIMBER|RANCH|MANAGEMENT|ASSETS|ACQUISITIONS|EQUITIES)\b/;
const TRUST = /\b(TRUST|TRUSTEES?|TR|TRS|TTEE|TTEES|REVOCABLE|IRREVOCABLE|LIVING TR|FAMILY TR)\b/;
const ESTATE = /\b(ESTATE|EST|HEIRS|ET AL|ETAL|ET UX|DECEASED|DEC'D|DECD)\b/;

export function classifyOwner(rawName) {
  const name = T(rawName).toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  if (!name || /^(UNKNOWN|NONE|N\/A|OWNER UNKNOWN)/.test(name)) return { type: 'unknown', exclude: 'no owner on record', tags: [] };
  for (const [why, re] of EXCLUDE) if (re.test(name)) return { type: why, exclude: why, tags: [] };
  const tags = [];
  if (/\bPLANTATION\b/.test(name)) tags.push('plantation');
  if (/\bFARMS?\b|\bRANCH\b|\bDAIRY\b/.test(name)) tags.push('farm');
  if (/\b(HOMES|BUILDERS?|DEVELOPMENT|DEVELOPERS|COMMUNITIES|REALTY|SUBDIVISION)\b/.test(name)) tags.push('developer');
  if (/\bTIMBER|FOREST(RY|S)?\b|\bPINE\b/.test(name)) tags.push('timber');
  if (/\b(HEIRS|ET AL|ETAL)\b/.test(name)) tags.push('several owners');
  // Timber companies are excluded; a family whose name has "Pine" in it, or a business named only for pines, is not.
  const own = name.replace(/\s*(%|\bC\s*\/\s*O\b).*$/, ''); // the owner, not who manages it
  if (BUSINESS.test(own) && /\bTIMBER|\bFOREST(RY|S)?\b/.test(own)) return { type: 'timber company', exclude: 'timber company', tags };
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
  const lines = (F.mailStreet || []).map((n) => T(a[n])).filter((v) => v && v !== 'None');
  if (lines.length > 1 && /^C\s*\/\s*O\b/i.test(lines[0])) { careOf = T(lines[0].replace(/^C\s*\/\s*O\s*/i, '')); street = lines.slice(1).join(' '); }
  let city = pick(a, F.mailCity), state = pick(a, F.mailState).toUpperCase(), zip = county.badZip ? '' : zip5(pick(a, F.mailZip));
  if (F.mailCityStateZip) {
    const p = parseCityStateZip(pick(a, F.mailCityStateZip));
    city = city || p.city; state = state || p.state; zip = county.badZip ? '' : p.zip || zip;
  }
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

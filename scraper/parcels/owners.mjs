// Owner classification and mailing-address parsing for county parcel records.

const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Owners that are excluded outright: they are public, already leased through a company program,
// already a hunting club, or not a party that leases land for hunting.
const EXCLUDE = [
  ['government', /\b(COUNTY OF|CITY OF|TOWN OF|STATE OF|UNITED STATES|U ?S ?A|U S GOVT|GOVERNMENT|DEPT|DEPARTMENT|COMMISSION(ERS)?|AUTHORITY|BOARD OF|SCHOOL DIST(RICT)?|BOARD OF EDUCATION|HOUSING|UNIVERSITY|COLLEGE|MUNICIPAL|WATER (AND|&) SEWER|SEWER|AIRPORT|DNR|NATURAL RESOURCES|FORESTRY COMMISSION|PUBLIC SERVICE|FIRE DIST(RICT)?|SOIL (AND|&) WATER|CONSOLIDATED GOVT|MACON[- ]BIBB COUNTY|COUNTY COUNCIL)\b/],
  ['government', /^(ORANGEBURG|COLLETON|HAMPTON|DORCHESTER|HOUSTON|TWIGGS|WILKINSON|JOHNSON|UPSON|DOOLY|BIBB|CALHOUN|BAMBERG) COUNTY\b/],
  ['government', /^(SOUTH CAROLINA|GEORGIA|SC|GA) (STATE|DEPT|DEPARTMENT|PUBLIC|FORESTRY|DIVISION|DOT|DNR|PORTS|BOARD)\b/],
  ['utility', /\b(POWER CO|POWER COMPANY|POWER COOP|ELECTRIC|ELEC COOP|ENERGY|SANTEE COOPER|DOMINION ENERGY|DUKE ENERGY|SCANA|SOUTHERN COMPANY|RAILROAD|RAILWAY|R ?R CO|NORFOLK SOUTHERN|CSX|TELEPHONE|PIPELINE|GAS CO|NATURAL GAS|TRANSMISSION|SOLAR|CELLULAR|TOWER(S)? LLC|MARTIN MARIETTA|VULCAN|AGGREGATES|QUARR(Y|IES)|MINING|MATERIALS (CO|INC|LLC|COMPANY))\b/],
  ['church/nonprofit', /\b(CHURCH|CHAPEL|MINISTR(Y|IES)|CEMETERY|BAPTIST|METHODIST|DIOCESE|CONGREGATION|A ?M ?E CHURCH|ASSEMBLY OF GOD|PRESBYTERIAN|EPISCOPAL|LUTHERAN|CATHOLIC|MASONIC|LODGE NO|BOY SCOUTS|GIRL SCOUTS|SCOUTS OF AMERICA|COUNCIL,? INC|YMCA|CAMP MEETING)\b/],
  ['conservation', /\b(LAND TRUST|CONSERVANCY|CONSERVATION (TRUST|FUND|FOUNDATION)|DUCKS UNLIMITED|AUDUBON|WILDLIFE FEDERATION|OPEN SPACE|NATURE PRESERVE|LOWCOUNTRY LAND)\b/],
  ['timber company', /\b(WEYERHAEUSER|RAYONIER|LANGDALE|J ?M HUBER|BOWATER|ST JOE (CO|COMPANY|TIMBERLAND)|FOLEY TIMBER|POTLATCH|PLUM CREEK|MOLPUS|RESOURCE MANAGEMENT SERV|F ?& ?W FOREST|FOREST INVESTMENT ASSOC|HANCOCK (TIMBER|FOREST|NATURAL)|JOHN HANCOCK|MANULIFE|CAMPBELL GLOBAL|TIMBERVEST|CATCHMARK|INTERNATIONAL PAPER|WESTROCK|GEORGIA[- ]PACIFIC|KIMBERLY[- ]CLARK|ARAUCO|MEADWESTVACO|WESTVACO|SONOCO|ENVIVA|DOMTAR|RESOLUTE|GREEN DIAMOND|LARSON (&|AND)? ?MCGOWIN|WESTERVELT|AMERICAN FOREST MANAGEMENT|FORESTLAND GROUP|LYME (TIMBER|GREAT)|BTG PACTUAL|TIMBERLAND INVESTMENT|TIMBER FUND|TIMBERLANDS? (II|III|IV|FUND)|FOREST FUND|ORION TIMBER|RMK TIMBER|SOUTHERN TIMBERLANDS?|CONSERVATION FORESTRY|FORESTRY INVESTMENT|TIMBER (HOLDINGS|INVESTMENTS))\b/],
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

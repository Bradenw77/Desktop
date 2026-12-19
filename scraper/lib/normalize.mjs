// Turns raw scraper output into one listing shape, and parses money, acres and member caps out of free text.

export const STATE_NAMES = {
  AL: 'Alabama', GA: 'Georgia', SC: 'South Carolina', TN: 'Tennessee', MS: 'Mississippi', FL: 'Florida',
  NC: 'North Carolina', LA: 'Louisiana', AR: 'Arkansas', TX: 'Texas', VA: 'Virginia', KY: 'Kentucky',
};
const NAME_TO_ABBR = Object.fromEntries(Object.entries(STATE_NAMES).map(([a, n]) => [n.toLowerCase(), a]));

export function stateAbbr(s) {
  if (!s) return null;
  const t = String(s).trim();
  if (/^[A-Z]{2}$/.test(t)) return t;
  return NAME_TO_ABBR[t.toLowerCase()] || null;
}

/** Find a target-state mention in free text: "Laurens County, GA", "Georgia", "SC". */
export function findState(text, wanted = ['AL', 'GA', 'SC', 'TN']) {
  if (!text) return null;
  for (const a of wanted) {
    const name = STATE_NAMES[a];
    const re = new RegExp(`\\b${name}\\b|(?:,|\\s|\\()${a}\\b(?![a-z])`);
    if (re.test(text)) return a;
  }
  return null;
}

export function parseMoney(s) {
  if (s == null) return null;
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  const m = String(s).replace(/,/g, '').match(/\$?\s*(\d+(?:\.\d+)?)\s*(k)?/i);
  if (!m) return null;
  const v = parseFloat(m[1]) * (m[2] ? 1000 : 1);
  return Number.isFinite(v) ? v : null;
}

export function parseAcres(s) {
  if (s == null) return null;
  if (typeof s === 'number') return s;
  const m = String(s).replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(?:\+\/-\s*|±\s*)?(?:acres?|ac\b)/i);
  return m ? parseFloat(m[1]) : null;
}

/** Pull pricing hints out of text. Returns { perPerson, total, members }. Any may be null. */
export function parsePricing(text) {
  const out = { perPerson: null, total: null, members: null, perAcre: null };
  if (!text) return out;
  // "$15. 00" / "$2100. 00" (stray space after the decimal point) → "$15.00"
  let t = text.replace(/,/g, '').replace(/(\d)\.\s+(\d\d)\b/g, '$1.$2');
  const money = '\\$\\s*(\\d+(?:\\.\\d+)?)\\s*(k)?';
  const val = (m) => parseFloat(m[1]) * (m[2] ? 1000 : 1);

  // "$10.16/Acre", "$12 per acre", "about $13 an acre": a rate, not a price. Note it and remove it.
  const pa = t.match(new RegExp(`${money}\\s*(?:/|per|an|a)\\s*ac(?:re)?\\b`, 'i'));
  if (pa) out.perAcre = val(pa);
  t = t.replace(new RegExp(`${money}\\s*(?:/|per|an|a)\\s*ac(?:re)?\\b`, 'gi'), ' ');

  // "$1500 per member", "$2k/person", "dues $1,800", "membership will be $2000", "$1250 membership", "1500 each"
  const per = t.match(new RegExp(`${money}\\s*(?:/|per|a|each)\\s*(?:member|person|man|hunter|share|membership|gun)`, 'i'))
    || t.match(new RegExp(`(?:dues|membership(?: fee| cost| price)?|member fee|per member|per person)\\W+(?:[a-z.]+\\W+){0,3}?${money}`, 'i'))
    || t.match(new RegExp(`${money}\\s*(?:dues|membership|each)\\b`, 'i'))
    || t.match(/\b(\d{3,5})()\s*(?:each|per (?:member|person|man|hunter))\b/i);
  if (per) out.perPerson = val(per);

  // Member cap: "10 members", "Max Hunters: 2", "limited to 12 hunters", "club has 7 members".
  // Openings are not a cap: "2 members needed", "looking for 3 members", "2 available memberships".
  const capText = t
    .replace(/(?:looking for|need(?:ing|s)?|seeking|add(?:ing)?|accepting|taking|room for|for)\s+(?:up to\s+|some\s+|another\s+|about\s+|around\s+)?\d{1,3}\s+(?:new\s+|more\s+)?(?:members?|hunters?|memberships?|spots?|openings?)/gi, ' ')
    .replace(/\d{1,3}\s+(?:new\s+|more\s+)?(?:members?|hunters?|memberships?|spots?|openings?)\s+(?:needed|wanted|available|open)/gi, ' ');
  const mem = capText.match(/max(?:imum)?\s*hunters?\s*:?\s*(\d{1,3})/i)
    || capText.match(/(\d{1,3})\s*(?:total\s*)?(?:members|hunters|guns|shares)\b/i)
    || capText.match(/(?:limited to|max(?:imum)?(?: of)?|cap(?:ped)? at)\s*(\d{1,3})\s*(?:members|hunters|people)?/i);
  if (mem) {
    const n = parseInt(mem[1], 10);
    if (n > 0 && n < 400) out.members = n;
  }

  // Total: first dollar amount that isn't the per-person one.
  if (!out.perPerson) {
    const any = t.match(new RegExp(money, 'i'));
    if (any) out.total = val(any);
  }
  return out;
}

export const CLUB_OPENING = /\b(?:(?:members?|memberships?|spots?|openings?|slots?)\s+(?:needed|wanted|available|open)|looking for (?:\d+\s+|a few\s+|some\s+)?(?:new\s+)?members?|seeking (?:new\s+)?members|accepting (?:new\s+)?members|join our club|\d+\s+openings?)\b/i;

/**
 * Build a normalized listing. `raw` fields:
 *   source, key, title, url, state, county, acres, total, perPerson, members, text, kind, term, status,
 *   tract (true when `total` is a timber company's whole-tract price, so $/person may be estimated from acres)
 */
export function makeListing(raw) {
  const text = [raw.title, raw.text].filter(Boolean).join(' — ');
  const hints = parsePricing(text);
  const acres = raw.acres ?? parseAcres(text);
  const members = raw.members ?? hints.members;
  let perPerson = raw.perPerson ?? hints.perPerson;
  let priceBasis = perPerson != null ? 'stated' : null;
  let total = raw.total ?? (perPerson ? null : hints.total);
  // A club-opening post with one unlabeled price ("1 member needed … $2100") is quoting dues, not a tract price.
  if (perPerson == null && raw.total == null && hints.total != null && CLUB_OPENING.test(text)) {
    perPerson = hints.total;
    total = null;
    priceBasis = 'club dues';
  }
  if (total == null && perPerson == null && hints.perAcre && acres) total = hints.perAcre * acres;
  if (perPerson == null && total != null && members) {
    perPerson = round2(total / members);
    priceBasis = 'total÷members';
  }
  return {
    id: `${raw.source}:${String(raw.key).trim()}`,
    source: raw.source,
    kind: raw.kind || 'lease',
    title: clean(raw.title) || 'Untitled listing',
    url: raw.url,
    state: stateAbbr(raw.state) || findState(text),
    county: raw.county ? titleCase(clean(raw.county).replace(/\s+County$/i, '')) : null,
    acres: acres != null ? round2(acres) : null,
    total: total != null ? round2(total) : null,
    members: members || null,
    perPerson: perPerson != null ? round2(perPerson) : null,
    priceBasis,
    term: raw.term || null,
    priceNote: raw.priceNote || null,
    tract: !!raw.tract,
    status: raw.status || 'available',
    text: clean(raw.text || '').slice(0, 600),
  };
}

const titleCase = (s) => (/[a-z]/.test(s) ? s : s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
export const round2 = (n) => Math.round(n * 100) / 100;
export const clean = (s) => (s == null ? s : String(s).replace(/\s+/g, ' ').trim());

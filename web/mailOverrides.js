// Hand-verified owner names and mailing addresses, keyed by lead id.
// The encrypted file is data/mail-overrides.enc.json (same passphrase as the leads).
// Applied in the browser after decrypt so a monthly county refresh cannot wipe them.

const STATE_ABBR = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR'.split(' '));
const T = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const zip5 = (z) => { const m = String(z ?? '').match(/\d{5}/); return m ? m[0] : ''; };
const titleCase = (s) => T(s).toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase())
  .replace(/\b(Llc|Lp|Llp|Inc|Po|Ii|Iii|Iv|Pc|Pllc|Usa)\b/g, (w) => w.toUpperCase())
  .replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());

const looksLikeStreet = (s) => /\d/.test(s) || /\b(P\s*O\s*BOX|PO BOX|POST OFFICE BOX|RR\s*\d|HC\s*\d)\b/i.test(s);
const looksLikeCareOf = (s) => /^(C\s*\/\s*O\.?|ATTN:?|%)\b/i.test(s);
const stripCarePrefix = (s) => T(s.replace(/^(C\s*\/\s*O\.?|ATTN:?|%)\s*/i, ''));

export function ownerTypeFromName(raw) {
  const name = T(raw).toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ');
  if (/\b(LLC|L L C|INC|INCORPORATED|CORP|CORPORATION|COMPANY|LP|LLP|LTD|PARTNERSHIP|HOLDINGS?|PROPERTIES|FARMS?|PLANTATION)\b/.test(name)) return 'business';
  if (/\b(TRUST|TRUSTEES?|TTEE|REVOCABLE|IRREVOCABLE)\b/.test(name)) return 'trust';
  if (/\b(ESTATE|HEIRS|ET AL|ETAL|ET UX|DECEASED)\b/.test(name)) return 'estate';
  return 'individual';
}

function parseCityStateZip(s) {
  const t = T(s).toUpperCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').replace(/\b([A-Z]) ([A-Z])(?=(\s+\d|$))/, '$1$2');
  const m = t.match(/^(.*?)\s+([A-Z]{2})\s*(\d{5})?(?:-?\d{4})?$/);
  if (m && STATE_ABBR.has(m[2])) return { city: m[1].trim(), state: m[2], zip: m[3] || '' };
  const zipOnly = t.match(/^(.*?)\s+(\d{5})(?:-?\d{4})?$/);
  if (zipOnly) return { city: zipOnly[1].trim(), state: '', zip: zipOnly[2] };
  return { city: t, state: '', zip: '' };
}

function splitStreetCityStateZip(s) {
  const t = T(s);
  const comma = t.match(/^(.*?),\s*([^,]+),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  if (comma && STATE_ABBR.has(comma[3].toUpperCase())) {
    return { street: comma[1].trim(), city: comma[2].trim(), state: comma[3].toUpperCase(), zip: zip5(comma[4]) };
  }
  const combined = t.match(/^(.*\d.*)\s+([A-Za-z][A-Za-z .'-]+?)\s*,?\s+([A-Za-z]{2})\s+(\d{5}(?:-?\d{4})?)$/);
  if (combined && STATE_ABBR.has(combined[3].toUpperCase())) {
    return { street: combined[1].trim(), city: combined[2].trim(), state: combined[3].toUpperCase(), zip: zip5(combined[4]) };
  }
  const noZip = t.match(/^(.*?),\s*([^,]+),\s*([A-Za-z]{2})$/);
  if (noZip && STATE_ABBR.has(noZip[3].toUpperCase())) {
    return { street: noZip[1].trim(), city: noZip[2].trim(), state: noZip[3].toUpperCase(), zip: '' };
  }
  return null;
}

function takeCareOf(line) {
  const t = T(line);
  if (!t) return { careOf: '', rest: '' };
  if (!looksLikeCareOf(t) && !/^%\s*/.test(t)) return { careOf: '', rest: t };
  const rest = stripCarePrefix(t.replace(/^%\s*/, ''));
  const streetAt = rest.search(/\s+(?=\d|P\.?\s*O\.?\s*BOX|PO BOX|RR\s*\d|HC\s*\d)/i);
  const comma = rest.indexOf(',');
  if (comma > 0 && (streetAt < 0 || comma < streetAt)) {
    const head = rest.slice(0, comma).trim();
    const tail = rest.slice(comma + 1).trim();
    if (tail && !looksLikeStreet(head) && (looksLikeStreet(tail) || /,/.test(tail))) return { careOf: head, rest: tail };
  }
  if (streetAt > 0) return { careOf: rest.slice(0, streetAt).trim(), rest: rest.slice(streetAt).trim() };
  return { careOf: rest, rest: '' };
}

/** Parse a single-line mailing address, including C/O or % prefixes and APT/SUITE parts. */
export function parseMailLine(raw) {
  let s = T(String(raw ?? '').replace(/[\r\n]+/g, ', '));
  if (!s) return { mail: null, careOf: '' };

  let careOf = '';
  const first = takeCareOf(s);
  if (first.careOf) {
    careOf = first.careOf;
    s = first.rest;
  } else {
    const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && looksLikeCareOf(parts[0])) {
      careOf = stripCarePrefix(parts[0]);
      s = parts.slice(1).join(', ');
    } else if (parts.length >= 3 && !looksLikeStreet(parts[0]) && parts.slice(1).some(looksLikeStreet)) {
      careOf = stripCarePrefix(parts[0]);
      s = parts.slice(1).join(', ');
    }
  }

  if (!s) return { mail: null, careOf: careOf ? titleCase(careOf) : '' };

  let parsed = splitStreetCityStateZip(s);
  if (!parsed) {
    const bits = s.split(',').map((p) => p.trim()).filter(Boolean);
    if (bits.length >= 2) {
      const tail = parseCityStateZip(bits[bits.length - 1]);
      if (tail.state || tail.zip) {
        let city = tail.city;
        let streetParts = bits.slice(0, -1);
        if (!city && streetParts.length) {
          city = streetParts[streetParts.length - 1];
          streetParts = streetParts.slice(0, -1);
        }
        parsed = { street: streetParts.join(', '), city, state: tail.state, zip: tail.zip };
      }
    }
  }
  if (!parsed) parsed = { street: s, city: '', state: '', zip: '' };

  const mail = {
    street: titleCase(parsed.street),
    city: titleCase(parsed.city),
    state: parsed.state || '',
    zip: zip5(parsed.zip),
  };
  if (!mail.street && !mail.city) return { mail: null, careOf: careOf ? titleCase(careOf) : '' };
  return { mail, careOf: careOf ? titleCase(careOf) : '' };
}

export function overridesMap(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  if (payload.overrides && typeof payload.overrides === 'object' && !Array.isArray(payload.overrides)) return payload.overrides;
  return payload;
}

export function overrideForLead(lead, overrides) {
  const map = overridesMap(overrides);
  if (!lead || !map) return null;
  if (lead.id && map[lead.id]) return map[lead.id];
  for (const id of lead.legacyIds || []) if (id && map[id]) return map[id];
  return null;
}

const ownerKey = (s) => T(s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

export function applyMailOverride(lead, ov) {
  if (!lead || !ov || typeof ov !== 'object') return lead;
  const scrapedOwner = lead.scrapedOwner || lead.owner;
  const next = { ...lead, scrapedOwner };
  if (ov.owner) next.owner = T(ov.owner);
  if (ov.acres != null && ov.acres !== '' && Number.isFinite(Number(ov.acres))) next.acres = Number(ov.acres);
  if (ov.parcel && Array.isArray(next.parcels) && next.parcels.length === 1 && !next.parcels[0].id) {
    next.parcels = [{ ...next.parcels[0], id: String(ov.parcel) }];
  }
  if (ov.mail) {
    const parsed = parseMailLine(ov.mail);
    if (parsed.mail) {
      next.mail = { ...(lead.mail || {}), ...parsed.mail };
      delete next.mail.addrWarning;
      delete next.mail.stateFromZip;
      next.careOf = parsed.careOf || '';
    }
  }
  const ownerChanged = !!(next.owner && scrapedOwner && ownerKey(next.owner) !== ownerKey(scrapedOwner));
  if (ownerChanged) next.ownerType = ownerTypeFromName(next.owner);
  if (next.mail?.state && next.state && next.mail.state !== next.state) next.absentee = 'out of state';
  next.mailOverride = {
    owner: ov.owner || next.owner,
    mail: ov.mail || '',
    acres: ov.acres,
    parcel: ov.parcel || '',
    status: ov.status || (ownerChanged ? 'owner_changed' : 'match'),
    note: ov.note || '',
    src: ov.src || '',
    ownerChanged,
    scrapedOwner,
  };
  return next;
}

export function applyMailOverrides(leads, overrides) {
  const map = overridesMap(overrides);
  if (!Array.isArray(leads) || !map || !Object.keys(map).length) return leads || [];
  return leads.map((lead) => {
    const ov = overrideForLead(lead, map);
    return ov ? applyMailOverride(lead, ov) : lead;
  });
}

export function overrideMarkerHtml(lead, esc) {
  const ov = lead?.mailOverride;
  if (!ov) return '';
  const e = typeof esc === 'function' ? esc : (s) => String(s ?? '');
  const bits = ['Address verified on county tax record'];
  if (ov.ownerChanged) {
    const sold = ov.status === 'owner_renamed' ? 'owner name updated' : 'property sold';
    bits.push(`${sold}: now ${ov.owner || lead.owner}`);
    if (ov.scrapedOwner) bits.push(`county map still lists ${ov.scrapedOwner}`);
  } else if (ov.status === 'owner_renamed') {
    bits.push('owner name updated');
  }
  const src = ov.src ? ` · <a href="${e(ov.src)}" target="_blank" rel="noopener">tax record</a>` : '';
  const note = ov.note ? ` · ${e(ov.note)}` : '';
  return `<div class="addr-verified small">${e(bits.join(' · '))}${src}${note}</div>`;
}

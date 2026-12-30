// Last sale / transfer dates from public county parcel maps.
// Never invent a date: unreadable, empty, and sentinel values stay blank.

export const NOMINAL_MAX = 10; // $0–$10 deeds are usually family or corrective transfers
export const SALE_WINDOWS = [['any', 'Any time'], ['1', 'Last year'], ['2', 'Last 2 years'], ['3', 'Last 3 years']];

const SENTINEL_MS = new Set([
  -2209161600000, // 1899-12-30, WinGAP / OLE empty date
  -2209075200000, // 1899-12-31
]);

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

function validYmd(y, m, d, now = new Date()) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > now.getUTCFullYear() + 1) return false;
  if (y === 1900 && m === 1 && d === 1) return false; // common blank/placeholder deed date
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function fromUtcMs(ms, now = new Date()) {
  if (!Number.isFinite(ms) || SENTINEL_MS.has(ms) || ms === 0) return '';
  const dt = new Date(ms);
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getUTCFullYear(), m = dt.getUTCMonth() + 1, d = dt.getUTCDate();
  return validYmd(y, m, d, now) ? iso(y, m, d) : '';
}

function expandYear(y, now = new Date()) {
  if (y >= 100) return y;
  const pivot = (now.getUTCFullYear() % 100) + 1; // 2026 → 00–27 = 2000s
  return y <= pivot ? 2000 + y : 1900 + y;
}

/** Parse a county sale/deed date. Returns YYYY-MM-DD or ''. */
export function parseSaleDate(raw, now = new Date()) {
  if (raw == null || raw === '') return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return '';
    if (raw > 1e11 || raw < -1e11) return fromUtcMs(raw, now); // ArcGIS epoch ms
    const s = String(Math.trunc(raw));
    if (/^\d{8}$/.test(s)) return parseSaleDate(s, now);
    return '';
  }
  const s = String(raw).trim();
  if (!s || s === '0' || /^0+$/.test(s) || /^none$/i.test(s) || /^null$/i.test(s)) return '';
  if (/^-?\d{12,}$/.test(s)) return fromUtcMs(Number(s), now);

  let m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    const y = +m[1], mo = +m[2], d = +m[3];
    return validYmd(y, mo, d, now) ? iso(y, mo, d) : '';
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const y = +m[1], mo = +m[2], d = +m[3];
    return validYmd(y, mo, d, now) ? iso(y, mo, d) : '';
  }
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})(?:\s|$)/);
  if (m) {
    const mo = +m[1], d = +m[2], y = expandYear(+m[3], now);
    return validYmd(y, mo, d, now) ? iso(y, mo, d) : '';
  }
  return '';
}

/** Parse a sale price. Empty stays null; $0 is kept so nominal transfers can be filtered. */
export function parseSalePrice(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : null;
  const s = String(raw).trim();
  if (!s || /^none$/i.test(s) || /^null$/i.test(s)) return null;
  const n = Number(s.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

const firstRaw = (attrs, names = []) => {
  for (const n of names) {
    if (attrs[n] != null && String(attrs[n]).trim() !== '') return attrs[n];
  }
  return null;
};

const joinDeed = (attrs, sale = {}) => {
  if (sale.deed?.length) {
    const v = sale.deed.map((n) => String(attrs[n] ?? '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (v) return v;
  }
  const book = sale.book?.map((n) => String(attrs[n] ?? '').trim()).find(Boolean) || '';
  const page = sale.page?.map((n) => String(attrs[n] ?? '').trim()).find(Boolean) || '';
  if (book && page) return `${book}/${page}`;
  return book || page || '';
};

/** Read sale date, price and deed from one parcel record. Missing date → null (never guessed). */
export function saleFromAttrs(attrs, sale) {
  if (!sale || !attrs) return null;
  const date = parseSaleDate(firstRaw(attrs, sale.date));
  if (!date) return null;
  const price = sale.price ? parseSalePrice(firstRaw(attrs, sale.price)) : null;
  const deed = joinDeed(attrs, sale);
  return { date, ...(price != null ? { price } : {}), ...(deed ? { deed } : {}) };
}

export function newerSale(a, b) {
  if (!a?.date) return b?.date ? b : a || null;
  if (!b?.date) return a;
  if (b.date > a.date) return b;
  if (a.date > b.date) return a;
  if (a.price == null && b.price != null) return b;
  return a;
}

/** Most recent dated transfer among a lead's parcels. */
export function combineSales(parcels) {
  let best = null;
  for (const p of parcels || []) best = newerSale(best, p?.sale);
  return best;
}

export function isNominalPrice(price) {
  return price != null && Number.isFinite(+price) && +price <= NOMINAL_MAX;
}

export function yearsAgoIso(years, now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

export function soldWithinYears(sale, years, now = new Date()) {
  if (!years || years === 'any') return true;
  const n = +years;
  if (!n || !sale?.date) return false;
  return sale.date >= yearsAgoIso(n, now);
}

export function saleCountyHasDates(countyId, coverage, meta) {
  const fromMeta = (meta?.counties || []).find((c) => c.id === countyId);
  if (fromMeta && typeof fromMeta.saleDates === 'boolean') return fromMeta.saleDates;
  if (coverage?.counties?.[countyId]) return !!coverage.counties[countyId].dates;
  return false;
}

export function saleCountyHasPrices(countyId, coverage, meta) {
  const fromMeta = (meta?.counties || []).find((c) => c.id === countyId);
  if (fromMeta && typeof fromMeta.salePrices === 'boolean') return fromMeta.salePrices;
  if (coverage?.counties?.[countyId]) return !!coverage.counties[countyId].prices;
  return false;
}

export function leadsHaveSaleDates(leads) {
  return (leads || []).some((l) => l?.sale?.date);
}

export function money(n) {
  if (n == null || !Number.isFinite(+n)) return '';
  return `$${Math.round(+n).toLocaleString('en-US')}`;
}

export function saleLabel(sale) {
  if (!sale?.date) return '';
  const when = new Date(`${sale.date}T12:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const price = sale.price != null ? ` · ${money(sale.price)}` : '';
  return `sold ${when}${price}`;
}

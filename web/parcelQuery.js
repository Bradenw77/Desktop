// Helpers for looking up every polygon that belongs to one tax parcel.
// County layers often pad parcel numbers with extra spaces, and some store one
// parcel as several features that share a parcel number.

export const normPid = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');

export const sqlEsc = (s) => String(s ?? '').replace(/'/g, "''");

export function parcelOids(p) {
  const ids = [];
  const add = (v) => {
    if (v == null || v === '') return;
    if (!ids.some((x) => String(x) === String(v))) ids.push(v);
  };
  if (Array.isArray(p?.oids)) p.oids.forEach(add);
  add(p?.oid);
  return ids;
}

// LIKE pattern from whitespace-separated tokens so "00070  001" still matches "00070 001".
export function parcelLikePattern(pid) {
  const tokens = normPid(pid).split(' ').filter(Boolean).map((t) => t.replace(/[%_]/g, ''));
  if (!tokens.length) return '';
  return `%${tokens.map(sqlEsc).join('%')}%`;
}

export function parcelWhere(fields, pid) {
  const pattern = parcelLikePattern(pid);
  const names = (fields || []).filter(Boolean);
  if (!pattern || !names.length) return '';
  return names.map((f) => `${f} LIKE '${pattern}'`).join(' OR ');
}

export function featurePid(attrs, fields) {
  for (const n of fields || []) {
    const v = normPid(attrs?.[n]);
    if (v && v !== 'None' && v !== '0') return v;
  }
  return '';
}

export function featureMatchesPid(attrs, fields, pid) {
  const want = normPid(pid);
  if (!want) return false;
  if (featurePid(attrs, fields) === want) return true;
  // Bibb stores parcel_no on some rows and MAP_ROUTE on others; accept a match on any id field.
  return (fields || []).some((n) => normPid(attrs?.[n]) === want);
}

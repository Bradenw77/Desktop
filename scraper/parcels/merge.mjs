// Merge county features that share a tax-parcel number. Several GA/SC layers store
// one parcel as multiple polygons (roads, rivers, lot lines). Most of those layers
// repeat the parcel's full acreage on every piece; Dougherty stores per-piece GIS acres.

export const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

export function similarAcres(a, b) {
  if (!(a > 0) || !(b > 0)) return false;
  return Math.abs(a - b) <= Math.max(1, 0.1 * Math.max(a, b));
}

// pieceAcres: acreage read from each shape. splitAcres: county stores partial acres per shape.
export function combineParcelAcres(pieceAcres, { splitAcres = false } = {}) {
  const vals = (pieceAcres || []).map(round1);
  if (splitAcres) return round1(vals.reduce((s, a) => s + (a > 0 ? a : 0), 0));
  const pos = vals.filter((a) => a > 0);
  if (!pos.length) return 0;
  const max = Math.max(...pos);
  // Repeated tax/deed acreage (Effingham, Macon, Lowndes, Irwin, Sumter, …): keep one copy.
  if (pos.every((a) => similarAcres(a, max))) return max;
  // Mixed or genuine split values on a non-split county: add the distinct pieces.
  return round1(pos.reduce((s, a) => s + a, 0));
}

export function mergeParcelPiece(prev, { oid, acres, lat, lon, link, landClass, sale }) {
  if (!prev.oids) prev.oids = prev.oid != null ? [prev.oid] : [];
  if (oid != null && !prev.oids.some((x) => String(x) === String(oid))) prev.oids.push(oid);
  if (!prev.pieceAcres) prev.pieceAcres = [prev.acres];
  prev.pieceAcres.push(acres);
  prev.acres = combineParcelAcres(prev.pieceAcres, { splitAcres: prev.splitAcres });
  if (prev.lat == null && lat != null) { prev.lat = lat; prev.lon = lon; }
  if (!prev.link && link) prev.link = link;
  if (!prev.landClass && landClass) prev.landClass = landClass;
  if (sale?.date && (!prev.sale?.date || sale.date > prev.sale.date || (sale.date === prev.sale.date && prev.sale.price == null && sale.price != null))) prev.sale = sale;
  return prev;
}

export function mergeRings(geoms) {
  const rings = [];
  for (const g of geoms || []) if (g?.rings?.length) rings.push(...g.rings);
  return rings.length ? { rings } : null;
}

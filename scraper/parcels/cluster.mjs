// Group one owner's parcels into pieces you could hunt as one: parcels that touch or nearly touch.
// Parcels are treated as circles of their own area; two link when the gap between those circles is
// under GAP_MI (a road, a creek or a neighbor's sliver). Single-link, so a chain of tracts is one piece.
const GAP_MI = 0.25;
const radiusMi = (acres) => Math.sqrt(acres / 640 / Math.PI);
const miles = (a, b) => {
  const r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(x));
};

/** parcels: [{acres, lat, lon}] -> array of arrays (largest piece first). Parcels with no location join the largest piece. */
export function clusterParcels(parcels, gapMi = GAP_MI) {
  const located = parcels.filter((p) => p.lat != null && p.lon != null);
  const unknown = parcels.filter((p) => p.lat == null || p.lon == null);
  const parent = located.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < located.length; i++) {
    for (let j = i + 1; j < located.length; j++) {
      const a = located[i], b = located[j];
      if (miles(a, b) <= radiusMi(a.acres) + radiusMi(b.acres) + gapMi) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  located.forEach((p, i) => { const k = find(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); });
  const out = [...groups.values()].sort((x, y) => sum(y) - sum(x));
  if (unknown.length) { if (out.length) out[0].push(...unknown); else out.push(unknown); }
  return out;
}
const sum = (ps) => ps.reduce((s, p) => s + p.acres, 0);

// Browser helpers for ThinkGIS parcel maps (Allendale County SC).
const WINDOW_ZOOM = 19;

function windowPointToLonLat(wx, wy) {
  const x = wx / (2 ** WINDOW_ZOOM);
  const y = wy / (2 ** WINDOW_ZOOM);
  const lon = (x - 128) / (256 / 360);
  const latRadians = (y - 128) / (-(256 / (2 * Math.PI)));
  const lat = (2 * Math.atan(Math.exp(latRadians)) - Math.PI / 2) / (Math.PI / 180);
  return [lat, lon];
}

function parsePoly(geomStr) {
  const parts = String(geomStr || '').split(',');
  if (parts.length < 6) return null;
  const pointCount = Math.floor((parts.length - 2) / 2);
  const xs = [Number(parts[2])];
  const ys = [Number(parts[3])];
  if (!Number.isFinite(xs[0]) || !Number.isFinite(ys[0])) return null;
  for (let i = 1; i < pointCount; i++) {
    xs.push(xs[i - 1] + Number(parts[2 + i * 2]));
    ys.push(ys[i - 1] + Number(parts[3 + i * 2]));
  }
  return xs.map((x, i) => windowPointToLonLat(x, ys[i]));
}

export function parseThinkGisFeature(xml) {
  const rings = [...String(xml).matchAll(/<poly>(.*?)<\/poly>/g)].map((m) => parsePoly(m[1])).filter((r) => r && r.length >= 3);
  const pid = (String(xml).match(/class=ftrfld>taxMapNumber<\/td><td class=ftrval>(.*?)<\/td>/) || [])[1] || '';
  return { rings, pid: pid.replace(/<[^>]+>/g, '').trim() };
}

export async function thinkgisParcelRings(layer, pid) {
  const base = String(layer.url || '').replace(/\/$/, '');
  const q = encodeURIComponent(String(pid || '').trim());
  if (!base || !q || !layer.dsid) return [];
  const search = await fetch(`${base}/tgis/search.ashx?S=${q}&M=${layer.mapId || ''}&U=${Date.now()}`).then((r) => r.text());
  const hit = search.split(/\r?\n/).map((ln) => ln.split('\x1f')).find((p) => p.length >= 3 && String(p[1]) === String(layer.dsid));
  if (!hit) return [];
  const xml = await fetch(`${base}/tgis/getftr.aspx?D=${layer.dsid}&F=${hit[2]}&Z=0`).then((r) => r.text());
  return parseThinkGisFeature(xml).rings;
}

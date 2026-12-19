// American Forest Management Hunters Portal: public JSON, 10 properties per page.
import { USER_AGENT } from '../lib/browser.mjs';
import { stateAbbr } from '../lib/normalize.mjs';

const PORTAL = 'https://afmhuntportal.com/HuntersPortal';

export function mapProperty(x) {
  const st = stateAbbr(x.State);
  const valid = (d) => d && !d.startsWith('1/1/0001');
  return {
    source: 'american-forest-management',
    key: x.ID,
    kind: 'lease',
    tract: true,
    title: `AFM property ${x.ID} – ${x.County} Co., ${st || x.State}${x.NumberOfTracts > 1 ? ` (${x.NumberOfTracts} tracts)` : ''}`,
    url: PORTAL,
    state: st,
    county: x.County,
    acres: Number(x.Acres) || null,
    total: Number(String(x.Price || '').replace(/[$,]/g, '')) || null,
    term: valid(x.BeginDate) && valid(x.EndDate) ? `${x.BeginDate} to ${x.EndDate}` : null,
    status: x.Available === false ? 'unavailable' : 'available',
    text: `${x.LeaseType || 'Hunt lease'}. ${x.Description || ''} Find property ID ${x.ID} in the portal's list view.`,
  };
}

export async function scrape({ wanted }) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const r = await fetch(`${PORTAL}/Properties/GetData?Page=${page}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (!r.ok) throw new Error(`GetData page ${page} → HTTP ${r.status}`);
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) break;
    out.push(...rows.map(mapProperty));
  }
  return out.filter((l) => wanted.includes(l.state) && l.status === 'available');
}

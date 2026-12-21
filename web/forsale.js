// For sale tab: small tracts (about 20-100 acres) listed by land brokerages, checked daily by
// scraper/forsale/run.mjs into data/forsale.json. Public listing info only; nothing here is private.
import { report } from './seen.js';
import { isLiked, isHidden, likeButton, nopeButton, register as registerLikes } from './likes.js';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const UI_KEY = 'leaseScout.saleUi.v1';
const SEEN_KEY = 'leaseScout.saleSeen.v1';
const ui = Object.assign({ acres: '30-60', near: 'Denmark, SC', radius: 50, sort: 'near', pines: 100 }, JSON.parse(localStorage.getItem(UI_KEY) || '{}'));
const save = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));
let data = null, places = [], nearPt = null, countyNames = {}, medianPpa = 0;
const STALE_DAYS = 548; // about 18 months on the market
const UNUSUAL_X = 2.5; // $/acre this many times the median of everything listed

// Warnings about a listing: long on the market, price far above the rest, or a title naming another county.
function flags(l) {
  const out = [];
  if (l.listed && Date.now() - Date.parse(l.listed) > STALE_DAYS * 864e5) out.push(['warn', `listed ${new Date(l.listed).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}: stale?`, 'On the market more than 18 months: it may be overpriced, already sold, or the broker never took it down.']);
  if (l.perAcre && medianPpa && l.perAcre > UNUSUAL_X * medianPpa) out.push(['warn', 'unusual price', `${money(l.perAcre)}/ac is more than ${UNUSUAL_X}× the ${money(medianPpa)}/ac median here: likely a house, frontage or development land.`]);
  const other = titleCounty(l);
  if (other) out.push(['warn', 'check county', `The title names ${other} County, but the listing says ${l.county} County.`]);
  return out;
}
function titleCounty(l) {
  if (!l.title || !l.county) return '';
  const names = [...(countyNames.SC || []), ...(countyNames.GA || [])];
  const t = l.title;
  for (const n of names) {
    if (n.toLowerCase() === l.county.toLowerCase()) continue;
    const e = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${e}\\s+(County|Co\\b)|\\bin\\s+${e}\\b`).test(t)) return n;
  }
  return '';
}

const COVER = [
  ['hardwoods', '#2e7d32'], ['mixed woods', '#558b2f'], ['pines', '#1b5e20'], ['wooded swamp', '#00695c'],
  ['shrub/cutover', '#9e9d24'], ['marsh', '#4db6ac'], ['grass', '#c0ca33'], ['pasture/hay', '#d4b84a'],
  ['crops', '#e6a23c'], ['water', '#1e88e5'], ['developed', '#9e9e9e'], ['barren', '#bcaaa4'],
];
const LABEL = { pines: 'planted pine', grass: 'grass/clear-cut', 'shrub/cutover': 'young growth/cutover', 'pasture/hay': 'pasture', crops: 'ag fields' };
const money = (n) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : 'Price n/a');
const miles = (a, b) => {
  const R = 3958.8, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

// Counties around Olar and Denmark, for the "search the big sites" links.
const LOOK = [['Bamberg', 'SC'], ['Barnwell', 'SC'], ['Orangeburg', 'SC'], ['Allendale', 'SC'], ['Hampton', 'SC'], ['Colleton', 'SC'], ['Aiken', 'SC']];
const slug = (s) => s.toLowerCase().replace(/\s+/g, '-');
const STATE_NAME = { SC: 'south-carolina', GA: 'georgia' };

function coverBar(c) {
  if (!c) return '';
  const parts = COVER.filter(([k]) => c[k]).map(([k, col]) => [k, col, c[k]]);
  return `<div class="cover">${parts.map(([k, col, p]) => `<span title="${esc(LABEL[k] || k)} ${p}%" style="width:${p}%;background:${col}"></span>`).join('')}</div>
    <div class="cover-key">${parts.filter((p) => p[2] >= 5).map(([k, col, p]) => `<span><b style="background:${col}"></b>${esc(LABEL[k] || k)} ${p}%</span>`).join('')}</div>`;
}

function resolveNear() {
  const q = ui.near.trim().toLowerCase().replace(/\./g, '');
  nearPt = null;
  if (q) {
    const [name, st] = q.split(/\s*,\s*/);
    const hit = places.find(([n, s]) => n.toLowerCase().replace(/\./g, '') === name && (!st || s.toLowerCase() === st))
      || places.find(([n]) => n.toLowerCase().replace(/\./g, '').startsWith(name));
    if (hit) nearPt = [hit[2], hit[3], `${hit[0]}, ${hit[1]}`];
  }
  for (const l of data?.listings || []) l._d = nearPt && l.lat != null ? miles([nearPt[0], nearPt[1]], [l.lat, l.lon]) : null;
  const msg = $('#saleNearMsg');
  msg.hidden = !q || !!nearPt;
  msg.textContent = q && !nearPt ? `Couldn't find "${ui.near}". Pick a town from the list.` : '';
}

function card(l, seen) {
  const isNew = !seen.has(l.id);
  const where = `${esc(l.county || '')}${l.county ? ' Co., ' : ''}${esc(l.state)}${l._d != null ? ` · ${Math.round(l._d)} mi from ${esc(nearPt[2].split(',')[0])}` : l.town ? ` · near ${esc(l.town.name)}` : ''}`;
  const sat = l.lat != null ? `https://www.google.com/maps/@${l.lat},${l.lon},1000m/data=!3m1!1e3` : null;
  return `<article class="card sale${isNew ? ' strong' : ''}">
    ${l.photo ? `<img class="sale-photo" src="${esc(l.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
    <h3><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title || `${l.acres} acres`)}</a></h3>
    <div class="meta">${where}${isNew ? ' · <span class="status-pill s-interested">New</span>' : ''}${l.status === 'pending' ? ' · <span class="status-pill s-leased">Under contract</span>' : ''}</div>
    <div class="price"><span class="pp">${l.acres} ac</span><span>${money(l.price)}</span>${l.perAcre ? `<span class="muted">${money(l.perAcre)}/ac</span>` : ''}</div>
    ${(() => { const f = flags(l); return f.length ? `<div class="tags">${f.map(([c, t, why]) => `<span class="tag ${c}" title="${esc(why)}">${esc(t)}</span>`).join('')}</div>` : ''; })()}
    ${coverBar(l.cover)}
    <div class="btns">
      <a class="primary" href="${esc(l.url)}" target="_blank" rel="noopener">View listing</a>
      ${sat ? `<a href="${esc(sat)}" target="_blank" rel="noopener">Satellite</a>` : ''}
      ${likeButton(l.id, 'sale')}
      ${isLiked(l.id) ? '' : nopeButton(l.id, 'sale', l.title || `${l.acres} acres`)}
    </div>
    <div class="small muted">${esc(l.source)} · first seen ${esc(l.firstSeen)}</div>
  </article>`;
}

function render() {
  if (!data) return;
  const [lo, hi] = ui.acres.split('-').map(Number);
  let list = data.listings.filter((l) => l.acres >= lo && l.acres <= hi && !isLiked(l.id) && !isHidden(l.id));
  if (nearPt && ui.radius) list = list.filter((l) => l._d != null && l._d <= ui.radius);
  if (ui.pines < 100) list = list.filter((l) => !l.cover || (l.cover.pines || 0) <= ui.pines);
  const by = {
    near: (a, b) => (a._d ?? 9e9) - (b._d ?? 9e9),
    newest: (a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || '') || (a._d ?? 9e9) - (b._d ?? 9e9),
    ppa: (a, b) => (a.perAcre || 9e9) - (b.perAcre || 9e9),
    'acres-desc': (a, b) => b.acres - a.acres,
    'acres-asc': (a, b) => a.acres - b.acres,
  }[ui.sort] || ((a, b) => (a._d ?? 9e9) - (b._d ?? 9e9));
  // Under-contract listings go last whatever the sort; so do missing prices when sorting by $/acre.
  list.sort((a, b) => (a.status === 'pending') - (b.status === 'pending') || by(a, b));
  const seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));
  $('#saleCount').textContent = `${list.length} for sale${nearPt && ui.radius ? ` within ${ui.radius} mi of ${nearPt[2]}` : ''} · checked ${new Date(data.generated).toLocaleDateString()}`;
  $('#saleList').innerHTML = list.length ? list.map((l) => card(l, seen)).join('')
    : `<div class="empty">Nothing from the brokers I check matches right now${nearPt && ui.radius ? `. Try a wider distance than ${ui.radius} mi,` : ','} or use the links below.</div>`;
  // Mark what's shown as seen next time (the "New" tag lasts until you've looked once).
  clearTimeout(render.t);
  render.t = setTimeout(() => localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...seen, ...list.map((l) => l.id)])].slice(-3000))), 4000);
  renderLook(lo, hi);
}

function renderLook(lo, hi) {
  const rows = LOOK.map(([c, st]) => `<li><b>${esc(c)}</b>:
    <a href="https://www.zillow.com/${slug(c)}-county-${st.toLowerCase()}/land/" target="_blank" rel="noopener">Zillow</a> ·
    <a href="https://www.realtor.com/realestateandhomes-search/${c.replace(/\s+/g, '-')}-County_${st}/type-land" target="_blank" rel="noopener">Realtor.com</a> ·
    <a href="https://www.landwatch.com/${STATE_NAME[st]}-land-for-sale/${slug(c)}-county" target="_blank" rel="noopener">LandWatch</a> ·
    <a href="https://www.landsearch.com/properties/${slug(c)}-county-${st.toLowerCase()}" target="_blank" rel="noopener">LandSearch</a></li>`).join('');
  $('#saleLook').innerHTML = `<p class="small">These big sites don't allow automated checking, so they aren't in the list above. Open a county, set acres to ${lo}–${hi}, and save the search: they'll email you new listings.</p><ul class="about-list">${rows}</ul>
    <p class="small muted">Checked daily here: ${(data.sources || []).map((s) => `${esc(s.name)} ${s.ok ? `(${s.count})` : '(failed today)'}`).join(' · ')}.</p>`;
}

async function load() {
  const [d, p, c] = await Promise.all([
    fetch('data/forsale.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)),
    fetch('data/places.json').then((r) => (r.ok ? r.json() : { places: [] })).catch(() => ({ places: [] })),
    fetch('data/counties.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
  ]);
  countyNames = { SC: c.counties?.SC || [], GA: c.counties?.GA || [] };
  if (!d) { $('#saleList').innerHTML = '<div class="empty">No for-sale data yet.</div>'; return; }
  data = d; places = p.places || [];
  const ppa = (d.listings || []).map((l) => l.perAcre).filter(Boolean).sort((a, b) => a - b);
  medianPpa = ppa.length ? ppa[Math.floor(ppa.length / 2)] : 0; window.dispatchEvent(new Event('likes:data'));
  report('sale', (d.listings || []).map((l) => l.id));
  $('#salePlaceList').innerHTML = places.map(([n, st]) => `<option value="${esc(n)}, ${st}">`).join('');
  resolveNear();
  render();
}

$('#saleAcres').value = ui.acres; $('#saleNear').value = ui.near; $('#saleRadius').value = String(ui.radius);
if (ui.sort === 'acres') ui.sort = 'acres-desc';
$('#saleSort').value = ui.sort;
registerLikes('sale', (id) => { const l = data?.listings.find((x) => x.id === id); return l ? { title: l.title || `${l.acres} acres`, url: l.url, sub: `${l.acres} ac · ${money(l.price)}${l.county ? ` · ${l.county} Co., ${l.state}` : ''}` } : { title: id }; },
  (id) => { const l = data?.listings.find((x) => x.id === id); return l ? card(l, new Set([l.id])) : null; });
window.addEventListener('likes:change', () => { if (data) render(); }); $('#salePines').value = String(ui.pines);
$('#saleAcres').onchange = (e) => { ui.acres = e.target.value; save(); render(); };
$('#saleRadius').onchange = (e) => { ui.radius = +e.target.value; save(); render(); };
$('#saleSort').onchange = (e) => { ui.sort = e.target.value; save(); render(); };
$('#salePines').onchange = (e) => { ui.pines = +e.target.value; save(); render(); };
$('#saleNear').onchange = (e) => { ui.near = e.target.value; save(); resolveNear(); render(); };
load().catch((e) => { $('#saleList').innerHTML = `<div class="empty">Couldn't load listings (${esc(e.message)}).</div>`; });

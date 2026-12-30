// Landowners tab: decrypts data/leads.enc.json in the browser, ranks private landowners,
// drafts letters and tracks outreach. Everything you enter stays in this phone's localStorage.
import { openBoundary, parcelMapHtml } from './boundary.js';
import { report, isNew } from './seen.js';
import { registerMail } from './mailout.js';
import { isLiked, isHidden, likeButton, nopeButton, likedOf, register as registerLikes, migrateLeadIds } from './likes.js';
import { remapKeyedRecords } from './leadIds.js';
import { applyMailOverrides, overrideMarkerHtml } from './mailOverrides.js';
import { SALE_WINDOWS, soldWithinYears, isNominalPrice, saleCountyHasDates, saleCountyHasPrices, leadsHaveSaleDates, saleLabel } from './sales.js';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PASS_KEY = 'leaseScout.landPass';
const TRACK_KEY = 'leaseScout.land.v1';
const UI_KEY = 'leaseScout.landUi.v1';
const PAGE = 30;

const STATUSES = [
  ['new', 'Not contacted'], ['queued', 'Letter queued'], ['mailed', 'Letter mailed'], ['talking', 'Talking'],
  ['interested', 'Interested'], ['deal', 'Deal / lease signed'], ['leased', 'Already leased'], ['own', 'They hunt it'], ['no', 'Not interested'],
];
const statusLabel = Object.fromEntries(STATUSES);
const COVER = [
  ['hardwoods', '#2e7d32'], ['mixed woods', '#558b2f'], ['pines', '#1b5e20'], ['wooded swamp', '#00695c'],
  ['shrub/cutover', '#9e9d24'], ['marsh', '#4db6ac'], ['grass', '#c0ca33'], ['pasture/hay', '#d4b84a'],
  ['crops', '#e6a23c'], ['water', '#1e88e5'], ['developed', '#9e9e9e'], ['barren', '#bcaaa4'],
];
const COVER_LABEL = { pines: 'planted pine', grass: 'grass/clear-cut', 'shrub/cutover': 'young growth/cutover', 'pasture/hay': 'pasture', crops: 'ag fields' };
const TYPES = [['all', 'All owners'], ['farm', 'Farms'], ['business', 'Business/LLC'], ['trust', 'Trust'], ['individual', 'Individual'], ['estate', 'Estate/heirs']];

let leads = null;

let noMailCounties = new Set();
let places = [];
let nearPt = null; // [lat, lon, name] of the town typed in 'Near a town'
let meta = null;
let saleCoverage = null;
let shown = PAGE;
const ui = Object.assign({ bldg: 'any', state: 'ALL', county: 'ALL', size: '100-400', sort: 'score', type: 'all', absentee: false, woods: false, creek: false, mail: true, road: false, near: '', radius: 15, pines: 50, ag: 50, want: [], status: 'open', sold: 'any', skipNominal: false }, JSON.parse(localStorage.getItem(UI_KEY) || '{}'));
if (!ui.sold) ui.sold = 'any';
// Filters you set yourself: acres min/max, and a min/max for each kind of land cover in % or acres.
// Older saved choices (fixed menus and chips) carry over into the new boxes.
if (!ui.cov) {
  const cov = {};
  const set = (k, lim, v) => { cov[k] = { ...(cov[k] || {}), [lim]: v }; };
  if (ui.pines < 100) set('pines', 'max', ui.pines);
  if (ui.ag < 100) set('fields', 'max', ui.ag);
  for (const w of ui.want || []) set(w, 'min', { hard: 20, fields: 5, cut: 10 }[w]);
  if (ui.woods) set('woods', 'min', 50);
  ui.cov = cov; ui.unit = 'pct';
  if (ui.absentee) ui.ownerMi = 60;
  const [lo, hi] = String(ui.size || '100-400').split('-').map(Number);
  ui.acMin = lo || ''; ui.acMax = hi || '';
  for (const k of ['pines', 'ag', 'want', 'woods', 'absentee', 'size']) delete ui[k];
}
let track = (() => { try { return JSON.parse(localStorage.getItem(TRACK_KEY)) || { items: {}, me: {} }; } catch { return { items: {}, me: {} }; } })();
const saveUi = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));
const saveTrack = () => { localStorage.setItem(TRACK_KEY, JSON.stringify(track)); badge(); window.dispatchEvent(new Event('store:change')); };
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800); };
const st = (id) => track.items[id]?.status || 'new';
// "Check back on" dates: a lease that ends, or an owner who said "ask me next year".
const today = () => new Date().toISOString().slice(0, 10);
const isDue = (id) => { const d = track.items[id]?.checkBack; return !!d && d <= today(); };
const fmtDay = (d) => new Date(`${d}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// ---------- decrypt ----------
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function decrypt(box, pass) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(box.salt), iterations: box.iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(box.iv) }, key, b64(box.data));
  const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

// Phones auto-capitalize, add spaces or turn "-" into a dash; passphrases are lowercase words joined by "-".
export const normPass = (p) => String(p || '').trim().toLowerCase().replace(/[\s\u2010-\u2015_]+/g, '-');

async function unlock(pass, remember) {
  pass = normPass(pass);
  $('#unlockMsg').textContent = 'Opening…';
  try {
    const [box, m, ovBox] = await Promise.all([
      fetch(`data/leads.enc.json?v=${Date.now()}`, { cache: 'reload' }).then((r) => { if (!r.ok) throw new Error('no landowner data published yet'); return r.json(); }),
      fetch(`data/leads-meta.json?v=${Date.now() >> 16}`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`data/mail-overrides.enc.json?v=${Date.now()}`, { cache: 'reload' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    let payload;
    try { payload = await decrypt(box, pass); } catch { throw new Error('Wrong passphrase'); }
    leads = payload.leads; meta = m;
    migrateLeadIds(leads);
    if (ovBox) {
      try { leads = applyMailOverrides(leads, await decrypt(ovBox, pass)); }
      catch { console.warn('Could not read mail overrides'); }
    }
    const remapped = remapKeyedRecords(track.items, leads, 'updatedAt');
    if (remapped !== track.items) { track.items = remapped; saveTrack(); }
    // Your name and your dad's come inside the encrypted file, so they're filled in on any phone.
    if (payload.me) {
      track.me = track.me || {};
      let changed = false;
      for (const [k, v] of Object.entries(payload.me)) if (v && !track.me[k]) { track.me[k] = v; changed = true; }
      if (changed) saveTrack();
    }
    report('land', leads.map((l) => l.id));
    window.dispatchEvent(new Event('mailout:ready'));
    // Counties whose public data has no mailing addresses at all (e.g. Bamberg): don't hide them for it.
    noMailCounties = new Set([...new Set(leads.map((l) => l.countyId))].filter((c) => !leads.some((l) => l.countyId === c && l.mail)));
    saleCoverage = await fetch('data/sale-coverage.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    places = await fetch('data/places.json').then((r) => (r.ok ? r.json() : { places: [] })).then((j) => j.places).catch(() => []);
    $('#placeList').innerHTML = places.map(([n, st]) => `<option value="${esc(n)}, ${st}">`).join('');
    resolveNear();
    if (remember) localStorage.setItem(PASS_KEY, pass); else localStorage.removeItem(PASS_KEY);
    $('#landLocked').hidden = true; $('#landOpen').hidden = false;
    $('#unlockMsg').textContent = '';
    render(); badge();
  } catch (e) {
    $('#unlockMsg').textContent = e.message;
    if (e.message === 'Wrong passphrase') localStorage.removeItem(PASS_KEY);
  }
}

// ---------- filtering ----------
const miles = (a, b) => {
  const r = Math.PI / 180;
  const x = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(x));
};
function resolveNear() {
  const q = ui.near.trim().toLowerCase().replace(/\./g, '');
  nearPt = null;
  if (q) {
    const [name, st] = q.split(/\s*,\s*/);
    const hit = places.find(([n, s]) => n.toLowerCase().replace(/\./g, '') === name && (!st || s.toLowerCase() === st))
      || places.find(([n]) => n.toLowerCase().replace(/\./g, '').startsWith(name));
    if (hit) nearPt = [hit[2], hit[3], `${hit[0]}, ${hit[1]}`];
  }
  const msg = $('#landNearMsg');
  msg.hidden = !q;
  msg.textContent = !q ? '' : nearPt ? `Showing land within ${ui.radius} mi of ${nearPt[2]} (straight line).` : `Couldn't find "${ui.near}". Pick a town from the list.`;
  for (const l of leads || []) l._d = nearPt && l.center ? miles([nearPt[0], nearPt[1]], [l.center.lat, l.center.lon]) : null;
}

// Same groups as scraper/parcels/habitat.mjs: NLCD shows fresh clear-cuts as grass or shrub.
const mix = (c) => {
  if (!c) return null;
  const g = (k) => c[k] || 0;
  return { pines: g('pines'), hard: g('hardwoods') + g('mixed woods') + g('wooded swamp'), fields: g('crops') + g('pasture/hay'), cut: g('shrub/cutover') + g('grass') };
};
// The land-cover rows in the filter: [key, label]. Values come from NLCD (USGS land cover, 30 m).
const COVS = [['woods', 'All woods'], ['hard', 'Hardwoods & bottoms'], ['pines', 'Pines'], ['fields', 'Ag fields & pasture'], ['cut', 'Clear-cut & young growth'], ['water', 'Water & marsh']];
const covPct = (l, k) => {
  const c = l.cover; if (!c) return null;
  const m = mix(c);
  if (k === 'woods') return l.woods ?? (m.pines + m.hard);
  if (k === 'water') return (c.water || 0) + (c.marsh || 0);
  return m[k];
};
const covVal = (l, k) => { const p = covPct(l, k); return p == null ? null : ui.unit === 'ac' ? (p * l.acres) / 100 : p; };
const numOr = (v) => (v === '' || v == null || Number.isNaN(+v) ? null : +v);
const habitatFit = (l) => {
  const m = mix(l.cover);
  if (!m) return -1;
  return Math.min(m.hard, 50) + (m.fields >= 5 && m.fields <= 35 ? 20 : m.fields > 35 && m.fields <= 50 ? 12 : m.fields > 50 ? -(m.fields - 50) : m.fields * 2) + Math.min(m.cut, 25) - Math.max(0, m.pines - 40) * 1.5 - (l.cover.developed || 0);
};

// A farmer: "Farm(s)/Ranch/Dairy" in the owner name, or a tract that is at least 30% crop or pasture fields.
const isFarm = (l) => (l.tags || []).includes('farm') || (l.cover ? (l.cover.crops || 0) + (l.cover['pasture/hay'] || 0) >= 30 : false);
// Buildings on the land (FEMA USA Structures footprints, over 450 sq ft each).
// "Looks unused": no house and under 3,000 sq ft of buildings in all (a shed or small barn is fine).
function bldgOk(l) {
  const b = l.buildings;
  if (!b) return false; // not checked yet
  if (ui.bldg === 'unused') return b.homes === 0 && b.sqft < 3000;
  if (ui.bldg === 'nohouse') return b.homes === 0;
  if (ui.bldg === 'farmhouse') return b.homes >= 1 && isFarm(l);
  return true;
}
function bldgTag(b) {
  if (!b) return '';
  if (!b.n) return '<span class="tag good">no buildings</span>';
  const parts = [b.homes ? `${b.homes} house${b.homes > 1 ? 's' : ''}` : '', b.farm ? `${b.farm} farm bldg${b.farm > 1 ? 's' : ''}` : '', b.other ? `${b.other} other bldg${b.other > 1 ? 's' : ''}` : ''].filter(Boolean);
  return `<span class="tag${b.homes ? ' warn' : ''}" title="${b.sqft.toLocaleString('en-US')} sq ft of buildings">🏠 ${parts.join(', ')}</span>`;
}
function filtered() {
  const lo = numOr(ui.acMin) ?? 0, hi = numOr(ui.acMax) ?? Infinity;
  const covF = COVS.map(([k]) => [k, numOr(ui.cov[k]?.min), numOr(ui.cov[k]?.max)]).filter(([, a, b]) => a != null || b != null);
  const ownerMi = numOr(ui.ownerMi);
  // Until building counts are in the data, the Buildings choice is ignored (it would hide everything).
  const hasBldg = leads.some((x) => x.buildings);
  // Saved places come off the list; they live on the Saved tab (and under the ♥ Saved chip).
  return leads.filter((l) => {
    if (isLiked(l.id) || isHidden(l.id)) return false;
    if (ui.state !== 'ALL' && l.state !== ui.state) return false;
    if (ui.county !== 'ALL' && l.countyId !== ui.county) return false;
    if (l.acres < lo || l.acres > hi) return false;
    if (ui.type === 'farm') { if (!isFarm(l)) return false; } else if (ui.type !== 'all' && l.ownerType !== ui.type) return false;
    if (ownerMi && !((l.distanceMi ?? 0) >= ownerMi)) return false;
    if (ui.creek && !l.streams) return false;
    if (ui.mail && !l.mail && !noMailCounties.has(l.countyId)) return false;
    if (ui.road && l.access?.type !== 'road') return false;
    if (ui.sold && ui.sold !== 'any' && !soldWithinYears(l.sale, ui.sold)) return false;
    if (ui.skipNominal && isNominalPrice(l.sale?.price)) return false;
    if (ui.bldg !== 'any' && hasBldg && !bldgOk(l)) return false;
    const m = mix(l.cover);
    for (const [k, a, b] of covF) {
      const v = covVal(l, k);
      if (v == null || (a != null && v < a) || (b != null && v > b)) return false;
    }
    if (nearPt && !(l._d != null && l._d <= ui.radius)) return false;
    const s = st(l.id);
    if (ui.status === 'due') return isDue(l.id);
    if (ui.status === 'open' && ['no', 'leased', 'own'].includes(s) && !isDue(l.id)) return false;
    if (ui.status !== 'open' && ui.status !== 'all' && s !== ui.status) return false;
    return true;
  });
}

function sorted(xs) {
  const by = {
    score: (a, b) => b.score - a.score || b.acres - a.acres,
    'acres-desc': (a, b) => b.acres - a.acres,
    'acres-asc': (a, b) => a.acres - b.acres,
    woods: (a, b) => (b.woods ?? -1) - (a.woods ?? -1) || b.score - a.score,
    habitat: (a, b) => habitatFit(b) - habitatFit(a) || b.score - a.score,
    near: (a, b) => (a._d ?? 1e9) - (b._d ?? 1e9) || b.score - a.score,
    far: (a, b) => (b.absentee === 'out of state') - (a.absentee === 'out of state') || (b.distanceMi ?? -1) - (a.distanceMi ?? -1),
    sold: (a, b) => String(b.sale?.date || '').localeCompare(String(a.sale?.date || '')) || b.score - a.score,
  }[ui.sort] || ((a, b) => b.score - a.score);
  return xs.slice().sort(by);
}

// ---------- rendering ----------
const mapsUrl = (c) => `https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lon}&basemap=satellite`;
const satUrl = (c) => `https://www.google.com/maps/@${c.lat},${c.lon},1200m/data=!3m1!1e3`;
const topoUrl = (c) => `https://caltopo.com/map.html#ll=${c.lat},${c.lon}&z=15&b=t&o=r&n=0.5`;
// The name to hand-write on the envelope: "Smith John W Etal" goes as "John Smith".
export function envName(l) {
  if (l.ownerType === 'individual') { const n = personName(l.owner); if (n) return n.text; }
  if (l.ownerType === 'trust') {
    const m = l.owner.match(/^(.+?)\s*-?\s*(Trustees?)(\s+For)?$/i);
    const n = m && !/^the\b/i.test(m[1]) ? personName(m[1].replace(/\./g, '')) : null;
    if (n) return `${n.text}, ${cap(m[2].toLowerCase())}`;
  }
  return bizName(l.owner).replace(/\s+(Et\s?Al|Etal|Etux)\b.*$/i, '');
}
export const mailBlock = (l) => {
  if (!l.mail) return '';
  const m = l.mail;
  return [envName(l), l.careOf ? `c/o ${l.careOf}` : '', m.street, [m.city, m.state].filter(Boolean).join(', ') + (m.zip ? ` ${m.zip}` : '')].filter((x) => x && x.trim()).join('\n');
};

function coverBar(c) {
  if (!c) return '<div class="sub small muted">Land cover not read yet</div>';
  const parts = COVER.filter(([k]) => c[k]).map(([k, col]) => [k, col, c[k]]);
  return `<div class="cover">${parts.map(([k, col, p]) => `<span title="${esc(COVER_LABEL[k] || k)} ${p}%" style="width:${p}%;background:${col}"></span>`).join('')}</div>
    <div class="cover-key">${parts.filter((p) => p[2] >= 4).map(([k, col, p]) => `<span><b style="background:${col}"></b>${esc(COVER_LABEL[k] || k)} ${p}%</span>`).join('')}</div>`;
}

function card(l) {
  const s = st(l.id);
  const t = track.items[l.id];
  const tags = [
    isNew('land', l.id) ? '<span class="tag new">NEW</span>' : '',
    `<span class="tag owner-type">${esc(l.ownerType)}</span>`,
    ...(l.tags || []).map((x) => `<span class="tag">${esc(x)}</span>`),
    l.absentee === 'out of state' ? `<span class="tag good">out of state (${esc(l.mail?.stateFromZip || l.mail?.state)})</span>` : l.absentee === 'far' ? `<span class="tag good">lives ${l.distanceMi} mi away</span>` : l.absentee === 'local' ? '<span class="tag">lives nearby</span>' : '',
    l.access?.type === 'road' ? `<span class="tag good">road${l.access.roads[0] ? `: ${esc(l.access.roads[0])}` : ' frontage'}</span>` : l.access?.type === 'track' ? '<span class="tag">private road/trail only</span>' : l.access?.type === 'none' ? '<span class="tag warn">no road: may be landlocked</span>' : '',
    bldgTag(l.buildings),
    l.mail?.addrWarning ? `<span class="tag warn" title="${esc(l.mail.addrWarning)}">check address</span>` : '',
    l.streams?.names?.length ? `<span class="tag good">${esc(l.streams.names.slice(0, 2).join(', '))}</span>` : l.streams ? '<span class="tag good">stream</span>' : '',
    l.sale?.date ? `<span class="tag${soldWithinYears(l.sale, 2) ? ' good' : ''}" title="${esc([l.sale.date, l.sale.deed ? `deed ${l.sale.deed}` : '', isNominalPrice(l.sale.price) ? 'nominal transfer' : ''].filter(Boolean).join(' · '))}">${esc(saleLabel(l.sale))}${isNominalPrice(l.sale.price) ? ' · nominal' : ''}</span>` : '',
  ].join('');
  const near = l._d != null ? ` · ${Math.round(l._d)} mi from ${esc(nearPt[2].split(',')[0])}` : l.town ? ` · near ${esc(l.town.name)}${l.town.mi >= 2 ? ` (${l.town.mi} mi)` : ''}` : '';
  const where = `${esc(l.county)} Co., ${esc(l.state)} · ${l.acres.toLocaleString('en-US')} ac${l.parcels.length > 1 ? ` in ${l.parcels.length} parcels` : ''}${near}`;
  const parcelLink = l.parcels.find((p) => p.link)?.link || l.viewer;
  return `<article class="card${l.score >= 70 ? ' strong' : ''}" data-lid="${esc(l.id)}">
    <span class="score" title="Lead score">${l.score}</span>
    <h3>${esc(l.owner)}</h3>
    <div class="meta">${where}${s !== 'new' ? ` · <span class="status-pill s-${s}">${esc(statusLabel[s])}</span>` : ''}${track.items[l.id]?.checkBack ? ` · <span class="status-pill ${isDue(l.id) ? 's-interested' : 's-leased'}">${isDue(l.id) ? 'Check back now' : `Check back ${esc(fmtDay(track.items[l.id].checkBack))}`}</span>` : ''}</div>
    ${coverBar(l.cover)}
    <div class="tags">${tags}</div>
    ${l.mail ? `<div class="addr">${esc(mailBlock(l))}</div>` : `<div class="addr muted">No mailing address in this county's data: tap Tax record, search parcel ${esc(l.parcels.map((p) => p.id).join(', '))}, and copy the owner's mailing address.</div>`}
    ${overrideMarkerHtml(l, esc)}
    ${t?.notes ? `<div class="note">${esc(t.notes)}</div>` : ''}
    <div class="btns">
      <button data-land="map" class="primary">Property lines</button>
      ${l.center ? `<a href="${esc(satUrl(l.center))}" target="_blank" rel="noopener">Google</a>` : ''}
      <a href="${esc(parcelLink)}" target="_blank" rel="noopener">Tax record</a>
      <button data-land="letter">Letter</button>
      ${likeButton(l.id, 'land')}
      <button data-land="note">${s === 'new' ? 'Track' : 'Update'}</button>
      ${isLiked(l.id) ? '' : nopeButton(l.id, 'land', l.owner)}
    </div>
    <details class="why"><summary>Why this lead · parcels</summary>
      ${(l.reasons || []).map(esc).join('<br>')}
      <br><br>Parcel${l.parcels.length > 1 ? 's' : ''}: ${l.parcels.map((p) => `${esc(p.id)} (${p.acres} ac)${p.lat ? ` <a href="${esc(mapsUrl(p))}" target="_blank" rel="noopener">map</a>` : ''}`).join(' · ')}
      ${l.center ? `<br><a href="${esc(topoUrl(l.center))}" target="_blank" rel="noopener">Topo map</a>` : ''}
      ${l.sale?.date ? `<br>Last sale/transfer: ${esc(l.sale.date)}${l.sale.price != null ? ` · $${Math.round(l.sale.price).toLocaleString('en-US')}` : ''}${l.sale.deed ? ` · deed ${esc(l.sale.deed)}` : ''}` : (!saleCountyHasDates(l.countyId, saleCoverage, meta) ? '<br>This county\'s public parcel map has no sale date.' : '')}
      ${l.note ? `<br><em>${esc(l.note)}</em>` : ''}
    </details>
  </article>`;
}

function chips(el, items, cur, onPick) {
  el.innerHTML = items.map(([v, label, n]) => `<button aria-pressed="${v === cur}" data-v="${esc(v)}">${esc(label)}${n != null ? `<i>${n}</i>` : ''}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => { b.onclick = () => onPick(b.dataset.v); });
}

function render() {
  if (!leads) return;
  const set = (k) => (v) => { ui[k] = v; shown = PAGE; saveUi(); render(); };
  chips($('#landStateChips'), [['ALL', 'SC + GA'], ['SC', 'South Carolina'], ['GA', 'Middle Georgia']], ui.state, (v) => { ui.state = v; ui.county = 'ALL'; shown = PAGE; saveUi(); render(); });
  const counties = [...new Map(leads.filter((l) => ui.state === 'ALL' || l.state === ui.state).map((l) => [l.countyId, `${l.county}, ${l.state}`])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  $('#landCounty').innerHTML = `<option value="ALL">All counties</option>` + counties.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
  $('#landCounty').value = counties.some(([id]) => id === ui.county) ? ui.county : 'ALL';
  $('#landSort').value = ui.sort;
  $('#landCreek').checked = ui.creek; $('#landMail').checked = ui.mail; $('#landRoad').checked = ui.road;
  chips($('#landSoldChips'), SALE_WINDOWS, ui.sold || 'any', set('sold'));
  const skipNom = $('#landSkipNominal');
  if (skipNom) skipNom.checked = !!ui.skipNominal;
  renderSaleNotice();
  $('#landBldg').value = ui.bldg; $('#landBldg').hidden = !leads.some((l) => l.buildings);
  chips($('#landUnitChips'), [['pct', '% of the land'], ['ac', 'Acres']], ui.unit, (v) => { ui.unit = v; ui.cov = {}; fillCov(); shown = PAGE; saveUi(); render(); });
  const on = COVS.filter(([k]) => numOr(ui.cov[k]?.min) != null || numOr(ui.cov[k]?.max) != null).map(([k, n]) => {
    const a = numOr(ui.cov[k].min), b = numOr(ui.cov[k].max), u = ui.unit === 'ac' ? ' ac' : '%';
    return `${n.toLowerCase()} ${a != null && b != null ? `${a}–${b}${u}` : a != null ? `${a}${u}+` : `≤ ${b}${u}`}`;
  });
  $('#landCoverSum').textContent = on.length ? `· ${on.join(' · ')}` : '· any';
  $('#landNear').value = ui.near; $('#landRadius').value = String(ui.radius);
  chips($('#landTypeChips'), TYPES, ui.type, set('type'));
  const counts = {};
  for (const l of leads) { const s = st(l.id); counts[s] = (counts[s] || 0) + 1; }
  const due = leads.filter((l) => isDue(l.id)).length;
  chips($('#landStatusChips'), [['open', 'Still open'], ...(due || ui.status === 'due' ? [['due', 'Check back now', due]] : []), ['all', 'All'], ...STATUSES.filter(([k]) => k !== 'new' && counts[k]).map(([k, n]) => [k, n, counts[k]])], ui.status, set('status'));
  const list = sorted(filtered());
  $('#landCount').textContent = `${list.length.toLocaleString('en-US')} landowners match · data from ${meta?.generated ? new Date(meta.generated).toLocaleDateString() : 'county tax maps'}`;
  const empty = !list.length
    ? (ui.sold && ui.sold !== 'any' && !leadsHaveSaleDates(leads)
      ? '<div class="empty">Sale dates are not in the current leads file yet. After this change is merged, run the landowner refresh so the recently sold filter can use county sale dates.</div>'
      : '<div class="empty">No landowners match these filters.</div>')
    : list.slice(0, shown).map(card).join('');
  $('#landList').innerHTML = empty;
  $('#landMore').hidden = list.length <= shown;
  $('#landMore').textContent = `Show more (${(list.length - shown).toLocaleString('en-US')} left)`;
  const q = Object.values(track.items).filter((i) => i.status === 'queued').length;
  $('#queueBtn').textContent = q ? `Print ${q} queued letter${q > 1 ? 's' : ''}` : 'Letter queue (empty)';
  renderAbout();
}

function countiesInView() {
  const ids = [...new Set((leads || []).filter((l) => (ui.state === 'ALL' || l.state === ui.state) && (ui.county === 'ALL' || l.countyId === ui.county)).map((l) => l.countyId))];
  return ids.map((id) => {
    const lead = leads.find((l) => l.countyId === id);
    return { id, name: lead?.county || id, state: lead?.state || '', note: saleCoverage?.counties?.[id]?.note || '' };
  }).sort((a, b) => `${a.name}, ${a.state}`.localeCompare(`${b.name}, ${b.state}`));
}

function renderSaleNotice() {
  const el = $('#landSaleMsg');
  if (!el) return;
  const soldOn = ui.sold && ui.sold !== 'any';
  const missing = countiesInView().filter((c) => !saleCountyHasDates(c.id, saleCoverage, meta));
  const noPrice = countiesInView().filter((c) => saleCountyHasDates(c.id, saleCoverage, meta) && !saleCountyHasPrices(c.id, saleCoverage, meta));
  const parts = [];
  if (!leadsHaveSaleDates(leads)) {
    parts.push('Sale dates show on cards after the next landowner refresh. Until then, recently sold stays empty rather than guessing.');
  }
  if (soldOn && missing.length) {
    parts.push(`No sale-date data for ${missing.map((c) => `${c.name}, ${c.state}`).join('; ')}. An empty list there does not mean those counties had no sales.`);
  } else if (!soldOn && missing.length && ui.county !== 'ALL') {
    parts.push(`${missing[0].name} County's public parcel map has no sale date.`);
  }
  if (ui.county !== 'ALL') {
    const note = saleCoverage?.counties?.[ui.county]?.note;
    if (note) parts.push(note);
  }
  if (ui.skipNominal && noPrice.length) {
    parts.push(`No sale price for ${noPrice.map((c) => c.name).join(', ')}; $0/nominal hiding only applies where a price is published.`);
  }
  el.hidden = !parts.length;
  el.textContent = parts.join(' ');
}

function renderAbout() {
  if (!meta) { $('#landAboutBody').innerHTML = ''; return; }
  const rows = (meta.counties || []).map((c) => {
    const sale = saleCountyHasDates(c.id, saleCoverage, meta)
      ? ` · sale dates${saleCountyHasPrices(c.id, saleCoverage, meta) ? ' and prices' : ''}${c.saleDatedLeads != null ? ` (${c.saleDatedLeads.toLocaleString('en-US')} leads dated)` : ''}${c.saleMaxDate ? ` · newest sale ${esc(c.saleMaxDate)}` : ''}`
      : ' · no sale-date data';
    const saleNote = saleCoverage?.counties?.[c.id]?.note;
    return `<li><b>${esc(c.name)}, ${esc(c.state)}</b>: ${c.error ? `<span class="muted">couldn't load (${esc(c.error)})</span>` : `${c.leads.toLocaleString('en-US')} owners${c.dataDate ? ` · county data updated ${esc(c.dataDate)}` : ''}${sale}`} · <a href="${esc(c.viewer)}" target="_blank" rel="noopener">county map</a>${c.note ? `<br><span class="muted">${esc(c.note)}</span>` : ''}${saleNote ? `<br><span class="muted">${esc(saleNote)}</span>` : ''}</li>`;
  }).join('');
  const manual = (meta.manualCounties || []).map((c) => `<li><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}, ${esc(c.state)}</a>${c.note ? ` <span class="muted">(${esc(c.note)})</span>` : ''}</li>`).join('');
  const ex = Object.entries(meta.excluded || {}).map(([k, v]) => `${esc(k)} ${v.toLocaleString('en-US')}`).join(' · ');
  $('#landAboutBody').innerHTML = `
    <p>Owners come from each county's public tax-parcel map. Land cover is USGS NLCD (30 m satellite classification) and streams are USGS NHD. Each lead is one piece of 100–400 acres: a single tract, or tracts of 15+ acres with the same owner within about 2 miles of each other, added together. Score = size fit (200–400 ac best) + owner type + how far the owner lives from the land + woods, hardwoods/bottoms and creeks.</p>
    <p><b>Left out:</b> ${ex}. Timber companies (Weyerhaeuser, Rayonier, etc.) were dropped because they already lease through their own programs; you'll find those in New Matches.</p>
    <p><b>Can't tell from records:</b> whether land is already leased. The letter asks politely, and you can mark "Already leased".</p>
    <p><b>Recently sold:</b> last sale or deed date, and price when the county publishes it. $0–$10 transfers are often family deeds. Counties with no sale-date data are marked; a blank date is never filled in.</p>
    <p><b>Counties in the data</b></p><ul class="about-list">${rows}</ul>
    <p><b>Nearby counties to check by hand</b> (their tax maps don't allow bulk download): open the county map, turn on satellite, click big wooded tracts and note the owner.</p><ul class="about-list">${manual}</ul>`;
}

// ---------- letters ----------
// Written to read like a personal note, not a mailer: the owner's name, your own story, a plain ask,
// the owner's worries answered (liability first: SC's recreational-use law only protects owners who
// don't charge), an easy no, a neighbor referral, and a reply card plus a map of their land on the back.
const LETTERS = [['lease', 'Lease the hunting'], ['permission', 'Ask permission'], ['call', 'Phone script']];
let letterFor = null, letterKind = 'lease';
export const DEFAULT_WHO = 'a mechanical engineering student at the University of Central Florida';
const OLD_WHO = /^a college student at the University of Central Florida$/;
export const DEFAULT_STORY = 'I learned to hunt down in Bamberg County, tagging along with my dad and a neighbor, and that’s where I got my first deer. Ever since, we’ve hoped to find a place like that of our own.';
export const DEFAULT_WHY = 'I’d rather have knocked on your door, but school keeps me in Orlando.';
// Earlier default stories, replaced by the current one if they were saved unchanged.
const OLD_STORY = /^(When I was growing up, our neighbor hunted down in Bamberg County and would bring my dad and me along\. That’s where I learned to hunt and where I got my first deer|When I was growing up, our neighbor hunted down near Olar and would bring my dad and me along\. That’s where I learned to hunt, and those trips (still )?mean a lot to both of us\. Ever since, (I|we)’ve hoped|I’m a college student at the University of Central Florida, and my favorite time)/;
const OLD_WHY = /^(I know a letter from a stranger is a little unusual|I’d rather have knocked on your door, but school keeps me in Orlando\. If you’re open|I’d much rather have knocked on your door, but with school in Orlando I can’t get up there as often as I’d like, and showing up unannounced didn’t seem right\.)/;
export const myStory = (me, place) => localize((me.story && !OLD_STORY.test(me.story) ? me.story : DEFAULT_STORY).trim(), place);
// "down in Bamberg County" reads closer to home on a letter about land in or next to Bamberg County.
const NEXT_TO_BAMBERG = /^(Barnwell|Orangeburg|Hampton|Allendale|Colleton|Aiken)$/i;
function localize(story, place) {
  if (!place || place.state !== 'SC') return story;
  const c = String(place.county || '').replace(/\s+County$/i, '');
  if (/^Bamberg$/i.test(c)) return story.replace('down in Bamberg County', 'right here in Bamberg County');
  if (NEXT_TO_BAMBERG.test(c)) return story.replace('down in Bamberg County', 'just next door in Bamberg County');
  return story;
}
export const myWhy = (me) => (me.why != null && !OLD_WHY.test(me.why) ? me.why : DEFAULT_WHY).trim();
export const myWho = (me) => (me.who != null && !OLD_WHO.test(me.who.trim()) ? me.who : DEFAULT_WHO).trim();

const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;
const cap = (s) => s.replace(/\b([a-z])/g, (c) => c.toUpperCase());
const given = (ts) => ts.filter((t) => !SUFFIX.test(t)).map((t) => (t.length === 1 ? `${t}.` : t));
/** Tax rolls list "Last First Middle [& Second]". Turn it into the name a person goes by. */
export function personName(raw) {
  const [a, b] = String(raw).replace(/\s+(Et\s?Al|Etal|Etux|Life\s+Est(ate)?\b.*|\(?Estate\)?.*|Heirs.*|Rem\b.*)$/i, '').split(/\s*&\s*|\s+And\s+/);
  const t = a.trim().split(/\s+/);
  if (t.length < 2) return null;
  const last = t[0], firsts = given(t.slice(1));
  const first = firsts[0]?.length > 2 ? firsts[0] : firsts.join(' ');
  if (!first) return null;
  // The second name drops middle initials: "Wilt Andrea H & Glenn T." is Andrea and Glenn Wilt.
  const second = (b?.trim().split(/\s+/) || []).filter((w, i) => i === 0 || (w.replace('.', '').length > 1 && !SUFFIX.test(w)));
  if (second.length === 1 && second[0].length > 1) return { last, text: `${first} and ${second[0]} ${last}` };
  if (second.length > 1) return { last, text: `${first} ${last}`, family: true };
  return { last, text: `${first} ${last}` };
}

const bizName = (o) => o.replace(/\s+(Et\s?Al|Etal)\b.*$/i, '').replace(/\bINC\b/, 'Inc').replace(/\bSc\b/, 'SC');
export function salutation(l) {
  const co = l.careOf?.replace(/^c\/o\s+/i, '').trim();
  // Family partnerships and family trusts: "Ginn Edward R. III Fam Part LP", "Jones Family Living Trust".
  const fam = l.owner.match(/^(?:The\s+)?(.+?)\s+Fam(?:ily)?\b/i);
  if (fam && /^[A-Za-z.' ]+$/.test(fam[1]) && (l.ownerType === 'business' || l.ownerType === 'trust')) {
    const words = fam[1].replace(/\./g, '').trim().split(/\s+/);
    // One word is a surname; several only when it reads Last First [Initial] [Jr/III], so "Julian N Brooks" is left alone.
    const lastFirst = words.length > 1 && /^([A-Z]|jr|sr|ii|iii|iv)$/i.test(words[words.length - 1]);
    const n = lastFirst ? personName(words.join(' ')) : null;
    if (n) return `Dear ${n.text} and family,`;
    if (words.length === 1) return `Dear ${cap(words[0].toLowerCase())} family,`;
  }
  if (l.ownerType === 'business') {
    if (co && /^[A-Z][a-z]+( [A-Z]\.?)? [A-Z][a-z]+$/.test(co) && !/\b(Department|Dept|Office|Tax|Accounting|Services?|Management|Company|Trust|Bank|Group|Realty|Forestry|Timber|Land)\b/i.test(co)) return `Dear ${co.replace(/ [A-Z]\.? /, ' ')},`;
    return 'Hello,'; // "Dear owners of Smith Holdings LLC" reads like a mass mailer
  }
  if (l.ownerType === 'trust') {
    // "Moseley Peggy A Trustee", "Wilt Andrea H & Glenn T. Trustees": last-name-first, ending in Trustee(s).
    const m = l.owner.match(/^(.+?)\s*-?\s*Trustees?(\s+For)?$/i);
    const n = m && !/^the\b/i.test(m[1]) ? personName(m[1].replace(/\./g, '')) : null;
    return n ? `Dear ${n.text},` : 'Dear Trustee,';
  }
  const n = personName(l.owner);
  if (!n) return 'Hello,';
  if (l.ownerType === 'estate') return /estate|heirs/i.test(l.owner) && !/life est/i.test(l.owner) ? `Dear ${n.last} family,` : `Dear ${n.text} and family,`;
  return `Dear ${n.text}${n.family ? ' and family' : ''},`;
}

// "your land along Little Salkehatchie River, off Salkehatchie Road near Ehrhardt": named roads only.
const ABBR = { Rd: 'Road', St: 'Street', Hwy: 'Highway', Ave: 'Avenue', Ln: 'Lane', Dr: 'Drive', Pl: 'Place', Ct: 'Court', Cir: 'Circle', Spr: 'Springs', Br: 'Branch', Exd: 'Extension', Ext: 'Extension', Blvd: 'Boulevard', Trl: 'Trail', Pkwy: 'Parkway' };
function placeLine(l) {
  const road = (l.access?.roads || []).find((r) => !/\d/.test(r) && !/^(state|county|co|o c|us|sc|ga)\b/i.test(r) && r.split(' ').length >= 2);
  const nice = road?.replace(/\b(N|S|E|W)\b /, (d) => ({ 'N ': 'North ', 'S ': 'South ', 'E ': 'East ', 'W ': 'West ' }[d])).split(' ').map((w) => ABBR[w.replace('.', '')] || w).join(' ');
  const creek = l.streams?.names?.[0];
  return `your land${creek ? ` along ${creek}` : ''}${nice ? `${creek ? ',' : ''} off ${nice}` : ''}${l.town?.name ? ` near ${l.town.name}` : ''}`;
}
// The hook names the land by its most recognizable feature; the next paragraph fills in the rest.
function hookLand(l) {
  const p = placeLine(l);
  const creek = l.streams?.names?.[0];
  if (creek) return { hook: `your land along ${creek}`, rest: p.replace(`your land along ${creek}`, '').replace(/^,\s*/, '').trim() };
  const m = p.match(/^your land off (.+?)( near .+)?$/);
  if (m) return { hook: `your land off ${m[1]}`, rest: (m[2] || '').trim() };
  if (l.town?.name) return { hook: `your land near ${l.town.name}`, rest: '' };
  return { hook: `your land in ${l.county} County`, rest: '' };
}

function letterText(l, kind, opts = {}) {
  const me = track.me || {};
  const name = me.name || '[Your name]';
  const dad = me.dad || '[your dad’s name]';
  const story = myStory(me, l), why = myWhy(me), who = myWho(me);
  const phone = me.phone || '[your phone]';
  const reach = `call or text me at ${phone}${me.email ? `, or email ${me.email}` : ''}`;
  const date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const far = l.absentee === 'far' || l.absentee === 'out of state';
  const farm = (l.tags || []).includes('farm') || ((l.cover?.crops || 0) + (l.cover?.['pasture/hay'] || 0) >= 20);
  const { hook, rest } = hookLand(l);
  if (kind === 'call') {
    const n = l.ownerType === 'individual' ? personName(l.owner)?.text : null;
    return `PHONE SCRIPT · ${l.owner} (${l.county} Co., ${l.acres} ac)\n\n"Hi, ${n ? `is this ${n}` : `may I speak with whoever looks after the land for ${l.owner}`}? My name is ${name}. ${st(l.id) === 'mailed' ? 'I sent you a letter a couple of weeks ago, and I' : 'I'}’m calling to ask if you’d ever consider leasing the hunting rights on ${hook}.\n\nI promise I’m not trying to buy it or sell you anything. I’m ${who}, and ${story.charAt(0).toLowerCase() + story.slice(1)}\n\nIt’d be just my dad and me, insured with you named on the policy, and we’d go by your rules. Would you be open to talking about it?"\n\nIf yes → Is it leased now? Any rules (gates, timber, seasons)? What would you want per year? Could we meet you there and walk it?\nIf it's leased → "I understand. When does the lease come up? Would it be OK if I checked back then?" Write the date in Notes → Check back on.
If they hunt it themselves → "That makes sense. Would any help be useful: hogs or coyotes, does you'd like taken, work on roads or plots?"
If no → "I understand, thank you. Do you know any neighbors who might be open to it?" Leave your number.\n\nNotes:\n`;
  }
  // About 230 words, so it fits one page with white space. The map sentence only goes in letters printed
  // here, with the map on the back (opts.map === false for mail services, which print no back page).
  const ask = kind === 'permission'
    ? `Would you ever consider letting my dad and me hunt ${hook}?`
    : `Would you ever consider leasing the hunting rights on ${hook}?`;
  const intro = `I’m ${name}, ${who}. My dad, ${dad}, and I hunt together. ${story}`;
  const fit = `Your ${Math.round(l.acres)} acres${rest ? ` ${rest}` : ''} in ${l.county} County look like just that kind of place.${opts.map === false ? '' : ' The map on the back shows the land I mean.'}`;
  const extras = [
    far ? 'Since you live a ways off, we’d gladly keep an eye on the place for you.' : '',
    farm ? 'We’d stay off planted fields, leave gates the way we find them, and gladly help keep the hogs down.' : '',
  ].filter(Boolean).join(' ');
  const terms = kind === 'permission'
    ? `It would be just the two of us, on foot and quiet. We’d sign a liability release, follow your rules, and pack out everything we bring in.${extras ? ` ${extras}` : ''}`
    : `It would be just the two of us: no club, and we’d never sublease. We’d pay up front each year at a fair rate, carry liability insurance that names you, and follow your rules on when we come and where we drive.${extras ? ` ${extras}` : ''}`;
  const already = 'If it’s already leased or your family hunts it, I understand, and I’d be grateful if you kept our name for later.';
  const contact = `${why ? `${why} ` : ''}If you’re open to it, please ${reach}, and we’ll gladly drive up to meet you and walk the land.`;
  return `${date}\n\n${salutation(l)}\n\n${ask}\n\n${intro} ${fit}\n\n${terms}\n\n${already}\n\n${contact}\n\nThank you for considering us,\n\n\n${name} and ${dad}\n\nP.S. Even a quick “no” by text helps, and we won’t write again.\n`;
}

// Your photos on the back page, so they can see who's writing. Hunting photos stay off the in-town letters.
export const myPhotos = (me) => (Array.isArray(me.photos) ? me.photos : me.photo ? [{ src: me.photo }] : []).filter((p) => p && p.src);
export function photoRow(me = track.me || {}, opts = {}) {
  const ps = myPhotos(me).filter((p) => !(opts.town && p.rural)).slice(0, 3);
  return ps.length ? `<div class="me-photo n${ps.length}">${ps.map((p) => `<img src="${p.src}" alt="">`).join('')}</div>` : '';
}

// The back page: a map of their land and a reply card to tear off and mail back.
function replyCard(l) {
  const me = track.me || {};
  return `<div class="reply-card">
    <p class="rc-head">✂ · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · ·</p>
    <p><b>Reply to ${esc(me.name || '[Your name]')}</b> about your land in ${esc(l.county)} County</p>
    <p>☐ Give me a call, I might be open to it</p>
    <p>☐ It's leased now. It might open up around: ____________________</p>
    <p>☐ We hunt it ourselves, but call me about: ☐ hogs/coyotes ☐ does ☐ helping out</p>
    <p>☐ Not interested, thanks</p>
    <p>☐ Try my neighbor: ________________________________</p>
    <p>Your name: ______________________ Phone: ______________________</p>
    <p>Best time to call: ______________________</p>
    <p class="small">Mail back in the stamped envelope${me.addr ? ` to ${esc(me.addr.replace(/\n/g, ', '))}` : ''}, or call or text ${esc(me.phone || '[your phone]')}.</p>
  </div>`;
}

function openLetter(id) {
  letterFor = leads.find((l) => l.id === id);
  if (!letterFor) return;
  if (!track.me?.name) toast('Tip: add your name and phone under "Your info"');
  $('#letterTitle').textContent = `Letter to ${letterFor.owner}`;
  const draw = () => {
    chips($('#letterKind'), LETTERS, letterKind, (v) => { letterKind = v; draw(); });
    $('#letterText').value = track.items[id]?.letters?.[letterKind] || letterText(letterFor, letterKind);
  };
  draw();
  $('#letterDialog').showModal();
}

// Print letters; with leads, each letter gets a back page with a map of their land and a reply card.
async function printLetters(texts, ls = []) {
  let area = $('#printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  if (ls.length) toast('Getting the property maps…');
  const backs = await Promise.all(ls.map((l) => parcelMapHtml(l).catch(() => '')));
  area.innerHTML = texts.map((t, i) => `<div class="letter">${esc(noCard(t)).replace(/^(Would you ever .+\?)$/m, '<b>$1</b>')}</div>${ls[i] ? `<div class="letter back">${backs[i]}${photoRow()}</div>` : ''}`).join('')
    + (ls.length > 1 ? `<div class="letter env"><b>Envelope addresses</b> (address these by hand)\n\n${ls.map((l) => esc(mailBlock(l) || l.owner)).join('\n\n')}</div>` : '');
  await Promise.all([...area.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((ok) => { img.onload = img.onerror = ok; setTimeout(ok, 15000); }))));
  window.print();
}

function setStatus(id, status, extra = {}) {
  const now = new Date().toISOString();
  const cur = track.items[id] || { id, status: 'new', notes: '', log: [] };
  const l = leads.find((x) => x.id === id);
  track.items[id] = { ...cur, ...extra, status, updatedAt: now, log: [...(cur.log || []), { at: now, status }], snapshot: l ? { owner: l.owner, county: l.county, state: l.state, acres: l.acres } : cur.snapshot };
  saveTrack();
}

function openNote(id) {
  const l = leads.find((x) => x.id === id);
  const t = track.items[id] || {};
  $('#landNoteTitle').textContent = `${l.owner} · ${l.acres} ac`;
  $('#landNoteStatus').innerHTML = STATUSES.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  $('#landNoteStatus').value = t.status && t.status !== 'new' ? t.status : 'queued';
  $('#landNoteText').value = t.notes || '';
  $('#landNoteBack').value = t.checkBack || '';
  $('#landNoteLog').innerHTML = (t.log || []).map((e) => `${new Date(e.at).toLocaleDateString()} — ${esc(statusLabel[e.status] || e.status)}`).reverse().join('<br>');
  $('#landNoteDialog').dataset.id = id;
  $('#landNoteDialog').showModal();
}

function badge() {
  const n = Object.values(track.items).filter((i) => ['mailed', 'talking', 'interested'].includes(i.status) || (i.checkBack && i.checkBack <= today())).length;
  const b = $('#badgeLand'); if (b) b.textContent = n || '';
}

function exportTrack() {
  const blob = new Blob([JSON.stringify({ ...track, exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json' });
  const name = `landowners-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: 'Landowner outreach backup' }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importTrack(f) {
  try {
    const inc = JSON.parse(await f.text());
    if (!inc || typeof inc.items !== 'object') throw new Error('not a landowner export');
    let n = 0;
    for (const [id, it] of Object.entries(inc.items)) {
      const mine = track.items[id];
      if (!mine || (it.updatedAt || '') > (mine.updatedAt || '')) { track.items[id] = it; n++; }
    }
    if (inc.me && !track.me?.name) track.me = inc.me;
    saveTrack(); render(); toast(`Imported ${n}`);
  } catch (e) { toast(`Import failed: ${e.message}`); }
}

// ---------- wiring ----------
$('#unlockForm').onsubmit = (e) => { e.preventDefault(); unlock($('#passIn').value.trim(), $('#passRemember').checked); };
$('#landLock').onclick = () => { localStorage.removeItem(PASS_KEY); leads = null; $('#landOpen').hidden = true; $('#landLocked').hidden = false; $('#passIn').value = ''; };
$('#landMore').onclick = () => { shown += PAGE; render(); };
$('#landCounty').onchange = (e) => { ui.county = e.target.value; shown = PAGE; saveUi(); render(); };
let nearT;
$('#landNear').oninput = (e) => { clearTimeout(nearT); nearT = setTimeout(() => { ui.near = e.target.value; if (ui.near && ui.sort === 'score') ui.sort = 'near'; shown = PAGE; saveUi(); resolveNear(); render(); }, 250); };
$('#landRadius').onchange = (e) => { ui.radius = +e.target.value; shown = PAGE; saveUi(); resolveNear(); render(); };
// Min/max boxes: the list updates a moment after you stop typing.
let typing;
const later = () => { clearTimeout(typing); typing = setTimeout(() => { shown = PAGE; saveUi(); render(); }, 350); };
function fillCov() {
  $('#landCovGrid').innerHTML = `<span></span><span class="small muted">at least</span><span class="small muted">at most</span>${COVS.map(([k, n]) => `<label for="cov-${k}-min">${esc(n)}</label>
    <input id="cov-${k}-min" data-cov="${k}" data-lim="min" type="number" inputmode="decimal" min="0" placeholder="–" value="${esc(ui.cov[k]?.min ?? '')}">
    <input id="cov-${k}-max" data-cov="${k}" data-lim="max" type="number" inputmode="decimal" min="0" placeholder="–" value="${esc(ui.cov[k]?.max ?? '')}">`).join('')}`;
}
fillCov();
$('#landCovGrid').addEventListener('input', (e) => {
  const { cov: k, lim } = e.target.dataset; if (!k) return;
  ui.cov[k] = { ...(ui.cov[k] || {}), [lim]: e.target.value };
  later();
});
$('#landCovReset').onclick = () => { ui.cov = {}; ui.bldg = 'any'; fillCov(); shown = PAGE; saveUi(); render(); };
$('#landAcMin').value = ui.acMin ?? ''; $('#landAcMax').value = ui.acMax ?? ''; $('#landOwnerMi').value = ui.ownerMi || '';
$('#landAcMin').oninput = (e) => { ui.acMin = e.target.value; later(); };
$('#landAcMax').oninput = (e) => { ui.acMax = e.target.value; later(); };
$('#landOwnerMi').oninput = (e) => { ui.ownerMi = e.target.value; later(); };
$('#landBldg').onchange = (e) => { ui.bldg = e.target.value; shown = PAGE; saveUi(); render(); };
$('#landSort').onchange = (e) => { ui.sort = e.target.value; shown = PAGE; saveUi(); render(); };
$('#landSkipNominal').onchange = (e) => { ui.skipNominal = e.target.checked; shown = PAGE; saveUi(); render(); };
for (const [id, k] of [['#landCreek', 'creek'], ['#landMail', 'mail'], ['#landRoad', 'road']]) {
  $(id).onchange = (e) => { ui[k] = e.target.checked; shown = PAGE; saveUi(); render(); };
}
// Card buttons work on this tab and on the Saved tab.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-land]');
  if (!b || !leads) return;
  const id = b.closest('[data-lid]').dataset.lid;
  if (b.dataset.land === 'map') openBoundary(leads.find((x) => x.id === id));
  if (b.dataset.land === 'letter') openLetter(id);
  if (b.dataset.land === 'note') openNote(id);
});
$('#letterCopy').onclick = () => navigator.clipboard.writeText($('#letterText').value).then(() => toast('Copied'), () => toast('Copy failed'));
$('#letterShare').onclick = () => { if (navigator.share) navigator.share({ title: $('#letterTitle').textContent, text: $('#letterText').value }).catch(() => {}); else toast('Sharing not supported here'); };
$('#letterPrint').onclick = () => printLetters([$('#letterText').value], letterKind === 'call' ? [] : [letterFor]);
$('#letterReset').onclick = () => { const it = track.items[letterFor.id]; if (it?.letters) { delete it.letters[letterKind]; saveTrack(); } $('#letterText').value = letterText(letterFor, letterKind); toast('Back to the standard letter'); };
$('#letterText').oninput = () => {
  if (!letterFor) return;
  const cur = track.items[letterFor.id] || { id: letterFor.id, status: 'new', log: [] };
  track.items[letterFor.id] = { ...cur, letters: { ...(cur.letters || {}), [letterKind]: $('#letterText').value } };
  saveTrack();
};
$('#letterDialog').addEventListener('close', () => {
  if (!letterFor) return;
  const v = $('#letterDialog').returnValue;
  if (v === 'sent') { setStatus(letterFor.id, 'mailed'); toast('Marked mailed'); }
  else if (st(letterFor.id) === 'new' && letterKind !== 'call') { setStatus(letterFor.id, 'queued'); toast('Added to letter queue'); }
  render();
});
$('#queueBtn').onclick = async () => {
  const q = Object.values(track.items).filter((i) => i.status === 'queued').map((i) => leads.find((l) => l.id === i.id)).filter(Boolean);
  if (!q.length) { toast('Tap "Letter" on a landowner to queue it'); return; }
  await printLetters(q.map((l) => track.items[l.id]?.letters?.lease || letterText(l, 'lease')), q);
  setTimeout(() => {
    if (confirm(`Mark ${q.length} queued letter${q.length > 1 ? 's' : ''} as mailed?`)) { q.forEach((l) => setStatus(l.id, 'mailed')); render(); }
  }, 600);
};
let pendingPhotos = [];
function showPhoto() {
  $('#mePhoto').disabled = pendingPhotos.length >= 3;
  $('#mePhotos').innerHTML = pendingPhotos.map((p, i) => `<div class="me-ph"><img class="me-photo-prev" src="${p.src}" alt="">
    <label class="small"><input type="checkbox" data-rural="${i}"${p.rural ? ' checked' : ''}> Leave off backyard (in-town) letters</label>
    <button type="button" class="small" data-rm="${i}">Remove</button></div>`).join('');
}
$('#mePhotos').onclick = (e) => { const i = e.target.dataset?.rm; if (i != null) { pendingPhotos.splice(+i, 1); showPhoto(); } };
$('#mePhotos').onchange = (e) => { const i = e.target.dataset?.rural; if (i != null) pendingPhotos[+i].rural = e.target.checked; };
// Shrink the photo to about 700 px so it prints sharp at 1.5 inches but stays small enough to save and back up.
$('#mePhoto').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 700 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    pendingPhotos.push({ src: c.toDataURL('image/jpeg', 0.85) });
    showPhoto();
  } catch { toast('Could not read that picture'); }
};
$('#meBtn').onclick = () => {
  const me = track.me || {};
  for (const k of ['Name', 'Dad', 'Town', 'Phone', 'Email', 'Addr']) $(`#me${k}`).value = me[k.toLowerCase()] || '';
  $('#meWho').value = myWho(me); $('#meStory').value = myStory(me); $('#meWhy').value = myWhy(me);
  pendingPhotos = myPhotos(me).map((p) => ({ ...p }));
  showPhoto();
  $('#meDialog').showModal();
};
$('#meDialog').addEventListener('close', () => {
  if ($('#meDialog').returnValue !== 'save') return;
  track.me = { photos: pendingPhotos, ...Object.fromEntries(['Name', 'Dad', 'Town', 'Phone', 'Email', 'Addr', 'Who', 'Story', 'Why'].map((k) => [k.toLowerCase(), $(`#me${k}`).value.trim()])), updatedAt: new Date().toISOString() };
  saveTrack(); toast('Saved');
});
$('#landNoteDialog').addEventListener('close', () => {
  const d = $('#landNoteDialog');
  if (d.returnValue !== 'save') return;
  setStatus(d.dataset.id, $('#landNoteStatus').value, { notes: $('#landNoteText').value.trim(), checkBack: $('#landNoteBack').value || '' });
  render();
});
$('#landExport').onclick = exportTrack;

// ---------- mail-service CSV ----------
// One row per queued letter for an online print-and-mail service (Lob, PostGrid, Thanks.io and similar):
// upload it, match the columns, and use {{letter}} as the whole letter body. Built on this phone only.
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
export function mailCsv() {
  const q = Object.values(track.items).filter((i) => i.status === 'queued').map((i) => leads?.find((l) => l.id === i.id)).filter((l) => l && l.mail);
  const head = ['name', 'address_line1', 'address_line2', 'city', 'state', 'zip', 'county', 'parcel', 'acres', 'letter'];
  const rows = q.map((l) => {
    // No reply card goes in a mailed-for-you letter, so that sentence is swapped for a plain one.
    const text = forService(track.items[l.id]?.letters?.lease || letterText(l, 'lease', { map: false }));
    // Services print their own address block and date, so start the body at the greeting.
    const body = text.slice(Math.max(0, text.indexOf(salutation(l))));
    return [envName(l), l.careOf ? `c/o ${l.careOf}` : l.mail.street, l.careOf ? l.mail.street : '', l.mail.city, l.mail.state, l.mail.zip, l.county, l.parcels.map((p) => p.id).join(' '), l.acres, body];
  });
  return { count: q.length, skipped: Object.values(track.items).filter((i) => i.status === 'queued').length - q.length, csv: [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') };
}
function downloadMailCsv() {
  if (!leads) { toast('Unlock Landowners first'); document.querySelector('[data-go=land]')?.click(); return; }
  const { count, skipped, csv } = mailCsv();
  if (!count) { toast('No queued letters with a mailing address yet. Tap "Letter" on landowners to queue them.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `letters-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`${count} letter${count > 1 ? 's' : ''} exported${skipped ? ` · ${skipped} skipped (no address)` : ''}`);
}
// Mail services print no back page, so the letter can't point to a map there.
const forService = (t) => noCard(t).replace(/ (The map on the back shows the land I mean\.|There’s a map of it on the back so you know exactly which land I mean\.)/, '');
function noCard(t) { return t.replace(/There’s a reply card and a stamped envelope in here if that’s easiest, or you can /, 'The easiest way to reach me is to ').replace('Even a “no” on the reply card helps us', 'Even a quick “no” by text helps us'); }
// Saved (♡) landowners for the Saved tab's "Send letters" box.
registerMail('land', {
  find: (id) => leads?.find((l) => l.id === id),
  row: (l) => {
    if (!l.mail) return null;
    const text = forService(track.items[l.id]?.letters?.lease || letterText(l, 'lease', { map: false }));
    return { name: envName(l), env: mailBlock(l), line1: l.careOf ? `c/o ${l.careOf}` : l.mail.street, line2: l.careOf ? l.mail.street : '', city: l.mail.city, state: l.mail.state, zip: l.mail.zip, county: l.county, letter: text.slice(Math.max(0, text.indexOf(salutation(l)))) };
  },
  page: async (l) => `<div class="letter">${esc(noCard(track.items[l.id]?.letters?.lease || letterText(l, 'lease'))).replace(/^(Would you ever .+\?)$/m, '<b>$1</b>')}</div><div class="letter back">${await parcelMapHtml(l).catch(() => '')}${photoRow()}</div>`,
  markSent: (l) => setStatus(l.id, 'mailed'),
});
$('#mailCsvBtn').onclick = downloadMailCsv;
window.addEventListener('network:mailcsv', downloadMailCsv);
// The Network tab's "Farm owners near Olar" button.
window.addEventListener('network:farms', (e) => {
  Object.assign(ui, { type: 'farm', near: e.detail?.near || 'Olar, SC', radius: e.detail?.radius || 15, sort: 'near', status: 'open', county: 'ALL', state: 'ALL', acMin: 100, acMax: 400, cov: {}, mail: false, sold: 'any', skipNominal: false });
  fillCov(); $('#landAcMin').value = 100; $('#landAcMax').value = 400;
  shown = PAGE; saveUi();
  document.querySelector('[data-go=land]')?.click();
  if (leads) { resolveNear(); render(); } else toast('Enter the passphrase to see farm owners');
});
$('#landImport').onchange = (e) => { if (e.target.files[0]) importTrack(e.target.files[0]); e.target.value = ''; };

if (ui.sort === 'acres') ui.sort = 'acres-desc';
if (ui.status === 'liked') ui.status = 'open'; // saved places live on the Saved tab now
registerLikes('land', (id) => { const l = leads?.find((x) => x.id === id); return l ? { title: l.owner, sub: `${l.acres} ac · ${l.county} Co., ${l.state}${l.town ? ` · near ${l.town.name}` : ''}` } : { title: id }; },
  (id) => { const l = leads?.find((x) => x.id === id); return l ? card(l) : null; });
window.addEventListener('likes:change', () => { if (leads) render(); });

badge();
// A bookmarked link like .../#land=PASSPHRASE opens the tab already unlocked. The part after # never
// leaves the phone (browsers don't send it to the server); it is saved locally and removed from the address bar.
const fromLink = new URLSearchParams(location.hash.slice(1)).get('land');
if (fromLink) {
  localStorage.setItem(PASS_KEY, fromLink);
  history.replaceState(null, '', location.pathname + location.search);
  document.querySelector('[data-go=land]')?.click();
}
const remembered = localStorage.getItem(PASS_KEY);
if (remembered) unlock(remembered, true);

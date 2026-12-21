// Lease Scout dashboard. Static: reads data/*.json, keeps your saved/contacted list in localStorage.
import { report, isNew as seenNew } from './seen.js';
import { renderSavedLikes, renderHidden, isHidden, nopeButton, count as likeCount, allLikes, mergeLikes } from './likes.js';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n == null ? '—' : `$${Math.round(n).toLocaleString('en-US')}`);
const DAY = 864e5;
const STATES = ['SC', 'GA', 'AL', 'TN'];
const STATE_NAMES = { AL: 'Alabama', GA: 'Georgia', SC: 'South Carolina', TN: 'Tennessee' };
const STORE_KEY = 'leaseScout.v1';
const UI_KEY = 'leaseScout.ui.v1';
const STATUSES = [
  ['saved', 'Saved'], ['called', 'Called'], ['emailed', 'Emailed'], ['waiting', 'Waiting to hear'],
  ['visited', 'Walked it'], ['joined', 'Joined / signed'], ['nofit', 'Not a fit'],
];
const statusLabel = Object.fromEntries(STATUSES);

const data = { listings: [], sources: [], watch: {}, status: null, counties: {}, updated: null };
const ui = Object.assign(
  { tab: 'matches', state: 'ALL', kind: 'all', max: 3000, unknown: true, sort: 'newest', showHidden: false, savedFilter: 'all', fbState: 'GA', srcType: 'all' },
  JSON.parse(localStorage.getItem(UI_KEY) || '{}'),
);
let saved = loadSaved();

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || { version: 1, items: {} }; } catch { return { version: 1, items: {} }; }
}
function persist() { localStorage.setItem(STORE_KEY, JSON.stringify(saved)); renderBadges(); window.dispatchEvent(new Event('store:change')); }
function persistUi() { localStorage.setItem(UI_KEY, JSON.stringify(ui)); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800); }

async function getJson(path) {
  const r = await fetch(`${path}?v=${Date.now() >> 16}`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

async function load() {
  const [l, s, w, st, c] = await Promise.allSettled([
    getJson('data/listings.json'), getJson('data/sources.json'), getJson('data/watch.json'), getJson('data/status.json'), getJson('data/counties.json'),
  ]);
  if (l.status === 'fulfilled') { data.listings = l.value.listings || []; data.updated = l.value.updated; }
  if (s.status === 'fulfilled') data.sources = s.value.sources || [];
  if (w.status === 'fulfilled') data.watch = w.value || {};
  if (st.status === 'fulfilled') data.status = st.value;
  if (c.status === 'fulfilled') data.counties = c.value.counties || {};
  report('matches', data.listings.filter((x) => classify(x) === 'ok').map((x) => x.id));
  const ran = data.status?.runAt || data.updated;
  $('#updated').textContent = ran
    ? `Checked ${ago(ran)} · ${data.listings.filter((x) => x.active).length} active listings`
    : 'No scrape has run yet';
  render();
}

const ago = (iso) => {
  const d = (Date.now() - Date.parse(iso)) / DAY;
  if (d < 1 / 24) return 'just now';
  if (d < 1) return `${Math.round(d * 24)}h ago`;
  if (d < 2) return 'yesterday';
  return `${Math.round(d)} days ago`;
};
const sourceName = (id) => data.sources.find((s) => s.id === id)?.name || id;

// ---------- New Matches ----------
function classify(l) {
  const s = l.score || {};
  const pp = s.perPersonEffective;
  if (!l.active) return 'gone';
  if (s.seeking) return 'seeking';
  if (s.guided) return 'guided';
  if (s.expired) return 'expired';
  if (s.dogOnly) return 'dog';
  if (!STATES.includes(l.state)) return 'state';
  if (pp != null && pp > ui.max) return 'over';
  if (pp == null && !ui.unknown) return 'unknown';
  return 'ok';
}
const HIDE_REASON = { guided: 'guided / outfitter hunt', seeking: 'hunter looking for a club', expired: 'expired / leased', dog: 'dog hunting only', over: 'over your max', unknown: 'price unknown', state: 'other state', gone: 'no longer listed' };

function filtered() {
  return data.listings.filter((l) => (ui.state === 'ALL' || l.state === ui.state)
    && (ui.kind === 'all' || (ui.kind === 'club' ? l.kind === 'club' : l.kind !== 'club')));
}

function sortList(xs) {
  const by = {
    newest: (a, b) => (b.firstSeen || '').slice(0, 10).localeCompare((a.firstSeen || '').slice(0, 10)) || b.score.score - a.score.score,
    score: (a, b) => b.score.score - a.score.score,
    price: (a, b) => (a.score.perPersonEffective ?? 1e9) - (b.score.perPersonEffective ?? 1e9),
    'acres-desc': (a, b) => (b.acres ?? -1) - (a.acres ?? -1),
    'acres-asc': (a, b) => (a.acres ?? 1e9) - (b.acres ?? 1e9),
  }[ui.sort] || ((a, b) => b.score.score - a.score.score);
  return xs.sort(by);
}

function card(l, { dim = false, reason = '' } = {}) {
  const s = l.score || {};
  const pp = s.perPersonEffective;
  const isNew = seenNew('matches', l.id) || Date.now() - Date.parse(l.firstSeen) < 3 * DAY;
  const sv = saved.items[l.id];
  const basis = s.perPersonEstimated ? 'est. 1 member / 100 ac' : l.priceBasis === 'total÷members' ? `tract ÷ ${l.members} members` : l.priceBasis === 'club dues' ? 'club dues (as posted)' : l.priceBasis === 'stated' ? 'per person' : '';
  const apm = l.acres && l.members ? Math.round(l.acres / l.members) : null;
  const tags = [
    isNew ? '<span class="tag new">NEW</span>' : '',
    s.budget === 'strong' ? '<span class="tag star">⭐ ≤ $2,500</span>' : '',
    s.perPersonEstimated ? '<span class="tag est">estimated</span>' : '',
    l.kind === 'club' ? '<span class="tag">club opening</span>' : '',
    ...(s.tags || []).map((t) => `<span class="tag${/no guests|dog|old season/.test(t) ? ' warn' : ''}">${esc(t)}</span>`),
    reason ? `<span class="tag warn">${esc(reason)}</span>` : '',
  ].join('');
  return `<article class="card${s.budget === 'strong' && !dim ? ' strong' : ''}${dim ? ' dim' : ''}" data-id="${esc(l.id)}">
    <span class="score" title="Score">${s.score ?? '–'}</span>
    <h3><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a></h3>
    <div class="meta">${esc(l.state)}${l.county ? ` · ${esc(l.county)} Co.` : ''}${l.acres ? ` · ${Math.round(l.acres).toLocaleString('en-US')} ac` : ''}${apm ? ` · ${apm} ac/member` : ''} · ${esc(sourceName(l.source))}</div>
    <div class="price">
      ${pp != null ? `<span class="pp ${esc(s.budget)}">${money(pp)}<small>/person</small></span>` : '<span class="pp unknown">Price not listed</span>'}
      ${basis ? `<span class="sub">${esc(basis)}</span>` : ''}
      ${l.total != null ? `<span class="sub">tract ${money(l.total)}${l.acres ? ` (${money(l.total / l.acres)}/ac)` : ''}</span>` : ''}
    </div>
    ${l.term ? `<div class="sub">Term ${esc(l.term)}</div>` : ''}
    ${l.priceNote ? `<div class="sub">${esc(l.priceNote)}</div>` : ''}
    ${l.text ? `<p class="desc">${esc(l.text)}</p>` : ''}
    <div class="tags">${tags}</div>
    <div class="btns">
      <button data-act="save" class="${sv ? 'on' : ''}">${sv ? `★ ${esc(statusLabel[sv.status] || 'Saved')}` : '☆ Save'}</button>
      <button data-act="contact">✆ Log contact</button>
      <a href="${esc(l.url)}" target="_blank" rel="noopener">Open ↗</a>
      ${sv ? '' : nopeButton(l.id, 'matches', l.title)}
    </div>
    <details class="why"><summary>Why this score · first seen ${esc(ago(l.firstSeen))}</summary>${(s.reasons || []).map(esc).join('<br>')}</details>
  </article>`;
}

function renderMatches() {
  const list = filtered();
  const shown = []; const hidden = [];
  // Saved leases come off Matches; they're on the Saved tab.
  for (const l of list) if (!saved.items[l.id] && !isHidden(l.id)) (classify(l) === 'ok' ? shown : hidden).push(l);
  sortList(shown);
  $('#matchList').innerHTML = shown.length ? shown.map((l) => card(l)).join('')
    : `<div class="empty">${data.listings.length ? 'Nothing matches these filters right now.<br>Timber companies mostly post new tracts April–August; the daily scrape will catch them.' : 'No listings yet. The daily GitHub Action fills this in.'}</div>`;
  const hiddenActive = hidden.filter((l) => l.active || Date.now() - Date.parse(l.goneAt || 0) < 30 * DAY);
  $('#toggleHidden').textContent = hiddenActive.length ? `${ui.showHidden ? 'Hide' : 'Show'} ${hiddenActive.length} filtered out (over budget, dog-only, expired, guided, seeking…)` : '';
  $('#toggleHidden').hidden = !hiddenActive.length;
  $('#hiddenList').hidden = !ui.showHidden;
  $('#hiddenList').innerHTML = ui.showHidden ? sortList(hiddenActive).map((l) => card(l, { dim: true, reason: HIDE_REASON[classify(l)] })).join('') : '';
  $('#maxOut').textContent = money(ui.max);
  $('#badgeMatches').textContent = '';

  const recent = Object.entries(data.watch).filter(([, w]) => w.changedAt && Date.now() - Date.parse(w.changedAt) < 14 * DAY);
  $('#watchBanner').innerHTML = recent.length ? `<div class="banner"><b>👀 Watched pages changed recently — check them:</b><ul>${recent.map(([id, w]) => {
    const src = data.sources.find((s) => s.id === id) || { name: id, url: '#' };
    return `<li><a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name)}</a> <span class="muted">${esc(ago(w.changedAt))}</span></li>`;
  }).join('')}</ul></div>` : '';
}

function renderChips(el, items, current, onPick) {
  el.innerHTML = items.map(([v, label, n]) => `<button data-v="${esc(v)}" aria-pressed="${v === current}">${esc(label)}${n != null ? `<i>${n}</i>` : ''}</button>`).join('');
  el.onclick = (e) => { const b = e.target.closest('button'); if (b) onPick(b.dataset.v); };
}

// ---------- Saved / Contacted ----------
function snapshot(l) {
  const { id, title, url, state, county, acres, total, members, source, term, kind } = l;
  return { id, title, url, state, county, acres, total, members, source, term, kind, perPerson: l.score?.perPersonEffective ?? l.perPerson, estimated: !!l.score?.perPersonEstimated };
}

function renderSaved() {
  renderSavedLikes($('#likedList'));
  renderHidden($('#hiddenPlaces'));
  const items = Object.values(saved.items).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const counts = Object.fromEntries(STATUSES.map(([k]) => [k, items.filter((i) => i.status === k).length]));
  renderChips($('#statusChips'), [['all', 'All', items.length], ...STATUSES.filter(([k]) => counts[k]).map(([k, v]) => [k, v, counts[k]])], ui.savedFilter, (v) => { ui.savedFilter = v; persistUi(); renderSaved(); });
  const shown = items.filter((i) => ui.savedFilter === 'all' || i.status === ui.savedFilter);
  $('#savedList').innerHTML = shown.length ? shown.map((i) => {
    const l = data.listings.find((x) => x.id === i.id);
    const snap = i.snapshot || {};
    const gone = l && !l.active;
    return `<details class="saved-item"${openLease.has(i.id) ? ' open' : ''} data-lease="${esc(i.id)}"><summary><span class="si-title">${esc(snap.title)}</span><span class="si-sub">${esc(statusLabel[i.status] || i.status)} · ${esc(snap.state)}${snap.acres ? ` · ${Math.round(snap.acres)} ac` : ''}${snap.perPerson != null ? ` · ${money(snap.perPerson)}/person` : ''}</span></summary><div class="si-body"><article class="card" data-id="${esc(i.id)}">
      <span class="status-pill s-${esc(i.status)}">${esc(statusLabel[i.status] || i.status)}</span>
      <h3 style="margin-top:6px"><a href="${esc(snap.url)}" target="_blank" rel="noopener">${esc(snap.title)}</a></h3>
      <div class="meta">${esc(snap.state)}${snap.county ? ` · ${esc(snap.county)} Co.` : ''}${snap.acres ? ` · ${Math.round(snap.acres)} ac` : ''}${snap.perPerson != null ? ` · ${money(snap.perPerson)}/person${snap.estimated ? ' (est.)' : ''}` : ''} · ${esc(sourceName(snap.source))}</div>
      ${gone ? '<div class="tags"><span class="tag warn">no longer listed by the source</span></div>' : ''}
      ${i.notes ? `<div class="note">${esc(i.notes)}</div>` : ''}
      <div class="sub" style="margin-top:6px">Updated ${esc(ago(i.updatedAt))}</div>
      <div class="btns"><button data-act="contact">✎ Update</button><a href="${esc(snap.url)}" target="_blank" rel="noopener">Open ↗</a></div>
    </article></div></details>`;
  }).join('') : '';
  // Only show the lease section when there's something in it, and a hint when nothing is saved anywhere.
  $('#savedLeaseHead').hidden = $('#savedLeaseFilters').hidden = !items.length;
  $('#likedEmpty').hidden = !!(items.length || likeCount());
}
const openLease = new Set();
document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.lease) (d.open ? openLease.add(d.dataset.lease) : openLease.delete(d.dataset.lease)); }, true);

function openNote(id) {
  const l = data.listings.find((x) => x.id === id);
  const cur = saved.items[id] || { id, status: 'saved', notes: '', log: [], snapshot: l ? snapshot(l) : null };
  $('#noteTitle').textContent = cur.snapshot?.title || l?.title || id;
  $('#noteStatus').innerHTML = STATUSES.map(([k, v]) => `<option value="${k}"${k === cur.status ? ' selected' : ''}>${v}</option>`).join('');
  if (!saved.items[id]) $('#noteStatus').value = 'called';
  $('#noteText').value = cur.notes || '';
  $('#noteLog').innerHTML = (cur.log || []).slice().reverse().map((e) => `${esc(new Date(e.at).toLocaleDateString())}: ${esc(statusLabel[e.status] || e.status)}`).join('<br>');
  $('#noteRemove').hidden = !saved.items[id];
  const dlg = $('#noteDialog');
  dlg.returnValue = '';
  dlg.onclose = () => {
    if (dlg.returnValue === 'save') {
      const status = $('#noteStatus').value;
      const prev = saved.items[id];
      const log = [...(cur.log || [])];
      if (!prev || prev.status !== status) log.push({ at: new Date().toISOString(), status });
      saved.items[id] = { ...cur, status, notes: $('#noteText').value.trim(), log, updatedAt: new Date().toISOString(), snapshot: cur.snapshot || (l ? snapshot(l) : null) };
      persist(); toast('Saved'); render();
    } else if (dlg.returnValue === 'remove') {
      delete saved.items[id]; saved.removed = { ...(saved.removed || {}), [id]: new Date().toISOString() }; persist(); toast('Removed'); render();
    }
  };
  dlg.showModal();
}

function quickSave(id) {
  if (saved.items[id]) { openNote(id); return; }
  const l = data.listings.find((x) => x.id === id);
  if (!l) return;
  saved.items[id] = { id, status: 'saved', notes: '', log: [{ at: new Date().toISOString(), status: 'saved' }], updatedAt: new Date().toISOString(), snapshot: snapshot(l) };
  persist(); toast('Saved ★ (moved to the Saved tab)'); render();
}

function exportSaved() {
  const blob = new Blob([JSON.stringify({ ...saved, likes: allLikes(), exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json' });
  const name = `lease-scout-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: 'Lease Scout backup' }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importSaved(file) {
  try {
    const incoming = JSON.parse(await file.text());
    if (!incoming || typeof incoming.items !== 'object') throw new Error('not a Lease Scout export');
    let added = 0, updated = 0;
    for (const [id, item] of Object.entries(incoming.items)) {
      const mine = saved.items[id];
      if (!mine) { saved.items[id] = item; added++; }
      else if ((item.updatedAt || '') > (mine.updatedAt || '')) { saved.items[id] = item; updated++; }
    }
    const liked = incoming.likes ? mergeLikes(incoming.likes) : 0;
    persist(); render(); toast(`Imported: ${added} new, ${updated} updated${liked ? `, ${liked} saved places` : ''}`);
  } catch (e) { toast(`Import failed: ${e.message}`); }
}

function copyText() {
  const lines = Object.values(saved.items).map((i) => {
    const s = i.snapshot || {};
    return `[${statusLabel[i.status] || i.status}] ${s.title} — ${s.state}${s.county ? ` ${s.county} Co.` : ''}${s.perPerson != null ? ` — ${money(s.perPerson)}/person` : ''}\n${s.url}${i.notes ? `\n  ${i.notes.replace(/\n/g, '\n  ')}` : ''}`;
  });
  navigator.clipboard.writeText(lines.join('\n\n') || '(nothing saved)').then(() => toast('Copied'), () => toast('Copy failed'));
}

// ---------- Sources & Facebook ----------
const fbSearch = (q) => `https://www.facebook.com/search/groups/?q=${encodeURIComponent(q)}`;

function renderFacebook() {
  renderChips($('#fbStateChips'), STATES.map((s) => [s, STATE_NAMES[s], data.counties[s]?.length]), ui.fbState, (v) => { ui.fbState = v; persistUi(); renderFacebook(); });
  const st = ui.fbState; const name = STATE_NAMES[st];
  $('#fbStatewide').innerHTML = [
    [`${name} hunting lease`, 'Statewide leases'], [`${name} hunting club members wanted`, 'Clubs seeking members'],
    [`${name} hunting land for lease`, 'Land for lease'], [`${name} deer hunting club`, 'Deer clubs'],
  ].map(([q, label]) => `<a href="${fbSearch(q)}" target="_blank" rel="noopener">${esc(label)} ↗</a>`).join('');
  const q = ($('#fbSearch').value || '').trim().toLowerCase();
  const counties = (data.counties[st] || []).filter((c) => !q || c.toLowerCase().includes(q));
  $('#fbList').innerHTML = counties.map((c) => `<li><span>${esc(c)}</span>
    <a href="${fbSearch(`${c} County ${st} hunting lease`)}" target="_blank" rel="noopener">Leases</a>
    <a class="alt" href="${fbSearch(`${c} County ${name} hunting club`)}" target="_blank" rel="noopener">Clubs</a></li>`).join('')
    || '<li><span class="muted">No county matches.</span></li>';
}

function renderSources() {
  const types = ['public', 'waitlist', 'forum', 'aggregator'];
  const pending = data.sources.filter((s) => s.review === 'pending').length;
  renderChips($('#srcTypeChips'), [['all', 'All', data.sources.length], ...types.map((t) => [t, t[0].toUpperCase() + t.slice(1), data.sources.filter((s) => s.type === t).length]), ...(pending ? [['pending', 'Needs review', pending]] : [])],
    ui.srcType, (v) => { ui.srcType = v; persistUi(); renderSources(); });
  const run = data.status?.sources || {};
  const xs = data.sources.filter((s) => ui.srcType === 'all' || s.type === ui.srcType || (ui.srcType === 'pending' && s.review === 'pending'));
  $('#sourceList').innerHTML = xs.map((s) => {
    const r = run[s.id];
    const w = data.watch[s.id];
    const active = data.listings.filter((l) => l.source === s.id && l.active).length;
    const badges = [
      `<span class="b">${esc(s.type)}</span>`,
      s.scrapable ? (s.strategy === 'watch' ? '<span class="b watch">watched for changes</span>' : `<span class="b yes">scraped daily · ${active} active</span>`) : '<span class="b no">not scraped</span>',
      s.review === 'pending' ? '<span class="b pending">new · needs review</span>' : '',
      r && !r.ok ? `<span class="b err" title="${esc(r.error)}">last run failed</span>` : '',
      w?.changedAt ? `<span class="b pending">changed ${esc(ago(w.changedAt))}</span>` : '',
      `<span class="b">${esc((s.states || []).join(' · '))}</span>`,
    ].join('');
    return `<article class="card"><h3><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)} ↗</a></h3>
      <div class="src-badges">${badges}</div>
      <p class="desc">${esc(s.notes)}</p></article>`;
  }).join('');
}

function renderBadges() { $('#badgeSaved').textContent = (Object.keys(saved.items).length + likeCount()) || ''; }
window.addEventListener('likes:change', () => { if (!data) return; renderSaved(); renderBadges(); renderMatches(); });

function render() {
  renderChips($('#stateChips'), [['ALL', 'All states'], ...STATES.map((s) => [s, s, data.listings.filter((l) => l.state === s && classify(l) === 'ok').length])], ui.state, (v) => { ui.state = v; persistUi(); render(); });
  renderChips($('#kindChips'), [['all', 'All'], ['lease', 'Leases'], ['club', 'Club openings']], ui.kind, (v) => { ui.kind = v; persistUi(); render(); });
  renderMatches(); renderSaved(); renderFacebook(); renderSources(); renderBadges();
}

function showTab(t) {
  ui.tab = t; persistUi();
  document.querySelectorAll('.tab').forEach((s) => { s.hidden = s.dataset.tab !== t; });
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.go === t)));
  window.scrollTo({ top: 0 });
}

// ---------- wiring ----------
$('#maxPP').value = ui.max;
$('#showUnknown').checked = ui.unknown;
$('#sortBy').value = ui.sort;
$('#maxPP').oninput = (e) => { ui.max = +e.target.value; persistUi(); render(); };
$('#showUnknown').onchange = (e) => { ui.unknown = e.target.checked; persistUi(); render(); };
$('#sortBy').onchange = (e) => { ui.sort = e.target.value; persistUi(); render(); };
$('#toggleHidden').onclick = () => { ui.showHidden = !ui.showHidden; persistUi(); renderMatches(); };
$('#fbSearch').oninput = renderFacebook;
$('#exportBtn').onclick = exportSaved;
$('#copyBtn').onclick = copyText;
$('#importFile').onchange = (e) => { if (e.target.files[0]) importSaved(e.target.files[0]); e.target.value = ''; };
document.querySelectorAll('.tabs button').forEach((b) => { b.onclick = () => showTab(b.dataset.go); });
document.body.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (btn) {
    const id = btn.closest('[data-id]')?.dataset.id;
    if (btn.dataset.act === 'save') quickSave(id);
    if (btn.dataset.act === 'contact') openNote(id);
    return;
  }
  const desc = e.target.closest('.desc');
  if (desc) desc.classList.toggle('open');
});
showTab(ui.tab);
load().catch((e) => { $('#updated').textContent = `Could not load data: ${e.message}`; });

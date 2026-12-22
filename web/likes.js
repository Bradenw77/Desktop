// One-tap "Save" for landowners, bow lots and land for sale (lease listings keep their own Save on Matches).
// Saved items stay on this phone and show up together on the Saved tab.
import { remapKeyedRecords } from './leadIds.js';
const KEY = 'leaseScout.likes.v1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let likes = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const resolvers = {};
export const KINDS = [['land', 'Landowners'], ['bow', 'Bow lots'], ['sale', 'For sale']];

const save = () => { localStorage.setItem(KEY, JSON.stringify(likes)); window.dispatchEvent(new CustomEvent('likes:change')); };
// A removed save stays as a dated marker so the backup on other phones knows it was taken off.
const live = (x) => x && !x.removed && !x.nope;
export const isLiked = (id) => live(likes[id]);
export const likedOf = (kind) => Object.values(likes).filter((x) => live(x) && x.kind === kind);
export const count = () => Object.values(likes).filter(live).length;
export const allLikes = () => likes;
// "✕ Remove": the same store marks places you don't want, so they're hidden on every tab and backed up too.
export const isHidden = (id) => !!likes[id]?.nope;
// After a leads refresh, rewrite saved/removed ids that now point at a regrouped owner.
export function migrateLeadIds(leads) {
  const next = remapKeyedRecords(likes, leads, 'at');
  if (next === likes) return false;
  likes = next;
  save();
  return true;
}
export const hiddenOf = () => Object.values(likes).filter((x) => x && x.nope);
export const nopeButton = (id, kind, title) => `<button type="button" class="nope" data-nope="${esc(id)}" data-nope-kind="${kind}" data-nope-title="${esc(title || '')}" title="Remove: not interested" aria-label="Remove">✕ Remove</button>`;
const KIND_NAME = { matches: 'Matches', land: 'Landowners', bow: 'Bow lots', sale: 'For sale' };
function showToast(msg) {
  const t = document.querySelector('#toast');
  if (t) { t.textContent = msg; t.classList.add('show'); clearTimeout(showToast.t); showToast.t = setTimeout(() => t.classList.remove('show'), 2200); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nope]');
  if (b) {
    e.preventDefault();
    const { nope: id, nopeKind: kind, nopeTitle: title } = b.dataset;
    const snap = resolvers[kind]?.(id) || {};
    likes[id] = { id, kind, at: new Date().toISOString(), nope: true, title: snap.title && snap.title !== id ? snap.title : title || id, sub: snap.sub || '' };
    save();
    showToast('Removed (bring it back at the bottom of Saved)');
    return;
  }
  const u = e.target.closest('[data-unnope]');
  if (u) {
    const id = u.dataset.unnope;
    likes[id] = { ...likes[id], at: new Date().toISOString(), nope: false, removed: true };
    save();
    showToast('Back on its tab');
  }
});
// The list at the bottom of Saved.
export function renderHidden(el) {
  if (!el) return;
  const xs = hiddenOf().sort((a, b) => b.at.localeCompare(a.at));
  el.hidden = !xs.length;
  el.innerHTML = xs.length ? `<summary>Removed places (${xs.length})</summary>${xs.map((x) => `<div class="hid-row"><div><b>${esc(x.title)}</b><div class="small muted">${esc(KIND_NAME[x.kind] || '')}${x.sub ? ` · ${esc(x.sub)}` : ''}</div></div><button type="button" class="small" data-unnope="${esc(x.id)}">Bring back</button></div>`).join('')}` : '';
}
export function mergeLikes(obj) {
  let n = 0;
  for (const [id, x] of Object.entries(obj || {})) if (!likes[id] && live(x)) { likes[id] = x; n++; }
  save();
  return n;
}

// Each tab tells us how to describe one of its items, for the Saved tab.
export function register(kind, snap, full) { resolvers[kind] = snap; if (full) fulls[kind] = full; }

export const likeButton = (id, kind) => `<button type="button" class="like${isLiked(id) ? ' on' : ''}" data-like="${esc(id)}" data-like-kind="${kind}">${isLiked(id) ? '♥ Saved' : '♡ Save'}</button>`;

export function toggle(id, kind) {
  const now = new Date().toISOString();
  if (isLiked(id)) likes[id] = { id, kind, at: now, removed: true };
  else likes[id] = { id, kind, at: now, ...(resolvers[kind]?.(id) || { title: id }) };
  save();
  return isLiked(id);
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-like]');
  if (!b) return;
  e.preventDefault();
  const on = toggle(b.dataset.like, b.dataset.likeKind);
  document.querySelectorAll(`[data-like="${CSS.escape(b.dataset.like)}"]`).forEach((x) => { x.classList.toggle('on', on); x.textContent = on ? '♥ Saved' : '♡ Save'; });
  const t = document.querySelector('#toast');
  if (t) { t.textContent = on ? 'Saved ♥ (moved to the Saved tab)' : 'Removed from Saved'; t.classList.add('show'); clearTimeout(toggle.t); toggle.t = setTimeout(() => t.classList.remove('show'), 1800); }
});

// Saved tab: everything saved lives here, grouped by tab. Each is a small row; tap it to open the full card
// (same info and buttons as on its tab) right here.
const opened = new Set();
let savedEl = null;
export function renderSavedLikes(el) {
  if (!el) return;
  savedEl = el;
  const groups = KINDS.map(([k, name]) => [k, name, likedOf(k).sort((a, b) => b.at.localeCompare(a.at))]).filter(([, , xs]) => xs.length);
  el.innerHTML = groups.map(([k, name, xs]) => `<h2>${esc(name)} <span class="muted small">(${xs.length})</span></h2>
    ${xs.map((x) => `<details class="saved-item" data-sid="${esc(x.id)}" data-skind="${k}"${opened.has(x.id) ? ' open' : ''}>
      <summary><span class="si-title">${esc(x.title)}</span>${x.sub ? `<span class="si-sub">${esc(x.sub)}</span>` : ''}</summary>
      <div class="si-body">${opened.has(x.id) ? body(k, x) : ''}</div>
    </details>`).join('')}`).join('');
}
function body(kind, x) {
  const html = fulls[kind]?.(x.id);
  if (html) return html;
  return `<p class="small muted">${kind === 'sale' ? 'Loading…' : 'Unlock the Landowners tab once on this phone to see the details.'}</p>
    <div class="btns">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">View listing</a>` : ''}${likeButton(x.id, kind)}</div>`;
}
const fulls = {};
export function registerFull(kind, fn) { fulls[kind] = fn; }
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.classList.contains('saved-item')) return;
  const id = d.dataset.sid;
  if (d.open) {
    opened.add(id);
    const x = likes[id];
    if (x) d.querySelector('.si-body').innerHTML = body(d.dataset.skind, x);
  } else opened.delete(id);
}, true);
// Keep the Saved list current when a note, status or letter changes, or a tab's data arrives.
const rerender = () => { if (savedEl) renderSavedLikes(savedEl); };
for (const ev of ['store:change', 'likes:data', 'mailout:ready']) window.addEventListener(ev, rerender);

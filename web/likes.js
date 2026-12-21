// One-tap "Save" for landowners, bow lots and land for sale (lease listings keep their own Save on Matches).
// Saved items stay on this phone and show up together on the Saved tab.
const KEY = 'leaseScout.likes.v1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let likes = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const resolvers = {};
export const KINDS = [['land', 'Landowners'], ['bow', 'Bow lots'], ['sale', 'For sale']];

const save = () => { localStorage.setItem(KEY, JSON.stringify(likes)); window.dispatchEvent(new CustomEvent('likes:change')); };
// A removed save stays as a dated marker so the backup on other phones knows it was taken off.
const live = (x) => x && !x.removed;
export const isLiked = (id) => live(likes[id]);
export const likedOf = (kind) => Object.values(likes).filter((x) => live(x) && x.kind === kind);
export const count = () => Object.values(likes).filter(live).length;
export const allLikes = () => likes;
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

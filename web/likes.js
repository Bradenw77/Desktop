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
export function register(kind, snap) { resolvers[kind] = snap; }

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
  if (t) { t.textContent = on ? 'Saved ♥ (see it on the Saved tab)' : 'Removed from Saved'; t.classList.add('show'); clearTimeout(toggle.t); toggle.t = setTimeout(() => t.classList.remove('show'), 1800); }
});

// Saved tab: everything liked, grouped by tab. "Show on map tab" opens that tab with only saved items showing.
export function renderSavedLikes(el) {
  if (!el) return;
  const groups = KINDS.map(([k, name]) => [k, name, likedOf(k).sort((a, b) => b.at.localeCompare(a.at))]).filter(([, , xs]) => xs.length);
  el.innerHTML = groups.map(([k, name, xs]) => `<h2>${esc(name)} <span class="muted small">(${xs.length})</span>
      <button type="button" class="small" data-open-liked="${k}">Show them on ${esc(name)}</button></h2>
    ${xs.map((x) => `<article class="card">
      <h3>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : esc(x.title)}</h3>
      ${x.sub ? `<div class="meta">${esc(x.sub)}</div>` : ''}
      <div class="sub small muted">Saved ${esc(new Date(x.at).toLocaleDateString())}</div>
      <div class="btns">${likeButton(x.id, k)}<button type="button" data-open-liked="${k}">Open ${esc(name)}</button></div>
    </article>`).join('')}`).join('');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open-liked]');
  if (!b) return;
  window.dispatchEvent(new CustomEvent('likes:open', { detail: b.dataset.openLiked }));
  document.querySelector(`.tabs [data-go="${b.dataset.openLiked}"]`)?.click();
});

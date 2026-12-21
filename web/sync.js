// Backup of everything you save (hearts, lease saves, landowner and bow-lot notes, letter drafts, your info)
// to the GitHub repo, so it survives a cleared browser and shows up on any phone.
// The file is encrypted with the Landowners passphrase before it leaves the phone (the repo is public);
// writing needs a GitHub token that stays on this phone. Reading works with the passphrase alone.
const REPO = 'Bradenw77/Desktop';
const PATH = 'saves/saves.enc.json';
const BRANCH = 'main';
const API = `https://api.github.com/repos/${REPO}/contents/${PATH}`;
const STORES = { likes: 'leaseScout.likes.v1', leases: 'leaseScout.v1', land: 'leaseScout.land.v1', bow: 'leaseScout.bow.v1' };
const TOKEN_KEY = 'leaseScout.ghToken';
const META_KEY = 'leaseScout.sync.v1';
const PASS_KEY = 'leaseScout.landPass';
const OFF_KEY = 'leaseScout.backupOff';

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const meta = () => read(META_KEY, {});
const setMeta = (m) => localStorage.setItem(META_KEY, JSON.stringify({ ...meta(), ...m }));
export const token = () => localStorage.getItem(TOKEN_KEY) || '';
const pass = () => localStorage.getItem(PASS_KEY) || '';

async function key(passphrase, salt, usage) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
async function encrypt(obj, passphrase) {
  const gz = new Uint8Array(await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(passphrase, salt, 'encrypt'), gz));
  return { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations: 310000, gzip: true, salt: b64(salt), iv: b64(iv), data: b64(data) };
}
async function decrypt(box, passphrase) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, await key(passphrase, unb64(box.salt), 'decrypt'), unb64(box.data));
  return JSON.parse(await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

// ---------- merging two copies (this phone and the backup) ----------
const newer = (a, b, f) => ((a?.[f] || '') >= (b?.[f] || '') ? a : b);
function mergeItems(a = {}, b = {}, f) {
  const out = { ...b };
  for (const [id, x] of Object.entries(a)) out[id] = out[id] ? newer(x, out[id], f) : x;
  return out;
}
function mergeAll(local, remote) {
  const r = remote || {};
  const leases = (() => {
    const L = local.leases || { version: 1, items: {} }, R = r.leases || { items: {} };
    const removed = { ...(R.removed || {}), ...(L.removed || {}) };
    for (const [id, at] of Object.entries(R.removed || {})) if ((L.removed?.[id] || '') < at) removed[id] = at;
    const items = mergeItems(L.items, R.items, 'updatedAt');
    for (const [id, at] of Object.entries(removed)) if (items[id] && (items[id].updatedAt || '') <= at) delete items[id];
    return { ...R, ...L, items, removed };
  })();
  const track = (k) => {
    const L = local[k] || { items: {} }, R = r[k] || { items: {} };
    const me = (L.me?.updatedAt || (L.me?.name ? '0' : '')) >= (R.me?.updatedAt || (R.me?.name ? '0' : '')) ? L.me : R.me;
    return { ...R, ...L, items: mergeItems(L.items, R.items, 'updatedAt'), ...(me ? { me } : {}) };
  };
  return { likes: mergeItems(local.likes, r.likes, 'at'), leases, land: track('land'), bow: track('bow') };
}
const localAll = () => ({ likes: read(STORES.likes, {}), leases: read(STORES.leases, { version: 1, items: {} }), land: read(STORES.land, { items: {}, me: {} }), bow: read(STORES.bow, { items: {} }) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function fetchRemote() {
  const h = { Accept: 'application/vnd.github+json', ...(token() ? { Authorization: `Bearer ${token()}` } : {}) };
  const r = await fetch(`${API}?ref=${BRANCH}&t=${Date.now()}`, { headers: h, cache: 'no-store' });
  if (r.status === 404) return { sha: null, data: null };
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  const j = await r.json();
  const box = JSON.parse(new TextDecoder().decode(unb64(j.content.replace(/\s/g, ''))));
  return { sha: j.sha, data: await decrypt(box, pass()) };
}

// Pull the backup into this phone. Returns true if anything here changed.
export async function pull() {
  if (!pass()) return false;
  const { data } = await fetchRemote();
  if (!data) return false;
  // The token rides inside the encrypted backup, so any browser that unlocks with the passphrase turns backup on by itself.
  if (data.auth && !token() && !localStorage.getItem(OFF_KEY)) localStorage.setItem(TOKEN_KEY, data.auth);
  const cur = localAll();
  const merged = mergeAll(cur, data);
  let changed = false;
  for (const [k, store] of Object.entries(STORES)) if (!same(cur[k], merged[k])) { localStorage.setItem(store, JSON.stringify(merged[k])); changed = true; }
  setMeta({ pulledAt: new Date().toISOString() });
  return changed;
}

let pushing = null, again = false;
export async function push() {
  if (!token() || !pass()) return false;
  if (pushing) { again = true; return pushing; }
  pushing = (async () => {
    for (let tries = 0; tries < 3; tries++) {
      const { sha, data } = await fetchRemote();
      const merged = mergeAll(localAll(), data);
      for (const [k, store] of Object.entries(STORES)) localStorage.setItem(store, JSON.stringify(merged[k]));
      if (data && data.auth === token() && same(merged, mergeAll(data, {}))) { setMeta({ syncedAt: new Date().toISOString(), error: '' }); return true; }
      const content = b64(new TextEncoder().encode(JSON.stringify(await encrypt({ ...merged, auth: token(), savedAt: new Date().toISOString() }, pass()))));
      const r = await fetch(API, {
        method: 'PUT',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Back up saved places (encrypted)', content, branch: BRANCH, ...(sha ? { sha } : {}) }),
      });
      if (r.ok) { setMeta({ syncedAt: new Date().toISOString(), error: '' }); return true; }
      if (r.status !== 409 && r.status !== 422) throw new Error(r.status === 401 || r.status === 403 ? 'GitHub token not accepted' : `GitHub ${r.status}`);
    }
    throw new Error('GitHub kept changing; try again');
  })().catch((e) => { setMeta({ error: e.message }); throw e; })
    .finally(() => { pushing = null; paint(); if (again) { again = false; schedule(); } });
  return pushing;
}

let t;
function schedule() { if (!token()) return; clearTimeout(t); t = setTimeout(() => push().catch(() => {}), 2500); }
window.addEventListener('likes:change', schedule);
window.addEventListener('store:change', schedule);
window.addEventListener('pagehide', () => { if (t) { clearTimeout(t); push().catch(() => {}); } });

// ---------- the setup card on the Saved tab ----------
function paint() {
  const el = document.getElementById('syncStatus');
  if (!el) return;
  const m = meta();
  el.textContent = !pass() ? 'Unlock Landowners once on this phone first (the backup is locked with the same passphrase).'
    : !token() ? 'Not backing up from this phone yet.'
      : m.error ? `Last backup failed: ${m.error}`
        : m.syncedAt ? `Backed up ${new Date(m.syncedAt).toLocaleString()}` : 'Ready: backs up a few seconds after each save.';
  // Saves only live in this browser until backup is on: say so plainly at the top of the Saved tab.
  const warn = document.getElementById('syncWarn');
  if (warn) warn.hidden = !!token();
  const wt = document.getElementById('syncWarnText');
  if (wt && m.pulledAt) wt.textContent = '✓ Your saves loaded from your backup. To also back up new saves made in this browser, turn backup on below (autofill can fill in the token).';
  const form = document.getElementById('syncSetup');
  if (form) form.hidden = !!token();
  const on = document.getElementById('syncOn');
  if (on) on.hidden = !token();
}
document.getElementById('syncForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = document.getElementById('syncToken').value.trim();
  if (!v) return;
  localStorage.setItem(TOKEN_KEY, v); localStorage.removeItem(OFF_KEY);
  paint();
  try { await push(); } catch { /* shown in status */ }
});
document.getElementById('syncNow')?.addEventListener('click', async () => {
  try { const ch = await pull(); await push(); if (ch) location.reload(); } catch { /* shown in status */ }
  paint();
});
document.getElementById('syncForget')?.addEventListener('click', () => { localStorage.removeItem(TOKEN_KEY); localStorage.setItem(OFF_KEY, '1'); setMeta({ syncedAt: '', error: '' }); paint(); });
paint();

// On open (or once Landowners is unlocked): bring in anything saved from another phone or browser,
// then reload once so every tab shows it.
let opened = false;
async function onOpen() {
  if (!pass() || opened) return;
  opened = true;
  try {
    const changed = await pull();
    if (changed && !sessionStorage.getItem('leaseScout.synced')) { sessionStorage.setItem('leaseScout.synced', '1'); location.reload(); return; }
    if (token()) schedule();
  } catch (e) { setMeta({ error: `couldn't read the backup (${e.message})` }); }
  paint();
}
onOpen();
window.addEventListener('mailout:ready', onOpen);

// "New since you last looked", for every tab. Each tab reports the ids it has; the tab button shows how
// many you haven't seen yet. Opening the tab clears the count, but those items keep a NEW tag until your
// next visit. Also: the phone-alerts setup (ntfy) behind the bell in the header.
const KEY = 'leaseScout.seen.v2';
const store = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const fresh = {};
const current = {};
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage full: counts just reset */ } };
const active = () => document.querySelector('.tabs button[aria-selected=true]')?.dataset.go;

function paint(tab) {
  const el = document.getElementById(`new-${tab}`);
  if (!el) return;
  const n = store[tab] === current[tab] ? 0 : fresh[tab]?.size || 0;
  el.textContent = n ? (n > 999 ? '999+' : String(n)) : '';
  el.title = n ? `${n} new since you last looked` : '';
}

function commit(tab) {
  if (!current[tab]) return;
  store[tab] = current[tab];
  save();
  paint(tab);
}

// First report for a tab on this phone just remembers what's there, so you don't get thousands of "new".
export function report(tab, ids) {
  current[tab] = ids;
  if (!store[tab]) { store[tab] = ids; save(); fresh[tab] = new Set(); }
  else { const old = new Set(store[tab]); fresh[tab] = new Set(ids.filter((id) => !old.has(id))); }
  paint(tab);
  if (active() === tab) setTimeout(() => commit(tab), 1500);
  return fresh[tab];
}
export const isNew = (tab, id) => !!fresh[tab]?.has(id);
export const newCount = (tab) => fresh[tab]?.size || 0;

document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTimeout(() => commit(b.dataset.go), 1500)));

// ---------- phone alerts ----------
async function openAlerts() {
  const d = document.getElementById('alertDialog');
  const cfg = await fetch('data/alerts.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  const topic = cfg.ntfyTopic || '';
  const server = cfg.ntfyServer || 'https://ntfy.sh';
  document.getElementById('alertTopic').textContent = topic || '(not set up)';
  document.getElementById('alertWeb').href = `${server}/${topic}`;
  document.getElementById('alertCopy').onclick = () => navigator.clipboard.writeText(topic).then(() => { document.getElementById('alertCopy').textContent = 'Copied'; }, () => {});
  d.showModal();
}
document.getElementById('alertBtn')?.addEventListener('click', openAlerts);

// Links from a phone alert (…/#tab=land) open that tab.
const tabFromLink = new URLSearchParams(location.hash.slice(1)).get('tab');
if (tabFromLink) {
  history.replaceState(null, '', location.pathname + location.search);
  setTimeout(() => document.querySelector(`.tabs [data-go="${CSS.escape(tabFromLink)}"]`)?.click(), 0);
}

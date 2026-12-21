// "Send letters to your saved places": turns the landowners and bow lots you've hearted into
// (1) a CSV for an online print-and-mail service, and (2) a print/PDF pack with map and reply card.
// Landowners and Bow lots each register how to write their letters; everything is built on this phone.
import { likedOf } from './likes.js';

const $ = (s) => document.querySelector(s);
const providers = {};
export function registerMail(kind, p) { providers[kind] = p; }

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const toast = (m) => { const t = $('#toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); };

// The saved places this phone can write to right now, per kind.
function pick() {
  const out = [];
  let locked = 0, noAddr = 0;
  for (const kind of ['land', 'bow']) {
    const p = providers[kind];
    for (const x of likedOf(kind)) {
      const item = p?.find(x.id);
      if (!item) { locked++; continue; }
      const row = p.row(item);
      if (!row) { noAddr++; continue; }
      out.push({ kind, item, row, p });
    }
  }
  return { out, locked, noAddr };
}

function summary() {
  const el = $('#mailoutStatus');
  if (!el) return;
  const { out, locked, noAddr } = pick();
  const n = likedOf('land').length + likedOf('bow').length;
  el.textContent = !n ? 'Save (♡) some landowners or bow lots first.'
    : `${out.length} saved place${out.length === 1 ? '' : 's'} ready to mail`
      + (noAddr ? ` · ${noAddr} without a mailing address (look it up on the tax record)` : '')
      + (locked ? ` · unlock Landowners to include ${locked} more` : '')
      + (missingMe().length ? `. ⚠ Fill in ${missingMe().join(', ')} under "Your info" on Landowners first, or the letters will have blanks.` : '');
}
function missingMe() {
  let me = {};
  try { me = JSON.parse(localStorage.getItem('leaseScout.land.v1'))?.me || {}; } catch {}
  return [['name', 'your name'], ['dad', 'your dad’s name'], ['phone', 'your phone']].filter(([k]) => !me[k]).map(([, n]) => n);
}

function download() {
  const { out } = pick();
  if (!out.length) { toast('Nothing to mail yet: save some landowners or bow lots with a mailing address'); return; }
  if (missingMe().length && !confirm(`Your info is missing ${missingMe().join(', ')}, so the letters will have blanks like [your phone]. Download anyway?`)) return;
  const head = ['name', 'address_line1', 'address_line2', 'city', 'state', 'zip', 'country', 'letter', 'type', 'county'];
  const rows = out.map(({ kind, row }) => [row.name, row.line1, row.line2, row.city, row.state, row.zip, 'US', row.letter, kind === 'bow' ? 'bow lot' : 'landowner', row.county]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = `saved-letters-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`${out.length} letter${out.length > 1 ? 's' : ''} in the file`);
}

async function printPack() {
  const { out } = pick();
  if (!out.length) { toast('Nothing to print yet'); return; }
  toast('Getting the property maps…');
  let area = $('#printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  const pages = await Promise.all(out.map(({ item, p }) => p.page(item).catch(() => '')));
  area.innerHTML = pages.join('');
  await Promise.all([...area.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((ok) => { img.onload = img.onerror = ok; setTimeout(ok, 15000); }))));
  window.print();
}

$('#mailoutCsv')?.addEventListener('click', download);
$('#mailoutPrint')?.addEventListener('click', printPack);
$('#mailoutSent')?.addEventListener('click', () => {
  const { out } = pick();
  if (!out.length) return;
  if (!confirm(`Mark ${out.length} saved place${out.length > 1 ? 's' : ''} as "letter sent"?`)) return;
  for (const { item, p } of out) p.markSent(item);
  toast('Marked as sent');
});
window.addEventListener('likes:change', summary);
window.addEventListener('mailout:ready', summary);
document.querySelector('[data-go=saved]')?.addEventListener('click', summary);
summary();

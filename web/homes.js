// Bow lots tab: homes on 2+ acres with woods, inside town or city limits, for asking to bowhunt.
// Built by scraper/parcels/homes.mjs into data/homes.enc.json (same passphrase as Landowners).
import { decrypt, normPass, salutation, personName, envName, myStory, myWhy, myWho, photoRow } from './landowners.js';
import { openBoundary, parcelMapHtml } from './boundary.js';
import { report, isNew } from './seen.js';
import './sync.js';
import { registerMail } from './mailout.js';
import { isLiked, isHidden, likeButton, nopeButton, likedOf, register as registerLikes } from './likes.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PASS_KEY = 'leaseScout.landPass';
const LAND_KEY = 'leaseScout.land.v1'; // "Your info" lives with the Landowners tab
const TRACK_KEY = 'leaseScout.bow.v1';
const UI_KEY = 'leaseScout.bowUi.v1';
const PAGE = 30;
const STATUSES = [['new', 'Not contacted'], ['queued', 'Letter queued'], ['mailed', 'Letter sent'], ['knocked', 'Knocked / called'], ['talking', 'Talking'], ['yes', 'They said yes'], ['no', 'Said no']];
const statusLabel = Object.fromEntries(STATUSES);
const COVER = [['hardwoods', '#2e7d32'], ['mixed woods', '#558b2f'], ['pines', '#1b5e20'], ['wooded swamp', '#00695c'], ['shrub/cutover', '#9e9d24'], ['grass', '#c0ca33'], ['pasture/hay', '#d4b84a'], ['crops', '#e6a23c'], ['water', '#1e88e5'], ['developed', '#9e9e9e']];
const LABEL = { pines: 'planted pine', grass: 'grass/clear-cut', 'shrub/cutover': 'young growth', 'pasture/hay': 'pasture', crops: 'ag fields', developed: 'house/yard' };

let homes = null, meta = null, shown = PAGE, letterFor = null, letterKind = 'letter';
const ui = Object.assign({ state: 'ALL', county: 'ALL', town: 'ALL', lives: 'all', woods: '1', sort: 'score', status: 'open' }, JSON.parse(localStorage.getItem(UI_KEY) || '{}'));
let track = (() => { try { return JSON.parse(localStorage.getItem(TRACK_KEY)) || { items: {} }; } catch { return { items: {} }; } })();
const me = () => { try { return JSON.parse(localStorage.getItem(LAND_KEY))?.me || {}; } catch { return {}; } };
const saveUi = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));
const saveTrack = () => { localStorage.setItem(TRACK_KEY, JSON.stringify(track)); window.dispatchEvent(new Event('store:change')); };
const st = (id) => track.items[id]?.status || 'new';
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800); };

async function unlock(pass) {
  pass = normPass(pass);
  $('#bowMsg').textContent = 'Opening…';
  try {
    const [box, m] = await Promise.all([
      fetch(`data/homes.enc.json?v=${Date.now()}`, { cache: 'reload' }).then((r) => { if (!r.ok) throw new Error('no bow-lot data published yet'); return r.json(); }),
      fetch(`data/homes-meta.json?v=${Date.now() >> 16}`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    let payload;
    try { payload = await decrypt(box, pass); } catch { throw new Error('Wrong passphrase'); }
    homes = payload.homes; meta = m;
    localStorage.setItem(PASS_KEY, pass);
    $('#bowLocked').hidden = true; $('#bowOpen').hidden = false;
    report('bow', homes.map((h) => h.id));
    window.dispatchEvent(new Event('mailout:ready'));
    render();
  } catch (e) { $('#bowMsg').textContent = e.message; }
}

function filtered() {
  const minW = +ui.woods;
  return homes.filter((h) => !isLiked(h.id) && !isHidden(h.id) && (ui.state === 'ALL' || h.state === ui.state)
    && (ui.county === 'ALL' || h.countyId === ui.county)
    && (ui.town === 'ALL' || `${h.town}|${h.state}` === ui.town)
    && (ui.lives === 'all' || h.home?.lives === 'yes' || (ui.lives === 'nearby' && h.home?.lives === 'nearby'))
    && h.woodsAc >= minW
    && (ui.status === 'all' ? true : ui.status === 'open' ? !['no'].includes(st(h.id)) : ui.status === 'new-only' ? isNew('bow', h.id) : st(h.id) === ui.status));
}
const sorted = (xs) => xs.sort({
  score: (a, b) => b.score - a.score,
  woods: (a, b) => b.woodsAc - a.woodsAc,
  'acres-desc': (a, b) => b.acres - a.acres,
  'acres-asc': (a, b) => a.acres - b.acres,
  town: (a, b) => a.town.localeCompare(b.town) || b.score - a.score,
}[ui.sort] || ((a, b) => b.score - a.score));

function coverBar(c) {
  if (!c) return '';
  const parts = COVER.filter(([k]) => c[k]).map(([k, col]) => [k, col, c[k]]);
  return `<div class="cover">${parts.map(([k, col, p]) => `<span title="${esc(LABEL[k] || k)} ${p}%" style="width:${p}%;background:${col}"></span>`).join('')}</div>
    <div class="cover-key">${parts.filter((p) => p[2] >= 5).map(([k, col, p]) => `<span><b style="background:${col}"></b>${esc(LABEL[k] || k)} ${p}%</span>`).join('')}</div>`;
}
const mailBlock = (h) => (h.mail ? [envName(h), h.careOf ? `c/o ${h.careOf}` : '', h.mail.street, [h.mail.city, h.mail.state].filter(Boolean).join(', ') + (h.mail.zip ? ` ${h.mail.zip}` : '')].filter((x) => x && x.trim()).join('\n') : '');
const sat = (c) => `https://www.google.com/maps/@${c.lat},${c.lon},400m/data=!3m1!1e3`;
const rulesUrl = (h) => `https://www.google.com/search?q=${encodeURIComponent(`${h.town} ${h.state} town ordinance discharge bow arrow hunting city limits`)}`;

function card(h) {
  const s = st(h.id);
  const tags = [
    isNew('bow', h.id) ? '<span class="tag new">NEW</span>' : '',
    `<span class="tag${h.home?.lives === 'yes' ? ' good' : h.home?.lives === 'nearby' ? ' good' : ''}">${esc(h.home?.how || '')}</span>`,
    h.streams ? `<span class="tag good">${esc(h.streams.names?.[0] || 'creek/branch')}</span>` : '',
    `<span class="tag">${esc(h.ownerType)}</span>`,
  ].join('');
  const link = h.parcels.find((p) => p.link)?.link || h.viewer;
  return `<article class="card${h.score >= 70 ? ' strong' : ''}" data-hid="${esc(h.id)}">
    <span class="score" title="Score">${h.score}</span>
    <h3>${esc(h.owner)}</h3>
    <div class="meta">${h.site ? `${esc(h.site)}, ` : ''}${esc(h.town)} (inside town limits) · ${esc(h.county)} Co., ${esc(h.state)}${s !== 'new' ? ` · <span class="status-pill s-${s === 'yes' ? 'interested' : s === 'no' ? 'no' : 'mailed'}">${esc(statusLabel[s])}</span>` : ''}</div>
    <div class="price"><span class="pp">${h.acres} ac</span><span>~${h.woodsAc} ac of woods</span>${h.parcels.length > 1 ? `<span class="muted">${h.parcels.length} lots</span>` : ''}</div>
    ${coverBar(h.cover)}
    <div class="tags">${tags}</div>
    ${h.mail ? `<div class="addr">${esc(mailBlock(h))}</div>` : `<div class="addr muted">No mailing address in this county's data: the home is at the address above, or tap Tax record and search parcel ${esc(h.parcels.map((p) => p.id).join(', '))}.</div>`}
    ${track.items[h.id]?.notes ? `<div class="note">${esc(track.items[h.id].notes)}</div>` : ''}
    <div class="btns">
      <button data-bow="map" class="primary">Property lines</button>
      ${h.center ? `<a href="${esc(sat(h.center))}" target="_blank" rel="noopener">Google</a>` : ''}
      <a href="${esc(link)}" target="_blank" rel="noopener">Tax record</a>
      <button data-bow="letter">Letter</button>
      ${likeButton(h.id, 'bow')}
      <button data-bow="note">${s === 'new' ? 'Track' : 'Update'}</button>
      ${isLiked(h.id) ? '' : nopeButton(h.id, 'bow', h.owner)}
    </div>
    <details class="why"><summary>Why this lot · town rules</summary>
      ${(h.reasons || []).map(esc).join('<br>')}
      <br><br><a href="${esc(rulesUrl(h))}" target="_blank" rel="noopener">Look up ${esc(h.town)}'s rules on bows and hunting in town ↗</a>
      <br>Parcel${h.parcels.length > 1 ? 's' : ''}: ${h.parcels.map((p) => `${esc(p.id)} (${p.acres} ac)`).join(' · ')}
    </details>
  </article>`;
}

function chips(el, items, cur, onPick) {
  el.innerHTML = items.map(([v, label, n]) => `<button aria-pressed="${v === cur}" data-v="${esc(v)}">${esc(label)}${n != null ? `<i>${n}</i>` : ''}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => { b.onclick = () => onPick(b.dataset.v); });
}

function render() {
  if (!homes) return;
  const set = (k) => (v) => { ui[k] = v; shown = PAGE; saveUi(); render(); };
  chips($('#bowStateChips'), [['ALL', 'SC + GA'], ['SC', 'South Carolina'], ['GA', 'Middle Georgia']], ui.state, (v) => { ui.state = v; ui.county = 'ALL'; ui.town = 'ALL'; shown = PAGE; saveUi(); render(); });
  const inState = homes.filter((h) => ui.state === 'ALL' || h.state === ui.state);
  const counties = [...new Map(inState.map((h) => [h.countyId, `${h.county}, ${h.state}`])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  $('#bowCounty').innerHTML = '<option value="ALL">All counties</option>' + counties.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
  $('#bowCounty').value = counties.some(([id]) => id === ui.county) ? ui.county : 'ALL';
  const tc = {};
  for (const h of inState) if (ui.county === 'ALL' || h.countyId === ui.county) tc[`${h.town}|${h.state}`] = (tc[`${h.town}|${h.state}`] || 0) + 1;
  const towns = Object.entries(tc).sort((a, b) => a[0].localeCompare(b[0]));
  $('#bowTown').innerHTML = '<option value="ALL">All towns</option>' + towns.map(([k, n]) => `<option value="${esc(k)}">${esc(k.replace('|', ', '))} (${n})</option>`).join('');
  $('#bowTown').value = tc[ui.town] ? ui.town : 'ALL';
  $('#bowWoods').value = ui.woods; $('#bowSort').value = ui.sort; $('#bowLives').value = ui.lives;
  const counts = {};
  for (const h of homes) { const s = st(h.id); counts[s] = (counts[s] || 0) + 1; }
  const nNew = homes.filter((h) => isNew('bow', h.id)).length;
  chips($('#bowStatusChips'), [['open', 'Still open'], ...(nNew ? [['new-only', 'New', nNew]] : []), ['all', 'All'], ...STATUSES.filter(([k]) => k !== 'new' && counts[k]).map(([k, n]) => [k, n, counts[k]])], ui.status, set('status'));
  const list = sorted(filtered());
  $('#bowCount').textContent = `${list.length.toLocaleString('en-US')} homes match · data from ${meta?.generated ? new Date(meta.generated).toLocaleDateString() : 'county tax maps'}`;
  $('#bowList').innerHTML = list.length ? list.slice(0, shown).map(card).join('') : '<div class="empty">No homes match these filters.</div>';
  $('#bowMore').hidden = list.length <= shown;
  $('#bowMore').textContent = `Show more (${(list.length - shown).toLocaleString('en-US')} left)`;
}

// ---------- letters ----------
// Short and neighborly: the ask first, then who you are, then the worries a homeowner has (safety, noise,
// strangers on the property, the town's rules), then an easy way to say yes or no.
function letterText(h, kind) {
  const m = me();
  const name = m.name || '[Your name]', dad = m.dad || '[your dad’s name]', phone = m.phone || '[your phone]';
  const who = myWho(m), story = myStory(m, h), why = myWhy(m);
  const reach = `call or text me at ${phone}${m.email ? `, or email ${m.email}` : ''}`;
  const where = h.site ? `your place on ${h.site.replace(/^\d+\s+/, '')}` : `your property in ${h.town}`;
  if (kind === 'door') {
    const n = h.ownerType === 'individual' ? personName(h.owner)?.text : null;
    return `AT THE DOOR (or on the phone) · ${h.site || h.town}\n\n"Hi${n ? `, are you ${n}` : ''}? I’m ${name}, and this is my dad${m.dad ? `, ${m.dad}` : ''}. Sorry to bother you. I know this is an odd thing to ask a stranger, but would you ever let the two of us bowhunt the woods behind your house?\n\nBows only, never a gun, so there’s no noise. We’d hunt from a stand, shooting down into the woods, away from the house, the road and your neighbors. We’d come and go quietly when it suits you and park wherever you say."\n\nIf they hesitate → "We’d be glad to sign a release, show you our hunter-ed cards, and check the town’s rules first. If deer are eating your garden or shrubs, we can help with that too."\nIf yes → Ask: Which days or times are off limits? Where should we park and walk in? Any neighbors we should meet? Can we hang a stand, and where?\nIf no → "No problem at all, thank you for hearing me out." Leave your number.\n\nNotes:\n`;
  }
  const date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return `${date}\n\n${salutation(h)}\n\nWould you ever let my dad and me bowhunt the woods on ${where}?\n\nI know that’s an unusual thing to find in your mailbox, so let me explain. I’m ${who}, and my dad, ${dad}, and I hunt together. ${story}\n\nWe’d use bows only, never guns, so there’s no noise and nothing that carries past the woods. We’d hunt from a stand and shoot down into the woods, well away from your house, the road and your neighbors. We’d come and go quietly at times that suit you, park where you say, and leave the place the way we found it. We’d check ${h.town}’s rules first and sign a liability release if you’d like. And if deer are eating your garden or shrubs, we’d be glad to help with that.\n\n${why ? `${why}\n\n` : ''}The easiest way to reach me is to ${reach}.\n\nThank you for reading this,\n\n\n${name} and ${dad}\n\nP.S. Even a quick “no” by text helps us, and we won’t write again.\n`;
}

function replyCard(h) {
  const m = me();
  return `<div class="reply-card">
    <p class="rc-head">✂ · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · ·</p>
    <p><b>Reply to ${esc(m.name || '[Your name]')}</b> about bowhunting your woods in ${esc(h.town)}</p>
    <p>☐ Give me a call, I might be open to it</p>
    <p>☐ Yes, but only on these days or times: ______________________</p>
    <p>☐ Not interested, thanks</p>
    <p>Your name: ______________________ Phone: ______________________</p>
    <p class="small">Mail back in the stamped envelope${m.addr ? ` to ${esc(m.addr.replace(/\n/g, ', '))}` : ''}, or call or text ${esc(m.phone || '[your phone]')}.</p>
  </div>`;
}

async function printLetters(texts, hs) {
  let area = $('#printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  if (hs.length) toast('Getting the property maps…');
  const backs = await Promise.all(hs.map((h) => parcelMapHtml(h).catch(() => '')));
  area.innerHTML = texts.map((t, i) => `<div class="letter">${esc(noCard(t)).replace(/^(Would you ever .+\?)$/m, '<b>$1</b>')}</div>${hs[i] ? `<div class="letter back">${backs[i]}${photoRow(me(), { town: true })}</div>` : ''}`).join('')
    + (hs.length > 1 ? `<div class="letter env"><b>Envelope addresses</b>\n\n${hs.map((h) => esc(mailBlock(h) || `${h.owner}\n${h.site}\n${h.town}, ${h.state}`)).join('\n\n')}</div>` : '');
  await Promise.all([...area.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((ok) => { img.onload = img.onerror = ok; setTimeout(ok, 15000); }))));
  window.print();
}

function setStatus(id, status, extra = {}) {
  const now = new Date().toISOString();
  const cur = track.items[id] || { id, status: 'new', log: [] };
  track.items[id] = { ...cur, ...extra, status, updatedAt: now, log: [...(cur.log || []), { at: now, status }] };
  saveTrack();
}

function openLetter(id) {
  letterFor = homes.find((h) => h.id === id);
  if (!letterFor) return;
  if (!me().name) toast('Tip: add your name and phone under "Your info" on the Landowners tab');
  $('#bowLetterTitle').textContent = `To ${letterFor.owner}`;
  const draw = () => {
    chips($('#bowLetterKind'), [['letter', 'Letter'], ['door', 'At the door / phone']], letterKind, (v) => { letterKind = v; draw(); });
    $('#bowLetterText').value = track.items[id]?.letters?.[letterKind] || letterText(letterFor, letterKind);
  };
  draw();
  $('#bowLetterDialog').showModal();
}

function openNote(id) {
  const h = homes.find((x) => x.id === id);
  const t = track.items[id] || {};
  $('#bowNoteTitle').textContent = `${h.owner} · ${h.town}`;
  $('#bowNoteStatus').innerHTML = STATUSES.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  $('#bowNoteStatus').value = t.status && t.status !== 'new' ? t.status : 'queued';
  $('#bowNoteText').value = t.notes || '';
  $('#bowNoteDialog').dataset.id = id;
  $('#bowNoteDialog').showModal();
}

// ---------- wiring ----------
$('#bowForm').onsubmit = (e) => { e.preventDefault(); unlock($('#bowPass').value); };
$('#bowMore').onclick = () => { shown += PAGE; render(); };
$('#bowCounty').onchange = (e) => { ui.county = e.target.value; ui.town = 'ALL'; shown = PAGE; saveUi(); render(); };
$('#bowTown').onchange = (e) => { ui.town = e.target.value; shown = PAGE; saveUi(); render(); };
$('#bowWoods').onchange = (e) => { ui.woods = e.target.value; shown = PAGE; saveUi(); render(); };
$('#bowSort').onchange = (e) => { ui.sort = e.target.value; shown = PAGE; saveUi(); render(); };
$('#bowLives').onchange = (e) => { ui.lives = e.target.value; shown = PAGE; saveUi(); render(); };
// Card buttons work on this tab and on the Saved tab.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-bow]');
  if (!b || !homes) return;
  const id = b.closest('[data-hid]').dataset.hid;
  if (b.dataset.bow === 'map') openBoundary(homes.find((x) => x.id === id));
  if (b.dataset.bow === 'letter') openLetter(id);
  if (b.dataset.bow === 'note') openNote(id);
});
$('#bowLetterCopy').onclick = () => navigator.clipboard.writeText($('#bowLetterText').value).then(() => toast('Copied'), () => toast('Copy failed'));
$('#bowLetterPrint').onclick = () => printLetters([$('#bowLetterText').value], letterKind === 'door' ? [] : [letterFor]);
$('#bowLetterReset').onclick = () => { const it = track.items[letterFor.id]; if (it?.letters) { delete it.letters[letterKind]; saveTrack(); } $('#bowLetterText').value = letterText(letterFor, letterKind); };
$('#bowLetterText').oninput = () => {
  const cur = track.items[letterFor.id] || { id: letterFor.id, status: 'new', log: [] };
  track.items[letterFor.id] = { ...cur, letters: { ...(cur.letters || {}), [letterKind]: $('#bowLetterText').value } };
  saveTrack();
};
$('#bowLetterDialog').addEventListener('close', () => {
  if (!letterFor) return;
  const v = $('#bowLetterDialog').returnValue;
  if (v === 'sent') { setStatus(letterFor.id, 'mailed'); toast('Marked sent'); }
  else if (st(letterFor.id) === 'new' && letterKind === 'letter') { setStatus(letterFor.id, 'queued'); toast('Added to letter queue'); }
  render();
});
$('#bowNoteDialog').addEventListener('close', () => {
  const d = $('#bowNoteDialog');
  if (d.returnValue !== 'save') return;
  setStatus(d.dataset.id, $('#bowNoteStatus').value, { notes: $('#bowNoteText').value.trim() });
  render();
});
$('#bowQueue').onclick = async () => {
  const q = Object.values(track.items).filter((i) => i.status === 'queued').map((i) => homes?.find((h) => h.id === i.id)).filter(Boolean);
  if (!q.length) { toast('Tap "Letter" on a home to queue it'); return; }
  await printLetters(q.map((h) => track.items[h.id]?.letters?.letter || letterText(h, 'letter')), q);
  setTimeout(() => { if (confirm(`Mark ${q.length} letter${q.length > 1 ? 's' : ''} as sent?`)) { q.forEach((h) => setStatus(h.id, 'mailed')); render(); } }, 600);
};

if (ui.sort === 'acres') ui.sort = 'acres-desc';
if (ui.status === 'liked') ui.status = 'open'; // saved places live on the Saved tab now
if (!['all', 'nearby', 'yes'].includes(ui.lives)) ui.lives = 'all';
registerLikes('bow', (id) => { const h = homes?.find((x) => x.id === id); return h ? { title: h.owner, sub: `${h.acres} ac (~${h.woodsAc} ac woods) · ${h.site ? `${h.site}, ` : ''}${h.town}, ${h.state}` } : { title: id }; },
  (id) => { const h = homes?.find((x) => x.id === id); return h ? card(h) : null; });
window.addEventListener('likes:change', () => { if (homes) render(); });

function noCard(t) { return t.replace(/There’s a reply card and a stamped envelope in here if that’s easiest, or you can /, 'The easiest way to reach me is to ').replace('Even a “no” on the reply card helps us', 'Even a quick “no” by text helps us'); }
registerMail('bow', {
  find: (id) => homes?.find((h) => h.id === id),
  row: (h) => {
    if (!h.mail) return null;
    const text = noCard(track.items[h.id]?.letters?.letter || letterText(h, 'letter'));
    return { name: envName(h), env: mailBlock(h), line1: h.careOf ? `c/o ${h.careOf}` : h.mail.street, line2: h.careOf ? h.mail.street : '', city: h.mail.city, state: h.mail.state, zip: h.mail.zip, county: h.county, letter: text.slice(Math.max(0, text.indexOf(salutation(h)))) };
  },
  page: async (h) => `<div class="letter">${esc(noCard(track.items[h.id]?.letters?.letter || letterText(h, 'letter'))).replace(/^(Would you ever .+\?)$/m, '<b>$1</b>')}</div><div class="letter back">${await parcelMapHtml(h).catch(() => '')}${photoRow(me(), { town: true })}</div>`,
  markSent: (h) => setStatus(h.id, 'mailed'),
});

// Same passphrase as Landowners: if that tab is unlocked on this phone, this one opens too.
const remembered = localStorage.getItem(PASS_KEY) || new URLSearchParams(location.hash.slice(1)).get('land');
if (remembered) unlock(remembered);

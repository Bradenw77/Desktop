// Network tab: ways to hear about land and leases around Olar & Denmark from far away.
// data/network.json holds business and public-office listings only; data/bulletin.json is the
// SC Market Bulletin's land and hunting ads, refreshed daily. Call notes stay in this phone's localStorage.
import { report, isNew } from './seen.js';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NOTES_KEY = 'leaseScout.network.v1';
const notes = (() => { try { return JSON.parse(localStorage.getItem(NOTES_KEY)) || {}; } catch { return {}; } })();
const saveNotes = () => localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
const me = () => { try { return JSON.parse(localStorage.getItem('leaseScout.land.v1'))?.me || {}; } catch { return {}; } };
const toast = (m) => { const t = $('#toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800); };
const tel = (p) => `tel:${String(p).replace(/[^\d+]/g, '')}`;
const mapUrl = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
const searchUrl = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;
const NEAR = ['Bamberg', 'Barnwell', 'Allendale', 'Hampton', 'Orangeburg', 'Aiken', 'Colleton', 'Calhoun'];

const GROUPS = [
  ['all', 'All'], ['office', 'Ag & land offices'], ['forester', 'Foresters'], ['processor', 'Deer processors'],
  ['taxidermy', 'Taxidermy'], ['store', 'Feed & farm stores'], ['shop', 'Gun & outdoor shops'], ['club', 'DU / NWTF'],
];
let data = null, bulletin = null, group = 'all', draft = 'facebook';

// ---------- what to say ----------
function script(c) {
  const m = me();
  const name = m.name || '[your name]';
  const open = `"Hi, my name is ${name}. My dad and I are looking for a place to deer hunt around Olar and Denmark: just the two of us, no club, no dogs.`;
  const close = `Could I leave my number in case something comes up? It's ${m.phone || '[your phone]'}."`;
  const by = {
    office: `${open} I know you work with a lot of landowners and farmers in the county. Has anyone mentioned wanting a hunting tenant, or is there someone I should talk to? I'd also be glad to put a card on your bulletin board if you have one. ${close}`,
    forester: `${open} Do you manage any tracts in Bamberg or Barnwell County where the owner might lease the hunting rights, or one where the lease is coming open? We'd carry insurance naming the owner and help keep an eye on the timber. ${close}`,
    processor: `${open} You see just about every hunter and club in the area. Do you know any club with an opening, or a landowner who's lost their lease hunters? ${close}`,
    taxidermy: `${open} You probably know which places are growing good deer. Do you know any landowner or club that might have room for two more? ${close}`,
    store: `${open} Would it be OK to pin a card on your bulletin board? And if you know a farmer who's mentioned leasing out the hunting, I'd love to hear about it. ${close}`,
    shop: `${open} Do you know any club with an opening this year, or anybody with land who's talked about leasing it? ${close}`,
    club: `${open} When is your next banquet near Bamberg, Barnwell or Orangeburg? I'd like to come and meet folks. ${close}`,
  };
  return (by[c.group] || by.office) + '\n\nIf yes → get a name and number, ask how they know the person, and say who sent you when you call.\nIf no → "Thanks anyway. If you hear of anything, I\'d really appreciate a call."';
}

// ---------- call list ----------
function contactCard(c) {
  const n = notes[c.name] || {};
  const where = c.address ? `${c.name}, ${c.address}` : `${c.name} ${c.group === 'club' ? '' : 'near Denmark, SC'}`;
  return `<article class="card net" data-name="${esc(c.name)}">
    <h3>${esc(c.name)}</h3>
    <div class="meta">${esc([c.address, c.hours].filter(Boolean).join(' · '))}${n.called ? ` · <span class="status-pill s-talking">Called ${esc(n.called)}</span>` : ''}</div>
    <p class="small" style="margin:6px 0 0">${esc(c.why)}</p>
    <div class="btns">
      ${c.phone ? `<a class="primary" href="${tel(c.phone)}">Call ${esc(c.phone)}</a>` : `<a class="primary" href="${mapUrl(where)}" target="_blank" rel="noopener">Find number</a>`}
      ${c.email ? `<a href="mailto:${esc(c.email)}">Email</a>` : ''}
      ${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">Website</a>` : c.address ? `<a href="${mapUrl(where)}" target="_blank" rel="noopener">Map</a>` : ''}
      <button data-net="script">What to say</button>
    </div>
    <div class="net-more" hidden>
      <pre class="script">${esc(script(c))}</pre>
      <label class="small">Notes (who you talked to, what they said)
        <textarea data-net="note" rows="3">${esc(n.text || '')}</textarea></label>
      <div class="btns"><button data-net="called">${n.called ? 'Called again today' : 'Mark called today'}</button></div>
    </div>
    <div class="small muted" style="margin-top:6px">Source: ${esc(c.source || 'web listing')}${c.phone ? '' : ' · no number found: the map link shows it'}</div>
  </article>`;
}

function renderCalls() {
  const chips = $('#netGroups');
  const counts = Object.fromEntries(GROUPS.map(([k]) => [k, k === 'all' ? data.contacts.length : data.contacts.filter((c) => c.group === k).length]));
  chips.innerHTML = GROUPS.filter(([k]) => counts[k]).map(([k, label]) => `<button data-v="${k}" aria-pressed="${k === group}">${esc(label)}<i>${counts[k]}</i></button>`).join('');
  const list = data.contacts.filter((c) => group === 'all' || c.group === group);
  const called = data.contacts.filter((c) => notes[c.name]?.called).length;
  $('#netCallCount').textContent = `${called} of ${data.contacts.length} called · list from ${data.updated}`;
  $('#netCalls').innerHTML = list.map(contactCard).join('');
}

// ---------- Market Bulletin ads ----------
const KIND = { wanted: ['Hunters wanting land', 'warn'], hunting: ['Hunting land', 'good'], lease: ['Land for lease', 'good'], land: ['Owner selling land', ''] };
function renderBulletin() {
  const box = $('#netBulletin');
  if (!bulletin?.ads?.length) { box.innerHTML = '<div class="empty">No land or hunting ads in recent issues.</div>'; return; }
  report('network', bulletin.ads.map((a) => a.key));
  // Where the land is: a county named in the ad ("80.2A EDGEFIELD CO", "hunting in Barnwell"), else the advertiser's county.
  const near = (a) => {
    const said = `${a.heading} ${a.text}`;
    const named = [...said.matchAll(/\b([A-Z][A-Za-z]+)\s+(?:CO|Co|County|Counties|Co's)\b/g)].map((m) => m[1].toLowerCase());
    const mentions = NEAR.filter((c) => said.toLowerCase().includes(c.toLowerCase()));
    if (mentions.length) return true;
    return named.length ? false : NEAR.some((c) => c.toLowerCase() === String(a.county).toLowerCase());
  };
  const ads = [...bulletin.ads].sort((a, b) => near(b) - near(a) || b.lastIssue.localeCompare(a.lastIssue));
  const latest = bulletin.issues?.[0];
  $('#netBulletinMeta').innerHTML = `Checked daily · ${bulletin.issues?.length || 0} latest issues read${latest ? ` · newest ${esc(latest.date)} (<a href="${esc(latest.url)}" target="_blank" rel="noopener">PDF</a>)` : ''}`;
  box.innerHTML = ads.map((a) => {
    const [label, cls] = KIND[a.kind] || [a.kind, ''];
    return `<article class="card">
      <div class="tags">${isNew('network', a.key) ? '<span class="tag new">NEW</span>' : ''}<span class="tag ${cls}">${esc(label)}</span>${near(a) ? '<span class="tag star">Near Olar/Denmark</span>' : ''}<span class="tag">${esc(a.lastIssue)}</span></div>
      <h3 style="margin-top:6px">${esc(a.heading)}</h3>
      <p class="small" style="margin:4px 0">${esc(a.text)}</p>
      <div class="meta">${esc(a.name)} · ${esc(a.county)} County</div>
      <div class="btns"><a class="primary" href="${tel(a.phone)}">Call ${esc(a.phone)}</a><a href="sms:${esc(a.phone.replace(/\D/g, ''))}">Text</a><a href="${esc(a.url)}" target="_blank" rel="noopener">Issue PDF</a></div>
      ${a.kind === 'wanted' ? '<div class="small muted" style="margin-top:6px">Another hunter looking for land: competition, but also someone to team up with on a bigger lease.</div>' : ''}
    </article>`;
  }).join('');
}

// ---------- ads to post ----------
const DRAFTS = [['facebook', 'Facebook group'], ['short', 'Short local post'], ['bulletin', 'Market Bulletin'], ['gon', 'GON / Craigslist'], ['card', 'Bulletin-board card'], ['resume', 'Hunter résumé']];
function draftText(kind) {
  const m = me();
  const name = m.name || '[Your name]';
  const dad = m.dad || '[Dad’s name]';
  const town = m.town || '[your town]';
  const phone = m.phone || '[phone]';
  const area = 'Bamberg / Barnwell / Orangeburg area (Olar, Denmark, Ehrhardt, Blackville)';
  const offer = [
    'Just the two of us: no club, no dogs, no crowds',
    'Long-term, paid up front, simple written lease',
    'Hunting-lease liability insurance naming the owner',
    'Your rules on gates, roads, timber and seasons',
    'Help with roads, fences, posting and food plots',
    'Another set of eyes: we report trespassing, dumping and storm damage',
  ];
  switch (kind) {
    case 'facebook':
      return `Looking for hunting land to lease – ${area}\n\nMy dad and I are looking for 50–300 acres to lease for deer and turkey hunting. What we offer:\n${offer.map((o) => `• ${o}`).join('\n')}\n\nWe'd also join a small, quiet club with an opening. If you have land or know someone who does, please message me or call/text ${phone}. Thank you!`;
    case 'short':
      return `Does anyone around Olar, Denmark or Barnwell have land they'd lease for hunting, or know someone who might? Father and son, two hunters only, insured, pay up front, and we'll help keep the place up. Call/text ${phone}. Thanks!`;
    case 'bulletin':
      return `WANT LAND TO LEASE\nfor deer hunting in Bamberg or Barnwell Co, 2 resp hunters, insured, long term, will help w/upkeep\n${name}\n[your county]\n${phone}\n\n(Send with your full mailing address and county: they need it for their records but don't print it.)`;
    case 'gon':
      return `TITLE: WANTED: Hunting lease, Bamberg/Barnwell Co SC – father & son, 2 hunters\n\nLooking for 50–300 acres in the ${area} to lease for deer and turkey. ${offer.slice(0, 4).join('. ')}. Also open to a small club with an opening. Call/text ${phone}.`;
    case 'card':
      return `HUNTING LAND WANTED\n\nFather & son looking to lease land for deer hunting near Olar, Denmark, Bamberg or Barnwell.\n\n${offer.slice(0, 4).map((o) => `• ${o}`).join('\n')}\n\nAny size from 50 acres up. Call or text:\n${name} · ${phone}`;
    case 'resume':
      return `HUNTER RÉSUMÉ\n\n${name} and ${dad}, ${town}\n${phone}${m.email ? ` · ${m.email}` : ''}\n\nAbout us\n• [Years hunting], father and son, still-hunt and stand hunt for deer and turkey\n• SC hunter education: [card #/year]\n• No violations; happy to share our SCDNR license numbers\n\nWhat we offer the landowner\n${offer.map((o) => `• ${o}`).join('\n')}\n\nReferences\n• [Past landowner or club president, phone]\n• [Second reference, phone]\n\nWe're happy to meet at the property, show our insurance and sign your lease or ours.`;
    default: return '';
  }
}
function renderDraft() {
  $('#netDraftKinds').innerHTML = DRAFTS.map(([k, label]) => `<button data-v="${k}" aria-pressed="${k === draft}">${esc(label)}</button>`).join('');
  const saved = notes.__drafts?.[draft];
  $('#netDraft').value = saved || draftText(draft);
  $('#netDraftHint').textContent = me().phone ? '' : 'Tip: fill in "Your info" on the Landowners tab and your name and phone go into these drafts.';
}

// ---------- where to post, papers, events, mail ----------
const linkRow = (x) => `<li><b>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>` : esc(x.name)}</b>${x.phone ? ` · <a href="${tel(x.phone)}">${esc(x.phone)}</a>` : ''}${x.search ? ` · <a href="${searchUrl(x.search)}" target="_blank" rel="noopener">look up</a>` : ''}<br><span class="small">${esc(x.how)}</span></li>`;
function renderStatic() {
  $('#netPosts').innerHTML = `<ul class="about-list">${data.posts.map(linkRow).join('')}</ul>`;
  $('#netPapers').innerHTML = `<ul class="about-list">${data.papers.map(linkRow).join('')}</ul>`;
  $('#netEvents').innerHTML = data.events.map((e) => `<article class="card"><div class="tags"><span class="tag">${esc(e.when)}</span></div>
    <h3 style="margin-top:6px">${esc(e.name)}</h3><p class="small" style="margin:4px 0">${esc(e.note)}</p>
    <div class="btns"><a href="${searchUrl(e.search)}" target="_blank" rel="noopener">Find this year's date</a></div></article>`).join('');
  $('#netMail').innerHTML = `<ul class="about-list">${data.mail.map((x) => `<li><b><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a></b><br><span class="small">${esc(x.how)}</span></li>`).join('')}</ul>`;
}

function renderFarms() {
  $('#netFarms').innerHTML = `
    <p class="small">Farmers are the best lease leads: they own the fields deer feed in, and many have never been asked. Three ways in:</p>
    <div class="btns"><button class="primary" id="netFarmBtn">Farm owners near Olar</button><a href="https://agriculture.sc.gov/sc-farm-link" target="_blank" rel="noopener">SC Farm Link</a></div>
    <ul class="about-list">
      <li><b>Farm owners near Olar:</b> opens the Landowners tab filtered to farms (farm names, or tracts that are 30%+ crop or pasture fields) within 15 miles of Olar. Write or call them like any landowner.</li>
      <li><b>SC Farm Link</b> (803-734-2210): the state's program that connects landowners with people looking for land. Fill out the farm-seeker form, say you want hunting rights, and ask the coordinator about acreage in Bamberg and Barnwell.</li>
      <li><b>Farm Service Agency offices</b> in Bamberg and Barnwell (on the Call list): every farmer goes there; ask about a bulletin board for your card.</li>
      <li><b>Market Bulletin ads</b> below: farmers post land for lease and for sale there.</li>
    </ul>`;
  $('#netFarmBtn').onclick = () => window.dispatchEvent(new CustomEvent('network:farms', { detail: { near: 'Olar, SC', radius: 15 } }));
}

function printText(text, card) {
  let area = $('#printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  const tabs = card ? `<div class="tabs-tear">${Array.from({ length: 8 }, () => `<span>${esc(me().name || 'Name')}<br>${esc(me().phone || 'Phone')}</span>`).join('')}</div>` : '';
  area.innerHTML = `<div class="letter${card ? ' flyer' : ''}">${esc(text)}${tabs}</div>`;
  window.print();
}

// ---------- wiring ----------
document.addEventListener('click', (e) => {
  const g = e.target.closest('#netGroups button');
  if (g) { group = g.dataset.v; renderCalls(); return; }
  const d = e.target.closest('#netDraftKinds button');
  if (d) { draft = d.dataset.v; renderDraft(); return; }
  const b = e.target.closest('[data-net]');
  if (!b || b.tagName === 'TEXTAREA') return;
  const card = b.closest('.card.net');
  const name = card?.dataset.name;
  if (b.dataset.net === 'script') { const more = $('.net-more', card); more.hidden = !more.hidden; }
  if (b.dataset.net === 'called') { notes[name] = { ...(notes[name] || {}), called: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }; saveNotes(); renderCalls(); toast('Marked called'); }
});
document.addEventListener('input', (e) => {
  if (e.target.matches('textarea[data-net=note]')) {
    const name = e.target.closest('.card.net').dataset.name;
    notes[name] = { ...(notes[name] || {}), text: e.target.value }; saveNotes();
  }
  if (e.target.id === 'netDraft') { notes.__drafts = { ...(notes.__drafts || {}), [draft]: e.target.value }; saveNotes(); }
});
$('#netCopy').onclick = () => navigator.clipboard.writeText($('#netDraft').value).then(() => toast('Copied'), () => toast('Copy failed'));
$('#netShare').onclick = () => { if (navigator.share) navigator.share({ text: $('#netDraft').value }).catch(() => {}); else toast('Sharing not supported here'); };
$('#netPrint').onclick = () => printText($('#netDraft').value, draft === 'card');
$('#netReset').onclick = () => { if (notes.__drafts) delete notes.__drafts[draft]; saveNotes(); renderDraft(); };
$('#netCsv').onclick = () => window.dispatchEvent(new CustomEvent('network:mailcsv'));
// Refill drafts with "Your info" whenever the tab is opened.
document.querySelector('[data-go=network]')?.addEventListener('click', () => { if (data) renderDraft(); });

async function load() {
  const [n, b] = await Promise.all([
    fetch('data/network.json', { cache: 'no-cache' }).then((r) => r.json()),
    fetch('data/bulletin.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  data = n; bulletin = b;
  renderCalls(); renderBulletin(); renderFarms(); renderDraft(); renderStatic();
}
load().catch((e) => { $('#netCalls').innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`; });

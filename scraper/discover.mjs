#!/usr/bin/env node
// Weekly discovery: find regional forestry consultants, TIMOs, lease brokers, county lease bids and forums in
// SC/GA/AL/TN that aren't in data/sources.json yet, probe each one, and append the promising ones for review.
//
// Two channels:
//   1. Contors per-state "places to find a hunting lease" directories (no key needed, curated, updated often).
//   2. Web search: Brave Search API if BRAVE_API_KEY is set (free tier is plenty), else best-effort Bing via Chromium.
// New entries get scrapable:false and review:"pending" — nothing is scraped until a person flips it on.
// Flags: --dry   --max=N (new entries per run, default 15)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launch, goto, sleep } from './lib/browser.mjs';
import { STATE_NAMES } from './lib/normalize.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = path.join(ROOT, 'data/sources.json');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const MAX_NEW = Number(args.max || 15);
const STATES = ['AL', 'GA', 'SC', 'TN'];
const log = (...m) => console.log(...m);

const QUERIES = [
  '{state} forestry consultant hunting leases available',
  '{state} timber company hunting lease available tracts',
  '{state} hunting lease tracts for lease timberland',
  '{state} hunting club openings members wanted {year}',
  '{state} county hunting lease bid',
  '{state} timberland investment hunting lease program',
  '{state} land and timber "hunting leases"',
];

// Hosts that are never lease sources (social, big media, sale-only land portals, the spam farms seen in research).
const BLOCK = [
  'facebook.com', 'instagram.com', 'youtube.com', 'tiktok.com', 'twitter.com', 'x.com', 'pinterest.com', 'reddit.com',
  'wikipedia.org', 'amazon.com', 'mapquest.com', 'yelp.com', 'linkedin.com', 'indeed.com', 'issuu.com', 'scribd.com',
  'landwatch.com', 'land.com', 'landsofamerica.com', 'landflip.com', 'mossyoakproperties.com', 'zillow.com', 'realtor.com',
  'landandfarm.com', 'crexi.com', 'acrevalue.com', 'landbrokermls.com', 'whitetailproperties.com',
  'outdoorlife.com', 'fieldandstream.com', 'realtree.com', 'bing.com', 'microsoft.com', 'duckduckgo.com', 'google.com',
];
const BLOCK_SUFFIX = ['.pages.dev', '.mobi', '.ro', '.de', '.pl', '.in', '.ru', '.cn', '.edu'];

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
/** Registrable-ish domain: huntingleases.legacywildlife.com → legacywildlife.com (good enough for .com/.org/.net). */
const baseOf = (h) => (h ? h.split('.').slice(-2).join('.') : h);
// To reject a candidate for good, keep its entry in sources.json with "rejected": true (scrapable stays false).
const blocked = (h) => !h || BLOCK.some((b) => h === b || h.endsWith(`.${b}`)) || BLOCK_SUFFIX.some((s) => h.endsWith(s));

async function braveSearch(q, key) {
  const r = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=10&country=us`, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': key },
  });
  if (!r.ok) throw new Error(`Brave HTTP ${r.status}`);
  const j = await r.json();
  return (j.web?.results || []).map((x) => ({ url: x.url, title: x.title, snippet: x.description || '' }));
}

async function bingSearch(page, q) {
  await goto(page, `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=en-US&cc=US`, { settle: 1500 });
  return page.$$eval('li.b_algo', (xs) => xs.map((x) => ({
    url: x.querySelector('h2 a')?.href,
    title: x.querySelector('h2')?.innerText || '',
    snippet: x.querySelector('.b_caption p, p')?.innerText || '',
  })).filter((x) => x.url));
}

async function contorsDirectory(page) {
  const out = [];
  for (const st of STATES) {
    const slug = STATE_NAMES[st].toLowerCase().replace(/ /g, '-');
    try {
      await goto(page, `https://contors.com/leases/${slug}/`, { settle: 2000 });
      // "Show all" expanders, if present
      for (const b of await page.locator('button, a', { hasText: /^Show all/i }).all()) await b.click().catch(() => {});
      const anchors = await page.$$eval('a', (as) => as.map((a) => ({ url: a.href, text: (a.innerText || '').replace(/\s+/g, ' ').trim() })));
      const cards = anchors.filter((a) => /^(Utilities & public programs|Timber & land managers|Lease marketplaces)/.test(a.text));
      for (const c of cards) {
        const names = anchors.filter((a) => a.url === c.url && a.text && a.text !== c.text && !/^visit site$/i.test(a.text));
        const name = names.sort((a, b) => a.text.length - b.text.length)[0]?.text || c.text.slice(0, 80);
        out.push({ url: c.url, title: name, snippet: c.text.slice(0, 300), states: [st], via: 'contors' });
      }
      await sleep(1500);
    } catch (e) {
      log(`  contors ${st}: ${e.message.split('\n')[0]}`);
    }
  }
  return out;
}

const LEASE_TERMS = /hunting lease|hunt lease|recreational lease|lease (is |are )?available|available leases?|for lease|club (is )?(seeking|looking for) members|memberships? (available|open)|\bRLU\b|per acre|\/acre|acres/gi;

/** Load a candidate, decide whether it looks like a live lease source. Exported for tests. */
export function assess(text, title = '') {
  const t = `${title}\n${text}`;
  const hits = (t.match(LEASE_TERMS) || []).length;
  const states = STATES.filter((s) => new RegExp(`\\b${STATE_NAMES[s]}\\b|,\\s*${s}\\b`).test(t));
  const login = /log ?in|sign ?in|create (an )?account|members only/i.test(t);
  const wall = /captcha|verify you are human|just a moment|access denied|checking your browser/i.test(t);
  const forum = /\bthreads?\b.*\breplies\b|\bforums?\b|\bposted by\b|\bjoined\b.*\bmessages\b/i.test(t);
  const waitlist = /wait(ing)? ?list|notify me|email (me )?notification|check back|coming soon|no (tracts|leases|properties) (are )?available|sold out/i.test(t);
  const many = states.length >= 3 || /\b(nationwide|all 50 states)\b/i.test(t);
  const type = forum ? 'forum' : many && /marketplace|browse|listings/i.test(t) ? 'aggregator' : waitlist ? 'waitlist' : 'public';
  const score = hits * 2 + states.length * 3 + (waitlist ? 2 : 0) - (wall ? 10 : 0);
  return { hits, states, login, wall, type, score };
}

async function probe(page, url) {
  try {
    const res = await goto(page, url, { settle: 2000, tries: 1 });
    const title = await page.title();
    const text = (await page.evaluate(() => document.body?.innerText || '')).replace(/\s+/g, ' ').slice(0, 20000);
    return { ok: true, status: res?.status() ?? 0, title, text };
  } catch (e) {
    return { ok: false, error: e.message.split('\n')[0] };
  }
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

async function main() {
  const doc = JSON.parse(await readFile(SOURCES, 'utf8'));
  const knownHosts = new Set(doc.sources.map((s) => baseOf(hostOf(s.url))));
  // Domains mentioned in notes count as known too (e.g. mirrors of a tracked portal).
  for (const s of doc.sources) for (const m of (s.notes || '').matchAll(/\b([a-z0-9-]+\.(?:com|net|org|co|io))\b/gi)) knownHosts.add(m[1].toLowerCase());
  const year = new Date().getFullYear();
  const { browser, context } = await launch();
  const page = await context.newPage();
  const candidates = new Map(); // host → candidate

  const add = (c) => {
    const h = hostOf(c.url);
    if (blocked(h) || knownHosts.has(baseOf(h)) || candidates.has(baseOf(h))) return;
    candidates.set(baseOf(h), { ...c, host: h });
  };

  try {
    log('Channel 1: Contors state directories');
    for (const c of await contorsDirectory(page)) add(c);
    log(`  ${candidates.size} unseen hosts so far`);

    log(`Channel 2: web search via ${process.env.BRAVE_API_KEY ? 'Brave Search API' : 'Bing (best effort, no BRAVE_API_KEY)'}`);
    for (const st of STATES) {
      for (const tpl of QUERIES) {
        const q = tpl.replace('{state}', STATE_NAMES[st]).replace('{year}', year);
        try {
          const rs = process.env.BRAVE_API_KEY ? await braveSearch(q, process.env.BRAVE_API_KEY) : await bingSearch(page, q);
          for (const r of rs) add({ ...r, states: [st], via: process.env.BRAVE_API_KEY ? 'brave' : 'bing', query: q });
        } catch (e) {
          log(`  search "${q}": ${e.message.split('\n')[0]}`);
        }
        await sleep(process.env.BRAVE_API_KEY ? 1100 : 2500);
      }
    }
    log(`  ${candidates.size} unseen hosts to probe`);

    const accepted = [];
    for (const c of candidates.values()) {
      if (accepted.length >= MAX_NEW) break;
      const p = await probe(page, c.url);
      if (!p.ok) { log(`  ✗ ${c.host}: ${p.error}`); continue; }
      const a = assess(p.text, p.title);
      const states = [...new Set([...a.states, ...(c.via === 'contors' ? c.states : [])])].filter((s) => STATES.includes(s));
      const keep = a.score >= 10 && a.hits >= 3 && states.length > 0;
      log(`  ${keep ? '✓' : '·'} ${c.host} score=${a.score} hits=${a.hits} states=${states.join('/')}`);
      if (!keep) continue;
      accepted.push({
        id: slug(c.host),
        name: (c.via === 'contors' ? c.title : p.title || c.title || c.host).replace(/\s+[|–-]\s+.*$/, '').slice(0, 90),
        url: c.url,
        states,
        type: a.type,
        category: 'discovered',
        scrapable: false,
        strategy: 'watch',
        review: 'pending',
        discovered: new Date().toISOString().slice(0, 10),
        discoveryScore: a.score,
        notes: [
          `Found by weekly discovery via ${c.via}${c.query ? ` ("${c.query}")` : ''}.`,
          a.wall ? 'Looks like a bot wall.' : '',
          a.login ? 'Mentions a login or account.' : '',
          `Snippet: ${(c.snippet || p.text.slice(0, 200)).replace(/\s+/g, ' ').slice(0, 240)}`,
          'To scrape: review it, then set scrapable:true (the "watch" strategy flags page changes) or write a strategy.',
        ].filter(Boolean).join(' '),
      });
      await sleep(1000);
    }

    if (!accepted.length) { log('No new sources this week.'); return; }
    doc.sources.push(...accepted);
    doc.lastDiscovery = new Date().toISOString();
    if (!args.dry) await writeFile(SOURCES, `${JSON.stringify(doc, null, 2)}\n`);
    log(`\nAppended ${accepted.length} source(s) for review:\n${accepted.map((a) => `  + ${a.name} (${a.states.join('/')}) ${a.url}`).join('\n')}`);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });

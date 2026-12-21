// SC Market Bulletin (SC Dept of Agriculture, free, twice a month): pulls the classified ads about
// hunting land, land for lease and owner-sold land out of the last few issues' PDFs.
// robots.txt allows /market-bulletin/ and /wp-content/uploads/ with Crawl-delay 3. Needs pdftotext (poppler-utils).
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data/bulletin.json');
const PAGE = 'https://agriculture.sc.gov/market-bulletin/';
const UA = 'lease-scout-landfinder/1.0 (+https://github.com/Bradenw77/Desktop)';
const ISSUES = 4;
const KEEP_DAYS = 150;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONE = /\b\d{3}-\d{3}-\d{4}\b/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "MB2026_December3_web.pdf" -> "2026-12-03" */
export function issueDate(url) {
  const m = url.match(/MB(\d{4})_([A-Za-z]+?)(\d{1,2})(?:_|\.)/);
  if (!m) return null;
  const mi = MONTHS.findIndex((x) => x.toLowerCase().startsWith(m[2].toLowerCase().slice(0, 3)));
  return mi < 0 ? null : `${m[1]}-${String(mi + 1).padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

/** Split pdftotext output into classified ads: a block of lines ending with a phone number. */
export function parseAds(text) {
  const ads = [];
  for (const block of text.replace(/\f/g, '\n\n').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((s) => s.trim()).filter(Boolean);
    if (lines.length < 3 || lines.length > 12) continue;
    const phone = lines[lines.length - 1].match(PHONE)?.[0];
    if (!phone || !/^[\d\s()-]+$/.test(lines[lines.length - 1])) continue;
    const heading = lines[0];
    if (heading !== heading.toUpperCase() || !/[A-Z]/.test(heading)) continue;
    const county = lines[lines.length - 2];
    const name = lines[lines.length - 3];
    const body = lines.slice(1, -3).join(' ').replace(/-\s+(?=[a-z])/g, '').replace(/\s+/g, ' ');
    const all = `${heading} ${body}`;
    let kind = null;
    if (/^WANT/.test(heading)) { if (/hunt/i.test(all) && /(land|lease|acre|club)/i.test(all)) kind = 'wanted'; }
    else if (/hunt/i.test(all) && /(lease|rent|club|member|land|acre|\d+\s?A\b)/i.test(all)) kind = 'hunting';
    else if (/(FOR LEASE|FOR RENT)/.test(heading) && /(LAND|ACRE|FARM|\d+\s?A\b|TRACT|TIMBER|WOOD|PASTURE)/.test(heading)) kind = 'lease';
    else if (/^\d+(\.\d+)?\s?A\b/.test(heading) || /^\d+ ACRES?\b/.test(heading)) kind = 'land';
    if (!kind) continue;
    if (/^\d+$/.test(county) || county.length > 30) continue;
    const acres = +(heading.match(/^(\d+(?:\.\d+)?)\s?A/)?.[1] || all.match(/(\d+(?:\.\d+)?)\s?(?:acres?|ac)\b/i)?.[1] || 0) || null;
    ads.push({ kind, heading, text: body, name, county, phone, acres });
  }
  return ads;
}

async function get(url, as = 'text') {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return as === 'buf' ? Buffer.from(await res.arrayBuffer()) : res.text();
}

async function main() {
  const prev = JSON.parse(await readFile(OUT, 'utf8').catch(() => '{"ads":[],"issues":[]}'));
  const html = await get(PAGE);
  const urls = [...new Set(html.match(/https:\/\/agriculture\.sc\.gov\/wp-content\/uploads\/\d{4}\/\d{2}\/MB\d{4}_[A-Za-z0-9_]+\.pdf/g) || [])]
    .map((u) => ({ url: u, date: issueDate(u) })).filter((x) => x.date)
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, ISSUES);
  if (!urls.length) throw new Error('no Market Bulletin PDFs found on the page');
  const dir = await mkdtemp(path.join(tmpdir(), 'mb-'));
  const now = new Date().toISOString();
  const byKey = new Map((prev.ads || []).map((a) => [a.key, a]));
  const issues = [];
  try {
    for (const { url, date } of urls) {
      await sleep(3500);
      const file = path.join(dir, path.basename(url));
      await writeFile(file, await get(url, 'buf'));
      const { stdout } = await run('pdftotext', [file, '-'], { maxBuffer: 64 << 20 });
      const ads = parseAds(stdout);
      issues.push({ date, url, ads: ads.length });
      console.log(`${date}: ${ads.length} land/hunting ads`);
      for (const a of ads) {
        const key = `${a.heading}|${a.phone}`.toLowerCase();
        const old = byKey.get(key);
        byKey.set(key, { ...a, key, issue: date, url, firstSeen: old?.firstSeen || now, firstIssue: old?.firstIssue && old.firstIssue < date ? old.firstIssue : date, lastIssue: old?.lastIssue && old.lastIssue > date ? old.lastIssue : date });
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  const ads = [...byKey.values()].filter((a) => a.lastIssue >= cutoff).sort((a, b) => b.lastIssue.localeCompare(a.lastIssue) || a.kind.localeCompare(b.kind));
  await writeFile(OUT, JSON.stringify({ generated: now, source: PAGE, issues, ads }, null, 1) + '\n');
  console.log(`wrote ${ads.length} ads`);
  // Phone alert: heading and county only (no names or numbers from the ads).
  const fresh = ads.filter((a) => a.firstSeen === now && (prev.ads || []).length);
  if (fresh.length) {
    const { notifyList } = await import('../lib/alert.mjs');
    await notifyList('Market Bulletin ads', fresh, 'network', (a) => `${a.kind === 'wanted' ? 'Wanted: ' : ''}${a.heading}${a.acres ? `, ${a.acres} ac` : ''}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });

#!/usr/bin/env node
// Daily scrape: every scrapable source → normalize → score → dedupe into data/listings.json → alert on new matches.
// Flags: --only=id,id   --no-alert   --dry (don't write files)
//        --rescore  (no scraping: re-score data/listings.json after editing config/criteria.json)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launch } from './lib/browser.mjs';
import { makeListing } from './lib/normalize.mjs';
import { compileCriteria, scoreListing } from './lib/score.mjs';
import { notify } from './lib/alert.mjs';
import { MAX_AGE_DAYS as GON_MAX_AGE, postedDate } from './sources/gon.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = (f) => path.join(ROOT, f);
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const log = (...m) => console.log(...m);

const readJson = async (f, dflt) => { try { return JSON.parse(await readFile(P(f), 'utf8')); } catch { return dflt; } };
const writeJson = (f, v) => (args.dry ? Promise.resolve() : writeFile(P(f), `${JSON.stringify(v, null, 2)}\n`));

const strategies = {
  weyerhaeuser: () => import('./sources/weyerhaeuser.mjs'),
  rayonier: () => import('./sources/rayonier.mjs'),
  orbis: () => import('./sources/orbis.mjs'),
  westervelt: () => import('./sources/westervelt.mjs'),
  larson: () => import('./sources/larson.mjs'),
  afm: () => import('./sources/afm.mjs'),
  huntinglocator: () => import('./sources/huntinglocator.mjs'),
  basecamp: () => import('./sources/basecamp.mjs'),
  gon: () => import('./sources/gon.mjs'),
  watch: () => import('./sources/watch.mjs'),
};

function withTimeout(p, ms, label) {
  let timer;
  const t = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${label} timed out after ${ms / 1000}s`)), ms); });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

async function main() {
  const now = new Date();
  const nowIso = now.toISOString();
  const { sources } = await readJson('data/sources.json', { sources: [] });
  const criteria = await readJson('config/criteria.json');
  const crit = compileCriteria(criteria);
  const wantedAll = [...criteria.states.primary, ...criteria.states.secondary];
  const store = await readJson('data/listings.json', { updated: null, listings: [] });
  const watch = await readJson('data/watch.json', {});
  const known = new Map(store.listings.map((l) => [l.id, l]));
  const seeding = store.listings.length === 0;

  if (args.rescore) {
    const listings = store.listings.map((l) => ({ ...l, score: scoreListing(l, crit, now) }));
    await writeJson('data/listings.json', { ...store, listings });
    log(`Re-scored ${listings.length} listings: ${listings.filter((l) => l.active && l.score.match).length} active matches.`);
    return;
  }

  const only = args.only ? String(args.only).split(',') : null;
  const todo = sources.filter((s) => s.scrapable && s.strategy && strategies[s.strategy] && (!only || only.includes(s.id)));
  log(`Scraping ${todo.length} sources…`);

  const status = { runAt: nowIso, sources: {} };
  const fresh = new Map(); // id → normalized listing
  const okSources = new Set();
  const incomplete = new Map(); // source id → states it could not read this run
  const pageChanges = [];
  const { browser, context } = await launch();

  try {
    for (const source of todo) {
      const t0 = Date.now();
      const wanted = source.states.filter((s) => wantedAll.includes(s));
      try {
        const mod = await strategies[source.strategy]();
        const res = await withTimeout(mod.scrape({ context, source, wanted, known, log }), 6 * 60_000, source.id);
        if (res && res.watch) {
          const prev = watch[source.id];
          if (!prev) watch[source.id] = { ...res.watch, firstSeen: nowIso, changedAt: null };
          else if (prev.hash !== res.watch.hash) {
            watch[source.id] = { ...res.watch, firstSeen: prev.firstSeen, changedAt: nowIso, previousExcerpt: prev.excerpt };
            pageChanges.push({ id: source.id, name: source.name, url: source.url, excerpt: res.watch.excerpt });
          }
          status.sources[source.id] = { ok: true, kind: 'watch', changed: prev ? prev.hash !== res.watch.hash : false, ms: Date.now() - t0 };
          log(`✓ ${source.id}: watched${prev && prev.hash !== res.watch.hash ? ' — CHANGED' : ''}`);
        } else {
          const rows = (res || []).map(makeListing).filter((l) => l.state && l.title);
          if (res?.incompleteStates?.length) incomplete.set(source.id, new Set(res.incompleteStates));
          for (const l of rows) fresh.set(l.id, l);
          okSources.add(source.id);
          status.sources[source.id] = { ok: true, count: rows.length, ms: Date.now() - t0 };
          log(`✓ ${source.id}: ${rows.length} listings`);
        }
      } catch (e) {
        status.sources[source.id] = { ok: false, error: e.message.split('\n')[0].slice(0, 300), ms: Date.now() - t0 };
        log(`✗ ${source.id}: ${e.message.split('\n')[0]}`);
      }
    }
  } finally {
    await browser.close();
  }

  // Merge into the store.
  let changed = false;
  const newOnes = [];
  for (const l of fresh.values()) {
    const prev = known.get(l.id);
    const score = scoreListing(l, crit, now);
    if (!prev) {
      const rec = { ...l, score, firstSeen: nowIso, active: true };
      known.set(l.id, rec);
      newOnes.push(rec);
      changed = true;
    } else {
      const priceMoved = prev.total !== l.total || prev.perPerson !== l.perPerson || prev.status !== l.status;
      if (priceMoved || !prev.active) changed = true;
      known.set(l.id, { ...prev, ...l, score, firstSeen: prev.firstSeen, active: true, goneAt: undefined });
    }
  }
  // Listings from sources that scraped OK but no longer show them are gone. A source that suddenly returns
  // nothing at all is more likely a flaky page load than a sell-out, so its listings are kept (and expire by term).
  const freshBySource = new Set([...fresh.values()].map((l) => l.source));
  for (const [id, l] of known) {
    if (incomplete.get(l.source)?.has(l.state)) continue;
    if (l.active && okSources.has(l.source) && freshBySource.has(l.source) && !fresh.has(id)) {
      known.set(id, { ...l, active: false, goneAt: nowIso });
      changed = true;
    }
  }
  // GON forum posts: drop repeated "Posted …" prefixes from older runs, and retire posts past GON_MAX_AGE days.
  const gonSources = new Set(sources.filter((x) => x.strategy === 'gon').map((x) => x.id));
  for (const [id, l] of known) {
    if (!gonSources.has(l.source)) continue;
    const text = (l.text || '').replace(/^(Posted \d{4}-\d{2}-\d{2}\.\s*){2,}/, (m) => m.match(/^Posted \d{4}-\d{2}-\d{2}\.\s*/)[0]);
    const posted = postedDate(text);
    const stale = l.active && posted && now - Date.parse(posted) > GON_MAX_AGE * 864e5;
    if (text !== (l.text || '') || stale) {
      known.set(id, { ...l, text, ...(stale ? { active: false, goneAt: nowIso, staleReason: `GON post older than ${GON_MAX_AGE} days` } : {}) });
      changed = true;
    }
  }
  // Re-score everything so term-expiry is current when we do write.
  const listings = [...known.values()].map((l) => ({ ...l, score: scoreListing(l, crit, now) }))
    .sort((a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || '') || b.score.score - a.score.score);

  if (changed) await writeJson('data/listings.json', { updated: nowIso, listings });
  if (pageChanges.length || Object.keys(watch).length !== Object.keys(await readJson('data/watch.json', {})).length) {
    await writeJson('data/watch.json', watch);
  }
  status.summary = { new: newOnes.length, active: listings.filter((l) => l.active).length, wroteListings: changed, pageChanges: pageChanges.length };
  await writeJson('data/status.json', status);

  const alerts = newOnes.filter((l) => l.score.alert).sort((a, b) => b.score.score - a.score.score);
  log(`\n${newOnes.length} new listings, ${alerts.length} new matches ≤ $${criteria.maxPerPerson}/person, ${pageChanges.length} page changes.`);
  if (args['no-alert']) log('Alerts skipped (--no-alert).');
  else if (seeding && process.env.ALERT_ON_SEED !== 'true') log('First run: store seeded without alerts (set ALERT_ON_SEED=true to alert anyway).');
  else await notify(alerts, pageChanges, process.env, log);

  const failed = Object.values(status.sources).filter((s) => !s.ok).length;
  if (failed === todo.length && todo.length) process.exitCode = 1; // everything broke: make the Action red
}

main().catch((e) => { console.error(e); process.exit(1); });

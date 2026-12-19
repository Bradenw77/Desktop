import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileCriteria, scoreListing, termEnd, seasonsMentioned } from '../scraper/lib/score.mjs';
import { makeListing } from '../scraper/lib/normalize.mjs';

const crit = compileCriteria(JSON.parse(readFileSync(new URL('../config/criteria.json', import.meta.url))));
const NOW = new Date('2026-12-19T12:00:00Z');
const L = (o) => makeListing({ source: 't', key: Math.random(), title: 'Lease', state: 'GA', ...o });
const S = (o) => scoreListing(L(o), crit, NOW);

test('budget bands', () => {
  assert.equal(S({ perPerson: 2400 }).budget, 'strong');
  assert.equal(S({ perPerson: 2900 }).budget, 'ok');
  const over = S({ perPerson: 3500 });
  assert.equal(over.budget, 'over');
  assert.equal(over.match, false);
  assert.equal(over.alert, false);
});

test('cheaper strong matches score higher', () => {
  assert.ok(S({ perPerson: 800 }).score > S({ perPerson: 2400 }).score);
});

test('estimate $/person from acres at 1 per 100 ac (timber tracts only)', () => {
  const s = S({ total: 5547.66, acres: 546.03, tract: true });
  assert.equal(s.perPersonEstimated, true);
  assert.equal(s.perPersonEffective, 1109.53);
  assert.equal(s.alert, true);
  // A lodge's "From $1495" on 9,000 acres is not a tract price: no estimate.
  assert.equal(S({ title: 'Lodge from $1495', total: 1495, acres: 9000 }).perPersonEffective, null);
});

test('guided hunts are not leases', () => {
  const g = S({ title: 'We are offering wild hog hunts!', text: 'Each hunt will be $200 per person' });
  assert.equal(g.guided, true);
  assert.equal(g.match, false);
});

test('keywords and guests boost; dog-only filters', () => {
  const base = S({ perPerson: 2000 }).score;
  const s = S({ perPerson: 2000, text: 'QDM club, still hunt only, bow season, hardwood creek bottom, guests allowed' });
  assert.ok(s.score > base);
  assert.ok(s.tags.includes('QDM') && s.tags.includes('guests OK') && s.tags.includes('creek bottom'));
  const dog = S({ perPerson: 1000, text: 'Dog hunting only club' });
  assert.equal(dog.dogOnly, true);
  assert.equal(dog.match, false);
});

test('1 member per 100 acres keyword', () => {
  assert.ok(S({ text: 'we keep it at 1 member per 100 acres' }).tags.includes('1 member per 100'));
});

test('unknown price still matches but never alerts', () => {
  const s = S({ text: 'Club seeking members' });
  assert.equal(s.budget, 'unknown');
  assert.equal(s.match, true);
  assert.equal(s.alert, false);
});

test('TN is secondary; other states never match', () => {
  assert.equal(S({ state: 'TN', perPerson: 1000 }).match, true);
  assert.ok(S({ state: 'TN', perPerson: 1000 }).score < S({ state: 'GA', perPerson: 1000 }).score);
  assert.equal(S({ state: 'MS', perPerson: 1000 }).match, false);
});

test('expired: past term, leased title, or status', () => {
  assert.equal(S({ perPerson: 1000, term: '6/1/2025 to 5/31/2026' }).expired, true);
  assert.equal(S({ perPerson: 1000, term: '6/1/2026 to 5/31/2027' }).expired, false);
  assert.equal(S({ perPerson: 1000, title: 'LEASED - 300 ac Burke Co' }).expired, true);
  assert.equal(S({ perPerson: 1000, status: 'leased' }).match, false);
  assert.equal(termEnd('July 1, 2026 thru June 30, 2027').getFullYear(), 2027);
});

test('"looking for a club" posts are not offers', () => {
  assert.equal(S({ title: 'Looking for hunting club in Harris County GA' }).match, false);
  assert.equal(S({ title: 'Club in Harris County looking for 2 members' }).match, true);
});

test('old-season posts are flagged', () => {
  assert.deepEqual(seasonsMentioned('for the 2025-2026 season and 2026/27'), [2025, 2026]);
  assert.equal(S({ text: 'Accepting members for the 2025-2026 season.' }).staleSeason, true);
  assert.equal(S({ text: 'Openings for the 2027-28 season.' }).staleSeason, false);
  assert.equal(S({ text: 'We are full for the 2021 season.' }).staleSeason, true);
});

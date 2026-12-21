import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePricing, makeListing, findState, parseAcres } from '../scraper/lib/normalize.mjs';
import { parseResults } from '../scraper/sources/orbis.mjs';
import { parseBlock } from '../scraper/sources/larson.mjs';
import { parseCard } from '../scraper/sources/basecamp.mjs';
import { scrub } from '../scraper/sources/westervelt.mjs';
import { mapProduct } from '../scraper/sources/rayonier.mjs';
import { mapClub, mergeClubs } from '../scraper/sources/weyerhaeuser.mjs';
import { postedDate, MAX_AGE_DAYS as GON_MAX_AGE } from '../scraper/sources/gon.mjs';

test('per-person price phrasings', () => {
  assert.equal(parsePricing('840 acres / 7 members - dues approx $2K').perPerson, 2000);
  assert.equal(parsePricing('the membership will be $2,000 with 25 members').perPerson, 2000);
  assert.equal(parsePricing('500 Acres 1500 each 2 spots available').perPerson, 1500);
  assert.equal(parsePricing('$1,250 per member').perPerson, 1250);
  assert.equal(parsePricing('$1800/person').perPerson, 1800);
});

test('member caps ignore openings', () => {
  assert.equal(parsePricing('going to need some 7 members the membership will be $2000 with 25 members').members, 25);
  assert.equal(parsePricing('club 2 members needed').members, null);
  assert.equal(parsePricing('has 2 available memberships. The club has 7 members').members, 7);
  assert.equal(parsePricing('Max Hunters: 2').members, 2);
});

test('per-acre rates become totals when acres are known', () => {
  const l = makeListing({ source: 't', key: 1, title: 'x', text: '546.03 Acres $10.16/Acre including insurance' });
  assert.equal(l.acres, 546.03);
  assert.equal(l.total, 5547.66);
});

test('"$15. 00 an acre" with a stray space is a per-acre rate', () => {
  const l = makeListing({ source: 't', key: 1, title: '157 Acres', text: '157 acres. Property leases for $15. 00 an acre.' });
  assert.equal(l.total, 2355);
});

test('total ÷ members gives $/person', () => {
  const l = makeListing({ source: 't', key: 1, title: 'Lease', total: 4800, members: 2, state: 'GA' });
  assert.equal(l.perPerson, 2400);
  assert.equal(l.priceBasis, 'total÷members');
});

test('club-opening posts: a lone price is dues, not a tract price', () => {
  const a = makeListing({ source: 't', key: 1, title: 'Clinch County hunting lease', text: 'One member needed for hunt club. 6 total members. 1365 acres. $2100.00' });
  assert.deepEqual([a.perPerson, a.total, a.priceBasis], [2100, null, 'club dues']);
  const b = makeListing({ source: 't', key: 2, title: '200 acre lease', text: 'Whole property for lease, $4000 a year, up to 4 hunters' });
  assert.deepEqual([b.total, b.perPerson, b.priceBasis], [4000, 1000, 'total÷members']);
});

test('state and acres helpers', () => {
  assert.equal(findState('Laurens County, GA lease'), 'GA');
  assert.equal(findState('South Carolina club'), 'SC');
  assert.equal(findState('Southern Illinois'), null);
  assert.equal(parseAcres('Rayonier 90acres (midway)'), 90);
});

test('orbis results parser (both layouts)', () => {
  const gd = 'RLU No:  BH-10035  \nAcres:  556\nLocation:  Jefferson County, AL\nRLU Price: $7,511.56\nLease Term:  6/1/2026 to 5/31/2027\nView Details..';
  const cg = 'RLU No: TB-5421   Acres: 38\n\nLocation: Tuscaloosa-AL\n RLU Price: $301.36\nLease Term: 7/1/2026 to 6/30/2027 View Details..';
  const lw = 'RLU No: AL-CHA-178   Acres: 40\n\nLocation: Randolph County, AL\n License Price: $500.00\nLicense Term: 6/1/2026 to 6/30/2027 View Details';
  const [a] = parseResults(gd, 'gd', 'u');
  assert.deepEqual([a.key, a.acres, a.county, a.state, a.total, a.term], ['BH-10035', 556, 'Jefferson', 'AL', 7511.56, '6/1/2026 to 5/31/2027']);
  const [b] = parseResults(cg, 'cg', 'u');
  assert.deepEqual([b.county, b.state, b.total], ['Tuscaloosa', 'AL', 301.36]);
  const [c] = parseResults(lw, 'lw', 'u');
  assert.deepEqual([c.key, c.total, c.term], ['AL-CHA-178', 500, '6/1/2026 to 6/30/2027']);
});

test('larson block: rate × acres, and leased flag', () => {
  const a = parseBlock('Old Brook Timber Management – Approximately 546.03 acres in Bibb County, Alabama Bibb County, Alabama 546.03 Acres May 1, 2026 thru April 30, 2027 $10.16/Acre including insurance MORE INFORMATION', 'https://x/properties/old-brook/');
  assert.deepEqual([a.state, a.county, a.total, a.status, a.key], ['AL', 'Bibb', 5547.66, 'available', 'old-brook']);
  const b = parseBlock('***LEASED*** TAPROOT TIMBERLAND – 51 acres in Greene County, Georgia 51 Acres July 1, 2026 thru June 30, 2027 $431.46 including insurance', 'https://x/properties/taproot/');
  assert.deepEqual([b.state, b.total, b.status], ['GA', 431.46, 'leased']);
});

test('base camp card', () => {
  const c = parseCard('Property #: 13453 Lewis County, KY Hunting Lease $2000 Available Lewis County, KY 33 Acres Max Hunters: 2 This 33-acre property', 'https://www.basecampleasing.com/13453/x.html');
  assert.deepEqual([c.key, c.state, c.county, c.total, c.acres, c.members, c.status], ['13453', 'KY', 'Lewis', 2000, 33, 2, 'available']);
});

test('personal contact details are scrubbed', () => {
  assert.equal(scrub('Call Joe at 205-245-9725 or joe.s@gmail.com, (205) 288-1455'), 'Call Joe at [phone] or [email], [phone]');
  const club = mapClub({ productId: 'p1', clubName: 'MUD PLANT HUNTING CLUB', contactEmail: 'a@b.com', contactPhone: '555', location: { stateAbbr: 'AL', county: 'Greene' }, acres: 500.4, name: 'AL-1' });
  assert.ok(!JSON.stringify(club).includes('a@b.com'));
  assert.equal(club.title, 'Mud Plant Hunting Club seeking members – Greene Co., AL');
});

test('misc mappers', () => {
  const r = mapProduct({ lmsId: '596466', name: 'RLU #596466', county: 'Crenshaw', state: 'Alabama', acres: '511.28', price: '7832.66', startDate: '6/1/2026', endDate: '5/31/2027', computedStatus: 'Available', isBidding: false });
  assert.deepEqual([r.key, r.state, r.acres, r.total, r.status], ['596466', 'Alabama', 511.28, 7832.66, 'available']);
});

test('Weyerhaeuser: same club in the same county is one listing with both acreages', () => {
  const loc = { county: 'Greene', stateAbbr: 'AL' };
  const out = mergeClubs([
    { productId: 'b', clubName: 'BLACK CREEK HUNTING CLUB', name: 'Lease 2', acres: 267.2, location: loc },
    { productId: 'a', clubName: 'Black Creek Hunting Club', name: 'Lease 1', acres: 322, location: loc },
    { productId: 'c', clubName: 'Black Creek Hunting Club', name: 'Lease 3', acres: 100, location: { county: 'Sumter', stateAbbr: 'AL' } },
  ]);
  assert.equal(out.length, 2);
  const m = out.find((x) => x.county === 'Greene');
  assert.equal(m.key, 'club-a');
  assert.equal(m.acres, 589);
  assert.match(m.text, /322 ac\) and .*267 ac\)/);
});

test('GON: posted date read once; max age is about 45 days', () => {
  assert.equal(postedDate('Posted 2026-10-01. Posted 2026-10-01. Looking for members'), '2026-10-01');
  assert.equal(postedDate('no date'), '');
  assert.ok(GON_MAX_AGE <= 60);
});

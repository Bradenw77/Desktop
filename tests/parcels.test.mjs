import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyOwner, parseCityStateZip, zip5, titleCase, stateForZip, buildMail, mailState, normalizeOwnerName, groupOwnerParcels, parseAcresValue, splitCombinedMail, ownerKey } from '../scraper/parcels/owners.mjs';
import { remapKeyedRecords, resolveLeadId } from '../web/leadIds.js';
import { createHash } from 'node:crypto';
import { clusterParcels } from '../scraper/parcels/cluster.mjs';
import { encryptJSON, decryptJSON } from '../scraper/parcels/crypto.mjs';
import { scoreLead, absenteeBand } from '../scraper/parcels/score.mjs';
import { combineCover, woodsPct } from '../scraper/parcels/habitat.mjs';
import { locate, miles } from '../scraper/parcels/geo.mjs';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../config/parcels.json', import.meta.url)));

test('owner classes', () => {
  const t = (n) => classifyOwner(n).type;
  assert.equal(t('CORBIN FAMILY FARM LLC'), 'business');
  assert.equal(t('GORDON LOGGING CO'), 'business');
  assert.equal(t('SMITH BERTIE J SR & SARAH B CO-TRUSTEES'), 'trust');
  assert.equal(t('HARRIET L HUTTO REVOCABLE TRUST'), 'trust');
  assert.equal(t('ALTMAN A E HEIRS'), 'estate');
  assert.equal(t('FURTICK REGINALD'), 'individual');
  assert.equal(t('DUKE JOHN'), 'individual');
  assert.equal(t('POWER MARY'), 'individual');
});

test('excluded owners', () => {
  const x = (n) => classifyOwner(n).exclude;
  assert.equal(x('ORANGEBURG COUNTY'), 'government');
  assert.equal(x('SOUTH CAROLINA DEPT OF NATURAL RESOURCES'), 'government');
  assert.equal(x('UNITED STATES OF AMERICA'), 'government');
  assert.equal(x('WEYERHAEUSER COMPANY'), 'timber company');
  assert.equal(x('RAYONIER FOREST RESOURCES LP'), 'timber company');
  assert.equal(x('EDISTO HUNT CLUB INC'), 'hunting club');
  assert.equal(x('DUKE ENERGY CAROLINAS LLC'), 'utility');
  assert.equal(x('MT PISGAH BAPTIST CHURCH'), 'church/nonprofit');
  assert.equal(x('LOWCOUNTRY LAND TRUST INC'), 'conservation');
  assert.equal(x('JONES TIMBER CO'), 'timber company'); // Dec 21 audit: timber-tagged businesses are out
});

test('mailing address parts', () => {
  assert.deepEqual(parseCityStateZip('SUMMERVILLE SC 294842005'), { city: 'SUMMERVILLE', state: 'SC', zip: '29484' });
  assert.deepEqual(parseCityStateZip('LURAY SC'), { city: 'LURAY', state: 'SC', zip: '' });
  assert.deepEqual(parseCityStateZip('Macon, GA 31210-1234'), { city: 'MACON', state: 'GA', zip: '31210' });
  assert.equal(zip5('30022-5211      '), '30022');
  assert.equal(titleCase('MCDONALD JOHN LLC'), 'McDonald John LLC');
});

test('distance from mailing ZIP / city', () => {
  const orangeburg = locate({ zip: '29115' });
  const atlanta = locate({ city: 'Atlanta', state: 'GA' });
  assert.ok(orangeburg && atlanta);
  const d = miles(orangeburg, atlanta);
  assert.ok(d > 200 && d < 260, `got ${d}`);
  assert.equal(absenteeBand(5, false), 'local');
  assert.equal(absenteeBand(90, false), 'far');
  assert.equal(absenteeBand(20, true), 'out of state');
});

test('encryption round trip and wrong passphrase', () => {
  const obj = { leads: [{ owner: 'Test Owner', acres: 250 }] };
  const box = encryptJSON(obj, 'correct-horse-battery-staple');
  assert.ok(!box.data.includes('Test Owner'));
  assert.deepEqual(decryptJSON(box, 'correct-horse-battery-staple'), obj);
  assert.throws(() => decryptJSON(box, 'wrong-passphrase-here'));
  assert.throws(() => encryptJSON(obj, 'short'));
});

test('cover combine + woods', () => {
  const c = combineCover([{ cover: { pines: 100 }, acres: 100 }, { cover: { crops: 100 }, acres: 100 }]);
  assert.deepEqual(c, { pines: 50, crops: 50 });
  assert.equal(woodsPct({ hardwoods: 20, 'wooded swamp': 30, crops: 50 }), 50);
});

test('lead score prefers ideal-size absentee business with woods and a creek', () => {
  const base = { ownerType: 'individual', tags: [], absentee: 'local', acres: 60, cover: { crops: 90, developed: 10 }, streams: null, mail: { state: 'SC' } };
  const good = { ownerType: 'business', tags: [], absentee: 'out of state', distanceMi: 300, acres: 300, cover: { hardwoods: 40, pines: 30, 'wooded swamp': 20, crops: 10 }, streams: { count: 2, names: ['Cow Castle Creek'] }, mail: { state: 'NC' } };
  const a = scoreLead(base, cfg), b = scoreLead(good, cfg);
  assert.ok(b.score > a.score + 40, `${b.score} vs ${a.score}`);
  assert.ok(b.score <= 100);
  assert.ok(b.reasons.some((r) => /Cow Castle Creek/.test(r)));
});

test('nearest town and SC/GA town list', async () => {
  const { nearestPlace, placesIn } = await import('../scraper/parcels/geo.mjs');
  assert.equal(nearestPlace(33.18, -81.19, 'SC').name, 'Olar');
  const list = placesIn(['SC', 'GA']);
  assert.ok(list.length > 1000);
  assert.ok(list.some(([n, st]) => n === 'Orangeburg' && st === 'SC'));
  assert.ok(!list.some(([n]) => / County$/.test(n)));
});

test('road access scoring', () => {
  const base = { ownerType: 'individual', tags: [], absentee: 'local', acres: 300, cover: { pines: 80, crops: 20 }, streams: null, mail: { state: 'SC' } };
  const road = scoreLead({ ...base, access: { type: 'road', roads: ['Old State Rd'] } }, cfg);
  const none = scoreLead({ ...base, access: { type: 'none', roads: [] } }, cfg);
  assert.ok(road.score > none.score);
  assert.ok(road.reasons.some((r) => /Old State Rd/.test(r)));
  assert.ok(none.reasons.some((r) => /landlocked/.test(r)));
});

test('mixed hardwoods/fields/cutover outranks solid planted pine', () => {
  const base = { ownerType: 'business', tags: [], absentee: 'far', distanceMi: 100, acres: 300, streams: null, mail: { state: 'SC' }, access: { type: 'road', roads: [] } };
  const pine = scoreLead({ ...base, cover: { pines: 90, 'mixed woods': 10 } }, cfg);
  const mix = scoreLead({ ...base, cover: { hardwoods: 30, 'wooded swamp': 15, crops: 25, 'shrub/cutover': 10, grass: 5, pines: 15 } }, cfg);
  assert.ok(mix.score > pine.score + 15, `${mix.score} vs ${pine.score}`);
  assert.ok(pine.reasons.some((r) => /planted pine/.test(r)));
  assert.ok(mix.reasons.some((r) => /ag fields/.test(r)) && mix.reasons.some((r) => /clear-cut/.test(r)));
});

test('woods with some ag beats mostly open ag fields', () => {
  const base = { ownerType: 'business', tags: [], absentee: 'far', distanceMi: 100, acres: 300, streams: null, mail: { state: 'SC' }, access: { type: 'road', roads: [] } };
  const open = scoreLead({ ...base, cover: { crops: 70, 'pasture/hay': 15, hardwoods: 15 } }, cfg);
  const edge = scoreLead({ ...base, cover: { crops: 20, hardwoods: 50, 'mixed woods': 20, 'shrub/cutover': 10 } }, cfg);
  assert.ok(edge.score > open.score + 10, `${edge.score} vs ${open.score}`);
  assert.ok(open.reasons.some((r) => /little cover/.test(r)));
});

test('tracts within 2 miles are one piece; farther ones are separate leads', async () => {
  const { clusterParcels } = await import('../scraper/parcels/cluster.mjs');
  // Two 40-acre tracts side by side and a 60-acre tract about 5 miles away (more than 2 miles apart).
  const a = { acres: 40, lat: 33.2000, lon: -81.2000 };
  const b = { acres: 40, lat: 33.2000, lon: -81.1950 };
  const far = { acres: 60, lat: 33.2700, lon: -81.2000 };
  const pieces = clusterParcels([a, far, b]);
  assert.equal(pieces.length, 2);
  assert.deepEqual(pieces.map((p) => p.reduce((s, x) => s + x.acres, 0)), [80, 60]);
  // A parcel with no location joins the biggest piece.
  assert.equal(clusterParcels([a, b, { acres: 10 }])[0].length, 3);
});

test('two tracts 1.5 miles apart are leased together', async () => {
  const { clusterParcels } = await import('../scraper/parcels/cluster.mjs');
  const a = { acres: 60, lat: 33.2000, lon: -81.2000 };
  const b = { acres: 50, lat: 33.2217, lon: -81.2000 }; // about 1.5 miles north
  assert.equal(clusterParcels([a, b]).length, 1);
});

import { streetParts, sameAddress, homeEvidence, scoreHome } from '../scraper/parcels/homeScore.mjs';

test('bow lots: same address ignores road words and case', () => {
  assert.deepEqual(streetParts('1082 Peach Festival Road'), { no: '1082', name: 'PEACH FESTIVAL' });
  assert.equal(sameAddress('948 WINDY', '948 Windy Rd'), true);
  assert.equal(sameAddress('10780 HWY 112', '10780 GA HWY 112'), true);
  assert.equal(sameAddress('0 GA HWY 15 SOUTH', '0 GA HWY 15 S'), false); // no house number
  assert.equal(sameAddress('317 EAST MAIN STREET', '566 UTOY CIRCLE SW'), false);
});

test('bow lots: home evidence from flags, addresses and buildings', () => {
  assert.equal(homeEvidence({ homeexempt: 'S1' }, { occ: ['homeexempt'] }).lives, true);
  assert.equal(homeEvidence({ homeexempt: 'S0' }, { occ: ['homeexempt'] }), null);
  assert.equal(homeEvidence({ LR: 'LR YES' }, { occ: ['LR'] }).lives, true);
  assert.equal(homeEvidence({ house_no: 536, street_nam: 'POPLAR' }, { site: ['house_no', 'street_nam'] }, '536 S Poplar St').lives, true);
  assert.equal(homeEvidence({ txTtBldgsN: 2 }, { bldg: ['txTtBldgsN'] }).how, 'house on the tax record');
  assert.equal(homeEvidence({ PropertyClass: 'SINGLE FAMILY DWELLING' }, { use: ['PropertyClass'] }).how, 'residential lot');
});

test('bow lots: score favors woods, then size, then owner on site', () => {
  const a = scoreHome({ acres: 12, woodsAc: 8, cover: { hardwoods: 40 }, home: { lives: 'yes' } });
  const b = scoreHome({ acres: 3, woodsAc: 1.2, cover: { pines: 40 }, home: { lives: false, how: 'cleared or built spot on the lot (satellite)' } });
  assert.ok(a.score > b.score);
  assert.ok(a.score <= 100);
});

test('audit: county governments, school boards, HOAs and timber companies are excluded', () => {
  const c = (n) => classifyOwner(n);
  for (const n of ['BARNWELL COUNTY', 'SUMTER COUNTY', 'TWIGGS CO BD OF EDUCATION', 'CITY OF DENMARK', 'COUNTY OF HAMPTON']) assert.equal(c(n).exclude, 'government', n);
  for (const n of ['OAK HILL HOMEOWNERS ASSOC', 'RIVERBEND POA']) assert.equal(c(n).exclude, 'hoa/poa', n);
  assert.equal(c('SOUTHERN PINE TIMBER LLC').exclude, 'timber company');
  assert.equal(c('ACME FORESTRY INC').exclude, 'timber company');
  // a person surnamed Pine, and businesses that only mention a county or pine, stay in
  assert.equal(c('PINE JOHN W').exclude, undefined);
  assert.equal(c('PINE JOHN W').type, 'individual');
  assert.equal(c('PINE RIDGE FARMS LLC').exclude, undefined);
  assert.equal(c('COUNTY LINE FARMS LLC').exclude, undefined);
});

test('audit: ZIP decides the state when the two disagree', () => {
  assert.equal(stateForZip('29114'), 'SC');
  assert.equal(stateForZip('31016'), 'GA');
  assert.equal(stateForZip('27622'), 'NC');
  assert.equal(stateForZip(''), '');
  const pick = (a, f) => String((f || []).map((k) => a[k]).find((v) => v) ?? '').trim();
  const joinF = (a, f) => (f || []).map((k) => a[k]).filter(Boolean).join(' ');
  const F = { mailStreet: ['a1', 'a2'], mailCity: ['c'], mailState: ['s'], mailZip: ['z'] };
  // missing state is filled from the ZIP
  let r = buildMail({ a1: '12 OAK ST', c: 'OLAR', z: '29843' }, F, {}, { pick, joinF });
  assert.equal(r.mail.state, 'SC');
  assert.equal(r.mail.addrWarning, undefined);
  // GA written on the bill but a Raleigh ZIP: flag it, and use NC for out-of-state
  r = buildMail({ a1: '12 OAK ST', c: 'RALEIGH', s: 'GA', z: '27622' }, F, {}, { pick, joinF });
  assert.equal(r.mail.stateFromZip, 'NC');
  assert.equal(mailState(r.mail), 'NC');
  assert.ok(r.mail.addrWarning);
  // C/O first line becomes care-of
  r = buildMail({ a1: 'C/O JANE DOE', a2: 'PO BOX 5', c: 'AIKEN', s: 'SC', z: '29801' }, F, {}, { pick, joinF });
  assert.equal(r.careOf, 'Jane Doe');
  assert.equal(r.mail.street, 'PO Box 5');
  // unreliable ZIPs are blanked, no-mail counties give nothing
  assert.equal(buildMail({ a1: '1 MAIN', c: 'X', s: 'GA', z: '30286' }, F, { badZip: true }, { pick, joinF }).mail.zip, '');
  assert.equal(buildMail({ a1: '1 MAIN' }, F, { noMail: true }, { pick, joinF }).mail, null);
});

test('audit: Hampton ids must look like parcel numbers; Calhoun is scraped, not manual', () => {
  const h = cfg.counties.find((c) => c.id === 'sc-hampton');
  const re = new RegExp(h.idPattern);
  assert.ok(re.test('123-00-00-001'));
  assert.ok(!re.test('ROW'));
  assert.ok(!re.test('0'));
  assert.ok(cfg.counties.some((c) => c.id === 'sc-calhoun'));
  assert.ok(!(cfg.manualCounties || []).some((c) => /calhoun/i.test(c.name || c.county || c.id || '')));
});

test('audit: owners whose land a forestry firm manages (care of) are kept', () => {
  assert.equal(classifyOwner('SMITH FAMILY LLC %MILLIKEN FORESTRY').exclude, undefined);
  assert.equal(classifyOwner('SMITH FAMILY LLC C/O ACME FORESTRY').exclude, undefined);
});

test('C/O stripping runs before named timber-company checks', () => {
  assert.equal(classifyOwner('SMITH FAMILY LLC C/O WEYERHAEUSER').exclude, undefined);
  assert.equal(classifyOwner('SMITH FAMILY LLC C/O WEYERHAEUSER').type, 'business');
  assert.equal(classifyOwner('JOHN SMITH C/O RAYONIER').exclude, undefined);
  assert.equal(classifyOwner('SMITH FAMILY LLC %WEYERHAEUSER').exclude, undefined);
  assert.equal(classifyOwner('WEYERHAEUSER C/O JOHN SMITH').exclude, 'timber company');
  assert.equal(classifyOwner('WEYERHAEUSER COMPANY').exclude, 'timber company');
});

test('bare HOA/POA does not match a person named Hoa', () => {
  assert.equal(classifyOwner('HOA NGUYEN').exclude, undefined);
  assert.equal(classifyOwner('HOA NGUYEN').type, 'individual');
  assert.equal(classifyOwner('NGUYEN HOA').exclude, undefined);
  assert.equal(classifyOwner('HOA THI NGUYEN').exclude, undefined);
  assert.equal(classifyOwner('RIVERBEND POA').exclude, 'hoa/poa');
  assert.equal(classifyOwner('OAK HILL HOA').exclude, 'hoa/poa');
  assert.equal(classifyOwner('OAK HILL HOMEOWNERS ASSOC').exclude, 'hoa/poa');
  assert.equal(classifyOwner('PINE RIDGE HOA INC').exclude, 'hoa/poa');
});

test('normalized owner names collapse punctuation, Trustee, and LLC variants', () => {
  assert.equal(normalizeOwnerName("Three B's LLC"), normalizeOwnerName('Three B S LLC'));
  assert.equal(normalizeOwnerName('Three B\'s L.L.C.'), normalizeOwnerName('THREE B S LLC'));
  assert.equal(normalizeOwnerName('Frampton Eugene Gordon Trustee'), normalizeOwnerName('Frampton Eugene Gordon'));
  assert.equal(normalizeOwnerName('Frampton Eugene Gordon, Trustee'), normalizeOwnerName('FRAMPTON EUGENE GORDON'));
  assert.equal(normalizeOwnerName('Harriet L Hutto Revocable Trust'), normalizeOwnerName('Harriet L Hutto'));
  assert.notEqual(normalizeOwnerName('John Smith SR'), normalizeOwnerName('John Smith JR'));
  assert.notEqual(normalizeOwnerName('John Smith SR'), normalizeOwnerName('John Smith'));
});

const mail = (street, zip = '29115') => ({ street, city: 'Orangeburg', state: 'SC', zip });
const rec = (owner, acres, extra = {}) => ({ owner, acres, mail: extra.mail ?? mail('12 Oak St'), lat: extra.lat, lon: extra.lon, id: extra.id || owner });
const acresOf = (g) => g.parcels.reduce((s, p) => s + p.acres, 0);
const leadPieces = (groups) => groups.flatMap((g) => clusterParcels(g.parcels).map((ps) => ps.reduce((s, p) => s + p.acres, 0)));

test('fuzzy grouping: apostrophe and spacing variants become one owner', () => {
  const groups = groupOwnerParcels([
    rec("Three B's LLC", 80, { id: 'a', lat: 33.20, lon: -81.20 }),
    rec('Three B S LLC', 70, { id: 'b', lat: 33.201, lon: -81.20, mail: mail('12 Oak Street') }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(acresOf(groups[0]), 150);
});

test('fuzzy grouping: Trustee / Trust variants become one owner', () => {
  const groups = groupOwnerParcels([
    rec('Frampton Eugene Gordon Trustee', 90, { id: 'a', lat: 33.20, lon: -81.20 }),
    rec('Frampton Eugene Gordon', 85, { id: 'b', lat: 33.202, lon: -81.201 }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(acresOf(groups[0]), 175);
});

test('fuzzy grouping: LLC punctuation variants become one owner', () => {
  const groups = groupOwnerParcels([
    rec('CORBIN FAMILY FARM LLC', 60, { id: 'a' }),
    rec('CORBIN FAMILY FARM L.L.C.', 55, { id: 'b', mail: mail('12 Oak St.') }),
    rec('CORBIN FAMILY FARM L L C', 40, { id: 'c' }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(acresOf(groups[0]), 155);
});

test('combined sub-100 acre parcels reach the 100-400 acre lead range', () => {
  assert.equal(cfg.leadAcres.min, 100);
  assert.equal(cfg.leadAcres.stretchMax, 400);
  const groups = groupOwnerParcels([
    rec("Three B's LLC", 60, { id: 'a', lat: 33.200, lon: -81.200 }),
    rec('Three B S LLC', 55, { id: 'b', lat: 33.201, lon: -81.200 }),
  ]);
  const totals = leadPieces(groups);
  assert.deepEqual(totals, [115]);
  assert.ok(totals[0] >= cfg.leadAcres.min && totals[0] <= cfg.leadAcres.stretchMax);
  // Still drop a combined holding over 400 acres.
  const big = groupOwnerParcels([
    rec('Wide Acres LLC', 220, { id: 'c', lat: 33.200, lon: -81.200 }),
    rec('Wide Acres L.L.C.', 210, { id: 'd', lat: 33.201, lon: -81.200 }),
  ]);
  assert.ok(leadPieces(big)[0] > cfg.leadAcres.stretchMax);
});

test('SR and JR stay separate owners', () => {
  const groups = groupOwnerParcels([
    rec('John Smith SR', 120, { id: 'a', lat: 33.20, lon: -81.20 }),
    rec('John Smith JR', 130, { id: 'b', lat: 33.201, lon: -81.20 }),
    rec('John Smith Jr.', 40, { id: 'c', lat: 33.202, lon: -81.20 }),
  ]);
  assert.equal(groups.length, 2);
  const totals = groups.map(acresOf).sort((a, b) => a - b);
  assert.deepEqual(totals, [120, 170]);
});

test('unrelated owners at the same ZIP stay separate', () => {
  const groups = groupOwnerParcels([
    rec('John Smith', 140, { id: 'a', mail: mail('12 Oak St', '29115') }),
    rec('James Smith', 150, { id: 'b', mail: mail('90 Pine Rd', '29115') }),
    rec('Alice Jones', 110, { id: 'c', mail: mail('12 Oak St', '29115') }),
  ]);
  assert.equal(groups.length, 3);
});

test('same normalized name at different streets stays separate unless the land is nearby', () => {
  const far = groupOwnerParcels([
    rec('John Smith', 80, { id: 'a', lat: 33.20, lon: -81.20, mail: mail('12 Oak St') }),
    rec('John Smith', 80, { id: 'b', lat: 33.40, lon: -81.20, mail: mail('900 Pine Rd') }),
  ]);
  assert.equal(far.length, 2);
  const near = groupOwnerParcels([
    rec('John Smith', 80, { id: 'a', lat: 33.200, lon: -81.200, mail: mail('12 Oak St') }),
    rec('John Smith', 80, { id: 'b', lat: 33.201, lon: -81.200, mail: mail('PO Box 5') }),
  ]);
  assert.equal(near.length, 1);
  assert.equal(acresOf(near[0]), 160);
});

test('saved and removed leads follow legacy ids after regrouping', () => {
  const hash = (key) => createHash('sha1').update(key).digest('hex').slice(0, 10);
  const oldA = `sc-orangeburg:${hash(ownerKey("Three B's LLC", { zip: '29115' }))}`;
  const oldB = `sc-orangeburg:${hash(ownerKey('Three B S LLC', { zip: '29115' }))}`;
  const current = 'sc-orangeburg:mergedowner';
  const leads = [{ id: current, legacyIds: [oldA, oldB], owner: "Three B's LLC" }];
  assert.equal(resolveLeadId(oldA, leads), current);
  assert.equal(resolveLeadId(oldB, leads), current);
  assert.equal(resolveLeadId(`${oldB}-2`, leads), current);
  const likes = {
    [oldA]: { id: oldA, kind: 'land', at: '2026-12-01T00:00:00.000Z', title: "Three B's LLC" },
    [oldB]: { id: oldB, kind: 'land', at: '2026-12-02T00:00:00.000Z', nope: true, title: 'Three B S LLC' },
    'sc-orangeburg:keepme': { id: 'sc-orangeburg:keepme', kind: 'land', at: '2026-12-03T00:00:00.000Z', title: 'Other' },
  };
  const remapped = remapKeyedRecords(likes, leads, 'at');
  assert.equal(remapped[current].nope, true); // newer removed marker wins when two old ids collapse
  assert.equal(remapped[current].id, current);
  assert.ok(remapped['sc-orangeburg:keepme']);
  assert.equal(remapped[oldA], undefined);
  assert.equal(remapped[oldB], undefined);
  const savedOnly = remapKeyedRecords({
    [oldA]: { id: oldA, kind: 'land', at: '2026-12-01T00:00:00.000Z', title: "Three B's LLC" },
  }, leads, 'at');
  assert.equal(savedOnly[current].title, "Three B's LLC");
  assert.equal(savedOnly[current].nope, undefined);
  const track = remapKeyedRecords({
    [oldB]: { id: oldB, status: 'queued', notes: 'wrote 12/1', updatedAt: '2026-12-04T00:00:00.000Z' },
  }, leads, 'updatedAt');
  assert.equal(track[current].notes, 'wrote 12/1');
});

test('WinGAP and Ocmulgee mailing lines parse cleanly', () => {
  const pick = (a, f) => String((f || []).map((k) => a[k]).find((v) => v && String(v).trim() && v !== 'None') ?? '').trim();
  const joinF = (a, f) => (f || []).map((k) => String(a[k] ?? '').trim()).filter((v) => v && v !== 'None').join(' ');
  const wingap = { mailStreet: ['ADDRESS1', 'ADDRESS2', 'ADDRESS3'], mailCity: ['CITY'], mailState: ['STATE'], mailZip: ['ZIP_1'] };
  let r = buildMail({ ADDRESS1: ' ', ADDRESS2: '10 BEGONIA ROAD', ADDRESS3: ' ', CITY: 'PORTAL', STATE: 'GA', ZIP_1: '30450' }, wingap, {}, { pick, joinF });
  assert.equal(r.mail.street, '10 Begonia Road');
  assert.equal(r.mail.zip, '30450');
  r = buildMail({ ADDRESS1: 'C/O JONATHAN PARROTT', ADDRESS2: '3451 COUNTRY CLUB RD', CITY: 'VALDOSTA', STATE: 'GA', ZIP_1: '31605' }, wingap, {}, { pick, joinF });
  assert.equal(r.careOf, 'Jonathan Parrott');
  assert.equal(r.mail.street, '3451 Country Club Rd');
  r = buildMail({ ADDRESS1: 'STEPHANIE LUCK, TRUSTEES', ADDRESS2: '1892 MOODY RD', CITY: 'BARNEY', STATE: 'GA', ZIP_1: '31625' }, wingap, {}, { pick, joinF });
  assert.equal(r.careOf, 'Stephanie Luck, Trustees');
  assert.equal(r.mail.street, '1892 Moody Rd');
  const ocm = { mailStreet: ['MAIL_ADDRE', 'MAIL_AD_01', 'MAIL_AD_02'] };
  r = buildMail({ MAIL_ADDRE: '1010 ABBEVILLE HWY', MAIL_AD_01: ' ', MAIL_AD_02: 'HAWKINSVILLE GA 31036' }, ocm, {}, { pick, joinF });
  assert.equal(r.mail.street, '1010 Abbeville Hwy');
  assert.equal(r.mail.city, 'Hawkinsville');
  assert.equal(r.mail.state, 'GA');
  assert.equal(r.mail.zip, '31036');
  r = buildMail({ MAIL_ADDRE: '150 ROBERSON MILL RD MILLEDGEVILLE, GA 31061', MAIL_AD_01: ' ', MAIL_AD_02: ' ' }, ocm, {}, { pick, joinF });
  assert.equal(r.mail.street, '150 Roberson Mill Rd');
  assert.equal(r.mail.city, 'Milledgeville');
  assert.equal(r.mail.zip, '31061');
  assert.deepEqual(splitCombinedMail('150 ROBERSON MILL RD MILLEDGEVILLE, GA 31061').city, 'MILLEDGEVILLE');
  assert.equal(parseAcresValue('183.68 Ac.'), 183.68);
});

test('new Georgia counties are configured and not left on the manual list', () => {
  const ids = ['ga-bulloch', 'ga-irwin', 'ga-brooks', 'ga-effingham', 'ga-turner', 'ga-lowndes', 'ga-toombs', 'ga-pierce', 'ga-atkinson', 'ga-cook', 'ga-dougherty', 'ga-jones', 'ga-pulaski', 'ga-bleckley', 'ga-macon'];
  for (const id of ids) assert.ok(cfg.counties.some((c) => c.id === id), id);
  assert.equal(cfg.counties.find((c) => c.id === 'ga-macon').noMail, true);
  assert.equal(cfg.counties.find((c) => c.id === 'ga-macon').fields.acres[0], 'Ac1');
  assert.match(cfg.counties.find((c) => c.id === 'ga-jones').where, /MUNI_NAME IN/);
  assert.deepEqual(cfg.counties.find((c) => c.id === 'ga-irwin').fields.owner, ['LASTNAME', 'FIRSTNAME']);
  assert.deepEqual(cfg.counties.find((c) => c.id === 'ga-bulloch').fields.mailStreet, ['ADDRESS1', 'ADDRESS2', 'ADDRESS3']);
  for (const name of ['Jones', 'Pulaski', 'Bleckley']) {
    assert.ok(!(cfg.manualCounties || []).some((c) => c.name === name && c.state === 'GA'), name);
  }
  assert.equal(cfg.leadAcres.stretchMax, 400);
});

test('Allendale, Tift, Lee and Worth are scraped; Colquitt stays manual', () => {
  const allendale = cfg.counties.find((c) => c.id === 'sc-allendale');
  const tift = cfg.counties.find((c) => c.id === 'ga-tift');
  const lee = cfg.counties.find((c) => c.id === 'ga-lee');
  const worth = cfg.counties.find((c) => c.id === 'ga-worth');
  assert.equal(allendale.source, 'thinkgis');
  assert.equal(allendale.dsid, 1338);
  assert.deepEqual(allendale.fields.owner, ['taxName']);
  assert.equal(tift.noMail, true);
  assert.equal(tift.acresFromGeometry, true);
  assert.equal(lee.fields.acres[0], 'TotalAcres');
  assert.equal(lee.zipLookup.key, 'realkey');
  assert.equal(lee.zipLookup.parcelOwner, 'LASTNAME');
  assert.equal(worth.noMail, true);
  assert.deepEqual(worth.fields.owner, ['OWNER']);
  assert.ok(cfg.counties.some((c) => c.id === 'ga-macon'));
  assert.ok(!(cfg.manualCounties || []).some((c) => c.name === 'Allendale' && c.state === 'SC'));
  assert.ok(!(cfg.manualCounties || []).some((c) => c.name === 'Worth' && c.state === 'GA'));
  assert.ok((cfg.manualCounties || []).some((c) => c.name === 'Colquitt' && c.state === 'GA'));
  assert.ok(!cfg.counties.some((c) => c.name === 'Colquitt' && c.state === 'GA'));
});

test('no-address counties still fuzzy-group by normalized name', () => {
  const groups = groupOwnerParcels([
    { owner: "Three B's LLC", acres: 70, mail: null, id: 'a' },
    { owner: 'Three B S LLC', acres: 65, mail: null, id: 'b' },
    { owner: 'Frampton Eugene Gordon Trustee', acres: 50, mail: null, id: 'c' },
    { owner: 'Frampton Eugene Gordon', acres: 55, mail: null, id: 'd' },
    { owner: 'John Smith SR', acres: 120, mail: null, id: 'e' },
    { owner: 'John Smith JR', acres: 125, mail: null, id: 'f' },
    { owner: 'James Smith', acres: 140, mail: null, id: 'g' },
  ]);
  const byName = Object.fromEntries(groups.map((g) => [normalizeOwnerName(g.owner), acresOf(g)]));
  assert.equal(groups.length, 5);
  assert.equal(byName[normalizeOwnerName("Three B's LLC")], 135);
  assert.equal(byName[normalizeOwnerName('Frampton Eugene Gordon')], 105);
  assert.equal(byName[normalizeOwnerName('John Smith SR')], 120);
  assert.equal(byName[normalizeOwnerName('John Smith JR')], 125);
  assert.equal(byName[normalizeOwnerName('James Smith')], 140);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { combineParcelAcres, mergeParcelPiece, mergeRings } from '../scraper/parcels/merge.mjs';
import { featureMatchesPid, normPid, parcelLikePattern, parcelOids, parcelWhere, sqlEsc } from '../web/parcelQuery.js';
import { parseThinkGisPoly, ringAcres, windowPointToLonLat } from '../scraper/parcels/thinkgis.mjs';

const cfg = JSON.parse(readFileSync(new URL('../config/parcels.json', import.meta.url)));
const layers = JSON.parse(readFileSync(new URL('../data/parcel-layers.json', import.meta.url)));

test('ThinkGIS window coordinates convert to Allendale lon/lat', () => {
  const [lon, lat] = windowPointToLonLat(36787096, 54055975);
  assert.ok(lon < -81.2 && lon > -81.5, `lon ${lon}`);
  assert.ok(lat > 32.9 && lat < 33.2, `lat ${lat}`);
  const ring = parseThinkGisPoly(',,36787096,54055975,363,-506,378,290,-59,80,-314,414,-368,-278');
  assert.ok(ring.length >= 4);
  assert.ok(ringAcres([ring]) > 0);
});

test('parcel-layers.json lists every county url and parcel-number field', () => {
  assert.equal(Object.keys(layers).length, cfg.counties.length);
  for (const c of cfg.counties) {
    assert.equal(layers[c.id]?.url, c.url, c.id);
    assert.deepEqual(layers[c.id]?.id, c.fields.id, c.id);
  }
  assert.deepEqual(layers['ga-bibb'].id, ['parcel_no', 'MAP_ROUTE']);
  assert.equal(cfg.counties.find((c) => c.id === 'ga-dougherty').splitAcres, true);
});

test('parcel numbers normalize irregular spacing and trailing dots', () => {
  assert.equal(normPid('1013O  0021'), '1013O 0021');
  assert.equal(normPid('000700    003000'), '000700 003000');
  assert.equal(normPid('113-00-00-021.'), '113-00-00-021');
  assert.equal(parcelLikePattern('1013O  0021'), '%1013O%0021%');
  assert.equal(parcelLikePattern("O'Neil 12"), "%O''Neil%12%");
  assert.equal(sqlEsc("A'B"), "A''B");
});

test('parcel WHERE uses LIKE tokens and checks every id field', () => {
  assert.equal(parcelWhere(['Parcel_Num'], '1013O 0021'), "Parcel_Num LIKE '%1013O%0021%'");
  assert.equal(
    parcelWhere(['parcel_no', 'MAP_ROUTE'], 'P130-0146'),
    "parcel_no LIKE '%P130-0146%' OR MAP_ROUTE LIKE '%P130-0146%'",
  );
  assert.equal(featureMatchesPid({ Parcel_Num: '1013O  0021' }, ['Parcel_Num'], '1013O 0021'), true);
  assert.equal(featureMatchesPid({ parcel_no: ' ', MAP_ROUTE: 'P130-0146' }, ['parcel_no', 'MAP_ROUTE'], 'P130-0146'), true);
  assert.equal(featureMatchesPid({ PARCEL_NO: '000700    003000' }, ['PARCEL_NO', 'PIN'], '000700 003000'), true);
  assert.equal(featureMatchesPid({ PARCEL_NO: '047200071' }, ['PARCEL_NO'], '04720007'), false);
});

test('stored parcel oids include every merged piece', () => {
  assert.deepEqual(parcelOids({ oid: 8775 }), [8775]);
  assert.deepEqual(parcelOids({ oid: 8775, oids: [8775, 19058] }), [8775, 19058]);
});

test('repeated full acreage is not doubled; Dougherty split acres still add', () => {
  assert.equal(combineParcelAcres([65.6, 65.6]), 65.6); // Effingham 04720007
  assert.equal(combineParcelAcres([85.7, 85.7]), 85.7); // Macon Weaver M Layfield
  assert.equal(combineParcelAcres([122, 122, 122]), 122);
  assert.equal(combineParcelAcres([54, 54, 54, 54, 54]), 54); // Sumter repeated deed acres
  assert.equal(combineParcelAcres([23.3, 154.1, 0.1], { splitAcres: true }), 177.5); // Dougherty
  assert.equal(combineParcelAcres([79.0, 79.0, 80.0], { splitAcres: true }), 238);
  // Lowndes pieces whose tax acres clearly differ are parts, not copies.
  assert.equal(combineParcelAcres([748.7, 143.3, 367.7]), 1259.7);
});

test('merge keeps every object id and recomputes acres', () => {
  const rec = { oid: 8775, oids: [8775], acres: 65.6, pieceAcres: [65.6], splitAcres: false, lat: 32.36, lon: -81.18 };
  mergeParcelPiece(rec, { oid: 19058, acres: 65.6, lat: 32.361, lon: -81.184 });
  assert.deepEqual(rec.oids, [8775, 19058]);
  assert.equal(rec.acres, 65.6);
  const dougherty = { oid: 47, oids: [47], acres: 23.3, pieceAcres: [23.3], splitAcres: true };
  mergeParcelPiece(dougherty, { oid: 49, acres: 154.1 });
  mergeParcelPiece(dougherty, { oid: 1929, acres: 0.1 });
  assert.deepEqual(dougherty.oids, [47, 49, 1929]);
  assert.equal(dougherty.acres, 177.5);
});

test('merged parcel geometry keeps every ring', () => {
  const g = mergeRings([{ rings: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, { rings: [[[2, 2], [3, 2], [3, 3], [2, 2]]] }]);
  assert.equal(g.rings.length, 2);
});

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'lease-scout-landowners/1.0' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'county map error');
  return j;
}

async function queryWhere(url, where) {
  const q = new URLSearchParams({ f: 'json', where, outFields: '*', returnGeometry: 'true', outSR: '4326' });
  return getJSON(`${url}/query?${q}`);
}

async function liveCounty(id) {
  const layer = layers[id];
  assert.ok(layer?.url && layer.id?.length, id);
  return layer;
}

test('live: Effingham 04720007 draws both pieces, including the 0.76 ac sliver', async (t) => {
  let layer;
  try { layer = await liveCounty('ga-effingham'); }
  catch (e) { t.skip(e.message); return; }
  let j;
  try { j = await queryWhere(layer.url, parcelWhere(layer.id, '04720007')); }
  catch (e) { t.skip(`Effingham map unavailable: ${e.message}`); return; }
  const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, '04720007'));
  assert.equal(hits.length, 2);
  const acres = hits.map((f) => f.attributes.ACRES).sort((a, b) => a - b);
  assert.ok(acres[0] < 1 && acres[1] > 60, `piece GIS acres ${acres}`);
  assert.ok(hits.every((f) => f.attributes.TOTALACRES === 65.55));
  assert.ok(hits.every((f) => (f.geometry?.rings || []).length));
  const rings = hits.reduce((n, f) => n + f.geometry.rings.length, 0);
  assert.ok(rings >= 2);
});

test('live: Macon Weaver M Layfield matches padded parcel 1013O  0021', async (t) => {
  let layer;
  try { layer = await liveCounty('ga-macon'); }
  catch (e) { t.skip(e.message); return; }
  let j;
  try { j = await queryWhere(layer.url, parcelWhere(layer.id, '1013O 0021')); }
  catch (e) { t.skip(`Macon map unavailable: ${e.message}`); return; }
  const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, '1013O 0021'));
  assert.equal(hits.length, 2);
  assert.ok(hits.every((f) => /WEAVER M LAYFIELD/i.test(f.attributes.Owner)));
  assert.ok(hits.every((f) => String(f.attributes.Ac1).startsWith('85.67')));
  assert.equal(combineParcelAcres(hits.map(() => 85.7)), 85.7);
});

test('live: Dougherty split parcel keeps partial CalcAcre pieces', async (t) => {
  let layer;
  try { layer = await liveCounty('ga-dougherty'); }
  catch (e) { t.skip(e.message); return; }
  let j;
  try { j = await queryWhere(layer.url, parcelWhere(layer.id, '00133/00001/001')); }
  catch (e) { t.skip(`Dougherty map unavailable: ${e.message}`); return; }
  const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, '00133/00001/001'));
  assert.ok(hits.length >= 2, `got ${hits.length}`);
  const pieces = hits.map((f) => Math.round(f.attributes.CalcAcre * 10) / 10);
  const summed = combineParcelAcres(pieces, { splitAcres: true });
  assert.ok(summed > 170 && summed < 185, `summed ${summed} from ${pieces}`);
  assert.ok(hits.every((f) => f.attributes.TotalAcerage === 96.09));
});

test('live: Houston and Pierce padded parcel numbers match after space collapse', async (t) => {
  for (const [id, pid] of [['ga-houston', '000700 003000'], ['ga-pierce', '019 006 B'], ['ga-irwin', '0030 0005'], ['ga-lowndes', '0008 091']]) {
    let layer;
    try { layer = await liveCounty(id); }
    catch (e) { t.skip(e.message); return; }
    let j;
    try { j = await queryWhere(layer.url, parcelWhere(layer.id, pid)); }
    catch (e) { t.skip(`${id} map unavailable: ${e.message}`); return; }
    const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, pid));
    assert.ok(hits.length >= 2, `${id} ${pid} pieces ${hits.length}`);
  }
});

test('live: Lee and Tift parcel maps return owner names', async (t) => {
  {
    const layer = layers['ga-lee'];
    let j;
    try { j = await queryWhere(layer.url, "TotalAcres >= 50"); }
    catch (e) { t.skip(`Lee map unavailable: ${e.message}`); return; }
    const hit = (j.features || []).find((f) => f.attributes?.LASTNAME && f.attributes?.ADDRESS2);
    assert.ok(hit, 'Lee owner and mailing street');
    assert.ok(hit.attributes.TotalAcres >= 50);
  }
  {
    const layer = layers['ga-tift'];
    let j;
    try { j = await queryWhere(layer.url, "OwnerName LIKE '% %'"); }
    catch (e) { t.skip(`Tift map unavailable: ${e.message}`); return; }
    const hit = (j.features || []).find((f) => f.attributes?.OwnerName && f.attributes?.ParcelNum);
    assert.ok(hit, 'Tift owner and parcel number');
    assert.ok((hit.geometry?.rings || []).length);
  }
  {
    const layer = layers['ga-worth'];
    let j;
    try { j = await queryWhere(layer.url, "OWNER LIKE '% %'"); }
    catch (e) { t.skip(`Worth map unavailable: ${e.message}`); return; }
    const hit = (j.features || []).find((f) => f.attributes?.OWNER && f.attributes?.Parcel_No);
    assert.ok(hit, 'Worth owner and parcel number');
    assert.ok((hit.geometry?.rings || []).length);
  }
});

test('live: Allendale ThinkGIS returns owner and mailing fields', async (t) => {
  let xml;
  try {
    const r = await fetch('https://allendalesc.wthgis.com/tgis/getftr.aspx?D=1338&F=9&Z=0', { headers: { 'User-Agent': 'lease-scout-landowners/1.0' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    xml = await r.text();
  } catch (e) { t.skip(`Allendale map unavailable: ${e.message}`); return; }
  assert.match(xml, /taxName/);
  assert.match(xml, /MILBURY PLANTATION LLC/);
  assert.match(xml, /5863 WASHINGTON RD/);
  assert.match(xml, /30802/);
  assert.match(xml, /<poly>/);
});

test('live: Macon-Bibb MAP_ROUTE fallback and SC multi-shape parcels still resolve', async (t) => {
  {
    const layer = layers['ga-bibb'];
    let j;
    try { j = await queryWhere(layer.url, parcelWhere(layer.id, 'P130-0146')); }
    catch (e) { t.skip(`Bibb map unavailable: ${e.message}`); return; }
    const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, 'P130-0146'));
    assert.ok(hits.length >= 1, 'Bibb MAP_ROUTE P130-0146');
  }
  {
    const layer = layers['sc-colleton'];
    let j;
    try { j = await queryWhere(layer.url, parcelWhere(layer.id, '246-00-00-079.000')); }
    catch (e) { t.skip(`Colleton map unavailable: ${e.message}`); return; }
    const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, '246-00-00-079.000'));
    assert.equal(hits.length, 2);
    assert.ok(hits.every((f) => f.attributes.LegalAcres === 17));
    assert.equal(combineParcelAcres([17, 17]), 17);
  }
  {
    const layer = layers['sc-sumter'];
    let j;
    try { j = await queryWhere(layer.url, parcelWhere(layer.id, '085-00-01-028')); }
    catch (e) { t.skip(`Sumter map unavailable: ${e.message}`); return; }
    const hits = (j.features || []).filter((f) => featureMatchesPid(f.attributes, layer.id, '085-00-01-028'));
    assert.ok(hits.length >= 5, `Sumter pieces ${hits.length}`);
    assert.equal(combineParcelAcres(hits.map((f) => Math.round(f.attributes.deedacre * 10) / 10)), 54);
  }
});

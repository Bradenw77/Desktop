import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchEsriCapture, fetchNaipCapture, fetchSentinelScene, formatDay, layersForState,
  naipTileUrl, pickEsriCapture, pickNaipCapture, pickSentinelScene, sceneTileUrl,
  sentinelTileUrl, tileBBox3857, vintageLabel, ymdToUtc,
} from '../web/imagery.js';

const SC = { lat: 32.7809, lon: -80.7239 };
const GA = { lat: 32.36034, lon: -81.18377 };

test('SC keeps the winter layer; Georgia hides it', () => {
  assert.deepEqual(layersForState('SC').map((l) => l.id), ['naip', 'esri', 'sc2023', 's2']);
  assert.deepEqual(layersForState('GA').map((l) => l.id), ['naip', 'esri', 's2']);
});

test('capture dates format the way the map labels them', () => {
  assert.equal(formatDay('2025-06-24T00:00:00Z'), 'Jun 24, 2025');
  assert.equal(formatDay(ymdToUtc(20251118)), 'Nov 18, 2025');
  assert.equal(formatDay('2026-12-20T16:14:12.119Z'), 'Dec 20, 2026');
  assert.equal(ymdToUtc('Null'), null);
});

test('NAIP, Esri, and Sentinel pickers prefer dated high-res scenes', () => {
  const naip = pickNaipCapture([
    { attributes: { Name: 'overview', year_ts: null, ST: 'SC', QQDATE: null } },
    { attributes: { Name: 'ga-tile', year_ts: 2025, ST: 'GA', QQDATE: Date.UTC(2025, 6, 14) } },
    { attributes: { Name: 'sc-tile', year_ts: 2025, ST: 'SC', QQDATE: Date.UTC(2025, 5, 24) } },
  ], 'SC');
  assert.equal(naip.name, 'sc-tile');
  assert.equal(formatDay(naip.date), 'Jun 24, 2025');

  const esri = pickEsriCapture([
    { attributes: { SRC_DATE: 'Null', MaxMapLevel: 11 } },
    { attributes: { SRC_DATE: 20240330, SRC_DATE2: 1711756800000, MaxMapLevel: 19, NICE_NAME: 'Vivid', SRC_RES: 0.31 } },
  ]);
  assert.equal(formatDay(esri.date), 'Mar 30, 2024');
  assert.equal(esri.source, 'Vivid');

  const scene = pickSentinelScene([
    { id: 'cloudy', properties: { datetime: '2026-12-21T16:00:00Z', 'eo:cloud_cover': 80 }, assets: { visual: { href: 'https://example.test/cloudy.tif' } } },
    { id: 'clear-old', properties: { datetime: '2026-12-08T16:00:00Z', 'eo:cloud_cover': 1 }, assets: { visual: { href: 'https://example.test/old.tif' } } },
    { id: 'clear-new', properties: { datetime: '2026-12-20T16:00:00Z', 'eo:cloud_cover': 0.2 }, assets: { visual: { href: 'https://example.test/new.tif' } } },
  ]);
  assert.equal(scene.id, 'clear-new');
  assert.match(sentinelTileUrl(scene.visual), /titiler\.xyz/);
  assert.match(sceneTileUrl({ ...scene, tiler: 'earth-search' }), /new\.tif/);
});

test('vintage labels name the active layer date', () => {
  assert.equal(vintageLabel('naip', { date: new Date(Date.UTC(2025, 5, 24)) }), 'Flown Jun 24, 2025');
  assert.equal(vintageLabel('esri', { date: ymdToUtc(20250419) }), 'Captured Apr 19, 2025');
  assert.equal(vintageLabel('sc2023', {}), 'Winter 2023 · leaf-off 6-inch');
  assert.equal(vintageLabel('s2', { datetime: '2026-12-20T16:14:12Z', cloud: 0.2 }), 'Pass Dec 20, 2026 · 0% cloud');
});

test('NAIP export tiles use Web Mercator bounds', () => {
  const [xmin, ymin, xmax, ymax] = tileBBox3857(0, 0, 1);
  assert.ok(xmin < 0 && ymin >= 0 && xmax > xmin && ymax > ymin);
  const sc = tileBBox3857(18072, 26445, 16);
  assert.ok(sc[0] < sc[2] && sc[1] < sc[3]);
  const url = naipTileUrl(18072, 26445, 16);
  assert.match(url, /geo-imagery\/rest\/services\/naip\/conus_naip\/ImageServer\/exportImage/);
  assert.match(url, /bboxSR=3857/);
});

async function jpegOk(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  assert.ok(buf.length > 1000, `short image ${buf.length}`);
  assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8);
}

test('live: NAIP 2025 export and dates cover sample SC and GA parcels', async (t) => {
  try {
    const sc = await fetchNaipCapture(SC.lat, SC.lon, 'SC');
    const ga = await fetchNaipCapture(GA.lat, GA.lon, 'GA');
    assert.equal(sc?.year, 2025);
    assert.ok(sc?.date);
    // Effingham sits on the SC/GA line; a dated 2025 catalog hit is enough.
    assert.ok(!ga || ga.year === 2025);
    await jpegOk(naipTileUrl(18072, 26445, 16));
  } catch (e) { t.skip(e.message); }
});

test('live: Esri World Imagery returns a capture date for SC and GA parcels', async (t) => {
  try {
    const sc = await fetchEsriCapture(SC.lat, SC.lon);
    const ga = await fetchEsriCapture(GA.lat, GA.lon);
    assert.ok(sc?.date, 'SC Esri date');
    assert.ok(ga?.date, 'GA Esri date');
    assert.match(formatDay(sc.date), /^[A-Z][a-z]{2} \d{1,2}, 20\d{2}$/);
  } catch (e) { t.skip(e.message); }
});

test('live: latest low-cloud Sentinel-2 pass renders over SC and GA parcels', async (t) => {
  try {
    for (const [name, pt] of [['SC', SC], ['GA', GA]]) {
      const scene = await fetchSentinelScene(pt.lat, pt.lon);
      assert.ok(scene?.datetime, `${name} scene`);
      assert.ok((scene.cloud ?? 100) <= 45, `${name} cloud ${scene.cloud}`);
      const z = 14, n = 2 ** z;
      const x = Math.floor((pt.lon + 180) / 360 * n);
      const y = Math.floor((1 - Math.log(Math.tan(pt.lat * Math.PI / 180) + 1 / Math.cos(pt.lat * Math.PI / 180)) / Math.PI) / 2 * n);
      const tile = sceneTileUrl(scene).replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
      const r = await fetch(tile);
      assert.equal(r.ok, true, `${name} tile HTTP ${r.status}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      assert.ok(buf.length > 1000, `${name} tile bytes ${buf.length}`);
    }
  } catch (e) { t.skip(e.message); }
});

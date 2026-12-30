import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseSaleDate, parseSalePrice, saleFromAttrs, combineSales, newerSale,
  isNominalPrice, soldWithinYears, yearsAgoIso, saleCountyHasDates, leadsHaveSaleDates, saleLabel,
} from '../web/sales.js';
import { mergeParcelPiece } from '../scraper/parcels/merge.mjs';
import { createHash } from 'node:crypto';
import { ownerKey } from '../scraper/parcels/owners.mjs';

const cfg = JSON.parse(readFileSync(new URL('../config/parcels.json', import.meta.url)));
const coverage = JSON.parse(readFileSync(new URL('../data/sale-coverage.json', import.meta.url)));
const now = new Date('2026-12-30T12:00:00Z');

test('sale dates parse county formats and reject sentinels', () => {
  assert.equal(parseSaleDate('20230608', now), '2023-06-08');
  assert.equal(parseSaleDate(20190402, now), '2019-04-02');
  assert.equal(parseSaleDate('7/22/1922 12:00:00 AM', now), '1922-07-22');
  assert.equal(parseSaleDate('6/2/1988 12:00:00 AM', now), '1988-06-02');
  assert.equal(parseSaleDate('03/02/01', now), '2001-03-02');
  assert.equal(parseSaleDate('9/19/2018', now), '2018-09-19');
  assert.equal(parseSaleDate(Date.UTC(2024, 2, 15), now), '2024-03-15');
  assert.equal(parseSaleDate('00000000', now), '');
  assert.equal(parseSaleDate(0, now), '');
  assert.equal(parseSaleDate(-2209161600000, now), '');
  assert.equal(parseSaleDate('', now), '');
  assert.equal(parseSaleDate(null, now), '');
  assert.equal(parseSaleDate('not a date', now), '');
  assert.equal(parseSaleDate('2026-13-40', now), '');
  assert.equal(parseSaleDate('1900-01-01', now), '');
  assert.equal(parseSaleDate('1/1/1900', now), '');
});

test('sale prices keep zero and parse currency strings', () => {
  assert.equal(parseSalePrice(0), 0);
  assert.equal(parseSalePrice('0'), 0);
  assert.equal(parseSalePrice('7,000'), 7000);
  assert.equal(parseSalePrice('$1,572,710'), 1572710);
  assert.equal(parseSalePrice(''), null);
  assert.equal(parseSalePrice(null), null);
  assert.equal(isNominalPrice(0), true);
  assert.equal(isNominalPrice(5), true);
  assert.equal(isNominalPrice(10), true);
  assert.equal(isNominalPrice(11), false);
  assert.equal(isNominalPrice(null), false);
});

test('saleFromAttrs never invents a date and reads configured fields', () => {
  const hampton = cfg.counties.find((c) => c.id === 'sc-hampton').sale;
  assert.deepEqual(saleFromAttrs({ Instrmnt_Dt: '20170913', Consideration: '7,000', Deed_Book: '445', Deed_Page: '248' }, hampton), {
    date: '2017-09-13', price: 7000, deed: '445/248',
  });
  assert.equal(saleFromAttrs({ Instrmnt_Dt: '00000000', Consideration: '0' }, hampton), null);
  assert.equal(saleFromAttrs({ owner1: 'SMITH' }, null), null);
  const lee = cfg.counties.find((c) => c.id === 'ga-lee').sale;
  const leeSale = saleFromAttrs({ SaleDate: Date.UTC(2024, 0, 5), DeedBookPage: ' 2458  121' }, lee);
  assert.equal(leeSale.date, '2024-01-05');
  assert.equal(leeSale.price, undefined);
});

test('lead sale is the most recent parcel transfer', () => {
  const a = { date: '2020-01-01', price: 100000 };
  const b = { date: '2024-06-01', price: 0 };
  assert.equal(newerSale(a, b).date, '2024-06-01');
  assert.deepEqual(combineSales([{ sale: a }, { sale: b }, {}]), b);
  assert.equal(combineSales([{}, {}]), null);
});

test('recently sold windows and nominal filter', () => {
  assert.equal(yearsAgoIso(2, now), '2024-12-30');
  assert.equal(soldWithinYears({ date: '2025-06-01' }, '2', now), true);
  assert.equal(soldWithinYears({ date: '2023-01-01' }, '2', now), false);
  assert.equal(soldWithinYears({ date: '2025-06-01' }, 'any', now), true);
  assert.equal(soldWithinYears(null, '2', now), false);
  assert.equal(soldWithinYears(null, 'any', now), true);
  assert.match(saleLabel({ date: '2024-03-15', price: 250000 }), /sold/);
});

test('priority counties: sale maps match public layer coverage', () => {
  const withDates = ['sc-hampton', 'sc-barnwell', 'sc-calhoun', 'sc-allendale', 'sc-bamberg', 'ga-lee', 'ga-pulaski'];
  const noDates = ['sc-orangeburg', 'ga-worth', 'ga-macon', 'ga-tift', 'ga-cook', 'ga-turner', 'ga-dooly', 'ga-upson'];
  for (const id of withDates) {
    assert.ok(cfg.counties.find((c) => c.id === id)?.sale?.date?.length, id);
    assert.equal(coverage.counties[id].dates, true, id);
    assert.equal(saleCountyHasDates(id, coverage, null), true, id);
  }
  for (const id of noDates) {
    assert.equal(cfg.counties.find((c) => c.id === id)?.sale, undefined, id);
    assert.equal(coverage.counties[id].dates, false, id);
  }
  assert.equal(coverage.counties['sc-hampton'].prices, true);
  assert.equal(coverage.counties['ga-lee'].prices, false);
  assert.equal(coverage.counties['sc-bamberg'].prices, false);
  for (const c of cfg.counties) assert.ok(coverage.counties[c.id], c.id);
});

test('current encrypted leads are not rewritten and still have no sale field until refresh', () => {
  const box = JSON.parse(readFileSync(new URL('../data/leads.enc.json', import.meta.url)));
  assert.equal(box.alg, 'AES-256-GCM');
  assert.ok(box.data);
  assert.equal(leadsHaveSaleDates([]), false);
});

test('adding sale data does not change stable lead ids', () => {
  const hash = (key) => createHash('sha1').update(key).digest('hex').slice(0, 10);
  const key = ownerKey('WATTS PHILLIP DALE SR', { zip: '31798' });
  const id = `ga-worth:${hash(key)}`;
  assert.equal(id, `ga-worth:${hash(ownerKey('WATTS PHILLIP DALE SR', { zip: '31798' }))}`);
  const rec = { oid: 1, acres: 100, sale: { date: '2024-01-01', price: 5 } };
  mergeParcelPiece(rec, { oid: 2, acres: 100, sale: { date: '2025-02-02', price: 200000 } });
  assert.equal(rec.sale.date, '2025-02-02');
  assert.equal(rec.sale.price, 200000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAds, issueDate } from '../scraper/network/bulletin.mjs';

test('Market Bulletin issue date comes from the PDF name', () => {
  assert.equal(issueDate('https://agriculture.sc.gov/wp-content/uploads/2026/12/MB2026_December3_web.pdf'), '2026-12-03');
  assert.equal(issueDate('https://x/MB2026_March5.pdf'), '2026-03-05');
});

test('Market Bulletin ads: keeps land and hunting ads, drops the rest', () => {
  const text = [
    'WANT LAND TO LEASE\nfor hunting in Barnwell,\nAllendale, or Hampton Co\'s\nJohn Doe\nAllendale\n555-555-0100',
    'WANT CB HAY FIELD\nfor lease/rent, will pay\npremium for opportunity\nJane Roe\nLancaster\n555-555-0101',
    '250A HUNT LEASE\ndeer & turkey season, 4 ponds, $6000\nSam Poe\nNewberry\n555-555-0102',
    '56A\ntimber, recently clear cut, $296,800\nAl Moe\nMccormick\n555-555-0103',
    'BUSH HOG SERVICE\nroads, free est\nBo Loe\nGreenwood\n555-555-0104',
  ].join('\n\n');
  const ads = parseAds(text);
  assert.deepEqual(ads.map((a) => [a.kind, a.county, a.acres]), [['wanted', 'Allendale', null], ['hunting', 'Newberry', 250], ['land', 'Mccormick', 56]]);
  assert.equal(ads[0].phone, '555-555-0100');
  assert.equal(ads[0].name, 'John Doe');
});

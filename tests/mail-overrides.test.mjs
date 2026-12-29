import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseMailLine, applyMailOverrides, applyMailOverride, overrideForLead, overridesMap } from '../web/mailOverrides.js';
import { encryptJSON, decryptJSON } from '../scraper/parcels/crypto.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parses a PO box line into street, city, state, ZIP', () => {
  assert.deepEqual(parseMailLine('P O BOX 68, WILDWOOD, FL 34785'), {
    careOf: '',
    mail: { street: 'P O Box 68', city: 'Wildwood', state: 'FL', zip: '34785' },
  });
});

test('parses C/O and % prefixes and keeps APT / SUITE on the street', () => {
  assert.deepEqual(parseMailLine('C/O JANE DOE, 12 PINE ST APT 3, TIFTON, GA 31794'), {
    careOf: 'Jane Doe',
    mail: { street: '12 Pine St Apt 3', city: 'Tifton', state: 'GA', zip: '31794' },
  });
  assert.deepEqual(parseMailLine('% WATTS FARMS, 100 OAK AVE SUITE 200, MACON, GA 31210'), {
    careOf: 'Watts Farms',
    mail: { street: '100 Oak Ave Suite 200', city: 'Macon', state: 'GA', zip: '31210' },
  });
  const glued = parseMailLine('C/O JOHN SMITH 123 MAIN ST, SYLVESTER, GA 31791');
  assert.equal(glued.careOf, 'John Smith');
  assert.equal(glued.mail.street, '123 Main St');
  assert.equal(glued.mail.city, 'Sylvester');
});

test('parses a combined street city state ZIP with no extra commas', () => {
  const p = parseMailLine('150 ROBERSON MILL RD MILLEDGEVILLE, GA 31061');
  assert.equal(p.mail.street, '150 Roberson Mill Rd');
  assert.equal(p.mail.city, 'Milledgeville');
  assert.equal(p.mail.state, 'GA');
  assert.equal(p.mail.zip, '31061');
});

test('applies an override by lead id and leaves the id unchanged', () => {
  const lead = {
    id: 'ga-worth:466d152b16',
    owner: 'OLD OWNER',
    ownerType: 'individual',
    acres: 300,
    state: 'GA',
    mail: null,
    parcels: [{ id: '00860001', acres: 300 }],
    legacyIds: ['ga-worth:oldid'],
  };
  const overrides = {
    'ga-worth:466d152b16': {
      owner: 'WATTS PHILLIP DALE SR',
      mail: 'P O BOX 68, WILDWOOD, FL 34785',
      acres: 320,
      parcel: '00860001',
      status: 'match',
      note: 'qPublic 2026-12-29',
      src: 'https://qpublic.example/worth',
    },
  };
  const [out] = applyMailOverrides([lead], overrides);
  assert.equal(out.id, 'ga-worth:466d152b16');
  assert.equal(out.owner, 'WATTS PHILLIP DALE SR');
  assert.equal(out.acres, 320);
  assert.equal(out.mail.street, 'P O Box 68');
  assert.equal(out.mail.city, 'Wildwood');
  assert.equal(out.mail.state, 'FL');
  assert.equal(out.mail.zip, '34785');
  assert.equal(out.absentee, 'out of state');
  assert.equal(out.mailOverride.src, 'https://qpublic.example/worth');
  assert.equal(out.mailOverride.note, 'qPublic 2026-12-29');
  assert.equal(lead.mail, null);
});

test('matches a legacy lead id and flags a sold property when the owner differs', () => {
  const lead = { id: 'ga-worth:newid', owner: 'SCRAPED NAME', ownerType: 'individual', state: 'GA', legacyIds: ['ga-worth:466d152b16'], mail: { street: 'County Road', city: 'Sylvester', state: 'GA', zip: '31791' } };
  const ov = overrideForLead(lead, { 'ga-worth:466d152b16': { owner: 'WATTS PHILLIP DALE SR', mail: 'P O BOX 68, WILDWOOD, FL 34785', status: 'owner_changed' } });
  assert.equal(ov.owner, 'WATTS PHILLIP DALE SR');
  const out = applyMailOverride(lead, ov);
  assert.equal(out.id, 'ga-worth:newid');
  assert.equal(out.owner, 'WATTS PHILLIP DALE SR');
  assert.equal(out.scrapedOwner, 'SCRAPED NAME');
  assert.equal(out.mailOverride.ownerChanged, true);
  assert.equal(out.mail.city, 'Wildwood');
});

test('missing or empty overrides leave leads unchanged', () => {
  const leads = [{ id: 'ga-worth:1', owner: 'A', mail: null }];
  assert.equal(applyMailOverrides(leads, null), leads);
  assert.equal(applyMailOverrides(leads, {}), leads);
  assert.deepEqual(applyMailOverrides(leads, { 'other:id': { owner: 'B' } }), leads);
  assert.deepEqual(overridesMap(null), {});
  assert.deepEqual(overridesMap({}), {});
});

test('encrypt-overrides CLI writes a decryptable file and refuses a repo plaintext path', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mail-ov-'));
  const plain = path.join(dir, 'overrides.json');
  const enc = path.join(dir, 'mail-overrides.enc.json');
  const payload = { 'ga-worth:466d152b16': { owner: 'WATTS PHILLIP DALE SR', mail: 'P O BOX 68, WILDWOOD, FL 34785' } };
  await writeFile(plain, JSON.stringify(payload));
  const pass = 'test-passphrase-ok';
  const ok = spawnSync(process.execPath, [path.join(ROOT, 'scripts/encrypt-overrides.mjs'), plain, enc], {
    env: { ...process.env, LEADS_PASSPHRASE: pass },
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);
  const box = JSON.parse(await readFile(enc, 'utf8'));
  assert.equal(box.alg, 'AES-256-GCM');
  assert.deepEqual(decryptJSON(box, pass), payload);

  const inside = path.join(ROOT, 'data/mail-overrides.json');
  const refused = spawnSync(process.execPath, [path.join(ROOT, 'scripts/encrypt-overrides.mjs'), inside, enc], {
    env: { ...process.env, LEADS_PASSPHRASE: pass },
    encoding: 'utf8',
  });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /outside the repository/);
});

test('same crypto format as leads: encryptJSON round-trips an overrides object', () => {
  const pass = 'another-test-phrase';
  const payload = { 'ga-lee:abc': { owner: 'LEE OWNER', mail: '1 MAIN ST, LEESBURG, GA 31763' } };
  const box = encryptJSON(payload, pass);
  assert.equal(box.v, 1);
  assert.equal(box.kdf, 'PBKDF2-SHA256');
  assert.deepEqual(decryptJSON(box, pass), payload);
});

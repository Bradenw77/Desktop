#!/usr/bin/env node
// Encrypt hand-verified owner / mailing-address overrides for the Landowners tab.
// Same AES-256-GCM format and passphrase as data/leads.enc.json.
//
//   LEADS_PASSPHRASE='...' node scripts/encrypt-overrides.mjs /tmp/mail-overrides.json
//   LEADS_PASSPHRASE='...' node scripts/encrypt-overrides.mjs /tmp/mail-overrides.json data/mail-overrides.enc.json
//
// Keep the plaintext file outside the repo. The encrypted output is safe to commit.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encryptJSON } from '../scraper/parcels/crypto.mjs';
import { overridesMap, parseMailLine } from '../web/mailOverrides.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
const dest = path.resolve(process.argv[3] || path.join(ROOT, 'data/mail-overrides.enc.json'));
const passphrase = process.env.LEADS_PASSPHRASE;

if (!src) {
  console.error('Usage: LEADS_PASSPHRASE=... node scripts/encrypt-overrides.mjs <plaintext.json> [out.enc.json]');
  process.exit(1);
}
if (!passphrase) {
  console.error('Set LEADS_PASSPHRASE to the same passphrase you type in the Landowners tab.');
  process.exit(1);
}

const srcPath = path.resolve(src);
if (srcPath.startsWith(ROOT + path.sep) && !srcPath.endsWith('.enc.json')) {
  console.error('Keep the plaintext overrides file outside the repository.');
  process.exit(1);
}

const raw = JSON.parse(await readFile(srcPath, 'utf8'));
const overrides = overridesMap(raw);
if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
  throw new Error('Overrides file must be a JSON object keyed by lead id.');
}

let n = 0;
for (const [id, ov] of Object.entries(overrides)) {
  if (!ov || typeof ov !== 'object') throw new Error(`Override for ${id} must be an object.`);
  if (ov.mail) {
    const parsed = parseMailLine(ov.mail);
    if (!parsed.mail?.street) console.warn(`Warning: could not parse a street from mail for ${id}`);
  }
  n++;
}

await writeFile(dest, JSON.stringify(encryptJSON(overrides, passphrase)));
console.log(`Wrote ${path.relative(ROOT, dest) || dest} with ${n} override${n === 1 ? '' : 's'}.`);

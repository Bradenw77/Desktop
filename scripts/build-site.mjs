#!/usr/bin/env node
// Assemble the GitHub Pages site: web/* at the root plus data/ (listings, sources, watch, status, counties).
import { cp, mkdir, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
await rm(OUT, { recursive: true, force: true });
await mkdir(path.join(OUT, 'data'), { recursive: true });
await cp(path.join(ROOT, 'web'), OUT, { recursive: true });
for (const f of await readdir(path.join(ROOT, 'data'))) {
  if (f.endsWith('.json')) await cp(path.join(ROOT, 'data', f), path.join(OUT, 'data', f));
}
if (!existsSync(path.join(OUT, '.nojekyll'))) await (await import('node:fs/promises')).writeFile(path.join(OUT, '.nojekyll'), '');
console.log(`Built ${path.relative(ROOT, OUT)}/ with`, (await readdir(path.join(OUT, 'data'))).join(', '));

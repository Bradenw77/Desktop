#!/usr/bin/env node
// Assemble the GitHub Pages site: web/* at the root plus data/ (listings, sources, watch, status, counties).
import { cp, mkdir, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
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
// Stamp every script and the stylesheet with a version made from their contents, so after an update the
// browser loads the new page and new scripts together, never an old page with new scripts (GitHub Pages
// lets browsers cache each file for 10 minutes).
const files = (await readdir(OUT)).filter((f) => /\.(js|css|html)$/.test(f)).sort();
const h = createHash('sha1');
for (const f of files) h.update(f).update(await readFile(path.join(OUT, f)));
const v = h.digest('hex').slice(0, 10);
for (const f of files) {
  const file = path.join(OUT, f);
  let s = await readFile(file, 'utf8');
  if (f.endsWith('.js')) s = s.replace(/((?:from|import)\s*\(?\s*)(['"])(\.\/[^'"?]+\.js)\2/g, `$1$2$3?v=${v}$2`);
  if (f.endsWith('.html')) s = s.replace(/(<script[^>]*\ssrc=")([^"?]+\.js)"/g, `$1$2?v=${v}"`).replace(/(<link rel="stylesheet" href=")([^"?]+\.css)"/g, `$1$2?v=${v}"`);
  await writeFile(file, s);
}
console.log(`Version ${v}`);
if (!existsSync(path.join(OUT, '.nojekyll'))) await (await import('node:fs/promises')).writeFile(path.join(OUT, '.nojekyll'), '');
console.log(`Built ${path.relative(ROOT, OUT)}/ with`, (await readdir(path.join(OUT, 'data'))).join(', '));
if (existsSync(path.join(OUT, 'dreamhouse-maltese', 'index.html'))) {
  console.log('Dreamhouse Maltese site copied to _site/dreamhouse-maltese/');
}

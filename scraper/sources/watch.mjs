// "watch" strategy: for portals with no structured listings, fingerprint the page text and report changes.
import { createHash } from 'node:crypto';
import { goto, bodyText } from '../lib/browser.mjs';

/** Normalize text so cookie banners, years in footers and whitespace don't trigger false changes. */
export function fingerprintText(t) {
  return t
    .replace(/©\s*\d{4}[^\n]*/g, '')
    .replace(/\b(cookie|consent|accept all|reject all)[^\n]*/gi, '')
    .replace(/Ray ID:\s*\w+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function scrape({ context, source }) {
  const page = await context.newPage();
  try {
    await goto(page, source.url, { waitUntil: 'domcontentloaded', settle: 3500 });
    const text = fingerprintText(await bodyText(page, source.watchSelector || 'main, body'));
    if (text.length < 80) throw new Error('page text too short – blocked or failed to render');
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 16);
    return { watch: { hash, excerpt: text.slice(0, 1200) } };
  } finally {
    await page.close();
  }
}

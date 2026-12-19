// Larson & McGowin: static "Recreational Leases" list. Each lease links to /properties/<slug>/.
import { goto } from '../lib/browser.mjs';
import { findState, parseMoney } from '../lib/normalize.mjs';

const URL = 'https://larsonmcgowin.com/properties/';

export function parseBlock(text, href) {
  const t = text.replace(/\s+/g, ' ').trim();
  const leased = /\*{0,3}\s*LEASED\s*\*{0,3}/i.test(t);
  const title = t.replace(/\*+\s*LEASED\s*\*+/gi, '').split(/ (?=[A-Z][a-z]+ County, )/)[0].trim().slice(0, 140);
  const cm = t.match(/([A-Z][A-Za-z. ]+?) County,\s*([A-Z][a-z]+(?: [A-Z][a-z]+)?)/);
  const acres = parseFloat((t.match(/([\d,.]+)\s*Acres/i)?.[1] || '').replace(/,/g, '')) || null;
  const term = t.match(/([A-Z][a-z]+ \d{1,2}, \d{4}\s*(?:thru|through|to|-)\s*[A-Z][a-z]+ \d{1,2}, \d{4})/)?.[1] || null;
  // Either "$431.46 including insurance" (whole tract) or "$10.16/Acre including insurance" (rate).
  const rate = t.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*Acre/i);
  const price = rate && acres
    ? Math.round(parseMoney(rate[1]) * acres * 100) / 100
    : parseMoney(t.match(/\$\s*[\d,]+(?:\.\d+)?/)?.[0]);
  return {
    source: 'larson-mcgowin',
    key: href.replace(/\/$/, '').split('/').pop(),
    kind: 'lease',
    tract: true,
    title: title || 'Larson & McGowin lease',
    url: href,
    state: findState(cm ? `${cm[1]} County, ${cm[2]}` : t),
    county: cm ? cm[1].trim() : null,
    acres, total: price, term,
    status: leased ? 'leased' : 'available',
    text: t.slice(0, 500),
  };
}

export async function scrape({ context, wanted }) {
  const page = await context.newPage();
  try {
    await goto(page, URL, { waitUntil: 'domcontentloaded', settle: 1000 });
    await page.waitForSelector('a[href*="/properties/"]', { timeout: 20_000 }).catch(() => {});
    const blocks = await page.$$eval('a[href*="/properties/"]', (as) => {
      const seen = new Map();
      for (const a of as) {
        const href = a.href.split('#')[0];
        if (/\/properties\/?$/.test(href) || seen.has(href)) continue;
        let n = a;
        for (let i = 0; i < 6 && n.parentElement; i++) {
          n = n.parentElement;
          if (/Acres/i.test(n.innerText) && /\$/.test(n.innerText)) break;
        }
        seen.set(href, n.innerText);
      }
      return [...seen].map(([href, text]) => ({ href, text }));
    });
    return blocks.map((b) => parseBlock(b.text, b.href)).filter((l) => wanted.includes(l.state));
  } finally {
    await page.close();
  }
}

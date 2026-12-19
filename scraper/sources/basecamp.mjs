// Base Camp Leasing: nationwide paged list; keep AL/GA/SC/TN by the "County, ST" in each card.
import { goto, sleep } from '../lib/browser.mjs';

const LIST = (n) => `https://www.basecampleasing.com/land/hunting-lease.htm?Page=${n}&Show=All&Records=50`;
const MAX_PAGES = 25;

export function parseCard(text, href) {
  const t = text.replace(/\s+/g, ' ');
  const prop = t.match(/Property #:\s*(\d+)/)?.[1] || href.match(/\/(\d+)\//)?.[1];
  const loc = t.match(/([A-Z][A-Za-z. ]+?) County,\s*([A-Z]{2})/);
  const price = parseFloat((t.match(/\$\s*([\d,]+(?:\.\d+)?)/)?.[1] || '').replace(/,/g, '')) || null;
  const acres = parseFloat((t.match(/([\d,.]+)\s*Acres/i)?.[1] || '').replace(/,/g, '')) || null;
  const members = parseInt(t.match(/Max Hunters:\s*(\d+)/i)?.[1] || '', 10) || null;
  const status = /\bAvailable\b/.test(t) ? 'available' : /Leased|Pending|Sold/i.test(t) ? 'leased' : 'available';
  return {
    source: 'basecamp', key: prop, kind: 'lease',
    title: loc ? `${loc[1]} County, ${loc[2]} – ${acres ?? '?'} ac (Base Camp #${prop})` : `Base Camp #${prop}`,
    url: href, state: loc?.[2] || null, county: loc?.[1] || null,
    acres, total: price, members, status,
    text: t.replace(/var favorite_userid = null;/, '').slice(0, 600),
  };
}

export async function scrape({ context, wanted, log }) {
  const page = await context.newPage();
  const out = [];
  const seen = new Set();
  try {
    for (let n = 1; n <= MAX_PAGES; n++) {
      try {
        await goto(page, LIST(n), { settle: 1200 });
      } catch (e) {
        log(`  basecamp page ${n}: ${e.message.split('\n')[0]}`);
        break;
      }
      const cards = await page.$$eval('.results-item', (xs) => xs.map((x) => ({
        text: x.innerText,
        href: x.querySelector('a[href*="-Hunting-Lease.html"]')?.href,
      })));
      const fresh = cards.filter((c) => c.href && !seen.has(c.href));
      if (!fresh.length) break;
      for (const c of fresh) {
        seen.add(c.href);
        const l = parseCard(c.text, c.href);
        if (wanted.includes(l.state)) out.push(l);
      }
      await sleep(1500);
    }
  } finally {
    await page.close();
  }
  return out;
}

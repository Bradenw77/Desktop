// Westervelt Wildlife Services: Available Leases + Clubs Seeking Members (card_land cards).
import { goto } from '../lib/browser.mjs';

const LEASES = 'https://westerveltwildlife.com/hunting-leases/available-leases/';
const CLUBS = 'https://westerveltwildlife.com/hunting-leases/clubs-seeking-members/';

// Strip phone numbers and emails from free text before storing it.
export const scrub = (s) => (s || '')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
  .replace(/\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]');

async function cards(page) {
  return page.$$eval('.card_land', (cs) => cs.map((c) => ({
    where: c.querySelector('h6')?.innerText?.trim() || '',
    name: c.querySelector('h4, h3, h5')?.innerText?.trim() || '',
    desc: c.querySelector('p.text-secondary, p')?.innerText?.trim() || '',
    all: c.innerText,
    link: c.querySelector('a[href^="http"]:not([href^="mailto"]):not([href^="tel"])')?.href || null,
  })));
}

const parseWhere = (w) => {
  const m = w.match(/^(.*?),\s*([A-Z]{2})$/);
  return m ? { county: m[1], state: m[2] } : { county: null, state: null };
};

export async function scrape({ context, wanted }) {
  const page = await context.newPage();
  const out = [];
  try {
    await goto(page, LEASES, { waitUntil: 'domcontentloaded', settle: 2500 });
    const text = await page.evaluate(() => document.body.innerText);
    if (!/No Available Leases/i.test(text)) {
      for (const c of await cards(page)) {
        const { county, state } = parseWhere(c.where);
        out.push({
          source: 'westervelt', key: `lease-${c.name || c.where}`, kind: 'lease',
          title: `Westervelt lease ${c.name} – ${c.where}`, url: c.link || LEASES,
          state, county, text: scrub(c.all),
        });
      }
    }
    await goto(page, CLUBS, { waitUntil: 'domcontentloaded', settle: 2500 });
    for (const c of await cards(page)) {
      const { county, state } = parseWhere(c.where);
      out.push({
        source: 'westervelt', key: `club-${c.where}-${c.name}`, kind: 'club',
        title: `${c.name} seeking members – ${c.where}`, url: CLUBS,
        state, county,
        text: scrub(c.desc) || 'Club on Westervelt land seeking members. Contact details are on the source page.',
      });
    }
  } finally {
    await page.close();
  }
  return out.filter((l) => wanted.includes(l.state));
}

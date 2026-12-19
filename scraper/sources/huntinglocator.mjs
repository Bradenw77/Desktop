// HuntingLocator state pages. robots.txt: Crawl-Delay 20, so one page per state with a 20 s gap.
import { goto, sleep } from '../lib/browser.mjs';
import { STATE_NAMES } from '../lib/normalize.mjs';

export async function scrape({ context, wanted, log }) {
  const page = await context.newPage();
  const out = [];
  const failed = []; // states whose page failed or came back empty: their stored listings must not be marked gone
  try {
    for (const [i, st] of wanted.entries()) {
      if (i > 0) await sleep(20_000);
      const url = `https://huntinglocator.com/leases/state/${STATE_NAMES[st].toLowerCase().replace(/ /g, '-')}`;
      try {
        await goto(page, url, { waitUntil: 'domcontentloaded', settle: 1500 });
        if (!(await page.locator('article.property-item').count())) {
          log(`  huntinglocator ${st}: empty page, retrying in 30 s`);
          await sleep(30_000);
          await goto(page, url, { waitUntil: 'domcontentloaded', settle: 3000 });
        }
        if (!(await page.locator('article.property-item').count())) failed.push(st);
        const items = await page.$$eval('article.property-item', (as) => as.map((a) => ({
          href: a.querySelector('a.property-link, a[href*="/leases/details/"]')?.href,
          title: a.querySelector('.property-title h3, h3')?.innerText?.trim(),
          price: [...a.querySelectorAll('.font-heading')].map((x) => x.innerText).find((x) => /Price/i.test(x)) || '',
          desc: a.querySelector('.property-description')?.innerText?.trim() || '',
          all: a.innerText,
        })));
        for (const it of items) {
          if (!it.href) continue;
          // The "Price $1000 - $5000" line is a site-wide bucket, not the lease price, so it is kept as a note
          // only. A price stated in the description itself is still picked up by the normalizer.
          const bucket = it.price.replace(/Price/i, '').trim();
          out.push({
            source: 'huntinglocator',
            key: it.href.split('/leases/details/')[1] || it.href,
            kind: /club|member/i.test(`${it.title} ${it.desc}`) ? 'club' : 'lease',
            title: it.title,
            url: it.href,
            state: st,
            priceNote: bucket ? `HuntingLocator price bucket ${bucket}` : null,
            text: it.desc,
          });
        }
      } catch (e) {
        failed.push(st);
        log(`  huntinglocator ${st}: ${e.message.split('\n')[0]}`);
      }
    }
  } finally {
    await page.close();
  }
  if (failed.length) log(`  huntinglocator: incomplete for ${failed.join(', ')}; keeping their stored listings`);
  out.incompleteStates = failed;
  return out;
}

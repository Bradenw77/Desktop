// GON Forum (XenForo): newest threads on page 1, plus the first post of threads we haven't seen.
import { goto, sleep } from '../lib/browser.mjs';
import { findState } from '../lib/normalize.mjs';
import { scrub } from './westervelt.mjs';

const MAX_NEW_THREADS = 15;
export const MAX_AGE_DAYS = 45;
const POSTED = /^(Posted \d{4}-\d{2}-\d{2}\.\s*)+/;
// "Posted 2026-11-02. ..." -> "2026-11-02" (the date GON shows for the first post), or ''.
export const postedDate = (text) => String(text || '').match(/^Posted (\d{4}-\d{2}-\d{2})\./)?.[1] || '';

export async function scrape({ context, source, wanted, known, log }) {
  const page = await context.newPage();
  const out = [];
  try {
    await goto(page, source.url, { settle: 2000 });
    const threads = await page.$$eval('.structItem--thread', (xs) => xs.map((x) => {
      const a = x.querySelector('.structItem-title a[href*="/threads/"]');
      return {
        title: a?.innerText?.trim(),
        href: a?.href,
        date: x.querySelector('.structItem-startDate time')?.getAttribute('datetime'),
        sticky: !!x.querySelector('.structItem-status--sticky'),
        locked: !!x.querySelector('.structItem-status--locked'),
      };
    }));
    const cutoff = Date.now() - MAX_AGE_DAYS * 864e5;
    let fetched = 0;
    for (const t of threads) {
      if (!t.href || t.sticky || t.locked) continue;
      if (t.date && Date.parse(t.date) < cutoff) continue;
      const key = t.href.match(/\.(\d+)\/?/)?.[1] || t.href;
      const id = `${source.id}:${key}`;
      let text = known.get(id)?.text || '';
      if (!known.has(id) && fetched < MAX_NEW_THREADS) {
        fetched++;
        try {
          await sleep(2000);
          await goto(page, t.href, { settle: 1000 });
          text = await page.$eval('.message-body .bbWrapper', (el) => el.innerText).catch(() => '');
        } catch (e) {
          log(`  gon thread ${key}: ${e.message.split('\n')[0]}`);
        }
      }
      const state = source.states.length === 1 ? source.states[0] : findState(`${t.title} ${text}`, wanted);
      if (!state || !wanted.includes(state)) continue;
      out.push({
        source: source.id, key, kind: 'club',
        title: t.title, url: t.href, state,
        text: `${t.date ? `Posted ${t.date.slice(0, 10)}. ` : ''}${scrub(text.replace(POSTED, '')).slice(0, 550)}`,
      });
    }
  } finally {
    await page.close();
  }
  return out;
}

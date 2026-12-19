// Orbis RLMS portals (Green Diamond, Legacy, Premier/TIR, cglease): ASP.NET "Show Property List" results.
import { goto, bodyText } from '../lib/browser.mjs';

/** Parse the results page text into raw listings. Exported for tests. */
export function parseResults(text, sourceId, url) {
  const blocks = text.split(/RLU No:/).slice(1);
  const out = [];
  for (const b of blocks) {
    const rlu = b.match(/^\s*([A-Za-z0-9-]+)/)?.[1];
    if (!rlu) continue;
    const acres = parseFloat((b.match(/Acres:\s*([\d,.]+)/)?.[1] || '').replace(/,/g, '')) || null;
    const loc = b.match(/Location:\s*([^\n]+)/)?.[1]?.trim() || '';
    const price = parseFloat((b.match(/(?:RLU|License|Lease)\s*Price:\s*\$\s*([\d,.]+)/)?.[1] || '').replace(/,/g, '')) || null;
    const term = b.match(/(?:Lease|License)\s*Term:\s*([0-9/]+\s*to\s*[0-9/]+)/)?.[1] || null;
    const bidding = /Bid Now|Open for bidding|Place Bid/i.test(b);
    // "Jefferson County, AL" or "Tuscaloosa-AL"
    let county = null, state = null;
    let m = loc.match(/^(.*?)\s*County,\s*([A-Z]{2})/);
    if (m) { county = m[1]; state = m[2]; }
    else if ((m = loc.match(/^(.*?)-([A-Z]{2})$/))) { county = m[1]; state = m[2]; }
    out.push({
      source: sourceId,
      key: rlu,
      kind: 'lease',
      tract: true,
      title: `RLU ${rlu} – ${loc}`,
      url,
      state, county, acres, total: price, term,
      text: `${bidding ? 'Open for bidding. ' : 'License now, no bidding. '}Find RLU ${rlu} on the search page.`,
    });
  }
  return out;
}

export async function scrape({ context, source, wanted }) {
  const page = await context.newPage();
  try {
    await goto(page, source.url, { waitUntil: 'networkidle', settle: 500 });
    const all = [];
    await Promise.all([
      page.waitForURL(/SearchResults/i, { timeout: 45_000 }),
      page.click('#MainContent_btnSearchProp'),
    ]);
    await page.waitForLoadState('networkidle');
    for (let i = 0; i < 15; i++) {
      all.push(...parseResults(await bodyText(page), source.id, source.url));
      const next = page.locator('a', { hasText: /^(Next|›|»|>)$/ }).first();
      if (!(await next.count())) break;
      await Promise.all([page.waitForLoadState('networkidle'), next.click()]);
    }
    const seen = new Set();
    return all.filter((l) => wanted.includes(l.state) && !seen.has(l.key) && seen.add(l.key));
  } finally {
    await page.close();
  }
}

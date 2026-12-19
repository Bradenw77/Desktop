// Rayonier Hunting: the Salesforce map page loads every RLU in one Visualforce remoting call.
import { goto } from '../lib/browser.mjs';
import { stateAbbr } from '../lib/normalize.mjs';

const MAP = 'https://www.rayonierhunting.com/s/map?type=0128X000001NYNNQA4';

export function mapProduct(x) {
  return {
    source: 'rayonier',
    key: x.lmsId || x.id,
    kind: 'lease',
    tract: true,
    title: `Rayonier ${x.name} – ${x.county} Co., ${stateAbbr(x.state) || x.state}${x.isBidding ? ' (bidding)' : ''}`,
    url: MAP,
    state: x.state,
    county: x.county,
    acres: Number(x.acres) || null,
    total: Number(x.price) || null,
    term: x.startDate && x.endDate ? `${x.startDate} to ${x.endDate}` : null,
    status: x.computedStatus === 'Available' ? 'available' : 'unavailable',
    text: `Recreational Lease Unit, ${x.computedStatus}${x.isBidding ? ', open for bidding' : ''}. Search the RLU number on the Rayonier map.`,
  };
}

export async function scrape({ context, wanted }) {
  const page = await context.newPage();
  try {
    const got = new Promise((resolve) => {
      page.on('response', async (r) => {
        if (!r.url().includes('/apexremote')) return;
        try {
          const j = await r.json();
          for (const x of j) if (x.method === 'getFullListOfProducts') resolve(x.result);
        } catch { /* not JSON */ }
      });
    });
    await goto(page, MAP, { settle: 0 });
    const products = await Promise.race([got, page.waitForTimeout(60_000).then(() => null)]);
    if (!Array.isArray(products)) throw new Error('getFullListOfProducts never arrived');
    return products
      .filter((x) => x.productType === 'RLU' && wanted.includes(stateAbbr(x.state)))
      .filter((x) => x.computedStatus === 'Available')
      .map(mapProduct);
  } finally {
    await page.close();
  }
}

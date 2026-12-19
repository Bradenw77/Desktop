import { chromium } from 'playwright';

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 LeaseScout/1.0';

export async function launch() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ userAgent: USER_AGENT, viewport: { width: 1280, height: 900 } });
  context.setDefaultTimeout(45_000);
  return { browser, context };
}

/** goto with a couple of retries for flaky timber-company servers. */
export async function goto(page, url, { waitUntil = 'domcontentloaded', settle = 2500, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await page.goto(url, { waitUntil, timeout: 45_000 });
      if (settle) await page.waitForTimeout(settle);
      return res;
    } catch (e) {
      last = e;
      await page.waitForTimeout(3000 * (i + 1));
    }
  }
  throw last;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function bodyText(page, selector = 'body') {
  return page.evaluate((sel) => {
    for (const s of sel.split(',').map((x) => x.trim())) {
      const el = document.querySelector(s);
      if (el && el.innerText && el.innerText.trim().length > 40) return el.innerText;
    }
    return document.body ? document.body.innerText : '';
  }, selector);
}

import { test as base, type Browser } from '@playwright/test';
import { Player } from '../pages/Player';

type Players = { host: Player; guest: Player; third: Player };

async function player(page: import('@playwright/test').Page) {
  await page.addInitScript(() => localStorage.setItem('braintab.categories.language', 'sr-Latn'));
  return new Player(page);
}

async function independentPlayer({ browser, baseURL }: { browser: Browser; baseURL: string | undefined },
  provide: (player: Player) => Promise<void>) {
  const context = await browser.newContext({ baseURL });
  try {
    await provide(await player(await context.newPage()));
  } finally {
    await context.close();
  }
}

export const test = base.extend<Players>({
  host: async ({ page }, provide) => { await provide(await player(page)); },
  guest: independentPlayer,
  third: independentPlayer,
});

export { expect } from '@playwright/test';

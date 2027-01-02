import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../fixtures/players';
import { Player } from '../pages/Player';
import { RoundPage } from '../pages/RoundPage';
import type { Room } from '../../src/api/rooms';

const widths = [320, 375, 390, 414, 768, 1024, 1440];

async function inspect(page: Page, screen: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of widths) {
    await test.step(screen + ' at ' + width + 'px', async () => {
      await page.setViewportSize({ width, height: width < 768 ? 640 : 900 });
      const report = await page.evaluate(async () => {
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const root = document.documentElement;
        const outside = Array.from(document.querySelectorAll<HTMLElement>(
          'button, input, select, textarea, [role="dialog"]',
        )).filter(control => {
          const box = control.getBoundingClientRect();
          return box.width > 1 && box.height > 1 && (box.left < -1 || box.right > root.clientWidth + 1);
        }).map(control => control.getAttribute('aria-label') || control.tagName);
        const overflow = root.scrollWidth - root.clientWidth;
        // Stretch only human-readable text. Keep icon ligatures and hidden text intact.
        // Restore synchronously before React can process another event.
        const changed = new Map<Text, string>();
        let expandedOverflow: number;
        try {
          for (const element of document.querySelectorAll('h1, h2, h3, button, label')) {
            if (element.getBoundingClientRect().width < 1) continue;
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (!(node instanceof Text) || changed.has(node) || !/\p{L}{4}/u.test(node.data)) continue;
              if (node.parentElement?.closest('[aria-hidden="true"], .sr-only, [class*="material-symbols"]')) continue;
              changed.set(node, node.data);
              node.data += ' dodatno';
            }
          }
          expandedOverflow = root.scrollWidth - root.clientWidth;
        } finally {
          for (const [node, original] of changed) node.data = original;
        }
        return { overflow, outside, expandedOverflow, labels: changed.size };
      });
      expect.soft(report.overflow, screen + ' document at ' + width).toBeLessThanOrEqual(1);
      expect.soft(report.outside, screen + ' controls at ' + width).toEqual([]);
      expect.soft(report.labels, screen + ' needs visible text to expand at ' + width).toBeGreaterThan(0);
      expect.soft(report.expandedOverflow, screen + ' longer labels at ' + width).toBeLessThanOrEqual(1);
    });
  }
  await page.setViewportSize({ width: 320, height: 640 });
}

for (const language of ['sr-Latn', 'en'] as const) {
  test('FE-14 seven screens at enlarged text with a full room ' + language, async ({ browser, baseURL }, info) => {
    test.setTimeout(180_000);
    info.annotations.push({ type: 'emulation', description: browser.browserType().name() + ' ' + browser.version() });
    const contexts: BrowserContext[] = [];
    async function localizedPlayer() {
      const context = await browser.newContext({ baseURL });
      contexts.push(context);
      const page = await context.newPage();
      await page.addInitScript(locale => localStorage.setItem('braintab.categories.language', locale), language);
      return new Player(page, language);
    }
    try {
      const host = await localizedPlayer();
      const guest = await localizedPlayer();
      const { page } = host;
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(host.nickname).toBeEditable();
      await page.addStyleTag({ content: 'html { font-size: 125% !important; }' });
      await inspect(page, 'Profile');
      await host.saveProfile('Ana');
      await inspect(page, 'Home');
      await host.button('Napravi sobu').click();
      await expect(page.getByRole('slider')).toBeVisible();
      await inspect(page, 'Create');
      for (let i = 0; i < 4; i++) await host.button('Povećaj broj mesta').click();
      await page.getByRole('slider').press('Home');
      const checked = page.locator('button[aria-pressed="true"]');
      for (let i = await checked.count() - 1; i >= 3; i--) await checked.nth(i).click();
      await expect(checked).toHaveCount(3);
      const created = host.response('POST', '/api/rooms');
      await host.button('Napravi sobu').click();
      expect((await created).ok()).toBe(true);
      // WebKit may discard the navigation-triggering POST body. Read the
      // committed state through the same authenticated context instead.
      await expect(page).toHaveURL(/\/room\/(?:[A-Z0-9]{6}|(?:[BCDFGJKLMNPRSTVZ][AEIOU]){5})$/);
      const code = new URL(page.url()).pathname.split('/').pop()!;
      const response = await page.request.get('/api/rooms/' + code);
      expect(response.ok()).toBe(true);
      const room: Room = await response.json();
      expect(room.roomCode).toBe(code);
      expect(room.configuration.playerCapacity).toBe(8);
      await host.expectLobby(room.roomCode);

      await guest.identify('Boris', 'join');
      await expect(guest.page.locator('html')).toHaveAttribute('lang', language);
      await expect(guest.code).toBeEditable();
      await guest.page.addStyleTag({ content: 'html { font-size: 125% !important; }' });
      await inspect(guest.page, 'Join');
      await guest.enterCode(room.roomCode);
      await guest.expectLobby(room.roomCode);
      for (const name of ['Dunja', 'Iva', 'Sofija', 'Vuk', 'Aleksandar', 'Mila']) {
        const context = await browser.newContext({ baseURL });
        contexts.push(context);
        const peer = await context.newPage();
        await peer.addInitScript(() => localStorage.setItem('braintab.categories.language', 'sr-Latn'));
        await new Player(peer).followInvitation(room, name);
      }
      await expect(page.getByText(language === 'en' ? '8 / 8 seats taken' : '8 / 8 mesta popunjeno')).toBeVisible();
      await inspect(page, 'Lobby');
      const started = host.response('POST', '/api/rooms/' + room.roomCode + '/start');
      await host.button('Pokreni rundu').click();
      expect((await started).ok()).toBe(true);
      const round = new RoundPage(host, room);
      await round.waitForRound(1);
      const snapshot = await round.snapshot();
      expect(snapshot.phase).toBe('answering');
      if (!snapshot.round) throw new Error('Missing active round after start');
      const long = snapshot.round.letter + 'DugacakOdgovorZaProveru';
      await round.save(0, long);
      await round.fields.last().focus();
      await expect(round.fields.last()).toBeFocused();
      await inspect(page, 'Answers');
      // Reduced layout height only. A real mobile keyboard can overlay the visual viewport.
      for (const width of widths) {
        await test.step('Focused answer with reduced height at ' + width + 'px', async () => {
          await page.setViewportSize({ width, height: 360 });
          const field = round.fields.last();
          await field.focus();
          for (const control of [field, page.getByRole('timer'), host.button('Završi moj unos')]) {
            const reachable = await control.evaluate(async element => {
              element.scrollIntoView({ block: 'center', behavior: 'instant' });
              await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
              const box = element.getBoundingClientRect();
              const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
              return box.width > 0 && box.height > 0 && element.contains(hit);
            });
            expect.soft(reachable, control.toString() + ' covered at ' + width).toBe(true);
            await expect.soft(field).toBeFocused();
          }
          await expect.soft(host.button('Završi moj unos')).toBeEnabled();
        });
      }
      await page.setViewportSize({ width: 320, height: 640 });
      await round.submit(snapshot.round.roundId);
      await expect(page.getByRole('article').filter({ hasText: long })).toBeVisible({ timeout: 45_000 });
      await inspect(page, 'Voting');
      await expect(page.getByRole('heading', { name: language === 'en' ? 'Round standings' : 'Poredak u rundi' })).toBeVisible({ timeout: 35_000 });
      await page.getByRole('button', { name: /Ana/ }).click();
      await expect(page.getByRole('article').filter({ hasText: long })).toBeVisible();
      await inspect(page, 'Results');
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  });
}

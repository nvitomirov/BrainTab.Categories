import { expect } from '@playwright/test';
import type { RoundPage } from './RoundPage';

export class ReviewPage {
  constructor(private ana: RoundPage, private boris: RoundPage) {}

  async category(position: number, timeout = 8_000) {
    const column = this.ana.room.configuration.columns[position - 1];
    await Promise.all([this.ana, this.boris].map(async ({ page }) => {
      await expect(page.getByRole('progressbar', { name: column.name, exact: true }))
        .toHaveAttribute('aria-valuenow', String(position), { timeout });
    }));
  }

  async checkAnswers(ana: string, boris: string) {
    for (const viewer of [this.ana, this.boris]) {
      const main = viewer.page.getByRole('main');
      if (!ana && !boris) {
        await expect(main).toContainText('Niko nije dao odgovor');
        await expect(main.getByRole('button')).toHaveCount(0);
        continue;
      }
      for (const [name, text, author] of [['Ana', ana, this.ana], ['Boris', boris, this.boris]] as const) {
        const card = main.getByRole('article', { name, exact: true });
        await expect(card.getByRole('heading')).toHaveText(text || 'Bez odgovora');
        await expect(card.getByRole('button')).toHaveCount(text && author !== viewer ? 2 : 0);
      }
    }
  }

  async vote(viewer: RoundPage, accept: boolean) {
    const voted = viewer.page.waitForResponse(response =>
      response.request().method() === 'POST' && response.url().endsWith('/votes'));
    await viewer.player.button(accept ? 'Prihvati' : 'Odbij').click();
    expect((await voted).ok()).toBe(true);
  }

  async expire(seconds: number, next: () => Promise<void>) {
    const review = (await this.ana.snapshot()).round!.review!;
    const deadline = Date.parse(review.endsAt);
    await expect(this.ana.page.getByText('Glasanje (' + seconds + 's)', { exact: true })).toBeVisible();
    // Browser and API run on the same Docker host. Allow for rendering and network latency.
    expect(deadline - Date.now()).toBeGreaterThan((seconds - 2) * 1000);
    expect(deadline - Date.now()).toBeLessThanOrEqual(seconds * 1000 + 250);
    await next();
    expect(Date.now()).toBeGreaterThanOrEqual(deadline);
  }
}

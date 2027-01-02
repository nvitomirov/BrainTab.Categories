import { expect } from '@playwright/test';
import type { RoundPage } from './RoundPage';

export class ResultsPage {
  constructor(private ana: RoundPage, private boris: RoundPage) {}

  async scores(number: number, ana: number[], boris: number[]) {
    for (const viewer of [this.ana, this.boris]) {
      await expect(viewer.page.getByRole('heading', { name: 'Poredak u rundi' })).toBeVisible({ timeout: 8_000 });
      const room = await viewer.snapshot();
      expect(room.round?.number).toBe(number);
      for (const [name, cells] of [['Ana', ana], ['Boris', boris]] as const) {
        const total = cells.reduce((sum, points) => sum + points, 0);
        const row = viewer.page.getByRole('button', { name: new RegExp(name) });
        await expect(row.locator('strong')).toHaveText(total + ' bodova');
        const result = room.round!.results!.players.find(player => player.nickname === name)!;
        expect(result.total).toBe(total);
        expect(room.configuration.columns.map(column =>
          result.cells.find(cell => cell.columnId === column.id)?.points)).toEqual(cells);
      }
    }
  }

  async standings(ana: number, boris: number) {
    for (const viewer of [this.ana, this.boris]) {
      const overall = viewer.page.getByRole('region', { name: 'Ukupan poredak partije' });
      await expect(overall).toBeVisible();
      const data = (await viewer.snapshot()).standings!;
      for (const [name, total] of [['Ana', ana], ['Boris', boris]] as const) {
        await expect(overall.getByRole('listitem').filter({ hasText: name }).locator('strong')).toHaveText(total + ' bodova');
        expect(data.find(p => p.nickname === name)).toMatchObject({ total, rank: total === Math.max(ana, boris) ? 1 : 2 });
      }
    }
  }

  async checkEmptyCell() {
    await this.ana.page.getByRole('button', { name: /Boris/ }).click();
    const cell = this.ana.page.getByRole('article').filter({ hasText: 'Prazno polje' });
    await expect(cell).toHaveCount(1);
    const round = (await this.ana.snapshot()).round!;
    const empty = round.results!.players.find(player => player.nickname === 'Boris')!
      .cells.find(item => item.reason === 'empty')!;
    if (empty.example?.trim()) await expect(cell).toContainText(empty.example);
    else await expect(cell).toContainText('Prazno polje');
  }

  async confirm(viewer: RoundPage, roundId: string) {
    const confirmed = viewer.player.response('POST', viewer.path + '/rounds/' + roundId + '/continue');
    await viewer.player.button('Spreman za sledeću rundu').click();
    expect((await confirmed).ok()).toBe(true);
  }
}

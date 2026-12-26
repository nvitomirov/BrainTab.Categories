import { expect } from '@playwright/test';
import type { ActiveRound, Room } from '../../src/api/rooms';
import type { Player } from './Player';

export class RoundPage {
  readonly path: string;
  private frameStart = 0;
  private currentRound = 0;

  constructor(readonly player: Player, readonly room: Room) {
    this.path = '/api/rooms/' + room.roomCode;
  }

  get page() { return this.player.page; }
  get fields() { return this.page.getByRole('textbox'); }

  async snapshot(): Promise<Room> {
    const response = await this.page.request.get(this.path);
    expect(response.ok()).toBe(true);
    return response.json();
  }

  async waitForRound(number: number) {
    await expect(this.page.getByText((this.player.language === 'en' ? 'Round ' : 'Runda ') + number, { exact: true })).toBeVisible();
    await expect(this.fields).toHaveCount(3);
  }

  async expectRound(number: number, round: ActiveRound) {
    await this.waitForRound(number);
    await expect(this.page.getByText(round.letter, { exact: true })).toBeVisible();
    await expect(this.player.button('Završi moj unos')).toBeEnabled();
    expect(await this.snapshot()).toMatchObject({
      phase: 'answering', roomId: this.room.roomId,
      round: { number, roundId: round.roundId, letter: round.letter, endsAt: round.endsAt, review: null },
    });
    if (number !== this.currentRound) {
      this.currentRound = number;
      this.frameStart = this.player.frames.length;
    }
  }

  async save(index: number, answer: string) {
    const receipt = this.page.waitForResponse(response => response.request().method() === 'PUT'
      && response.url().includes('/answers/') && response.request().postDataJSON().answer === answer);
    await this.fields.nth(index).fill(answer);
    expect((await receipt).ok()).toBe(true);
    await expect(this.page.locator('label').filter({ has: this.fields }).nth(index)).toContainText(this.player.language === 'en' ? 'Saved' : 'Sačuvano');
  }

  async expectPrivate(values: string[], forbidden: string[]) {
    const snapshot = await this.snapshot();
    const saved = new Map(snapshot.round!.myAnswers!.map(item => [item.columnId, item.answer]));
    expect(this.room.configuration.columns.map(column => saved.get(column.id) ?? '')).toEqual(values);
    for (const [index, value] of values.entries()) await expect(this.fields.nth(index)).toHaveValue(value);
    const frames = this.player.frames.slice(this.frameStart);
    expect(this.player.frames.length).toBeGreaterThan(0);
    for (const marker of forbidden) {
      await expect(this.page.locator('body')).not.toContainText(marker);
      expect(JSON.stringify(snapshot)).not.toContain(marker);
      expect(frames.join('')).not.toContain(marker);
    }
  }

  async rejectLateEdit(roundId: string, answer: string) {
    const tab = await this.page.evaluate(() => sessionStorage.getItem('gameTab'));
    expect(tab).toBeTruthy();
    const column = encodeURIComponent(this.room.configuration.columns[1].id);
    const response = await this.page.request.put(this.path + '/rounds/' + roundId + '/answers/' + column, {
      headers: { 'X-Game-Tab': tab! }, data: { commandId: crypto.randomUUID(), answer },
    });
    expect(response.status()).toBe(409);
    expect((await response.json()).code).not.toBe('INACTIVE_GAME_TAB');
  }

  async submit(roundId: string) {
    const submitted = this.player.response('POST', this.path + '/rounds/' + roundId + '/submit');
    await this.player.button('Završi moj unos').click();
    expect((await submitted).ok()).toBe(true);
  }

  async reconnect(round: ActiveRound) {
    const before = await this.snapshot();
    await this.page.context().setOffline(true);
    try {
      await expect.poll(() => this.page.evaluate(() => navigator.onLine)).toBe(false);
    } finally {
      await this.page.context().setOffline(false);
    }
    await this.page.reload();
    await this.expectRound(2, round);
    expect((await this.snapshot()).currentPlayerId).toBe(before.currentPlayerId);
  }
}

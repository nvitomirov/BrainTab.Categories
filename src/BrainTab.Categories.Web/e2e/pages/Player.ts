import { expect, type Page } from '@playwright/test';
import type { Room } from '../../src/api/rooms';

export class Player {
  readonly frames: string[] = [];
  readonly timedFrames: { at: number; payload: string }[] = [];

  constructor(readonly page: Page, readonly language: 'sr-Latn' | 'en' = 'sr-Latn') {
    page.on('websocket', socket => {
      if (new URL(socket.url()).pathname === '/hubs/game') {
        socket.on('framereceived', frame => {
          const payload = frame.payload.toString();
          this.timedFrames.push({ at: performance.now(), payload });
          this.frames.push(payload);
        });
      }
    });
  }

  get nickname() { return this.page.getByRole('textbox', { name: this.language === 'en' ? /Nickname/ : /Nadimak/ }); }
  get code() { return this.page.getByPlaceholder(this.language === 'en' ? 'e.g. BEO742' : 'npr. BEO742'); }

  button(name: string) {
    const english: Record<string, string> = {
      'Napravi sobu': 'Create a room', 'Pridruži se sobi': 'Join a room', 'Sačuvaj profil': 'Save profile',
      'Povećaj broj mesta': 'Increase the number of seats', 'Uđi u sobu': 'Join room',
      'Pokreni rundu': 'Start round', 'Potvrdi slovo': 'Confirm letter', 'Završi moj unos': 'Submit answers',
    };
    const label = this.language === 'en' ? english[name] ?? name : name;
    return this.page.getByRole('button', { name: label, exact: true });
  }

  response(method: string, path: string) {
    return this.page.waitForResponse(res =>
      res.request().method() === method && new URL(res.url()).pathname === path);
  }

  async identify(nickname: string, action: 'create' | 'join') {
    await this.page.goto('/');
    const profile = await this.saveProfile(nickname);
    await this.button(action === 'create' ? 'Napravi sobu' : 'Pridruži se sobi').click();
    await expect(this.page).toHaveURL('/' + action);
    return profile;
  }

  async saveProfile(nickname: string) {
    await this.nickname.fill(nickname);
    const created = this.response('POST', '/api/profile');
    await this.button('Sačuvaj profil').click();
    const response = await created;
    expect(response.status()).toBe(200);
    await expect(this.page.getByRole('dialog')).toHaveCount(0);
    return await response.json() as { playerId: string; nickname: string; mock: boolean };
  }

  async createRoom(capacity: 2 | 4 = 4, shortGame = false) {
    await this.identify('Ana', 'create');
    if (capacity === 2) {
      await this.button('Smanji broj mesta').click();
      await this.button('Smanji broj mesta').click();
    }
    if (shortGame) {
      await this.page.getByRole('slider').press('Home');
      const checked = this.page.getByRole('group', { name: this.language === 'en' ? 'Categories' : 'Kategorije' }).locator('button[aria-pressed="true"]');
      for (let i = await checked.count() - 1; i >= 3; i--) await checked.nth(i).click();
      await expect(checked).toHaveCount(3);
    }
    const created = this.response('POST', '/api/rooms');
    await this.button('Napravi sobu').click();
    const response = await created;
    expect(response.ok()).toBe(true);
    const { snapshot }: { snapshot: Room } = await response.json();
    expect(snapshot.configuration.playerCapacity).toBe(capacity);
    await this.expectLobby(snapshot.roomCode);
    return snapshot;
  }

  async confirmLetter(roomCode: string, roundId: string) {
    const confirmed = this.response('POST', '/api/rooms/' + roomCode + '/rounds/' + roundId + '/letter-preview');
    await this.button('Potvrdi slovo').click();
    const response = await confirmed;
    expect(response.ok()).toBe(true);
    return (await response.json()).snapshot as Room;
  }

  async startAndConfirm(roomCode: string) {
    const started = this.response('POST', '/api/rooms/' + roomCode + '/start');
    await this.button('Pokreni rundu').click();
    const response = await started;
    expect(response.ok()).toBe(true);
    const { snapshot } = await response.json();
    expect(snapshot.phase).toBe('preview');
    return this.confirmLetter(roomCode, snapshot.round.roundId);
  }

  async followInvitation(room: Room, nickname: string) {
    await this.page.goto(room.invitationPath);
    await this.page.reload();
    const profile = await this.saveProfile(nickname);
    await expect(this.code).toHaveValue(room.roomCode);
    await this.button('Uđi u sobu').click();
    await this.expectLobby(room.roomCode);
    return profile.playerId;
  }

  async enterCode(code: string) {
    await this.code.fill(code);
    await this.button('Uđi u sobu').click();
  }

  async join(code: string) {
    await this.identify('Iva', 'join');
    const joined = this.response('POST', '/api/rooms/' + code + '/join');
    await this.enterCode(code.toLowerCase());
    const response = await joined;
    expect(response.ok()).toBe(true);
    const { snapshot }: { snapshot: Room } = await response.json();
    await this.expectLobby(code);
    return snapshot;
  }

  async expectLobby(code: string) {
    expect(code).toMatch(/^(?:[A-Z0-9]{6}|(?:[BCDFGJKLMNPRSTVZ][AEIOU]){5})$/);
    await expect(this.page).toHaveURL('/room/' + code);
    await expect(this.page.getByRole('heading', { name: this.language === 'en' ? 'Lobby' : 'Čekaonica' })).toBeVisible();
    await expect(this.page.getByText(code, { exact: true })).toBeVisible();
    await expect(this.page.getByText(/Povezivanje sa sobom|Osvežavamo stanje igre|Veza je prekinuta|Connecting to the room|Updating game status|Connection lost/)).toHaveCount(0);
  }
}

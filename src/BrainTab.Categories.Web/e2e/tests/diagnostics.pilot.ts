import { RoundPage } from '../pages/RoundPage';
import { test, expect } from '../fixtures/players';

test('FE-15 retries one same-origin resync batch after 429 without sharing the session', async ({ host, baseURL }) => {
  const attempts: string[] = [];
  const accepted: number[] = [];
  const path = '/api/diagnostics/v1';
  const { page } = host;
  const paints: number[] = [];
  page.on('response', response => {
    if (new URL(response.url()).pathname !== path || response.status() !== 202) return;
    const batch = response.request().postDataJSON();
    if (batch.revision !== process.env.GITHUB_SHA) return;
    for (const event of batch.events) {
      if (event.name === 'performance.lcp' && Number.isFinite(event.value)) paints.push(event.value);
    }
  });
  await page.route('**' + path, async route => {
    const request = route.request();
    const batch = request.postDataJSON();
    if (!batch.events.some((sample: { name: string }) => sample.name === 'signalr.resync_completed')) {
      return route.continue();
    }
    const headers = await request.allHeaders();
    expect(new URL(request.url()).origin).toBe(new URL(baseURL!).origin);
    expect(request.method()).toBe('POST');
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(batch.revision).toBe(process.env.GITHUB_SHA);
    expect(Object.keys(batch).sort()).toEqual(['events', 'revision']);
    expect(batch.events.length).toBeLessThanOrEqual(8);
    for (const sample of batch.events) {
      expect(Object.keys(sample).every(key => key === 'name' || key === 'value')).toBe(true);
    }
    attempts.push(request.postData()!);
    if (attempts.length === 1) return route.fulfill({ status: 429, body: '' });
    const response = await route.fetch({ maxRedirects: 0 });
    accepted.push(response.status());
    await route.fulfill({ response });
  });
  const room = await host.createRoom();
  await expect.poll(() => attempts.length, { message: 'Missing client resync diagnostic on the Web origin' })
    .toBeGreaterThan(0);
  await expect.poll(() => accepted).toEqual([202]);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  await host.expectLobby(room.roomCode);
  await expect.poll(() => paints.some(ms => ms > 0), {
    message: 'Missing accepted Largest Contentful Paint sample for this revision',
  }).toBe(true);
});

test('FE-15 accepts Chromium interaction and layout shift measurements on a simulated visibility change', async ({ host }) => {
  const { page } = host;
  const received = new Map<string, number>();
  page.on('response', response => {
    if (new URL(response.url()).pathname !== '/api/diagnostics/v1' || response.status() !== 202) return;
    const batch = response.request().postDataJSON();
    if (batch.revision !== process.env.GITHUB_SHA) return;
    for (const sample of batch.events) {
      if (Number.isFinite(sample.value)) received.set(sample.name, sample.value);
    }
  });
  const room = await host.createRoom();
  await host.expectLobby(room.roomCode);
  await expect.poll(() => received.has('performance.lcp')).toBe(true);
  // Move a synthetic element outside the recent-input exclusion window.
  await page.evaluate(async () => {
    const target = document.createElement('button');
    target.id = 'vitals-probe';
    target.textContent = 'Probe';
    target.style.cssText = 'position:fixed;left:5px;top:5px;width:180px;height:90px;z-index:99999';
    document.body.append(target);
    await new Promise(resolve => setTimeout(resolve, 800));
    target.style.top = '170px';
    target.addEventListener('click', () => {
      const until = performance.now() + 80;
      while (performance.now() < until) { /* bounded synthetic interaction */ }
      target.textContent = 'Measured';
    }, { once: true });
  });
  await page.locator('#vitals-probe').click();
  await expect(page.locator('#vitals-probe')).toHaveText('Measured');
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
  // A headless target can freeze without ever becoming hidden. Simulate
  // only the lifecycle notification, never metric values or timing entries.
  await page.evaluate(() => {
    Object.defineProperties(document, {
      visibilityState: { configurable: true, value: 'hidden' },
      hidden: { configurable: true, value: true },
    });
    try {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    } finally {
      Reflect.deleteProperty(document, 'visibilityState');
      Reflect.deleteProperty(document, 'hidden');
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    }
  });
  for (const name of ['performance.inp', 'performance.cls']) {
    await expect.poll(() => received.get(name) ?? 0, { message: 'Missing accepted ' + name }).toBeGreaterThan(0);
  }
  await host.expectLobby(room.roomCode);
});

test('FE-15 reports a failed save and a recovered socket on the same revision', async ({ host, guest }) => {
  const { page } = host;
  const accepted: string[] = [];
  page.on('response', response => {
    if (new URL(response.url()).pathname !== '/api/diagnostics/v1' || response.status() !== 202) return;
    const batch = response.request().postDataJSON();
    if (batch.revision === process.env.GITHUB_SHA) {
      for (const event of batch.events) accepted.push(event.name);
    }
  });
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(this.url).pathname !== '/hubs/game') return;
        const disconnect = () => this.close(4001, 'synthetic interruption');
        window.addEventListener('interrupt-game', disconnect, { once: true });
        this.addEventListener('close', () => window.removeEventListener('interrupt-game', disconnect));
      }
    };
  });
  const room = await host.createRoom(2, true);
  await guest.followInvitation(room, 'Boris');
  await host.button('Pokreni rundu').click();
  const round = new RoundPage(host, room);
  await round.waitForRound(1);
  await page.route('**/answers/*', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  const failed = page.waitForResponse(res => res.url().includes('/answers/') && res.status() === 503);
  await round.fields.first().fill('Proba');
  await failed;
  await expect.poll(() => accepted).toContain('round.answer_save_failed');
  expect(accepted).not.toContain('signalr.reconnected');
  await page.evaluate(() => window.dispatchEvent(new Event('interrupt-game')));
  await expect.poll(() => accepted, { timeout: 12000 }).toContain('signalr.reconnected');
  await expect.poll(() => accepted.filter(name => name.startsWith('signalr.recovery_')))
    .toEqual(['signalr.recovery_succeeded']);
  await expect(host.button('Završi moj unos')).toBeEnabled();
  await round.save(0, 'Novi unos');
});

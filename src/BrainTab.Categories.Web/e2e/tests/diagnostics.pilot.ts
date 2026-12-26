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

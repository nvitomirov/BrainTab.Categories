import { expect, test } from '../fixtures/players';
import { firstStartReceipt } from '../helpers/events';

test('OBS-09 two subscribers receive and display the committed start', async ({ host, guest }, info) => {
  const room = await host.createRoom();
  await guest.join(room.roomCode);
  await expect(host.page.getByText('2 / 4 mesta popunjeno')).toBeVisible();
  const started = host.response('POST', '/api/rooms/' + room.roomCode + '/start');
  // All timestamps come from the Node runner. Starting before the command
  // includes the write and request, an upper bound on event transit time.
  const before = performance.now();
  await host.button('Pokreni rundu').click();
  const { snapshot } = await (await started).json();
  const target = { roomId: room.roomId, roundId: snapshot.round.roundId, roomVersion: snapshot.stateVersion };
  const observations = await Promise.all([host, guest].map(async player => {
    await expect(player.page.getByText('Runda 1', { exact: true })).toBeVisible();
    await expect(player.page.getByText(snapshot.round.letter, { exact: true })).toBeVisible();
    await expect(player.button('Završi moj unos')).toBeEnabled();
    const visibleMs = performance.now() - before;
    const receipt = () => firstStartReceipt(player.timedFrames, target);
    await expect.soft.poll(receipt).toBeDefined();
    const at = receipt();
    return { receiptMs: at === undefined ? null : at - before, visibleMs };
  }));
  const report = { clock: 'runner', origin: 'before command', expected: 2,
    missing: observations.filter(x => x.receiptMs === null).length, observations };
  await info.attach('delivery.json', { body: JSON.stringify(report), contentType: 'application/json' });
  console.log('OBS-09 synthetic delivery', JSON.stringify(report));
  expect(report.missing).toBe(0);
});

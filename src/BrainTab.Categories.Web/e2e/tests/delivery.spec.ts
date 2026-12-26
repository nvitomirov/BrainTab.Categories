import { expect, test } from '../fixtures/players';
import type { Room } from '../../src/api/rooms';
import { type Delivery, deliverySummary, firstStartReceipt, observedDelivery, receiptSummary, roundEventOrigin } from '../helpers/events';

// Only expand the isolated PR trial. Each game gets three fresh contexts.
const trials = process.env.GITHUB_EVENT_NAME === 'pull_request' ? 10 : 1;
const games: Delivery[][] = [];
for (let trial = 1; trial <= trials; trial++) {
  test('OBS-09 two subscribers receive and display the committed start #' + trial, async ({ host, guest, third }, info) => {
    const room = await host.createRoom();
    await guest.join(room.roomCode);
    await third.followInvitation(room, 'Mila');
    await expect(host.page.getByText('3 / 4 mesta popunjeno')).toBeVisible();
    // The host can render the command response before SignalR dispatch.
    // Only observe independent recipients and their own versioned reads.
    const recipients = [guest, third];
    const reads = recipients.map(player => player.page.waitForResponse(async response => {
      if (response.request().method() !== 'GET' || !response.ok() ||
          new URL(response.url()).pathname !== '/api/rooms/' + room.roomCode) return false;
      const view = await response.json() as Room;
      return view.roomId === room.roomId && view.phase === 'answering';
    }));
    const started = host.response('POST', '/api/rooms/' + room.roomCode + '/start');
    const commandStart = performance.now();
    const [response] = await Promise.all([started, host.button('Pokreni rundu').click()]);
    const { snapshot } = await response.json();
    const commandEnd = performance.now();
    const before = roundEventOrigin(snapshot.round.endsAt, snapshot.configuration.roundDurationSeconds,
      performance.timeOrigin, commandStart, commandEnd);
    const target = { roomId: room.roomId, roundId: snapshot.round.roundId, roomVersion: snapshot.stateVersion };
    const observations = await Promise.all(recipients.map(async (player, index) => {
      await expect(player.page.getByText('Runda 1', { exact: true })).toBeVisible();
      await expect(player.page.getByText(snapshot.round.letter, { exact: true })).toBeVisible();
      await expect(player.button('Završi moj unos')).toBeEnabled();
      // Timestamp the visible committed version, not an earlier enabled control.
      await expect(player.page.locator('[data-room-version="' + target.roomVersion + '"]')).toBeVisible();
      const visibleMs = performance.now() - before;
      const receipt = () => firstStartReceipt(player.timedFrames, target);
      await expect.soft.poll(receipt).toBeDefined();
      const at = receipt();
      const view = await (await reads[index]).json() as Room;
      expect.soft(observedDelivery(target, view, at, before + visibleMs)).toBe(true);
      return { receiptMs: at === undefined ? null : at - before, visibleMs };
    }));
    const report = { trial, clock: 'shared host', origin: 'round start', expected: recipients.length,
      commandWindowMs: commandEnd - commandStart, ...receiptSummary(observations.map(x => x.receiptMs)), observations };
    await info.attach('delivery.json', { body: JSON.stringify(report), contentType: 'application/json' });
    console.log('OBS-09 synthetic delivery', JSON.stringify(report));
    games.push(observations);
    // Never label a partial or filtered run as the complete sample.
    if (games.length === trials) {
      const aggregate = deliverySummary(games);
      await info.attach('delivery-summary.json', { body: JSON.stringify(aggregate), contentType: 'application/json' });
      console.log('OBS-09 recipient summary', JSON.stringify(aggregate));
      expect(aggregate.expected).toBe(2 * trials);
      expect(aggregate.missing).toBe(0);
      expect(aggregate.notDisplayed).toBe(0);
    }
    expect(report.missing).toBe(0);
  });
}

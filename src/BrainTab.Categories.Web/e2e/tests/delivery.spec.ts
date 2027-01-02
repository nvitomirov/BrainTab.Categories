import { setTimeout as delay } from 'node:timers/promises';
import { acknowledgeDelivery, acknowledgementSummary, trialPauseMs } from '../helpers/acknowledge';
import { expect, test } from '../fixtures/players';
import type { Room } from '../../src/api/rooms';
import { type Delivery, deliverySummary, firstStartReceipt, observedDelivery, observedPreview, receiptSummary, roundEventOrigin } from '../helpers/events';

// Only expand the isolated PR trial. Each game gets three fresh contexts.
const trials = process.env.GITHUB_EVENT_NAME === 'pull_request' ? 10 : 1;
const games: Delivery[][] = [];
let previousStart: number | undefined;
const acknowledgements: (number | null)[] = [];
for (let trial = 1; trial <= trials; trial++) {
  test('OBS-09 two subscribers receive and display the committed start #' + trial, async ({ host, guest, third, baseURL }, info) => {
    await delay(trialPauseMs(previousStart, performance.now()));
    previousStart = performance.now();
    const room = await host.createRoom();
    await guest.join(room.roomCode);
    await third.followInvitation(room, 'Mila');
    await expect(host.page.getByText('3 / 4 mesta popunjeno')).toBeVisible();
    // The host can render the command response before SignalR dispatch.
    // Only observe independent recipients and their own versioned reads.
    const recipients = [guest, third];
    const readPhase = (phase: Room['phase']) => recipients.map(player => player.page.waitForResponse(async response => {
      if (response.request().method() !== 'GET' || !response.ok() ||
          new URL(response.url()).pathname !== '/api/rooms/' + room.roomCode) return false;
      const view = await response.json() as Room;
      return view.roomId === room.roomId && view.phase === phase;
    }));
    const previewReads = readPhase('preview');
    const started = host.response('POST', '/api/rooms/' + room.roomCode + '/start');
    await host.button('Pokreni rundu').click();
    const preview = (await (await started).json()).snapshot as Room;
    expect(preview.phase).toBe('preview');
    if (!preview.round) throw new Error('Missing reserved letter');
    const prior = { roomId: room.roomId, roundId: preview.round.roundId,
      roomVersion: preview.stateVersion, letter: preview.round.letter };
    // Isolate confirmation from the preceding GameStarted notification. Each
    // independent recipient must receive and display exactly the preview first.
    // Do not defer or replace the answering visibility measurement below.
    await Promise.all(recipients.map(async (player, index) => {
      await expect.poll(() => firstStartReceipt(player.timedFrames, prior, 'GameStarted')).toBeDefined();
      const view = await (await previewReads[index]).json() as Room;
      const heading = player.page.getByRole('heading', { name: 'Potvrda slova' });
      const letter = player.page.getByText(prior.letter, { exact: true });
      const inputs = player.page.getByRole('textbox');
      await expect(heading).toBeVisible();
      await expect(letter).toBeVisible();
      await expect(inputs).toHaveCount(0);
      await expect(player.page.getByText('Osvežavamo stanje igre…')).toHaveCount(0);
      expect(observedPreview(prior, view, player.timedFrames,
        await heading.isVisible() && await letter.isVisible(), await inputs.count() === 0)).toBe(true);
    }));
    await expect(host.button('Potvrdi slovo')).toBeEnabled();
    const reads = readPhase('answering');
    const commandStart = performance.now();
    const snapshot = await host.confirmLetter(room.roomCode, preview.round!.roundId);
    if (!snapshot.round) throw new Error('Missing confirmed round');
    const commandEnd = performance.now();
    const before = roundEventOrigin(snapshot.round.endsAt, snapshot.configuration.roundDurationSeconds,
      performance.timeOrigin, commandStart, commandEnd);
    const confirmedRound = snapshot.round;
    const target = { roomId: room.roomId, roundId: confirmedRound.roundId, roomVersion: snapshot.stateVersion };
    const observations = await Promise.all(recipients.map(async (player, index) => {
      await expect(player.page.getByText('Runda 1', { exact: true })).toBeVisible();
      await expect(player.page.getByText(confirmedRound.letter, { exact: true })).toBeVisible();
      await expect(player.button('Završi moj unos')).toBeEnabled();
      // Timestamp the visible committed version, not an earlier enabled control.
      await expect(player.page.locator('[data-room-version="' + target.roomVersion + '"]')).toBeVisible();
      const visibleMs = performance.now() - before;
      const receipt = () => firstStartReceipt(player.timedFrames, target, 'RoundStarted');
      await expect.soft.poll(receipt).toBeDefined();
      const at = receipt();
      const view = await (await reads[index]).json() as Room;
      const valid = observedDelivery(target, view, at, before + visibleMs);
      expect.soft(valid).toBe(true);
      const observation = { receiptMs: at === undefined ? null : at - before, visibleMs };
      let acknowledgementMs: number | null = null;
      // Only the disposable PR stack opts in. The test runner associates
      // responses with recipients in memory and sends no routing identifiers.
      if (valid && process.env.GITHUB_EVENT_NAME === 'pull_request') {
        const origin = new URL(baseURL!);
        if (origin.hostname !== '127.0.0.1') throw new Error('Expected disposable loopback origin');
        acknowledgementMs = await acknowledgeDelivery(process.env.GITHUB_SHA!, observation,
          async (path, init) => {
            const response = await fetch(new URL(path, origin), init);
            if (response.status !== 202) console.warn('Delivery acknowledgement HTTP status', response.status);
            return response;
          }, () => performance.now() - before);
        expect.soft(acknowledgementMs).not.toBeNull();
      }
      return { ...observation, acknowledgementMs };
    }));
    const report = { trial, clock: 'shared host', origin: 'confirmed-letter answering transition', expected: recipients.length,
      commandWindowMs: commandEnd - commandStart, ...receiptSummary(observations.map(x => x.receiptMs)), observations };
    await info.attach('delivery.json', { body: JSON.stringify(report), contentType: 'application/json' });
    console.log('OBS-09 synthetic delivery', JSON.stringify(report));
    games.push(observations);
    acknowledgements.push(...observations.map(item => item.acknowledgementMs));
    // Never label a partial or filtered run as the complete sample.
    if (games.length === trials) {
      const aggregate = { ...deliverySummary(games), ...acknowledgementSummary(acknowledgements) };
      await info.attach('delivery-summary.json', { body: JSON.stringify(aggregate), contentType: 'application/json' });
      console.log('OBS-09 recipient summary', JSON.stringify(aggregate));
      expect(aggregate.expected).toBe(2 * trials);
      expect(aggregate.missing).toBe(0);
      expect(aggregate.notDisplayed).toBe(0);
      if (process.env.GITHUB_EVENT_NAME === 'pull_request') expect(aggregate.acknowledged).toBe(aggregate.expected);
    }
    expect(report.missing).toBe(0);
  });
}

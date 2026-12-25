import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecipientEventTracker, voteAcrossHostDisconnect } from '../scripts/signalr-recipient-tracker.mjs';

const roomId = '4a8e44aa-94c7-40ec-bac1-38fb8bd39fa1';
const roundId = 'dbdfac4e-2cb2-47a4-aa14-766309daf28c';

test('requires the event from every expected subscribed recipient', () => {
  const tracker = createRecipientEventTracker();
  tracker.record('host', 'GameStarted', { roomId, roundId });

  const expected = { step: 'game start', event: 'GameStarted', recipients: ['host', 'guest'], roomId, roundId };
  assert.equal(tracker.hasAll(expected), false);
  assert.throws(() => tracker.assertAll(expected), /game start.*guest/);
});

test('matches room and round without exposing their identifiers in failures', () => {
  const tracker = createRecipientEventTracker();
  tracker.record('host', 'RoundStarted', { roomId, roundId: 'wrong-round' });

  const expected = { step: 'next round', event: 'RoundStarted', recipients: ['host'], roomId, roundId };
  assert.equal(tracker.hasAll(expected), false);
  assert.throws(() => tracker.assertAll(expected), error => {
    assert.match(error.message, /next round.*host/);
    assert.doesNotMatch(error.message, new RegExp(roomId));
    assert.doesNotMatch(error.message, new RegExp(roundId));
    return true;
  });
});

test('allows a step to expect only the recipients already subscribed', () => {
  const tracker = createRecipientEventTracker();
  tracker.record('host', 'PlayerJoined', { roomId });

  const expected = { step: 'guest joins', event: 'PlayerJoined', recipients: ['host'], roomId };
  assert.equal(tracker.hasAll(expected), true);
  assert.doesNotThrow(() => tracker.assertAll(expected));
});

test('casts host votes while connected and guest votes during the intentional disconnect', async () => {
  const host = { role: 'host' };
  const guest = { role: 'guest' };
  const steps = [];

  await voteAcrossHostDisconnect({
    host,
    guest,
    readReview: async actor => ({ round: { review: { answers: [{ answerId: actor.role, canVote: true }] } } }),
    castVote: async actor => steps.push(`${actor.role} vote`),
    disconnectHost: async () => steps.push('host disconnect'),
  });

  assert.deepEqual(steps, ['host vote', 'host disconnect', 'guest vote']);
});

test('times first receipt and first visible version separately and keeps missing recipients', () => {
  const tracker = createRecipientEventTracker();
  const expected = { roomId, roundId, event: 'RoundStarted', recipients: ['host', 'guest'],
    roomVersion: 5, createdAtMs: 1000 };
  const payload = { roomId, roundId, roomVersion: 5 };
  tracker.record('host', 'RoundStarted', { ...payload, roomVersion: 4 }, 1010);
  tracker.record('host', 'RoundStarted', payload, 3100);
  tracker.record('host', 'RoundStarted', payload, 3150);
  tracker.visible('host', roomId, 5, 3300);
  tracker.visible('host', roomId, 5, 3500);
  assert.deepEqual(tracker.delivery(expected), {
    expected: 2, received: 1, missing: 1, displayed: 1, receiptP95Ms: 2100, displayP95Ms: 2300,
  });
  tracker.record('guest', 'RoundStarted', payload, 1200);
  assert.deepEqual(tracker.delivery(expected), {
    expected: 2, received: 2, missing: 0, displayed: 1, receiptP95Ms: 2100, displayP95Ms: 2300,
  });
});

test('missing deliveries have no percentile and reversed timestamps are rejected', () => {
  const tracker = createRecipientEventTracker();
  const expected = { roomId, roomVersion: 1, event: 'PlayerJoined', recipients: ['host'], createdAtMs: 100 };
  assert.deepEqual(tracker.delivery(expected), {
    expected: 1, received: 0, missing: 1, displayed: 0, receiptP95Ms: null, displayP95Ms: null,
  });
  tracker.record('host', 'PlayerJoined', { roomId, roomVersion: 1 }, 90);
  assert.throws(() => tracker.delivery(expected), /clock/i);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecipientEventTracker } from '../scripts/signalr-recipient-tracker.mjs';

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

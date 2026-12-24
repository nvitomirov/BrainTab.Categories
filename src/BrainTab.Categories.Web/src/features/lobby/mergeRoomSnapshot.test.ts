import { expect, it } from 'vitest';
import type { Room } from '../../api/rooms';
import { mergeRoomSnapshot } from './mergeRoomSnapshot';

function snapshot(myVote: boolean | null, stateVersion = 5) {
  return {
    roomId: 'room', currentPlayerId: 'voter', phase: 'reviewing', stateVersion,
    round: { roundId: 'round', review: { column: { id: 'city' },
      answers: [{ answerId: 'author', myVote }] } },
  } as Room;
}

it('preserves private votes by answer ID without overwriting incoming data', () => {
  const previous = snapshot(false);
  const next = snapshot(null, 6);
  const answers = next.round!.review!.answers;
  answers.unshift({ ...answers[0], answerId: 'other' });
  const merged = mergeRoomSnapshot(previous, next);
  expect(merged.stateVersion).toBe(6);
  expect(merged.round!.review!.answers.map(answer => answer.myVote)).toEqual([null, false]);
  expect(answers[1].myVote).toBeNull();
  expect(mergeRoomSnapshot(previous, snapshot(true)).round!.review!.answers[0].myVote).toBe(true);
});

it('rejects older snapshots only within the same room and membership', () => {
  const previous = snapshot(true);
  expect(mergeRoomSnapshot(previous, snapshot(null, 4))).toBe(previous);
  for (const change of [{ roomId: 'another' }, { currentPlayerId: 'another' }]) {
    const next = { ...snapshot(null, 4), ...change };
    expect(mergeRoomSnapshot(previous, next)).toEqual(next);
  }
});

it('never carries votes across rounds, columns or phases', () => {
  const previous = snapshot(true);
  const round = snapshot(null, 6);
  round.round!.roundId = 'another';
  const column = snapshot(null, 6);
  column.round!.review!.column.id = 'country';
  const results = snapshot(null, 6);
  results.phase = 'results';
  for (const next of [round, column, results]) {
    expect(mergeRoomSnapshot(previous, next).round!.review!.answers[0].myVote).toBeNull();
  }
});

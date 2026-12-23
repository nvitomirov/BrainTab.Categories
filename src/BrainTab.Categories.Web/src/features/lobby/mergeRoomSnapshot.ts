import type { Room } from '../../api/rooms';

export function mergeRoomSnapshot(previous: Room | undefined, next: Room): Room {
  if (!previous || previous.roomId !== next.roomId || previous.currentPlayerId !== next.currentPlayerId) return next;
  if (previous.stateVersion > next.stateVersion) return previous;

  const before = previous.round?.review;
  const round = next.round;
  const review = round?.review;
  if (!before || !round || !review || previous.phase !== 'reviewing' || next.phase !== 'reviewing' ||
      previous.round?.roundId !== round.roundId || before.column.id !== review.column.id) return next;

  // A final private vote need not advance the public room version.
  const answers = review.answers.map(answer => {
    if (answer.myVote !== null) return answer;
    const vote = before.answers.find(item => item.answerId === answer.answerId)?.myVote;
    return vote == null ? answer : { ...answer, myVote: vote };
  });
  return { ...next, round: { ...round, review: { ...review, answers } } };
}

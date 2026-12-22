import { logger } from '../../observability/logger';
import { VotingScreen } from '../../screens/VotingScreen';
import { t } from '../../i18n';
import { useEffect, useRef } from 'react';
import { ReviewAnswer } from './ReviewAnswer';
import { useAnswerDraft } from '../round/useAnswerDraft';
import type { ActiveRound, Room } from '../../api/rooms';
import { useCountdown } from '../../hooks/useCountdown';
import { RoundScreen } from '../../screens/RoundScreen';

type Props = {
  room: Room;
  round: ActiveRound;
  offline: boolean;
  invalidSnapshot: boolean;
  refreshing: boolean;
  refresh: (reason?: unknown) => void;
  expire: () => void;
};

export function ActiveGame({ room, round, offline, invalidSnapshot, refreshing, refresh, expire }: Props) {
  const review = round.review;
  const { secondsLeft, formatted } = useCountdown(Date.parse(review?.endsAt ?? round.endsAt), room.clockOffsetMs ?? 0);
  // Block new commands during a normal refresh without cancelling an in-flight save or submission.
  const draft = useAnswerDraft({ room, round, offline: offline && !refreshing, closed: !!review || secondsLeft === 0, expire, refresh });
  const { submitted, sending, error, saving } = draft;
  const expiredColumn = useRef<string | null>(null);
  useEffect(() => {
    if (review && secondsLeft === 0 && expiredColumn.current !== review.column.id) {
      expiredColumn.current = review.column.id;
      logger.info('review.expired');
    }
  }, [review, secondsLeft]);

  // Keep the draft hook mounted while the room error and retry action replace the controls.
  if (invalidSnapshot) return null;
  if (room.phase === 'reviewing' && review) {
    const columns = room.configuration.columns;
    const position = columns.findIndex(column => column.id === review.column.id) + 1;
    const empty = review.answers.every(answer => !answer.text.trim());
    const own = review.answers.filter(item => item.authorId === room.currentPlayerId);
    const others = review.answers.filter(item => item.authorId !== room.currentPlayerId);
    return <VotingScreen letter={round.letter} category={review.column.name} position={position}
      total={columns.length} duration={empty ? 3 : room.configuration.reviewDurationSeconds}
      formatted={formatted} offline={offline} closed={!secondsLeft}>
      {empty ? <p>{t('review:none')}</p> : [...own, ...others].map(item => <ReviewAnswer key={JSON.stringify([review.column.id, item.answerId])}
        room={room} roundId={round.roundId} columnId={review.column.id} item={item}
        closed={offline || !secondsLeft} expire={expire} refresh={refresh} />)}
    </VotingScreen>;
  }

  if (room.phase !== 'answering') return null;
  const columns = room.configuration.columns;
  return <RoundScreen room={{
    phase: room.phase,
    players: room.members.map(m => ({
      id: m.playerId, submittedRound: m.playerId === room.currentPlayerId ? submitted : m.submittedRound,
    })),
    roundNumber: round.number, letter: round.letter, phaseEndsAt: Date.parse(round.endsAt),
    categories: columns.map(c => c.id), myAnswers: draft.answers,
  }} labels={Object.fromEntries(columns.map(c => [c.id, c.name]))}
    playerId={room.currentPlayerId} sending={sending} retry={draft.retry && !submitted && !sending}
    error={error && t(`errors:${error}`)} connectionStatus={offline ? 'reconnecting' : 'connected'}
    autosaveState={error ? 'error' : saving ? 'saving' : draft.unsaved ? 'idle' : 'saved'}
    clockOffsetMs={room.clockOffsetMs ?? 0}
    pendingColumns={draft.pendingColumns}
    conflicts={draft.conflicts} onResolve={draft.resolve}
    notice={!draft.persisted ? t('game:storageFailed') : draft.unsaved && offline ? t('game:localDraft')
      : draft.restored ? t('game:restored') : undefined}
    onUpdateAnswer={draft.change} onFinishEarly={() => void draft.finish()} />;
}

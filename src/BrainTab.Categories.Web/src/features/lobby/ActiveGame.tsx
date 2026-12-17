import { logger } from '../../observability/logger';
import { VotingScreen } from '../../screens/VotingScreen';
import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { ReviewAnswer } from './ReviewAnswer';
import { ApiError } from '../../api/http';
import { saveAnswer, submitAnswers, type ActiveRound, type Room } from '../../api/rooms';
import { useCountdown } from '../../hooks/useCountdown';
import { RoundScreen } from '../../screens/RoundScreen';

type Props = {
  room: Room;
  round: ActiveRound;
  offline: boolean;
  refresh: () => void;
  expire: () => void;
};

type RoundError = 'closed' | 'saveFailed' | 'unconfirmed' | 'submitFailed';
type Edit = { answer: string; id: string };

export function ActiveGame({ room, round, offline, refresh, expire }: Props) {
  const review = round.review;
  const { secondsLeft, formatted } = useCountdown(Date.parse(review?.endsAt ?? round.endsAt), room.clockOffsetMs ?? 0);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<RoundError | ''>('');
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const pending = useRef(new Map<string, Edit>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const writes = useRef<Promise<void> | null>(null);
  const submission = useRef<string | null>(null);
  const busy = useRef(false);
  const online = useRef(!offline);
  const submitted = confirmed || !!round.submittedAt ||
    room.members.some(m => m.playerId === room.currentPlayerId && m.submittedRound);
  const expiredColumn = useRef<string | null>(null);
  useEffect(() => {
    if (review && secondsLeft === 0 && expiredColumn.current !== review.column.id) {
      expiredColumn.current = review.column.id;
      logger.info('review.expired');
    }
  }, [review, secondsLeft]);

  const locked = submitted || !!review || secondsLeft === 0;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    online.current = !offline;
    if (locked || offline) {
      clearTimeout(timer.current);
      if (!writes.current) setSaving(false);
    }
  }, [locked, offline]);

  function failed(reason: unknown, message: RoundError) {
    if (reason instanceof ApiError && reason.status === 401) return expire();
    if (reason instanceof ApiError && reason.code === 'INACTIVE_GAME_TAB') return;
    if (reason instanceof ApiError && reason.status === 409) {
      submission.current = null;
      refresh();
      setError('closed');
      return;
    }
    setError(message);
  }

  // One writer per round. An acknowledgement only clears the exact edit it saved.
  function flush(): Promise<void> {
    clearTimeout(timer.current);
    if (writes.current) return writes.current;
    if (!pending.current.size) return Promise.resolve();
    setSaving(true);
    const drain = async () => {
      while (pending.current.size) {
        if (!online.current) throw new Error('Room recovery in progress');
        const [column, edit] = pending.current.entries().next().value!;
        await saveAnswer(room.roomCode, round.roundId, column, edit.answer, edit.id);
        if (pending.current.get(column) === edit) pending.current.delete(column);
      }
    };
    writes.current = drain().finally(() => {
      writes.current = null;
      setSaving(false);
    });
    return writes.current;
  }

  function change(column: string, answer: string) {
    if (locked || busy.current || submission.current) return;
    setDraft(previous => ({ ...previous, [column]: answer }));
    pending.current.set(column, { answer, id: crypto.randomUUID() });
    if (offline) return;
    setError('');
    setSaving(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flush().catch(reason => failed(reason, 'saveFailed'));
    }, 300);
  }

  async function finish() {
    if (offline || submitted || busy.current || (locked && !submission.current)) return;
    busy.current = true;
    setSending(true);
    setError('');
    try {
      await flush();
      if (!online.current) return;
      if (submission.current) logger.info('round.submit_retry');
      submission.current ??= crypto.randomUUID();
      await submitAnswers(room.roomCode, round.roundId, submission.current);
      setConfirmed(true);
      refresh();
    } catch (reason) {
      failed(reason, submission.current
        ? 'unconfirmed'
        : 'submitFailed');
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  if (review) {
    const columns = room.configuration.columns;
    const position = columns.findIndex(column => column.id === review.column.id) + 1;
    const own = review.answers.filter(item => item.authorId === room.currentPlayerId);
    const others = review.answers.filter(item => item.authorId !== room.currentPlayerId);
    return <VotingScreen letter={round.letter} category={review.column.name} position={position}
      total={columns.length} duration={room.configuration.reviewDurationSeconds}
      formatted={formatted} offline={offline} closed={!secondsLeft}>
      {[...own, ...others].map(item => <ReviewAnswer key={JSON.stringify([review.column.id, item.answerId])}
        room={room} roundId={round.roundId} columnId={review.column.id} item={item}
        closed={offline || !secondsLeft} expire={expire} refresh={refresh} />)}
      {!review.answers.length && <p>{t('review:none')}</p>}
    </VotingScreen>;
  }

  const answers = Object.fromEntries((round.myAnswers ?? []).map(item => [item.columnId, item.answer]));
  const columns = room.configuration.columns;
  return <RoundScreen room={{
    phase: room.phase,
    players: room.members.map(m => ({
      id: m.playerId, submittedRound: m.playerId === room.currentPlayerId ? submitted : m.submittedRound,
    })),
    roundNumber: round.number, letter: round.letter, phaseEndsAt: Date.parse(round.endsAt),
    categories: columns.map(c => c.id), myAnswers: { ...answers, ...draft },
  }} labels={Object.fromEntries(columns.map(c => [c.id, c.name]))}
    playerId={room.currentPlayerId} sending={sending} retry={!!submission.current && !submitted && !sending}
    error={error && t(`errors:${error}`)} connectionStatus={offline ? 'reconnecting' : 'connected'}
    autosaveState={error ? 'error' : saving ? 'saving' : pending.current.size ? 'idle' : 'saved'}
    clockOffsetMs={room.clockOffsetMs ?? 0}
    onUpdateAnswer={change} onFinishEarly={() => void finish()} />;
}

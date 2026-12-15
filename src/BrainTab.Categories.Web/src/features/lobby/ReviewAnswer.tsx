import { t } from '../../i18n';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/http';
import { castVote, type Room, type ActiveRound } from '../../api/rooms';

type Props = {
  room: Room;
  roundId: string;
  columnId: string;
  item: NonNullable<ActiveRound['review']>['answers'][number];
  closed: boolean;
  expire: () => void;
  refresh: () => void;
};

export function ReviewAnswer({ room, roundId, columnId, item, closed, expire, refresh }: Props) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'' | 'closed' | 'unconfirmed'>('');
  const own = item.authorId === room.currentPlayerId;

  async function vote(accepted: boolean) {
    setPending(true);
    setError('');
    try {
      await castVote(room, roundId, columnId, item.answerId, accepted);
      client.setQueryData<Room>(['room', room.roomCode], current => {
        const round = current?.round;
        const review = round?.review;
        if (!current || round?.roundId !== roundId || review?.column.id !== columnId) return current;
        const answers = review.answers.map(answer => answer.answerId === item.answerId
          ? { ...answer, myVote: accepted } : answer);
        return { ...current, round: { ...round, review: { ...review, answers } } };
      });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) return expire();
      setError(reason instanceof ApiError && reason.status === 409
        ? 'closed' : 'unconfirmed');
      refresh();
    } finally {
      setPending(false);
    }
  }

  return <section className="py-3 border-b" aria-label={item.authorNickname ?? undefined}>
    <p className="break-words"><strong>{item.authorNickname}</strong> · {item.text}</p>
    {own ? <small>{t('review:ownAnswer')}</small> : <div className="flex gap-2 mt-2">
      {[true, false].map(accepted => <button key={String(accepted)}
        className="rounded-lg border px-4 py-2 aria-pressed:bg-slate-800 aria-pressed:text-white disabled:opacity-60"
        aria-pressed={item.myVote === accepted} disabled={closed || !item.canVote || pending}
        onClick={() => void vote(accepted)}>{accepted ? t('review:accept') : t('review:reject')}</button>)}
    </div>}
    {error && <p role="alert">{t(`review:${error}`)}</p>}
  </section>;
}

import { VotingCard } from '../../screens/VotingScreen';
import { AVATAR_OPTIONS } from '../../constants/assets';
import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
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
  refresh: (reason?: unknown) => void;
};

export function ReviewAnswer({ room, roundId, columnId, item, closed, expire, refresh }: Props) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'' | 'closed' | 'unconfirmed'>('');
  const busy = useRef(false);
  const member = room.members.find(player => player.playerId === item.authorId);
  const avatar = AVATAR_OPTIONS.find(option => option.id === member?.avatar)?.id ?? 'koala';
  const own = item.authorId === room.currentPlayerId;

  useEffect(() => { setError(''); }, [item.myVote]);

  function currentColumn(snapshot?: Room) {
    return snapshot?.roomId === room.roomId && snapshot.phase === 'reviewing' &&
      snapshot.round?.roundId === roundId && snapshot.round.review?.column.id === columnId;
  }

  async function vote(accepted: boolean) {
    const review = room.round?.review;
    if (!review || !currentColumn(client.getQueryData<Room>(['room', room.roomCode]))) return;
    const deadline = Date.parse(review.endsAt);
    if (busy.current || own || item.myVote != null || !item.canVote || closed || Date.now() + (room.clockOffsetMs ?? 0) >= deadline) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await castVote(room, roundId, columnId, item.answerId, accepted);
      // A vote receipt cannot validate the room. A cache write would clear the failed read.
      if (client.getQueryState(['room', room.roomCode])?.status === 'error') return;
      client.setQueryData<Room>(['room', room.roomCode], current => {
        const round = current?.round;
        const review = round?.review;
        if (!current || !round || !review || !currentColumn(current)) return current;
        const answers = review.answers.map(answer => answer.answerId === item.answerId
          ? { ...answer, myVote: accepted } : answer);
        return { ...current, round: { ...round, review: { ...review, answers } } };
      });
    } catch (reason) {
      if (!currentColumn(client.getQueryData<Room>(['room', room.roomCode]))) return;
      if (reason instanceof ApiError && reason.status === 401) return expire();
      if (reason instanceof ApiError && reason.code === 'INACTIVE_GAME_TAB') return;
      setError(reason instanceof ApiError && reason.status === 409
        ? 'closed' : 'unconfirmed');
      refresh(reason);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return <VotingCard nickname={item.authorNickname ?? member?.nickname ?? t('review:unknown')}
    avatar={avatar} text={item.text} own={own} vote={item.myVote}
    disabled={closed || item.myVote != null || !item.canVote || pending} error={error && t(`review:${error}`)}
    onVote={accepted => void vote(accepted)} />;
}

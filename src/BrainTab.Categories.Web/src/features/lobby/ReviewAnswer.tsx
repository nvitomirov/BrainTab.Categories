import { VotingCard } from '../../screens/VotingScreen';
import { AVATAR_OPTIONS } from '../../constants/assets';
import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/http';
import { remainingMs } from '../../shared/serverClock';
import { castVote, isUncertainRoomCommand, type Room, type ActiveRound } from '../../api/rooms';

type Props = {
  room: Room;
  roundId: string;
  columnId: string;
  item: NonNullable<ActiveRound['review']>['answers'][number];
  closed: boolean;
  offline: boolean;
  expire: () => void;
  refresh: () => void;
};

export function ReviewAnswer({ room, roundId, columnId, item, closed, offline, expire, refresh }: Props) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // The component remounts when the room, voter, round, column or answer changes.
  const uncertain = useRef<{ accepted: boolean; commandId: string } | null>(null);
  const busy = useRef(false);
  const member = room.members.find(player => player.playerId === item.authorId);
  const avatar = AVATAR_OPTIONS.find(option => option.id === member?.avatar)?.id ?? 'koala';
  const own = item.authorId === room.currentPlayerId;

  useEffect(() => {
    if (item.myVote != null) {
      uncertain.current = null;
      setFailed(false);
    }
  }, [item.myVote]);
  useEffect(() => () => { busy.current = false; }, []);

  function currentColumn(snapshot?: Room) {
    return snapshot?.roomId === room.roomId && snapshot.currentPlayerId === room.currentPlayerId &&
      snapshot.phase === 'reviewing' && snapshot.round?.roundId === roundId && snapshot.round.review?.column.id === columnId;
  }

  async function vote(accepted: boolean) {
    const key = ['room', room.roomCode];
    const snapshot = client.getQueryData<Room>(key);
    const review = snapshot?.round?.review;
    if (!snapshot || !review || !currentColumn(snapshot)) return;
    const answer = review.answers.find(candidate => candidate.answerId === item.answerId);
    const deadline = Date.parse(review.endsAt);
    if (busy.current || own || offline || closed || !answer?.canVote || answer.myVote != null ||
        !remainingMs(deadline, snapshot.clock?.offsetMs)) return;
    const attempt = uncertain.current?.accepted === accepted ? uncertain.current : { accepted, commandId: crypto.randomUUID() };
    uncertain.current = null;
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      await castVote(room, roundId, columnId, item.answerId, accepted, attempt.commandId);
      if (!busy.current || !currentColumn(client.getQueryData<Room>(key))) return;
      // A cache write clears the query error, but cannot verify other votes.
      const state = client.getQueryState(key);
      if (state?.error instanceof ApiError && state.error.code === 'INVALID_RESPONSE') return;
      if (state?.status === 'error') refresh();
      client.setQueryData<Room>(key, current => {
        const round = current?.round;
        const review = round?.review;
        if (!current || !round || !review || !currentColumn(current)) return undefined;
        const answers = review.answers.map(answer => answer.answerId === item.answerId && answer.myVote == null
          ? { ...answer, myVote: accepted } : answer);
        return { ...current, round: { ...round, review: { ...review, answers } } };
      });
    } catch (reason) {
      if (!busy.current || !currentColumn(client.getQueryData<Room>(key))) return;
      if (reason instanceof ApiError && reason.status === 401) return expire();
      if (reason instanceof ApiError && reason.code === 'INACTIVE_GAME_TAB') return;
      if (isUncertainRoomCommand(reason)) uncertain.current = attempt;
      setFailed(true);
      refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const error = failed && !offline && item.myVote == null
    ? t(closed || !item.canVote ? 'review:closed' : 'review:unconfirmed') : undefined;
  return <VotingCard nickname={item.authorNickname ?? member?.nickname ?? t('review:unknown')}
    avatar={avatar} text={item.text} own={own} vote={item.myVote}
    disabled={offline || closed || item.myVote != null || !item.canVote || pending} error={error}
    onVote={accepted => void vote(accepted)} />;
}

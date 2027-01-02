import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { changeLetterPreview, isUncertainRoomCommand, type Room, type ActiveRound } from '../../api/rooms';
import { ApiError } from '../../api/http';
import { GameLayout, LetterTile } from '../../components/GameLayout';
import { useCountdown } from '../../hooks/useCountdown';
import { t } from '../../i18n';

export function LetterPreview({ room, round, offline, refresh, expire }: {
  room: Room; round: ActiveRound; offline: boolean; refresh: (error?: unknown) => void; expire: () => void;
}) {
  const client = useQueryClient();
  const host = room.hostPlayerId === room.currentPlayerId;
  const countdown = useCountdown(Date.parse(round.endsAt), room.clock?.offsetMs ?? 0);
  const pending = useRef<{ redraw: boolean; id: string } | null>(null);
  const mutation = useMutation({
    mutationFn: (redraw: boolean) => {
      if (!pending.current || pending.current.redraw !== redraw)
        pending.current = { redraw, id: crypto.randomUUID() };
      return changeLetterPreview(room.roomCode, round.roundId, pending.current.id, redraw);
    },
    retry: false,
    onSuccess: snapshot => {
      pending.current = null;
      client.setQueryData<Room>(['room', room.roomCode], previous =>
        previous && previous.stateVersion > snapshot.stateVersion ? previous : { ...snapshot, clock: previous?.clock });
      refresh();
    },
    onError: error => {
      if (!isUncertainRoomCommand(error)) pending.current = null;
      if (error instanceof ApiError && error.status === 401) expire();
      else refresh(error);
    },
  });
  const disabled = offline || mutation.isPending || countdown.secondsLeft === 0;
  return <GameLayout>
    <main className="flex flex-col items-center gap-4">
      <h1 className="font-headline text-headline-lg">{t('lobby:letterPreview')}</h1>
      <LetterTile letter={round.letter} />
      <p>{t('lobby:letterPreviewWait')}</p>
      <p role="status">{countdown.secondsLeft > 0
        ? t('lobby:letterPreviewAuto', { seconds: countdown.secondsLeft })
        : t('lobby:letterPreviewExpired')}</p>
      {mutation.error && <p role="alert">{t(`errors:${mutation.error instanceof ApiError ? mutation.error.code : 'UNKNOWN'}`)}</p>}
      {host && <div className="flex flex-wrap gap-2">
        <button disabled={disabled} className="game-action bg-primary text-on-primary" onClick={() => mutation.mutate(false)}>
          {t('lobby:letterPreviewConfirm')}
        </button>
        {round.canRedraw && <button disabled={disabled} className="game-action border border-outline" onClick={() => mutation.mutate(true)}>
          {t('lobby:letterPreviewRedraw')}
        </button>}
      </div>}
    </main>
  </GameLayout>;
}

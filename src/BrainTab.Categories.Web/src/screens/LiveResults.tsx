import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/http';
import { confirmNextRound, type ActiveRound, type Room } from '../api/rooms';
import { logger } from '../observability/logger';
import { ResultsScreen } from './ResultsScreen';

type Props = {
  room: Room;
  round: ActiveRound;
  results: NonNullable<ActiveRound['results']>;
  home: () => void;
  expire: () => void;
  refresh: (reason?: unknown) => void;
  offline: boolean;
};

// LobbyRoutes keys this component by round so a retry keeps its original command ID.
export function LiveResults({ room, round, results, home, expire, refresh, offline }: Props) {
  const [commandId] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<'idle' | 'pending' | 'confirmed' | 'failed'>('idle');
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const members = room.members.map(member =>
    member.playerId === room.currentPlayerId && state === 'confirmed'
      ? { ...member, readyForNext: true } : member);
  const me = members.find(member => member.playerId === room.currentPlayerId);

  async function confirm() {
    if (offline || busy.current || !me?.isActive || me.readyForNext) return;
    busy.current = true;
    if (state === 'failed') logger.info('round.confirm_retry');
    setState('pending');
    try {
      await confirmNextRound(room, round.roundId, commandId);
      if (!mounted.current) return;
      setState('confirmed');
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof ApiError && error.status === 401) return expire();
      if (error instanceof ApiError && error.code === 'INACTIVE_GAME_TAB') return setState('idle');
      setState('failed');
      return refresh(error);
    } finally {
      busy.current = false;
    }
    refresh();
  }

  return <ResultsScreen code={room.roomCode} roundNumber={round.number} letter={round.letter}
    playerId={room.currentPlayerId} players={results.players} members={members} standings={room.standings}
    columns={room.configuration.columns} offline={offline} pending={state === 'pending'}
    failed={state === 'failed'} onConfirm={() => void confirm()} home={home} />;
}

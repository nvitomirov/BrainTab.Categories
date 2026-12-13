import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { watchRoom, type ConnectionStatus } from './watchRoom';
import type { Room } from '../api/rooms';

export function useLiveRoom(room: Room | undefined) {
  const client = useQueryClient();
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const code = room?.roomCode;
  const id = room?.roomId;
  const phase = room?.phase;
  useEffect(() => {
    if (!code || !id || phase !== 'lobby') return;
    const queryKey = ['room', code];
    return watchRoom(code, id, version => {
      const current = client.getQueryData<Room>(queryKey);
      if (version !== undefined && current && current.stateVersion >= version) return;
      void client.invalidateQueries({ queryKey, exact: true });
    }, setStatus);
  }, [client, code, id, phase]);
  return status;
}

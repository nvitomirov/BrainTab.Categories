import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { watchRoom, type ConnectionStatus } from './watchRoom';
import type { Room } from '../api/rooms';

export function useLiveRoom(room: Room | undefined) {
  const client = useQueryClient();
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const code = room?.roomCode;
  const id = room?.roomId;
  useEffect(() => {
    if (!code || !id) return;
    const queryKey = ['room', code];
    return watchRoom(code, id, version => {
      const current = client.getQueryData<Room>(queryKey);
      if (version !== undefined && current && current.stateVersion >= version) return;
      return client.invalidateQueries({ queryKey, exact: true }, { throwOnError: true })
        .then(() => client.getQueryState(queryKey)?.status === 'success', () => false);
    }, setStatus);
  }, [client, code, id]);
  return status;
}

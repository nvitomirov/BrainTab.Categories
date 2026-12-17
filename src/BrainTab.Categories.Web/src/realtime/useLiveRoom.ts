import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { watchRoom, type ConnectionStatus } from './watchRoom';
import type { Room } from '../api/rooms';

export function useLiveRoom(room: Room | undefined, wake: EventTarget) {
  const client = useQueryClient();
  const [connection, setConnection] = useState<{ roomId: string; code: string; status: ConnectionStatus }>();
  const code = room?.roomCode;
  const id = room?.roomId;
  useEffect(() => {
    if (!code || !id) return;
    const queryKey = ['room', code];
    let requiredVersion = 0;
    return watchRoom(code, id, async version => {
      const current = client.getQueryData<Room>(queryKey);
      if (version !== undefined) {
        requiredVersion = Math.max(requiredVersion, version);
        if (current?.roomId === id && current.stateVersion >= requiredVersion) return true;
      }
      try {
        await client.invalidateQueries({ queryKey, exact: true }, { throwOnError: true, cancelRefetch: false });
        const state = client.getQueryState<Room>(queryKey);
        return state?.status === 'success' && state.data?.roomId === id && state.data.stateVersion >= requiredVersion;
      } catch {
        return false;
      }
    }, status => setConnection({ roomId: id, code, status }), wake);
  }, [client, code, id, wake]);
  return connection && connection.roomId === id && connection.code === code ? connection.status : 'connecting';
}

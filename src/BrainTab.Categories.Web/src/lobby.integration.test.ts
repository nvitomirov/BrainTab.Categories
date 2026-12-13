// @vitest-environment node
import { HubConnectionBuilder } from '@microsoft/signalr';
import { afterEach, expect, it, vi } from 'vitest';
import { createProfile, getProfile, renewSession } from './api/profile';
import { createRoom, getRoom, joinRoom } from './api/rooms';

const origin = process.env.BRAINTAB_LOBBY_TEST_URL;
const http = globalThis.fetch;

function participant() {
  let cookie = '';
  return {
    use() {
      vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
        const headers = new Headers(options.headers);
        if (cookie) headers.set('Cookie', cookie);
        const response = await http(new URL(path, origin), { ...options, headers });
        const session = response.headers.getSetCookie().find(value => value.startsWith('__Host-braintab-session='));
        if (session) cookie = session.split(';')[0];
        return response;
      });
    },
    get cookie() { return cookie; },
  };
}

afterEach(() => vi.unstubAllGlobals());

it.skipIf(!origin)('persists two independent memberships across fresh reads', async () => {
  const host = participant();
  const guest = participant();
  host.use();
  const ana = await createProfile({ nickname: 'Ana', avatar: 'fox' });
  expect((await renewSession()).participant).toEqual(ana);
  const room = await createRoom(4, 90, ['Grad', 'Reka']);
  expect(room.currentPlayerId).toBe(room.hostPlayerId);
  const read = () => getRoom(room.roomCode, AbortSignal.timeout(5000));
  guest.use();
  expect(await getProfile()).toBeNull();
  await expect(read()).rejects.toMatchObject({ status: 401 });
  await createProfile({ nickname: 'Iva', avatar: 'frog' });
  await expect(read()).rejects.toMatchObject({ status: 403 });
  const joined = await joinRoom(room.roomCode);
  expect(joined.currentPlayerId).not.toBe(room.currentPlayerId);
  expect((await read()).currentPlayerId).toBe(joined.currentPlayerId);
  host.use();
  const restored = await read();
  expect(restored.currentPlayerId).toBe(room.currentPlayerId);
  expect(restored.members).toHaveLength(2);
  expect(restored.members).toEqual(joined.members);
  expect(restored.configuration.columns.map(c => c.name)).toEqual(['Grad', 'Reka']);
}, 20000);

it.skipIf(!origin)('delivers a committed join to the subscribed host', async () => {
  const host = participant();
  const guest = participant();
  host.use();
  await createProfile({ nickname: 'Ana', avatar: 'fox' });
  const room = await createRoom(4, 90, ['Grad']);
  const hub = new HubConnectionBuilder()
    .withUrl(origin + '/hubs/game', { headers: { Cookie: host.cookie } })
    .build();
  const joined = vi.fn();
  hub.on('PlayerJoined', joined);
  try {
    await hub.start();
    await hub.invoke('Subscribe', room.roomCode);
    guest.use();
    await createProfile({ nickname: 'Iva', avatar: 'frog' });
    const result = await joinRoom(room.roomCode);
    await vi.waitFor(() => expect(joined).toHaveBeenCalledWith(expect.objectContaining({
      roomId: room.roomId, memberId: result.currentPlayerId, roomVersion: result.stateVersion,
    })), { timeout: 10000 });
    host.use();
    expect((await getRoom(room.roomCode, AbortSignal.timeout(5000))).members).toEqual(result.members);
    await hub.invoke('Unsubscribe', room.roomCode);
  } finally {
    await hub.stop();
  }
}, 30000);

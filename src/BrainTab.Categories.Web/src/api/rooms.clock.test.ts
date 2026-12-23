import { afterEach, expect, it, vi } from 'vitest';
import { getRoom } from './rooms';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([2999, 3000, 4000])('distinguishes a slow read from a measured offset at %i ms', async elapsed => {
  const now = Date.UTC(2026, 0, 1);
  vi.spyOn(Date, 'now').mockReturnValue(now);
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.stubGlobal('fetch', async () => {
    time += elapsed;
    return Response.json({
      roomId: 'r1', roomCode: 'ABC123', invitationPath: '/join/ABC123', stateVersion: 1,
      phase: 'lobby', round: null, currentPlayerId: 'p1', hostPlayerId: 'p1', mock: false,
      configuration: { playerCapacity: 2, roundDurationSeconds: 90, reviewDurationSeconds: 15,
        columns: [{ id: 'city', name: 'City' }] },
      members: [{ playerId: 'p1', nickname: 'Ana', avatar: null, isHost: true, isActive: true }],
    }, { headers: { Date: new Date(now + 120000).toUTCString() } });
  });
  expect((await getRoom('ABC123')).clock).toEqual(elapsed < 3000
    ? { offsetMs: 120500 + elapsed / 2, measuredAt: elapsed } : undefined);
});

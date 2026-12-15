import { afterEach, expect, it, vi } from 'vitest';
import { getProfile, renewSession } from '../../api/profile';
import { confirmNextRound, saveAnswer, submitAnswers } from '../../api/rooms';
import { logger } from '../logger';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('tracks readiness and retries with the same command without logging identifiers', async () => {
  const info = vi.spyOn(logger, 'info');
  const warn = vi.spyOn(logger, 'warn');
  const room = { roomCode: 'ABC123', currentPlayerId: 'private-player' };
  const receipt = { commandId: 'private-command', roundId: 'round-1', roomCode: room.roomCode,
    playerId: room.currentPlayerId, ready: true, mock: false };
  const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(receipt));
  vi.stubGlobal('fetch', send);
  const confirm = () => confirmNextRound(room, receipt.roundId, receipt.commandId);
  await expect(confirm()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  await expect(confirm()).resolves.toEqual(receipt);
  for (const [path, options] of send.mock.calls) {
    expect(path).toBe('/api/rooms/ABC123/rounds/round-1/continue');
    expect(options.method).toBe('POST');
    expect(JSON.parse(options.body)).toEqual({ commandId: receipt.commandId });
  }
  expect(warn.mock.calls).toEqual([['round.confirm_failed', expect.objectContaining({ operation: 'confirmNextRound' })]]);
  expect(info.mock.calls).toEqual([['round.confirmed', expect.objectContaining({ operation: 'confirmNextRound' })]]);
  expect(JSON.stringify([warn.mock.calls, info.mock.calls])).not.toMatch(/ABC123|private-|round-1/);
});

it('records visitor timing without treating a missing profile as a failure', async () => {
  const debug = vi.spyOn(logger, 'debug');
  const errors = vi.spyOn(logger, 'error');
  const warnings = vi.spyOn(logger, 'warn');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
  expect(await getProfile()).toBeNull();
  expect(debug).toHaveBeenCalledWith('http.request_completed', expect.objectContaining({
    operation: 'profile', durationMs: expect.any(Number), status: 401,
  }));
  expect(errors).not.toHaveBeenCalled();
  expect(warnings).not.toHaveBeenCalled();
});

it('reports each failed operation once without payloads or command IDs', async () => {
  const warn = vi.spyOn(logger, 'warn');
  const error = vi.spyOn(logger, 'error');
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockRejectedValueOnce(new Error('SECRET'))
    .mockResolvedValueOnce(Response.json({})));
  await expect(saveAnswer('SECRET', 'r', 'c', 'SECRET', 'SECRET')).rejects.toMatchObject({ status: 409 });
  await expect(renewSession()).rejects.toMatchObject({ status: 0 });
  await expect(submitAnswers('SECRET', 'r', 'SECRET')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(warn.mock.calls.map(([name]) => name)).toEqual(['round.answer_save_failed', 'session.renew_failed']);
  expect(error.mock.calls.map(([name]) => name)).toEqual(['http.invalid_response']);
  expect(JSON.stringify([warn.mock.calls, error.mock.calls])).not.toContain('SECRET');
});

import { afterEach, expect, it, vi } from 'vitest';
import { getProfile, renewSession } from '../../api/profile';
import { saveAnswer, submitAnswers } from '../../api/rooms';
import { logger } from '../logger';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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

import { expect, it, vi } from 'vitest';
import { createLogger, selectReporter } from '../logger';

it('rebuilds events from allowed fields and rejects unknown names and codes', () => {
  const send = vi.fn();
  const log = createLogger(send);
  const fields = { status: 409, attempt: -1, durationMs: Infinity, token: 'SECRET',
    answer: 'SECRET', url: '/join/SECRET', nickname: 'SECRET', error: new Error('SECRET') };
  log.warn('round.answer_save_failed', fields);
  // @ts-expect-error Simulate untyped input.
  log.error('SECRET');
  // @ts-expect-error Arbitrary strings are not diagnostic codes.
  log.error('http.invalid_response', { errorCode: 'SECRET', operation: 'SECRET' });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][0]).toMatchObject({
    event: 'round.answer_save_failed', level: 'warn', status: 409,
    timestamp: expect.any(String), revision: expect.any(String), environment: expect.any(String),
  });
  expect(send.mock.calls[0][0]).not.toHaveProperty('attempt');
  expect(send.mock.calls[0][0]).not.toHaveProperty('durationMs');
  expect(JSON.stringify(send.mock.calls)).not.toContain('SECRET');
});

it('isolates failing and reentrant reporters', async () => {
  const report = vi.fn(() => { log.info('session.restored'); throw new Error(); });
  const log = createLogger(report);
  expect(() => log.info('session.created')).not.toThrow();
  expect(report).toHaveBeenCalledTimes(1);
  createLogger(async () => { throw new Error(); }).info('session.created');
  await Promise.resolve();
});

it('uses a silent production adapter with no transport', () => {
  const output = vi.spyOn(console, 'info').mockImplementation(() => {});
  const fetch = vi.spyOn(globalThis, 'fetch');
  try {
    createLogger(selectReporter(false)).info('session.created');
    expect(output).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    createLogger(selectReporter(true)).info('session.created');
    expect(output).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
  }
});

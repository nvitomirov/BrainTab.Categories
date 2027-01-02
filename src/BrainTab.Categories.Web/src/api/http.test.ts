import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { logger } from '../observability/logger';
import { onInactiveTab, request } from './http';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  [400, { code: 'INVALID_CODE', error: 'Changed server wording.' }, 'INVALID_CODE'],
  [400, { code: 'COLUMN_ID_TOO_LONG', error: 'Changed server wording.' }, 'COLUMN_ID_TOO_LONG'],
  [400, { code: 'INVALID_REQUEST', error: 'Changed server wording.' }, 'INVALID_REQUEST'],
  [409, { code: 'ROOM_FULL', error: 'Changed server wording.' }, 'ROOM_FULL'],
  [409, { code: 'GAME_STARTED', error: 'Changed server wording.' }, 'GAME_STARTED'],
  [409, { code: 'INACTIVE_GAME_TAB', error: 'Changed server wording.' }, 'INACTIVE_GAME_TAB'],
  [409, { code: 'NEW_SERVER_CODE', error: 'The room is full.' }, 'CONFLICT'],
] as const)('classifies HTTP %i by a supported stable code without trusting server text', async (status, body, code) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status })));
  await expect(request('joinRoom', '/rooms/ABC123/join', z.never())).rejects.toMatchObject({ status, code });
});

it('reports a bounded Retry-After delay for rate limits without exposing the server message', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(
    { code: 'RATE_LIMITED', error: 'Private server wording.' },
    { status: 429, headers: { 'Retry-After': '7' } },
  )));
  await expect(request('joinRoom', '/rooms/ABC123/join', z.never())).rejects.toMatchObject({
    status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 7,
  });
});

it.each([
  [null, undefined],
  ['', undefined],
  ['later', undefined],
  ['-1', undefined],
  ['999999', 86400],
] as const)('bounds an absent or invalid Retry-After value %s', async (retryAfter, expected) => {
  const headers = retryAfter === null ? undefined : { 'Retry-After': retryAfter };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(
    { code: 'RATE_LIMITED' }, { status: 429, headers },
  )));
  await expect(request('joinRoom', '/rooms/ABC123/join', z.never())).rejects.toMatchObject({
    code: 'RATE_LIMITED', retryAfterSeconds: expected,
  });
});

it.each([
  ['loadRoom', 10000], ['profile', 10000], ['vote', 10000], ['saveAnswer', 10000],
  ['submitAnswers', 15000], ['joinRoom', 15000], ['createRoom', 15000],
] as const)('bounds %s even when fetch ignores cancellation', async (operation, ms) => {
  const fetch = vi.fn().mockReturnValue(new Promise(() => {}));
  vi.stubGlobal('fetch', fetch);
  const failure = vi.fn();
  const log = vi.spyOn(logger, 'warn');
  void request(operation, '/test', z.string()).catch(failure);
  await vi.advanceTimersByTimeAsync(ms - 1);
  expect(failure).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(failure).toHaveBeenCalledWith(expect.objectContaining({ code: 'TIMEOUT' }));
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(fetch).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ errorCode: 'TIMEOUT' }));
  expect(vi.getTimerCount()).toBe(0);
});

it('stops waiting for a stalled body and ignores late success', async () => {
  let finish!: (value: string) => void;
  const body = new Promise<string>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ...Response.json('ok'), status: 200, ok: true,
    headers: new Headers(), json: () => body }));
  const done = vi.fn();
  void request('profile', '/profile', z.string()).then(done, done);
  await vi.advanceTimersByTimeAsync(10000);
  expect(done).toHaveBeenCalledWith(expect.objectContaining({ code: 'TIMEOUT' }));
  finish('late');
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toHaveBeenCalledOnce();
});

it('preserves caller cancellation without logging a failure', async () => {
  const controller = new AbortController();
  const warn = vi.spyOn(logger, 'warn');
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
  const failure = vi.fn();
  void request('loadRoom', '/room', z.string(), { signal: controller.signal }).catch(failure);
  controller.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(failure).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }));
  expect(warn).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('clears the deadline on success just before timeout', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => setTimeout(() => resolve(Response.json('ok')), 9999))));
  const result = request('profile', '/profile', z.string());
  await vi.advanceTimersByTimeAsync(9999);
  await expect(result).resolves.toBe('ok');
  expect(vi.getTimerCount()).toBe(0);
});

it('recovers the correct tab when a word-code command returns INACTIVE_GAME_TAB', async () => {
  const resume = vi.fn();
  const wrongRoom = vi.fn();
  const remove = onInactiveTab('ZEPAKOTIVA', resume);
  const removeOther = onInactiveTab('ABC123', wrongRoom);
  try {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code: 'INACTIVE_GAME_TAB' }, { status: 409 })));
    await expect(request('startRound', '/rooms/ZEPAKOTIVA/start', z.never())).rejects.toMatchObject({ code: 'INACTIVE_GAME_TAB' });
    expect(resume).toHaveBeenCalledOnce();
    expect(wrongRoom).not.toHaveBeenCalled();
  } finally {
    remove();
    removeOther();
  }
});

it.each(['joinRoom', 'createRoom'] as const)('allows the canonical word-locator only on the caller admission conflict from %s', async operation => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(
    { code: 'ACTIVE_ROOM_MEMBERSHIP', currentRoomCode: 'ZEPAKOTIVA' }, { status: 409 })));
  await expect(request(operation, operation === 'createRoom' ? '/rooms' : '/rooms/MAKATOVILA/join', z.never()))
    .rejects.toMatchObject({ code: 'ACTIVE_ROOM_MEMBERSHIP', currentRoomCode: 'ZEPAKOTIVA' });
});

it.each([
  ['joinRoom', 409, 'ACTIVE_ROOM_MEMBERSHIP', 'ZEPAKOTIV1'],
  ['joinRoom', 409, 'ACTIVE_ROOM_MEMBERSHIP', 'https://external.invalid'],
  ['joinRoom', 403, 'ACTIVE_ROOM_MEMBERSHIP', 'ZEPAKOTIVA'],
  ['loadRoom', 409, 'ACTIVE_ROOM_MEMBERSHIP', 'ZEPAKOTIVA'],
  ['joinRoom', 409, 'ROOM_CLOSED', 'ZEPAKOTIVA'],
] as const)('does not reveal recovery locators on %s status %i code %s input %s', async (operation, status, code, currentRoomCode) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code, currentRoomCode }, { status })));
  await expect(request(operation, '/rooms/MAKATOVILA/join', z.never()))
    .rejects.toMatchObject({ currentRoomCode: undefined });
});

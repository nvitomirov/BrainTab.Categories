import { recordRequest } from '../observability/requests';
import type { Operation } from '../observability/events';
import type { ZodType } from 'zod';
import { normalizeRoomCode } from '../shared/roomCode';

function resolveGameTab() {
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  try {
    const previous = sessionStorage.getItem('gameTab');
    const id = navigation?.type === 'reload' && previous ? previous : crypto.randomUUID();
    sessionStorage.setItem('gameTab', id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

export const gameTab = resolveGameTab();

export type ErrorCode = 'SESSION_EXPIRED' | 'NETWORK_ERROR' | 'TIMEOUT' | 'INVALID_RESPONSE' | 'INVALID_CODE'
  | 'NICKNAME_REQUIRED' | 'ROOM_INVALID' | 'NOT_MEMBER' | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL' | 'GAME_STARTED' | 'ACTIVE_ROOM_MEMBERSHIP' | 'ROOM_CLOSED' | 'ROOM_FINISHED' | 'INACTIVE_GAME_TAB' | 'ANSWER_TOO_LONG'
  | 'COLUMN_ID_TOO_LONG' | 'INVALID_REQUEST' | 'INVALID_ROOM_CONFIGURATION'
  | 'RATE_LIMITED' | 'CONFLICT' | 'UNKNOWN';

const serverCodes = new Set<ErrorCode>([
  'INVALID_CODE', 'NICKNAME_REQUIRED', 'ROOM_INVALID', 'NOT_MEMBER', 'ROOM_NOT_FOUND',
  'ROOM_FULL', 'GAME_STARTED', 'ACTIVE_ROOM_MEMBERSHIP', 'ROOM_CLOSED', 'ROOM_FINISHED', 'INACTIVE_GAME_TAB', 'ANSWER_TOO_LONG',
  'COLUMN_ID_TOO_LONG', 'INVALID_REQUEST', 'INVALID_ROOM_CONFIGURATION', 'RATE_LIMITED',
]);

function classify(status: number, data?: { code?: string; error?: string }): ErrorCode {
  if (status === 401) return 'SESSION_EXPIRED';
  if (data?.code && serverCodes.has(data.code as ErrorCode)) return data.code as ErrorCode;
  if (status === 429) return 'RATE_LIMITED';
  if (status === 409) {
    // Older supported servers did not return a code. Never use text when a code is present.
    if (!data?.code && data?.error === 'This tab is no longer active.') return 'INACTIVE_GAME_TAB';
    if (!data?.code && data?.error === 'The room is full.') return 'ROOM_FULL';
    if (!data?.code && data?.error === 'The game has already started.') return 'GAME_STARTED';
    return 'CONFLICT';
  }
  return status === 0 ? 'NETWORK_ERROR' : 'UNKNOWN';
}

function retryAfterSeconds(value: string | null) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  return Math.min(Number(value), 86400);
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: ErrorCode = classify(status),
    readonly retryAfterSeconds?: number, readonly currentRoomCode?: string) {
    super(code);
  }
}

// Capture the room listener at dispatch so a late response cannot resume a new visit.
const inactiveTabs = new Map<string, () => void>();
export function onInactiveTab(code: string, resume: () => void) {
  inactiveTabs.set(code, resume);
  return () => {
    if (inactiveTabs.get(code) === resume) inactiveTabs.delete(code);
  };
}

function deadlineMs(operation: Operation) {
  return ['profile', 'loadRoom', 'saveAnswer', 'vote'].includes(operation) ? 10000 : 15000;
}

export async function request<T>(operation: Operation, path: string, schema: ZodType<T>,
  options: RequestInit = {}, onServerDate?: (date: string | null, elapsedMs: number) => void): Promise<T> {
  const candidate = /^\/rooms\/([^/]+)\//.exec(path)?.[1];
  const room = candidate ? normalizeRoomCode(candidate) : null;
  const resume = room ? inactiveTabs.get(room) : undefined;
  const start = performance.now();
  let status = 0;
  let failure: ErrorCode | undefined;
  const controller = new AbortController();
  const cancel = () => controller.abort(options.signal?.reason);
  const timer = setTimeout(() => controller.abort(new ApiError(0, 'TIMEOUT')), deadlineMs(operation));
  // Bound both phases even when the transport ignores the abort signal.
  const interrupted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  try {
    options.signal?.throwIfAborted();
    options.signal?.addEventListener('abort', cancel, { once: true });
    const response = await Promise.race([interrupted, fetch('/api' + path, {
      credentials: 'include', cache: 'no-store', ...options, signal: controller.signal,
    }).catch(() => { throw new ApiError(0); })]);
    status = response.status;
    onServerDate?.(response.headers.get('Date'), performance.now() - start);
    const data = await Promise.race([interrupted, response.json().catch(() => null)]);
    if (!response.ok) {
      const code = classify(status, data);
      // A return link is trusted only for the caller's authenticated admission conflict and a valid room code.
      const currentRoomCode = status === 409 && code === 'ACTIVE_ROOM_MEMBERSHIP' &&
        (operation === 'joinRoom' || operation === 'createRoom') &&
        typeof data?.currentRoomCode === 'string'
        ? normalizeRoomCode(data.currentRoomCode) ?? undefined : undefined;
      throw new ApiError(status, code,
        code === 'RATE_LIMITED' ? retryAfterSeconds(response.headers.get('Retry-After')) : undefined, currentRoomCode);
    }
    const result = schema.safeParse(data);
    if (!result.success) throw new ApiError(status, 'INVALID_RESPONSE');
    return result.data;
  } catch (error) {
    failure = error instanceof ApiError ? error.code : 'UNKNOWN';
    if (failure === 'INACTIVE_GAME_TAB') resume?.();
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
    recordRequest(operation, start, status, failure, options.signal?.aborted);
  }
}

export function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Game-Tab': gameTab }, body: JSON.stringify(body) };
}

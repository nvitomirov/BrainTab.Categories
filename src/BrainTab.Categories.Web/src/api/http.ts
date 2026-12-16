import { recordRequest } from '../observability/requests';
import type { Operation } from '../observability/events';
import type { ZodType } from 'zod';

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

export type ErrorCode = 'SESSION_EXPIRED' | 'NETWORK_ERROR' | 'INVALID_RESPONSE' | 'INVALID_CODE'
  | 'NICKNAME_REQUIRED' | 'ROOM_INVALID' | 'NOT_MEMBER' | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL' | 'GAME_STARTED' | 'CONFLICT' | 'UNKNOWN';

function classify(status: number, data?: { code?: string; error?: string }): ErrorCode {
  if (status === 401) return 'SESSION_EXPIRED';
  if (status === 409) {
    // Compatibility with the current room API until it supplies machine-readable codes.
    if (data?.code === 'ROOM_FULL' || data?.error === 'The room is full.') return 'ROOM_FULL';
    if (data?.code === 'GAME_STARTED' || data?.error === 'The game has already started.') return 'GAME_STARTED';
    return 'CONFLICT';
  }
  return status === 0 ? 'NETWORK_ERROR' : 'UNKNOWN';
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: ErrorCode = classify(status)) {
    super(code);
  }
}

export async function request<T>(operation: Operation, path: string, schema: ZodType<T>,
  options: RequestInit = {}, onServerDate?: (date: string | null, elapsedMs: number) => void): Promise<T> {
  const start = performance.now();
  let status = 0;
  let failure: ErrorCode | undefined;
  try {
    const response = await fetch('/api' + path, {
      credentials: 'include', cache: 'no-store', ...options,
    }).catch(() => { throw new ApiError(0); });
    status = response.status;
    onServerDate?.(response.headers.get('Date'), performance.now() - start);
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(status, classify(status, data));
    const result = schema.safeParse(data);
    if (!result.success) throw new ApiError(status, 'INVALID_RESPONSE');
    return result.data;
  } catch (error) {
    failure = error instanceof ApiError ? error.code : 'UNKNOWN';
    throw error;
  } finally {
    recordRequest(operation, start, status, failure, options.signal?.aborted);
  }
}

export function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Game-Tab': gameTab }, body: JSON.stringify(body) };
}

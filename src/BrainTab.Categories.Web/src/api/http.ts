import type { ZodType } from 'zod';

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

export async function request<T>(path: string, schema: ZodType<T>, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    credentials: 'include', cache: 'no-store', ...options,
  }).catch(() => { throw new ApiError(0); });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, classify(response.status, data));
  const result = schema.safeParse(data);
  if (!result.success) throw new ApiError(response.status, 'INVALID_RESPONSE');
  return result.data;
}

export function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

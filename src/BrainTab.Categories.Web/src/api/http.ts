import type { ZodType } from 'zod';

export class ApiError extends Error {
  constructor(readonly status: number, readonly detail = '') {
    super(status === 401 ? 'Sesija je istekla. Ponovo unesi profil.'
      : 'Server nije dostupan. Pokušaj ponovo.');
  }
}

export async function request<T>(path: string, schema: ZodType<T>, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    credentials: 'include', cache: 'no-store', ...options,
  }).catch(() => { throw new ApiError(0); });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, typeof data?.error === 'string' ? data.error : '');
  const result = schema.safeParse(data);
  if (!result.success) throw new Error('Server je vratio neispravne podatke.');
  return result.data;
}

export function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

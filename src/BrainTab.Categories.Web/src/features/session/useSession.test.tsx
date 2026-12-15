import { act, renderHook, waitFor, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSession } from './useSession';
import { createProfile, getProfile, renewSession } from '../../api/profile';

vi.mock('../../api/profile', () => ({ getProfile: vi.fn(), createProfile: vi.fn(), renewSession: vi.fn(async () => ({
  participant: profile, expiresAt: new Date(Date.now() + 86400000).toISOString(),
})) }));
const profile = { playerId: 'server-id', nickname: 'Ana', avatar: 'fox', mock: false } as const;
afterEach(cleanup);

it('restores the same server profile on a new mount', async () => {
  vi.mocked(getProfile).mockResolvedValue(profile);
  const first = renderHook(() => useSession());
  await waitFor(() => expect(first.result.current.profile).toEqual(profile));
  first.unmount();
  const second = renderHook(() => useSession());
  await waitFor(() => expect(second.result.current.profile?.playerId).toBe('server-id'));
});

it('saves a new profile and uses the identity returned by the server', async () => {
  vi.mocked(getProfile).mockResolvedValue(null);
  vi.mocked(createProfile).mockResolvedValue(profile);
  const { result } = renderHook(() => useSession());
  await waitFor(() => expect(result.current.status).toBe('anonymous'));
  await act(async () => { await result.current.save({ nickname: 'Ana', avatar: 'fox' }); });
  expect(result.current.profile).toEqual(profile);
  expect(result.current.status).toBe('ready');
});

it('keeps a failed load visible and allows retry', async () => {
  vi.mocked(getProfile).mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(profile);
  const { result } = renderHook(() => useSession());
  await waitFor(() => expect(result.current.status).toBe('error'));
  await act(async () => { await result.current.reload(); });
  expect(result.current.profile).toEqual(profile);
});

it('renews an active session on a timer without remounting the form', async () => {
  vi.mocked(getProfile).mockResolvedValue(profile);
  vi.useFakeTimers();
  try {
    const { result } = renderHook(() => useSession());
    await act(async () => {});
    expect(result.current.status).toBe('ready');
    await act(async () => { await vi.advanceTimersByTimeAsync(43_200_000); });
    expect(renewSession).toHaveBeenCalledTimes(2);
    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('ready');
  } finally {
    vi.useRealTimers();
  }
});

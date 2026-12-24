import { logger } from '../../observability/logger';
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

it('checks a stale session once on wake and ignores a late renewal after expiry', async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  try {
    vi.mocked(getProfile).mockResolvedValue(profile);
    const { result } = renderHook(() => useSession());
    await act(async () => {});
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(renewSession).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60000);
    let complete!: () => void;
    vi.mocked(renewSession).mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve({ participant: profile, expiresAt: new Date(Date.now() + 86400000).toISOString(), mock: false });
    }));
    await act(async () => {
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
    });
    expect(renewSession).toHaveBeenCalledTimes(2);
    await act(async () => { result.current.expire(); result.current.expire(); complete(); });
    expect(result.current.profile).toBeNull();
    expect(info.mock.calls.filter(([event]) => event === 'session.expired')).toHaveLength(1);
  } finally { info.mockRestore(); vi.useRealTimers(); }
});

it('checks on wake when a backward adjustment hides most of the time spent asleep', async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(getProfile).mockResolvedValue(profile);
    const { result } = renderHook(() => useSession());
    await act(async () => {});
    const resume = vi.fn();
    result.current.wake.addEventListener('resume', resume);
    const initial = Date.now();
    await vi.advanceTimersByTimeAsync(30000);
    vi.setSystemTime(initial + 5000);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(resume).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the profile through a network failure and rejects a different identity on retry', async () => {
  vi.mocked(getProfile).mockResolvedValue(profile);
  vi.useFakeTimers();
  try {
    const { result } = renderHook(() => useSession());
    await act(async () => {});
    vi.mocked(renewSession).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      participant: { ...profile, playerId: 'other' }, expiresAt: new Date().toISOString(), mock: false,
    });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(result.current.profile).toEqual(profile);
    expect(result.current.error).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(result.current.status).toBe('anonymous');
  } finally { vi.useRealTimers(); }
});

import { getRoom, saveAnswer } from '../api/rooms';
import { logger } from '../observability/logger';
import { afterEach, expect, it, vi } from 'vitest';
import { watchRoom } from './watchRoom';
import { HubConnectionBuilder, HubConnectionState } from '@microsoft/signalr';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('waits for a successful room read and retries a failed synchronization', async () => {
  vi.useFakeTimers();
  const { status, refresh, invoke, dispose } = setup();
  try {
    refresh.mockReturnValueOnce(false).mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(status).toHaveBeenLastCalledWith('synchronizing');
    expect(status).not.toHaveBeenCalledWith('online');
    await vi.advanceTimersByTimeAsync(5000);
    expect(status).toHaveBeenLastCalledWith('online');
    expect(invoke.mock.calls.filter(([method]) => method === 'TakeOver')).toHaveLength(1);
  } finally {
    dispose();
  }
});

it('resumes and reloads state when a heartbeat fails on an open transport', async () => {
  vi.useFakeTimers();
  const { status, refresh, invoke, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    invoke.mockRejectedValueOnce(new Error('heartbeat unavailable'));
    await vi.advanceTimersByTimeAsync(15000);
    expect(status).toHaveBeenLastCalledWith('offline');
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke).toHaveBeenCalledWith('Resume', 'ABC123', expect.any(String));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenLastCalledWith('online');
  } finally {
    dispose();
  }
});

it('ignores a successful read that finishes after the tab has been replaced', async () => {
  let finish!: (ok: boolean) => void;
  const { on, refresh, status, dispose } = setup();
  try {
    refresh.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
    await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('synchronizing'));
    on.mock.calls.find(([event]) => event === 'TabReplaced')![1]();
    finish(true);
    await Promise.resolve();
    expect(status).toHaveBeenLastCalledWith('replaced');
  } finally {
    dispose();
  }
});

it('coalesces versions 5 and 6 during a read of 4 and stays locked until 6 arrives', async () => {
  vi.useFakeTimers();
  const { on, refresh, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    const changed = (roomVersion: number) => on.mock.calls[0][1]({ roomId: 'r1', roomVersion });
    let finish!: (ok: boolean) => void;
    let snapshot = 4;
    refresh.mockClear().mockImplementation((version: number) => snapshot >= version)
      .mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
    changed(4);
    changed(5);
    changed(6);
    changed(5);
    expect(refresh.mock.calls).toEqual([[4]]);
    status.mockClear();
    finish(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh.mock.calls).toEqual([[4], [6]]);
    expect(status).not.toHaveBeenCalledWith('online');
    snapshot = 6;
    await vi.advanceTimersByTimeAsync(5000);
    changed(6);
    expect(refresh.mock.calls).toEqual([[4], [6], [6]]);
    expect(status).toHaveBeenLastCalledWith('online');
  } finally {
    dispose();
  }
});

it.each(['dispose', 'replace', 'recover'])('retries event reads after errors until %s', async end => {
  vi.useFakeTimers();
  const { on, refresh, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    refresh.mockClear().mockRejectedValueOnce(new Error('offline')).mockReturnValue(true);
    on.mock.calls[0][1]({ roomId: 'r1', roomVersion: 6 });
    await vi.advanceTimersByTimeAsync(4999);
    expect(status).toHaveBeenLastCalledWith('synchronizing');
    expect(refresh).toHaveBeenCalledOnce();
    if (end === 'dispose') dispose();
    if (end === 'replace') on.mock.calls.find(([name]) => name === 'TabReplaced')![1]();
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(end === 'recover' ? 2 : 1);
    if (end === 'recover') expect(status).toHaveBeenLastCalledWith('online');
  } finally {
    if (end !== 'dispose') dispose();
  }
});

it('uses the newest version when a retry is already scheduled', async () => {
  vi.useFakeTimers();
  const { on, refresh, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    refresh.mockClear().mockReturnValueOnce(false).mockReturnValue(true);
    const changed = on.mock.calls[0][1];
    changed({ roomId: 'r1', roomVersion: 4 });
    await vi.advanceTimersByTimeAsync(1000);
    changed({ roomId: 'r1', roomVersion: 6 });
    expect(refresh).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(4000);
    expect(refresh.mock.calls).toEqual([[4], [6]]);
    expect(status).toHaveBeenLastCalledWith('online');
  } finally {
    dispose();
  }
});

it('retries after a room HTTP timeout without another SignalR event', async () => {
  vi.useFakeTimers();
  const { on, refresh, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    refresh.mockClear().mockImplementationOnce(() => getRoom('ABC123')).mockReturnValue(true);
    on.mock.calls[0][1]({ roomId: 'r1', roomVersion: 6 });
    await vi.advanceTimersByTimeAsync(14999);
    expect(refresh).toHaveBeenCalledOnce();
    expect(status).toHaveBeenLastCalledWith('synchronizing');
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh.mock.calls).toEqual([[6], [6]]);
    expect(status).toHaveBeenLastCalledWith('online');
  } finally {
    dispose();
    vi.unstubAllGlobals();
  }
});

function setup(recoveryGraceSeconds?: number) {
  const connection = new HubConnectionBuilder().withUrl('http://localhost/hubs/game').build();
  const start = vi.spyOn(connection, 'start').mockResolvedValue();
  const invoke = vi.spyOn(connection, 'invoke').mockResolvedValue({ subscribed: true, recoveryGraceSeconds });
  const stop = vi.spyOn(connection, 'stop').mockResolvedValue();
  const on = vi.spyOn(connection, 'on');
  const reconnecting = vi.spyOn(connection, 'onreconnecting');
  const reconnected = vi.spyOn(connection, 'onreconnected');
  vi.spyOn(connection, 'state', 'get').mockReturnValue(HubConnectionState.Connected);
  vi.spyOn(HubConnectionBuilder.prototype, 'build').mockReturnValue(connection);
  const refresh = vi.fn();
  const status = vi.fn();
  const wake = new EventTarget();
  const dispose = watchRoom('ABC123', 'r1', refresh, status, wake);
  return { connection, wake, start, stop, invoke, on, reconnecting, reconnected, refresh, status, dispose };
}

it('subscribes before the first refresh, filters events and resubscribes after disconnection', async () => {
  const { stop, invoke, on, reconnected, refresh, dispose } = setup();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(invoke).toHaveBeenCalledWith('TakeOver', 'ABC123', expect.any(String));
  expect(on.mock.calls[0][0]).toBe('PlayerJoined');
  const joined = on.mock.calls[0][1];
  joined({ roomId: 'other', roomVersion: 7 });
  expect(refresh).toHaveBeenCalledTimes(1);
  joined({ roomId: 'r1', roomVersion: 2 });
  expect(refresh).toHaveBeenLastCalledWith(2);
  await reconnected.mock.calls[0][0]();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(3);
  dispose();
  await vi.waitFor(() => expect(stop).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith('Unsubscribe', 'ABC123');
  joined({ roomId: 'r1', roomVersion: 3 });
  expect(refresh).toHaveBeenCalledTimes(3);
});

it.each(['GameStarted', 'AnswersSubmitted', 'RoundReviewStarted', 'RoundReviewCompleted', 'ResultsReady', 'PlayerReady', 'RoundStarted', 'PlayerLeft', 'GameFinished', 'PlayerDisconnected', 'PlayerReconnected', 'HostChanged', 'RoomClosed'])('refreshes only the subscribed room for %s', async name => {
  const { on, refresh, dispose } = setup();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  const listener = on.mock.calls.find(([event]) => event === name)?.[1];
  expect(listener).toBeDefined();
  listener!({ roomId: 'r2', roomVersion: 4 });
  listener!({ roomId: 'r1', roomVersion: 5 });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenLastCalledWith(5);
  dispose();
});

it('distinguishes transport recovery from failed state refresh', async () => {
  const info = vi.spyOn(logger, 'info');
  const warn = vi.spyOn(logger, 'warn');
  const { reconnecting, reconnected, refresh, dispose } = setup();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  reconnecting.mock.calls[0][0]();
  refresh.mockReturnValueOnce(false);
  await reconnected.mock.calls[0][0]();
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('signalr.resync_failed', expect.anything()));
  expect(info.mock.calls.filter(([name]) => name === 'signalr.reconnected')).toHaveLength(1);
  expect(warn.mock.calls.filter(([name]) => name === 'signalr.disconnected')).toHaveLength(1);
  dispose();
});

it('stops the replaced tab and prevents it from resuming the session', async () => {
  const { on, reconnected, invoke, stop, status, dispose } = setup();
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith('online'));
  const replaced = on.mock.calls.find(([event]) => event === 'TabReplaced')?.[1];
  expect(replaced).toBeDefined();
  replaced!();
  expect(status).toHaveBeenLastCalledWith('replaced');
  expect(stop).toHaveBeenCalledOnce();
  const calls = invoke.mock.calls.length;
  await reconnected.mock.calls[0][0]();
  expect(invoke.mock.calls.length).toBe(calls);
  dispose();
});

it.each(['online', 'replaced', 'unavailable'])('checks ownership after a negative heartbeat: %s', async expected => {
  vi.useFakeTimers();
  const { invoke, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    invoke.mockResolvedValueOnce(false).mockResolvedValueOnce(expected === 'online'
      ? { subscribed: true } : { [expected]: true });
    await vi.advanceTimersByTimeAsync(15000);
    expect(invoke).toHaveBeenLastCalledWith('Resume', 'ABC123', expect.any(String));
    expect(status).toHaveBeenLastCalledWith(expected);
    if (expected !== 'online') {
      await vi.advanceTimersByTimeAsync(60000);
      expect(invoke).toHaveBeenCalledTimes(3);
    }
  } finally { dispose(); }
});

it('checks only inactive tab conflicts and never repeats a write or takes over', async () => {
  const { invoke, status, dispose } = setup();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ code: 'INACTIVE_GAME_TAB' }, { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  try {
    await vi.waitFor(() => expect(status).toHaveBeenCalledWith('online'));
    const write = () => saveAnswer('ABC123', 'r', 'city', 'A', 'id');
    await expect(write()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockResolvedValueOnce({ replaced: true });
    await expect(write()).rejects.toMatchObject({ code: 'INACTIVE_GAME_TAB' });
    await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('replaced'));
    expect(invoke).toHaveBeenLastCalledWith('Resume', 'ABC123', expect.any(String));
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); dispose(); }
});

it('immediately resumes a disconnected transport when the phone wakes just before the deadline', async () => {
  vi.useFakeTimers();
  const { connection, wake, start, invoke, refresh, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    const state = vi.spyOn(connection, 'state', 'get').mockReturnValue(HubConnectionState.Disconnected);
    start.mockImplementation(async () => { state.mockReturnValue(HubConnectionState.Connected); });
    wake.dispatchEvent(new Event('resume'));
    wake.dispatchEvent(new Event('resume'));
    await vi.advanceTimersByTimeAsync(0);
    expect(start).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('Resume', 'ABC123', expect.any(String));
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenLastCalledWith('online');
  } finally { dispose(); }
});

it('resumes once after session validation and waits for the personalized snapshot', async () => {
  const { wake, status, refresh, invoke, dispose } = setup();
  try {
    await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('online'));
    let finish!: (ok: boolean) => void;
    refresh.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
    wake.dispatchEvent(new Event('resume'));
    wake.dispatchEvent(new Event('resume'));
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(status).toHaveBeenLastCalledWith('synchronizing');
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith('Resume', 'ABC123', expect.any(String));
    finish(true);
    await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('online'));
  } finally { dispose(); }
});


it('keeps one takeover in flight while the browser emits repeated wake events', async () => {
  let finish!: (result: { subscribed: boolean }) => void;
  const { wake, invoke, status, dispose } = setup();
  try {
    invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    wake.dispatchEvent(new Event('resume'));
    wake.dispatchEvent(new Event('resume'));
    await Promise.resolve();
    expect(invoke.mock.calls.filter(([method]) => method === 'TakeOver')).toHaveLength(1);
    finish({ subscribed: true });
    await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith('online'));
    expect(invoke.mock.calls.filter(([method]) => method === 'TakeOver')).toHaveLength(1);
  } finally {
    dispose();
  }
});

it('reports one recovered episode only after a current snapshot survives repeated attempts', async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  const { reconnecting, reconnected, invoke, refresh, status, dispose } = setup();
  const successes = () => info.mock.calls.filter(([event]) => String(event) === 'signalr.recovery_succeeded');
  try {
    await vi.advanceTimersByTimeAsync(0);
    reconnecting.mock.calls[0][0]();
    invoke.mockRejectedValueOnce(new Error('first')).mockRejectedValueOnce(new Error('second'));
    refresh.mockReturnValueOnce(false).mockReturnValue(true);
    await reconnected.mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(invoke.mock.calls.filter(([method]) => method === 'Resume')).toHaveLength(3);
    expect(status).toHaveBeenLastCalledWith('synchronizing');
    expect(successes()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(status).toHaveBeenLastCalledWith('online');
    expect(successes()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(successes()).toHaveLength(1);
  } finally {
    dispose();
  }
});

it.each(['replaced', 'unavailable'] as const)('ends a recovery once when the tab is %s', async reason => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  const { reconnecting, reconnected, invoke, status, dispose } = setup();
  try {
    await vi.advanceTimersByTimeAsync(0);
    reconnecting.mock.calls[0][0]();
    invoke.mockResolvedValueOnce({ subscribed: false, [reason]: true });
    await reconnected.mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(status).toHaveBeenLastCalledWith(reason);
    const outcomes = info.mock.calls.map(([name]) => String(name)).filter(name => name.startsWith('signalr.recovery_'));
    expect(outcomes).toEqual([reason === 'replaced' ? 'signalr.recovery_replaced' : 'signalr.recovery_failed']);
  } finally {
    dispose();
  }
});

it('reports one timeout at the original server grace even when refresh succeeds late', async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  const { reconnecting, reconnected, refresh, status, dispose } = setup(7);
  const outcomes = () => info.mock.calls.map(([name]) => String(name))
    .filter(name => name.startsWith('signalr.recovery_'));
  try {
    await vi.advanceTimersByTimeAsync(0);
    reconnecting.mock.calls[0][0]();
    refresh.mockReturnValue(false);
    await reconnected.mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(3000);
    reconnecting.mock.calls[0][0]();
    await reconnected.mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(3999);
    expect(outcomes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(outcomes()).toEqual(['signalr.recovery_failed']);
    refresh.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(status).toHaveBeenLastCalledWith('online');
    expect(outcomes()).toEqual(['signalr.recovery_failed']);
    reconnecting.mock.calls[0][0]();
    await reconnected.mock.calls[0][0]();
    await vi.advanceTimersByTimeAsync(7000);
    expect(outcomes()).toEqual(['signalr.recovery_failed', 'signalr.recovery_succeeded']);
  } finally {
    dispose();
  }
});

it('matches each of five interruptions to one timed outcome despite duplicate offline notifications', async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  const { reconnecting, reconnected, refresh, invoke, status, dispose } = setup(10);
  try {
    await vi.advanceTimersByTimeAsync(0);
    const delays = [120, 280, 430, 510, 750];
    for (const delay of delays) {
      reconnecting.mock.calls[0][0]();
      await vi.advanceTimersByTimeAsync(50);
      reconnecting.mock.calls[0][0]();
      await vi.advanceTimersByTimeAsync(delay - 50);
      await reconnected.mock.calls[0][0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(status).toHaveBeenLastCalledWith('online');
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(invoke.mock.calls.filter(([method]) => method === 'Resume')).toHaveLength(delays.length);
    expect(refresh).toHaveBeenCalledTimes(delays.length + 1);
    const outcomes = info.mock.calls.filter(([name]) => name.startsWith('signalr.recovery_'));
    expect(outcomes).toEqual(delays.map(durationMs => ['signalr.recovery_succeeded', { durationMs }]));
  } finally {
    dispose();
  }
});

it('closes an interrupted observation once when the watcher is disposed during refresh', async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  const { reconnecting, reconnected, refresh, dispose } = setup(10);
  await vi.advanceTimersByTimeAsync(0);
  reconnecting.mock.calls[0][0]();
  let finish!: (ok: boolean) => void;
  refresh.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
  const resume = reconnected.mock.calls[0][0]();
  await vi.advanceTimersByTimeAsync(350);
  dispose();
  finish(true);
  await resume;
  await vi.advanceTimersByTimeAsync(10_000);
  const outcomes = info.mock.calls.filter(([name]) => name.startsWith('signalr.recovery_'));
  expect(outcomes).toEqual([['signalr.recovery_cancelled', { durationMs: 350 }]]);
});

it('does not reclassify an already expired observation as cancelled', async () => {
  vi.useFakeTimers();
  const info = vi.spyOn(logger, 'info');
  const { reconnecting, dispose } = setup(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(info.mock.calls.some(([name]) => name.startsWith('signalr.recovery_'))).toBe(false);
  reconnecting.mock.calls[0][0]();
  await vi.advanceTimersByTimeAsync(2000);
  dispose();
  const outcomes = info.mock.calls.filter(([name]) => name.startsWith('signalr.recovery_'));
  expect(outcomes).toEqual([['signalr.recovery_failed', { durationMs: 2000 }]]);
});

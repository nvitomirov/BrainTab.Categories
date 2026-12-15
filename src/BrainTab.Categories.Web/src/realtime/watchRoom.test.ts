import { afterEach, expect, it, vi } from 'vitest';
import { watchRoom } from './watchRoom';
import { HubConnectionBuilder, HubConnectionState } from '@microsoft/signalr';

afterEach(() => vi.restoreAllMocks());

function setup() {
  const connection = new HubConnectionBuilder().withUrl('http://localhost/hubs/game').build();
  const start = vi.spyOn(connection, 'start').mockResolvedValue();
  const invoke = vi.spyOn(connection, 'invoke').mockResolvedValue({ subscribed: true });
  const stop = vi.spyOn(connection, 'stop').mockResolvedValue();
  const on = vi.spyOn(connection, 'on');
  const reconnected = vi.spyOn(connection, 'onreconnected');
  vi.spyOn(connection, 'state', 'get').mockReturnValue(HubConnectionState.Connected);
  vi.spyOn(HubConnectionBuilder.prototype, 'build').mockReturnValue(connection);
  const refresh = vi.fn();
  const status = vi.fn();
  const dispose = watchRoom('ABC123', 'r1', refresh, status);
  return { start, stop, invoke, on, reconnected, refresh, status, dispose };
}

it('subscribes before the first refresh, filters events and resubscribes after disconnection', async () => {
  const { stop, invoke, on, reconnected, refresh, dispose } = setup();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(invoke).toHaveBeenCalledWith('Subscribe', 'ABC123');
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

it.each(['GameStarted', 'AnswersSubmitted', 'RoundReviewStarted', 'RoundReviewCompleted', 'ResultsReady', 'PlayerReady', 'RoundStarted'])('refreshes only the subscribed room for %s', async name => {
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

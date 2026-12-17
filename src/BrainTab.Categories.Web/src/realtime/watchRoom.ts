import { gameTab } from '../api/http';
import { logger } from '../observability/logger';
import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';

export type ConnectionStatus = 'connecting' | 'synchronizing' | 'online' | 'offline' | 'replaced';

export function watchRoom(code: string, id: string, refresh: (version?: number) => void | boolean | Promise<boolean>,
  status: (state: ConnectionStatus) => void) {
  const hub = new HubConnectionBuilder()
    .withUrl('/hubs/game', { withCredentials: true })
    .configureLogging(LogLevel.None)
    .withAutomaticReconnect({
      nextRetryDelayInMilliseconds({ previousRetryCount }) {
        // Preserve SignalR's default schedule while counting actual retries.
        const delay = [0, 2000, 10000, 30000][previousRetryCount];
        if (delay === undefined || disposed) return null;
        logger.info('signalr.reconnecting', { attempt: ++attempt });
        return delay;
      },
    })
    .build();
  let disposed = false;
  let replaced = false;
  let registered = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let syncRetry: ReturnType<typeof setTimeout> | undefined;
  function deactivate() {
    if (disposed || replaced) return;
    replaced = true;
    clearInterval(heartbeat);
    clearTimeout(syncRetry);
    clearTimeout(retry);
    status('replaced');
    void hub.stop();
  }
  let attempt = 0;
  let offlineSince: number | undefined;
  let generation = 0;

  function disconnect() {
    if (disposed || replaced) return;
    generation++;
    clearInterval(heartbeat);
    clearTimeout(syncRetry);
    if (offlineSince === undefined) {
      offlineSince = performance.now();
      logger.warn('signalr.disconnected');
    }
    status('offline');
  }

  async function resync() {
    const cycle = generation;
    const start = performance.now();
    let ok = false;
    try {
      ok = (await refresh()) !== false;
    } catch {
      // Transport recovery does not guarantee a valid personalized snapshot.
    }
    if (disposed || replaced || generation !== cycle) return;
    const durationMs = performance.now() - start;
    if (ok) {
      logger.info('signalr.resync_completed', { durationMs });
      status('online');
    } else {
      logger.warn('signalr.resync_failed', { durationMs });
      syncRetry = setTimeout(() => void resync(), 5000);
    }
  }
  let retry: ReturnType<typeof setTimeout> | undefined;

  function retryLater() {
    if (replaced || disposed || retry) return;
    disconnect();
    // SignalR does not automatically retry a failed initial start.
    retry = setTimeout(() => {
      retry = undefined;
      if (disposed) return;
      logger.info('signalr.reconnecting', { attempt: ++attempt });
      void connect();
    }, 5000);
  }

  async function connect() {
    if (disposed || replaced) return;
    clearTimeout(retry);
    retry = undefined;
    clearTimeout(syncRetry);
    const cycle = ++generation;
    const isCurrent = () => !disposed && !replaced && cycle === generation;
    let subscribing = false;
    try {
      if (hub.state === HubConnectionState.Disconnected) await hub.start();
      if (!isCurrent()) return;
      subscribing = true;
      const result = await hub.invoke(registered ? 'Resume' : 'TakeOver', code, gameTab);
      if (!isCurrent()) return;
      if (result?.replaced) return deactivate();
      if (!result?.subscribed) throw new Error('Room subscription failed');
      registered = true;
      clearInterval(heartbeat);
      let heartbeatPending = false;
      heartbeat = setInterval(async () => {
        if (!isCurrent() || heartbeatPending || hub.state !== HubConnectionState.Connected) return;
        heartbeatPending = true;
        try {
          const valid = await hub.invoke<boolean>('Heartbeat');
          if (isCurrent() && valid === false) deactivate();
        } catch {
          if (isCurrent()) retryLater();
        } finally {
          heartbeatPending = false;
        }
      }, (result?.heartbeatSeconds ?? 15) * 1000);
      if (offlineSince === undefined) logger.info('signalr.connected');
      else logger.info('signalr.reconnected', { durationMs: performance.now() - offlineSince, attempt });
      offlineSince = undefined;
      attempt = 0;
      status('synchronizing');
      // Close the gap between the initial HTTP read and group membership.
      await resync();
    } catch {
      if (!isCurrent()) return;
      logger.warn(subscribing ? 'signalr.subscription_failed' : 'signalr.connection_failed');
      retryLater();
    }
  }

  function changed(event: { roomId: string; roomVersion?: number | null }) {
    if (disposed || replaced || event?.roomId !== id) return;
    if (event.roomVersion == null) refresh();
    else if (Number.isInteger(event.roomVersion)) refresh(event.roomVersion);
  }

  const events = ['PlayerJoined', 'GameStarted', 'AnswersSubmitted', 'RoundReviewStarted', 'RoundReviewCompleted', 'ResultsReady', 'PlayerReady', 'RoundStarted', 'PlayerLeft', 'GameFinished', 'PlayerDisconnected', 'PlayerReconnected', 'HostChanged', 'RoomClosed'];
  for (const event of events) hub.on(event, changed);
  hub.on('TabReplaced', deactivate);
  hub.onreconnecting(disconnect);
  hub.onreconnected(connect);
  hub.onclose(retryLater);
  status('connecting');
  void connect();

  return () => {
    disposed = true;
    clearInterval(heartbeat);
    clearTimeout(syncRetry);
    clearTimeout(retry);
    hub.off('TabReplaced', deactivate);
    for (const event of events) hub.off(event, changed);
    if (hub.state === HubConnectionState.Connected) {
      void hub.invoke('Unsubscribe', code).catch(() => {}).finally(() => hub.stop());
    } else {
      void hub.stop();
    }
  };
}

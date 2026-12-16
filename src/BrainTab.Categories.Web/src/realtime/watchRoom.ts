import { gameTab } from '../api/http';
import { logger } from '../observability/logger';
import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';

export type ConnectionStatus = 'connecting' | 'online' | 'offline' | 'replaced';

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
  function deactivate() {
    if (disposed || replaced) return;
    replaced = true;
    clearInterval(heartbeat);
    clearTimeout(retry);
    status('replaced');
    void hub.stop();
  }
  let attempt = 0;
  let offlineSince: number | undefined;
  let generation = 0;

  function disconnect() {
    if (disposed || replaced || offlineSince !== undefined) return;
    generation++;
    offlineSince = performance.now();
    logger.warn('signalr.disconnected');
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
    if (disposed || generation !== cycle) return;
    const durationMs = performance.now() - start;
    if (ok) logger.info('signalr.resync_completed', { durationMs });
    else logger.warn('signalr.resync_failed', { durationMs });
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
    let subscribing = false;
    try {
      if (hub.state === HubConnectionState.Disconnected) await hub.start();
      if (disposed) return;
      subscribing = true;
      const result = await hub.invoke(registered ? 'Resume' : 'TakeOver', code, gameTab);
      if (result?.replaced) return deactivate();
      if (disposed || replaced) return;
      registered = true;
      clearInterval(heartbeat);
      heartbeat = setInterval(() => {
        if (hub.state === HubConnectionState.Connected)
          void hub.invoke('Heartbeat').then(valid => { if (valid === false) deactivate(); }).catch(disconnect);
      }, (result?.heartbeatSeconds ?? 15) * 1000);
      if (disposed) return;
      if (offlineSince === undefined) logger.info('signalr.connected');
      else logger.info('signalr.reconnected', { durationMs: performance.now() - offlineSince, attempt });
      offlineSince = undefined;
      attempt = 0;
      status('online');
      // Close the gap between the initial HTTP read and group membership.
      void resync();
    } catch {
      if (disposed) return;
      logger.warn(subscribing ? 'signalr.subscription_failed' : 'signalr.connection_failed');
      retryLater();
      void resync();
    }
  }

  function changed(event: { roomId: string; roomVersion?: number | null }) {
    if (disposed || event?.roomId !== id) return;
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
    clearTimeout(retry);
    for (const event of events) hub.off(event, changed);
    if (hub.state === HubConnectionState.Connected) {
      void hub.invoke('Unsubscribe', code).catch(() => {}).finally(() => hub.stop());
    } else {
      void hub.stop();
    }
  };
}

import { gameTab, onInactiveTab } from '../api/http';
import { logger } from '../observability/logger';
import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';

export type ConnectionStatus = 'connecting' | 'refreshing' | 'synchronizing' | 'online' | 'offline' | 'replaced' | 'unavailable';

export function watchRoom(code: string, id: string, refresh: (version?: number) => void | boolean | Promise<boolean>,
  status: (state: ConnectionStatus) => void, wake?: EventTarget) {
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
  let deactivated = false;
  let registered = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let syncRetry: ReturnType<typeof setTimeout> | undefined;
  function deactivate(reason: 'replaced' | 'unavailable') {
    if (disposed || deactivated) return;
    deactivated = true;
    clearTimeout(deadline);
    clearInterval(heartbeat);
    clearTimeout(syncRetry);
    clearTimeout(retry);
    if (recoverySince !== undefined) {
      const durationMs = performance.now() - recoverySince;
      recoverySince = undefined;
      logger.info(reason === 'replaced' ? 'signalr.recovery_replaced' : 'signalr.recovery_failed', { durationMs });
    }
    if (reason === 'replaced') logger.info('room.tab_replaced');
    status(reason);
    void hub.stop();
  }
  let attempt = 0;
  let offlineSince: number | undefined;
  let recoverySince: number | undefined;
  let graceMs: number | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let expired = false;

  function expireRecovery() {
    if (disposed || deactivated || recoverySince === undefined) return;
    const durationMs = performance.now() - recoverySince;
    recoverySince = undefined;
    expired = true;
    logger.info('signalr.recovery_failed', { durationMs });
  }
  let generation = 0;
  let resuming = false;
  let syncing = false;
  let latestVersion: number | undefined;
  let pendingVersion: number | undefined;
  let pendingRead = false;

  function resume() {
    if (disposed || deactivated || !registered || resuming) return;
    if (hub.state !== HubConnectionState.Connected && hub.state !== HubConnectionState.Disconnected) return;
    status('synchronizing');
    void connect();
  }

  const removeListener = onInactiveTab(code, resume);
  wake?.addEventListener('resume', resume);
  const replaced = () => deactivate('replaced');

  function disconnect() {
    if (disposed || deactivated) return;
    generation++;
    resuming = false;
    clearInterval(heartbeat);
    clearTimeout(syncRetry);
    if (offlineSince === undefined) {
      offlineSince = performance.now();
      if (registered && recoverySince === undefined && !expired) {
        recoverySince = offlineSince;
        // The server owns membership. This timer only closes the measurement.
        if (graceMs !== undefined) deadline = setTimeout(expireRecovery, graceMs);
      }
      logger.warn('signalr.disconnected');
    }
    status('offline');
  }

  function nextVersion(fallback?: number) {
    if (pendingRead) {
      pendingRead = false;
      return undefined;
    }
    const next = pendingVersion ?? fallback;
    pendingVersion = undefined;
    return next;
  }

  async function resync(version?: number): Promise<void> {
    syncing = true;
    const cycle = generation;
    const start = performance.now();
    let ok = false;
    try {
      ok = (await refresh(version)) !== false;
    } catch {
      // Transport recovery does not guarantee a valid personalized snapshot.
    }
    if (disposed || deactivated || generation !== cycle) return;
    // Drain events received during the read before unlocking commands.
    if (pendingRead || pendingVersion !== undefined) {
      return resync(nextVersion());
    }
    const durationMs = performance.now() - start;
    if (ok) {
      syncing = false;
      logger.info('signalr.resync_completed', { durationMs });
      // Transport can reconnect repeatedly before the first current snapshot.
      clearTimeout(deadline);
      if (registered && recoverySince !== undefined) {
        const elapsed = performance.now() - recoverySince;
        // A suspended tab may process the snapshot before the due timer.
        if (graceMs !== undefined && elapsed >= graceMs) expireRecovery();
        else {
          recoverySince = undefined;
          logger.info('signalr.recovery_succeeded', { durationMs: elapsed });
        }
      }
      expired = false;
      resuming = false;
      status('online');
    } else {
      status('synchronizing');
      logger.warn('signalr.resync_failed', { durationMs });
      syncRetry = setTimeout(() => void resync(nextVersion(version)), 5000);
    }
  }
  let retry: ReturnType<typeof setTimeout> | undefined;

  function retryLater() {
    if (deactivated || disposed || retry) return;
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
    if (disposed || deactivated) return;
    clearTimeout(retry);
    retry = undefined;
    clearTimeout(syncRetry);
    clearInterval(heartbeat);
    resuming = true;
    const cycle = ++generation;
    const isCurrent = () => !disposed && !deactivated && cycle === generation;
    let subscribing = false;
    try {
      if (hub.state === HubConnectionState.Disconnected) await hub.start();
      if (!isCurrent()) return;
      subscribing = true;
      const result = await hub.invoke(registered ? 'Resume' : 'TakeOver', code, gameTab);
      if (!isCurrent()) return;
      if (result?.replaced) return deactivate('replaced');
      if (result?.unavailable) return deactivate('unavailable');
      if (!result?.subscribed) throw new Error('Room subscription failed');
      if (registered) logger.info('room.lease_recovered');
      if (recoverySince === undefined && !expired && Number.isSafeInteger(result.recoveryGraceSeconds) &&
          result.recoveryGraceSeconds > 0 && result.recoveryGraceSeconds <= 2147483) {
        graceMs = result.recoveryGraceSeconds * 1000;
      }
      registered = true;
      let heartbeatPending = false;
      heartbeat = setInterval(async () => {
        if (!isCurrent() || heartbeatPending || hub.state !== HubConnectionState.Connected) return;
        heartbeatPending = true;
        try {
          const valid = await hub.invoke<boolean>('Heartbeat');
          if (isCurrent() && valid === false) {
            resuming = false;
            resume();
          }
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
    if (disposed || deactivated || event?.roomId !== id) return;
    const version = event.roomVersion ?? undefined;
    if (version !== undefined) {
      if (!Number.isInteger(version) || (latestVersion !== undefined && version <= latestVersion)) return;
      latestVersion = version;
    }
    if (syncing || resuming || !registered || offlineSince !== undefined) {
      if (version === undefined) pendingRead = true;
      else pendingVersion = version;
      return;
    }
    status('refreshing');
    void resync(version);
  }

  const events = ['PlayerJoined', 'GameStarted', 'AnswersSubmitted', 'RoundReviewStarted', 'RoundReviewCompleted', 'ResultsReady', 'PlayerReady', 'RoundStarted', 'RoundPreviewChanged', 'PlayerLeft', 'GameFinished', 'PlayerDisconnected', 'PlayerReconnected', 'HostChanged', 'RoomClosed'];
  for (const event of events) hub.on(event, changed);
  hub.on('TabReplaced', replaced);
  hub.onreconnecting(disconnect);
  hub.onreconnected(connect);
  hub.onclose(retryLater);
  status('connecting');
  void connect();

  return () => {
    if (recoverySince !== undefined) {
      // Unmounting before the deadline ends observation without proving
      // that the transport or the room membership failed.
      const durationMs = performance.now() - recoverySince;
      if (graceMs !== undefined && durationMs >= graceMs) expireRecovery();
      else {
        recoverySince = undefined;
        logger.info('signalr.recovery_cancelled', { durationMs });
      }
    }
    disposed = true;
    clearTimeout(deadline);
    removeListener();
    wake?.removeEventListener('resume', resume);
    clearInterval(heartbeat);
    clearTimeout(syncRetry);
    clearTimeout(retry);
    hub.off('TabReplaced', replaced);
    for (const event of events) hub.off(event, changed);
    if (hub.state === HubConnectionState.Connected) {
      void hub.invoke('Unsubscribe', code).catch(() => {}).finally(() => hub.stop());
    } else {
      void hub.stop();
    }
  };
}

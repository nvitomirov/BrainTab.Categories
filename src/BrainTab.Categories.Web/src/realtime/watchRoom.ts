import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export function watchRoom(code: string, id: string, refresh: (version?: number) => void,
  status: (state: ConnectionStatus) => void) {
  const hub = new HubConnectionBuilder()
    .withUrl('/hubs/game', { withCredentials: true })
    .configureLogging(LogLevel.Warning)
    .withAutomaticReconnect()
    .build();
  let disposed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function retryLater() {
    if (disposed || retry) return;
    status('offline');
    // SignalR does not automatically retry a failed initial start.
    retry = setTimeout(() => {
      retry = undefined;
      if (!disposed) void connect();
    }, 5000);
  }

  async function connect() {
    try {
      if (hub.state === HubConnectionState.Disconnected) await hub.start();
      if (disposed) return;
      await hub.invoke('Subscribe', code);
      if (disposed) return;
      status('online');
      // Close the gap between the initial HTTP read and group membership.
      refresh();
    } catch {
      if (disposed) return;
      refresh();
      retryLater();
    }
  }

  function changed(event: { roomId: string; roomVersion?: number | null }) {
    if (disposed || event?.roomId !== id) return;
    if (event.roomVersion == null) refresh();
    else if (Number.isInteger(event.roomVersion)) refresh(event.roomVersion);
  }

  const events = ['PlayerJoined', 'GameStarted', 'AnswersSubmitted', 'RoundReviewStarted', 'RoundReviewCompleted', 'ResultsReady', 'PlayerReady', 'RoundStarted'];
  for (const event of events) hub.on(event, changed);
  hub.onreconnecting(() => { if (!disposed) status('offline'); });
  hub.onreconnected(connect);
  hub.onclose(retryLater);
  status('connecting');
  void connect();

  return () => {
    disposed = true;
    clearTimeout(retry);
    for (const event of events) hub.off(event, changed);
    if (hub.state === HubConnectionState.Connected) {
      void hub.invoke('Unsubscribe', code).catch(() => {}).finally(() => hub.stop());
    } else {
      void hub.stop();
    }
  };
}

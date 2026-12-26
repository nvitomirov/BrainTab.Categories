// SignalR JSON messages use a record separator. Delivery of an outbox event may repeat.
export function startedRounds(frames: string[]): string[] {
  const ids = new Set<string>();
  for (const frame of frames) {
    for (const message of frame.split('\x1e')) {
      if (!message) continue;
      const event = JSON.parse(message);
      if (event.type === 1 && event.target === 'RoundStarted') ids.add(event.arguments[0].roundId);
    }
  }
  return [...ids];
}

type Start = { roomId: string; roundId: string; roomVersion: number };

export function firstStartReceipt(frames: { at: number; payload: string }[], target: Start) {
  for (const frame of frames) {
    for (const message of frame.payload.split('\x1e')) {
      if (!message) continue;
      const event = JSON.parse(message);
      if (event.type !== 1 || event.target !== 'GameStarted') continue;
      const start = event.arguments[0];
      if (start.roomId === target.roomId && start.roundId === target.roundId &&
          start.roomVersion === target.roomVersion) return frame.at;
    }
  }
}

export function observedDelivery(
  target: Start,
  snapshot: { roomId: string; stateVersion: number; round: { roundId: string } | null },
  receiptMs: number | undefined,
  visibleMs: number,
) {
  return receiptMs !== undefined && receiptMs <= visibleMs &&
    snapshot.roomId === target.roomId && snapshot.stateVersion === target.roomVersion &&
    snapshot.round?.roundId === target.roundId;
}

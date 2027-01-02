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

export function firstStartReceipt(frames: { at: number; payload: string }[], target: Start, eventType: 'GameStarted' | 'RoundStarted' = 'GameStarted') {
  for (const frame of frames) {
    for (const message of frame.payload.split('\x1e')) {
      if (!message) continue;
      const event = JSON.parse(message);
      if (event.type !== 1 || event.target !== eventType) continue;
      const start = event.arguments[0];
      if (start.roomId === target.roomId && start.roundId === target.roundId &&
          start.roomVersion === target.roomVersion) return frame.at;
    }
  }
}

// The letter-preview event must have been processed before measuring its
// separate confirmation event. An earlier invalidation can otherwise read the
// later answering snapshot before RoundStarted reaches the socket.
export function observedPreview(
  target: Start & { letter: string },
  snapshot: { roomId: string; stateVersion: number; phase: string; round: { roundId: string; letter: string } | null },
  frames: { at: number; payload: string }[],
  shown: boolean,
  inputsLocked: boolean,
) {
  return firstStartReceipt(frames, target, 'GameStarted') !== undefined &&
    snapshot.roomId === target.roomId && snapshot.stateVersion === target.roomVersion &&
    snapshot.phase === 'preview' && snapshot.round?.roundId === target.roundId &&
    snapshot.round.letter === target.letter && shown && inputsLocked;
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

export function roundEventOrigin(endsAt: string, seconds: number, epoch: number, before: number, after: number) {
  // GameStore or the preview-confirmation command writes StartedAt as outbox OccurredAt. The runner
  // and disposable API container use the same host clock. JSON dates lose
  // fractions of a millisecond, so round the bounds outwards.
  const origin = Date.parse(endsAt) - seconds * 1000 - epoch;
  if (!Number.isFinite(origin) || origin < Math.floor(before) || origin > Math.ceil(after)) {
    throw new Error('Event clock outside command interval');
  }
  return origin;
}

export function receiptSummary(receipts: (number | null)[]) {
  const samples = receipts.filter((ms): ms is number => ms !== null).sort((a, b) => a - b);
  if (samples.some(ms => !Number.isFinite(ms) || ms < 0)) throw new Error('Invalid observation clock');
  const p95Ms = samples.length ? samples[Math.ceil(samples.length * 0.95) - 1] : null;
  return { missing: receipts.length - samples.length, p95Ms, belowTarget: p95Ms === null ? null : p95Ms < 2000 };
}

export type Delivery = { receiptMs: number | null; visibleMs: number | null };

export function deliverySummary(games: Delivery[][]) {
  const observations = games.flat();
  for (const { receiptMs, visibleMs } of observations) {
    if (receiptMs !== null && visibleMs !== null && visibleMs < receiptMs) {
      throw new Error('Invalid observation clock');
    }
  }
  const receipts = receiptSummary(observations.map(item => item.receiptMs));
  const displays = receiptSummary(observations.map(item => item.visibleMs));
  return {
    expected: observations.length, missing: receipts.missing, notDisplayed: displays.missing,
    receiptP95Ms: receipts.p95Ms, visibleP95Ms: displays.p95Ms,
    atOrAboveTarget: observations.filter(item => item.receiptMs !== null && item.receiptMs >= 2000).length,
    belowTarget: receipts.belowTarget,
  };
}

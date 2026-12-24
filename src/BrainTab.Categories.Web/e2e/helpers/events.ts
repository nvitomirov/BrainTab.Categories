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

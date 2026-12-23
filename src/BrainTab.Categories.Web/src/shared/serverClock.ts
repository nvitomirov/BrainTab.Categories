export type ClockSample = { offsetMs: number; measuredAt: number };

// HTTP Date is truncated to whole seconds. Estimate the midpoint of that second
// and the return trip. A rejected sample must not overwrite a known offset.
export function sampleClock(date: string | null, elapsedMs: number): ClockSample | undefined {
  if (!date || elapsedMs >= 3000) return undefined;
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toUTCString() !== date) return undefined;
  const delta = timestamp + 500 + elapsedMs / 2 - Date.now();
  return { offsetMs: Math.abs(delta) > 1000 ? delta : 0, measuredAt: performance.now() };
}

export function serverNow(clockOffsetMs = 0) {
  return Date.now() + clockOffsetMs;
}

export function remainingMs(deadline: number, clockOffsetMs?: number) {
  return Math.max(0, deadline - serverNow(clockOffsetMs));
}

export function secondsUntil(deadline: number, clockOffsetMs?: number) {
  return Math.ceil(remainingMs(deadline, clockOffsetMs) / 1000);
}

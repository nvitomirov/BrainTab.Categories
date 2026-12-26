import { createBatchReporter } from '../../src/observability/reporters/batchReporter.ts';
import { type Delivery, receiptSummary } from './events.ts';

// Synthetic observations use the runner's monotonic clock throughout. Return
// the time from confirmed display to HTTP acceptance, including batch delay.
export async function acknowledgeDelivery(revision: string, observation: Delivery,
  send: (path: string, init: RequestInit) => Promise<{ status: number }>,
  elapsed: () => number): Promise<number | null> {
  const { receiptMs, visibleMs } = observation;
  if (receiptMs === null || visibleMs === null || !Number.isFinite(receiptMs) ||
      !Number.isFinite(visibleMs) || receiptMs < 0 || visibleMs < receiptMs || visibleMs > 86400000) return null;
  const pending: Array<{ run: () => Promise<void>; delay: number }> = [];
  let accepted: number | null = null;
  const report = createBatchReporter(revision, async (path, init) => {
    const response = await send(path, init);
    if (response.status === 202) accepted = elapsed() - visibleMs;
    return response;
  }, (run, delay) => { pending.push({ run, delay }); });
  const source = { environment: 'test', level: 'info', timestamp: new Date().toISOString(), revision } as const;
  report({ ...source, event: 'signalr.delivery_received', durationMs: receiptMs });
  report({ ...source, event: 'signalr.delivery_displayed', durationMs: visibleMs });
  for (const task of pending) {
    await new Promise(resolve => setTimeout(resolve, task.delay));
    await task.run();
  }
  return accepted;
}

export function acknowledgementSummary(times: (number | null)[]) {
  const summary = receiptSummary(times);
  return { acknowledged: times.length - summary.missing, acknowledgementP95Ms: summary.p95Ms };
}

// Bound synthetic room starts outside the observed command-to-display
// interval. Leave room for automatic diagnostics from all three clients.
export function trialPauseMs(previous: number | undefined, now: number) {
  return previous === undefined ? 0 : Math.max(0, 12000 - (now - previous));
}

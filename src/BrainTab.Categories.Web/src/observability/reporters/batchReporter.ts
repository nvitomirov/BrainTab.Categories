import type { Diagnostic, Reporter } from '../events';

type Sample = { name: string; value?: number };
type Send = (url: string, init: RequestInit) => Promise<{ status: number }>;
type Schedule = (run: () => Promise<void>, delay: number) => void;

function project(entry: Diagnostic): Sample | undefined {
  switch (entry.event) {
    case 'round.answer_save_failed':
    case 'signalr.resync_failed':
      return { name: entry.event };
    case 'signalr.reconnected':
    case 'signalr.recovery_succeeded':
    case 'signalr.recovery_failed':
    case 'signalr.recovery_replaced':
    case 'signalr.recovery_cancelled':
    case 'signalr.delivery_received':
    case 'signalr.delivery_displayed':
    case 'signalr.resync_completed':
    case 'performance.lcp':
    case 'performance.inp':
    case 'performance.cls': {
      const value = entry.event.startsWith('performance.') ? entry.value : entry.durationMs;
      if (value !== undefined && Number.isFinite(value) && value >= 0 && value <= 86400000) {
        return { name: entry.event, value };
      }
    }
  }
}

export function createBatchReporter(revision: string, send: Send = fetch,
  schedule: Schedule = (run, delay) => { setTimeout(() => void run(), delay); }): Reporter {
  const queue: Sample[] = [];
  let busy = false;
  let stopped = !/^[a-f0-9]{7,40}$/i.test(revision);

  function start() {
    if (busy || stopped || !queue.length) return;
    busy = true;
    schedule(async () => {
      const size = Math.min(queue.length, 8);
      const body = JSON.stringify({ revision, events: queue.slice(0, size) });
      async function deliver(retry: boolean): Promise<void> {
        let status = 0;
        try {
          const response = await send('/api/diagnostics/v1', {
            method: 'POST', body, credentials: 'omit', redirect: 'error', mode: 'same-origin',
            referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(3000),
          });
          status = response.status;
        } catch {
          // The diagnostics transport must never report its own errors.
        }
        if (!retry && (status === 0 || status === 429 || status >= 500)) {
          schedule(() => deliver(true), 2000);
          return;
        }
        if ([401, 403, 404, 405, 410].includes(status)) stopped = true;
        queue.splice(0, stopped ? queue.length : size);
        busy = false;
        start();
      }
      await deliver(false);
    }, 500);
  }

  return entry => {
    if (stopped || entry.revision !== revision || queue.length >= 32) return;
    const sample = project(entry);
    if (!sample) return;
    queue.push(sample);
    start();
  };
}

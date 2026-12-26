import { expect, it, vi } from 'vitest';
import { createLogger } from './logger';
import { createBatchReporter } from './reporters/batchReporter';
import { sanitize } from './sanitization';

it('preserves fractional CLS without forwarding arbitrary attributes', () => {
  expect(sanitize({ value: 0.125, durationMs: 100.75 })).toEqual({ value: 0.125, durationMs: 101 });
  expect(sanitize({ value: Number.NaN })).toEqual({});
});

it('projects supported web vitals through the logger without sending private fields', async () => {
  const post = vi.fn().mockResolvedValue({ status: 202 });
  const queued: Array<() => Promise<void>> = [];
  const report = createBatchReporter('123abcd', post, run => { queued.push(run); });
  const log = createLogger(entry => report({ ...entry, revision: '123abcd' }));
  log.info('performance.cls', { value: 0.125 });
  log.info('performance.inp', { value: 85 });
  log.info('performance.lcp', { value: 1234 });
  expect(queued).toHaveLength(1);
  await queued[0]();
  expect(JSON.parse(post.mock.calls[0][1].body).events).toEqual([
    { name: 'performance.cls', value: 0.125 },
    { name: 'performance.inp', value: 85 },
    { name: 'performance.lcp', value: 1234 },
  ]);
});

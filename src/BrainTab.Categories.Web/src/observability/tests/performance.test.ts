import { afterEach, expect, it, vi } from 'vitest';
import { logger } from '../logger';
import { startPerformance } from '../performance';

afterEach(() => vi.restoreAllMocks());

it('records only measurements and ignores unsupported or failed observers', async () => {
  const emit = vi.spyOn(logger, 'info').mockImplementation(() => {});
  await startPerformance(async () => { throw new Error('unsupported'); });
  const observe = (callback: (metric: { value: number }) => void) =>
    callback({ value: 12, target: 'private' } as { value: number });
  await startPerformance(async () => ({ onLCP: observe, onINP: observe, onCLS: observe }));
  for (const name of ['performance.lcp', 'performance.inp', 'performance.cls']) {
    expect(emit).toHaveBeenCalledWith(name, { value: 12 });
  }
  expect(JSON.stringify(emit.mock.calls)).not.toContain('private');
});

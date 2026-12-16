import { logger } from './logger';

type Observe = (callback: (metric: { value: number }) => void) => void;
type Vitals = Record<'onLCP' | 'onINP' | 'onCLS', Observe>;

export async function startPerformance(load: () => Promise<Vitals> = () => import('web-vitals')) {
  try {
    const { onLCP, onINP, onCLS } = await load();
    onLCP(({ value }) => logger.info('performance.lcp', { value }));
    onINP(({ value }) => logger.info('performance.inp', { value }));
    onCLS(({ value }) => logger.info('performance.cls', { value }));
    const navigation = performance.getEntriesByType?.('navigation')[0];
    if (navigation?.duration) logger.info('performance.load', { durationMs: navigation.duration });
  } catch {
    // Optional browser capabilities and lazy chunks can be unavailable.
  }
}

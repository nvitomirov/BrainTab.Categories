import { logger } from './logger';

const reported = new WeakSet<object>();

export function reportError(event: 'app.render_failed' | 'app.uncaught_error' | 'app.unhandled_rejection',
  reason: unknown) {
  if (reason && typeof reason === 'object') {
    if (reported.has(reason)) return;
    reported.add(reason);
  }
  logger.error(event);
}

export function installGlobalErrors() {
  const error = (e: ErrorEvent) => reportError('app.uncaught_error', e.error);
  const rejection = (e: PromiseRejectionEvent) => reportError('app.unhandled_rejection', e.reason);
  window.addEventListener('error', error);
  window.addEventListener('unhandledrejection', rejection);
  return () => {
    window.removeEventListener('error', error);
    window.removeEventListener('unhandledrejection', rejection);
  };
}

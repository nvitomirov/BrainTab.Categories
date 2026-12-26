import { createBatchReporter } from './reporters/batchReporter';
import { events, type Diagnostic, type EventName, type Fields, type Reporter } from './events';
import { sanitize } from './sanitization';
import { consoleReporter } from './reporters/consoleReporter';
import { noopReporter } from './reporters/noopReporter';

const build = import.meta.env.VITE_BUILD_REVISION;
const revision = typeof build === 'string' && /^[a-f0-9]{7,40}$/i.test(build) ? build : 'unknown';
const environment = import.meta.env.MODE === 'test' ? 'test' : import.meta.env.DEV ? 'development' : 'production';

export function selectReporter(dev: boolean): Reporter {
  if (import.meta.env.DEV && dev) return consoleReporter;
  if (import.meta.env.PROD && import.meta.env.VITE_CLIENT_DIAGNOSTICS === 'true') return createBatchReporter(revision);
  return noopReporter;
}

export function createLogger(report: Reporter) {
  let reporting = false;
  const emit = (level: Diagnostic['level']) => (event: EventName, fields: Fields = {}) => {
    if (reporting || !events.includes(event)) return;
    reporting = true;
    try {
      const result = report({
        event, level, timestamp: new Date().toISOString(), revision, environment, ...sanitize(fields),
      });
      if (result) void result.catch(() => {});
    } catch {
      // Diagnostics must never affect gameplay or report their own failures.
    } finally {
      reporting = false;
    }
  };
  return { debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error') };
}

export const logger = createLogger(selectReporter(environment === 'development'));

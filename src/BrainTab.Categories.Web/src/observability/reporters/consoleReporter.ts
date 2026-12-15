import type { Reporter } from '../events';

export const consoleReporter: Reporter = entry => console[entry.level](entry);

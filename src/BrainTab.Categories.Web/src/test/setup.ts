// Keep translated assertions independent of the machine running Vitest.
if (typeof window !== 'undefined') {
  Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['sr-Latn'] });
}

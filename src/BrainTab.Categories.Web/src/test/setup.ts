// Keep translated assertions independent of the machine running Vitest.
if (typeof window !== 'undefined') {
  document.documentElement.dataset.defaultLanguage = 'sr-Latn';
}

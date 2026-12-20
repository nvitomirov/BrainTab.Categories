import { afterEach, expect, it, vi } from 'vitest';

const key = 'braintab.categories.language';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.doUnmock('./resources');
  vi.resetModules();
});

async function start(languages: string[], stored?: string) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  if (stored) localStorage.setItem(key, stored);
  return import('./index');
}

function includeEnglish() {
  vi.doMock('./resources', async importOriginal => {
    const { resources } = await importOriginal<typeof import('./resources')>();
    return { resources: { ...resources, en: { common: { logo: 'Categories' } } } };
  });
}

it('uses Serbian for unsupported preferences and devices without persisting a default', async () => {
  const { i18n } = await start(['fr-FR']);
  expect(i18n.resolvedLanguage).toBe('sr-Latn');
  expect(localStorage.getItem(key)).toBeNull();
});

it('ignores an English choice from storage, the device or the selector without a bundled catalog', async () => {
  vi.doMock('./resources', async importOriginal => {
    const { resources } = await importOriginal<typeof import('./resources')>();
    return { resources: { 'sr-Latn': resources['sr-Latn'] } };
  });
  const { i18n, setLanguage } = await start(['en-US'], 'en');
  expect(i18n.language).toBe('sr-Latn');
  await setLanguage('sr-Latn');
  await setLanguage('en');
  expect(i18n.language).toBe('sr-Latn');
  expect(localStorage.getItem(key)).toBe('sr-Latn');
});

it('uses the single device language when the preference list is empty', async () => {
  includeEnglish();
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-CA');
  const { i18n } = await start([]);
  expect(i18n.resolvedLanguage).toBe('en');
});

it.each([
  [['de-DE', 'en-GB'], 'invalid', 'en'],
  [['en-US'], undefined, 'en'],
  [['sr-RS', 'en-US'], undefined, 'sr-Latn'],
  [['en-US'], 'sr-Latn', 'sr-Latn'],
  [['sr-Latn-RS'], 'en', 'en'],
  [['de-DE'], 'toString', 'sr-Latn'],
] as const)('resolves %j with stored preference %s to %s', async (languages, stored, expected) => {
  includeEnglish();
  const { i18n } = await start([...languages], stored);
  expect(i18n.resolvedLanguage).toBe(expected);
  expect(document.documentElement.lang).toBe(expected);
});

it('restores an explicit choice after reload and can return to the device language', async () => {
  includeEnglish();
  const first = await start(['sr-RS']);
  await first.setLanguage('en');
  expect(localStorage.getItem(key)).toBe('en');
  vi.resetModules();
  const next = await import('./index');
  expect(next.i18n.resolvedLanguage).toBe('en');
  expect(document.title).toBe('Categories');
  await next.setLanguage(null);
  expect(localStorage.getItem(key)).toBeNull();
  expect(next.i18n.resolvedLanguage).toBe('sr-Latn');
});

it('keeps the choice in memory when accessing storage throws', async () => {
  includeEnglish();
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
  const { i18n, setLanguage } = await start(['en-US']);
  expect(i18n.resolvedLanguage).toBe('en');
  await setLanguage('sr-Latn');
  expect(i18n.resolvedLanguage).toBe('sr-Latn');
});

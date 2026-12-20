import { afterEach, expect, it, vi } from 'vitest';
import template from '../../index.html?raw';

const key = 'braintab.categories.language';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.doUnmock('./resources');
  vi.resetModules();
});

async function start(suggestion?: string, stored?: string) {
  if (suggestion) document.documentElement.dataset.defaultLanguage = suggestion;
  else delete document.documentElement.dataset.defaultLanguage;
  const device = suggestion === 'sr-Latn' ? 'en-US' : 'sr-RS';
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([device]);
  if (stored) localStorage.setItem(key, stored);
  return import('./index');
}

it('keeps the HTML language marker used by the ASP.NET host', () => {
  expect(template).toContain('<html lang="en" data-default-language="en">');
});

it('recomputes the automatic choice on navigation without persisting a default', async () => {
  const first = await start('sr-Latn');
  expect(first.i18n.resolvedLanguage).toBe('sr-Latn');
  vi.resetModules();
  const next = await start('en');
  expect(next.i18n.resolvedLanguage).toBe('en');
  expect(localStorage.getItem(key)).toBeNull();
});

it('ignores an English choice from storage, the server or the selector without a bundled catalog', async () => {
  vi.doMock('./resources', async importOriginal => {
    const { resources } = await importOriginal<typeof import('./resources')>();
    return { resources: { 'sr-Latn': resources['sr-Latn'] } };
  });
  const { i18n, setLanguage } = await start('en', 'en');
  expect(i18n.language).toBe('sr-Latn');
  await setLanguage('sr-Latn');
  await setLanguage('en');
  expect(i18n.language).toBe('sr-Latn');
  expect(localStorage.getItem(key)).toBe('sr-Latn');
});

it.each([
  [undefined, undefined, 'en'],
  ['unknown', 'toString', 'en'],
  ['en', undefined, 'en'],
  ['sr-Latn', 'invalid', 'sr-Latn'],
  ['en', 'sr-Latn', 'sr-Latn'],
  ['sr-Latn', 'en', 'en'],
] as const)('resolves suggestion %s with stored preference %s to %s', async (suggestion, stored, expected) => {
  const { i18n } = await start(suggestion, stored);
  expect(i18n.resolvedLanguage).toBe(expected);
  expect(document.documentElement.lang).toBe(expected);
});

it('restores an explicit choice after reload and can return to the server suggestion', async () => {
  const first = await start('sr-Latn');
  await first.setLanguage('en');
  expect(localStorage.getItem(key)).toBe('en');
  vi.resetModules();
  const next = await import('./index');
  expect(next.i18n.resolvedLanguage).toBe('en');
  expect(document.title).toBe('BrainTab – Categories');
  await next.setLanguage(null);
  expect(localStorage.getItem(key)).toBeNull();
  expect(next.i18n.resolvedLanguage).toBe('sr-Latn');
});

it('keeps the choice in memory when accessing storage throws', async () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
  const { i18n, setLanguage } = await start('en');
  expect(i18n.resolvedLanguage).toBe('en');
  await setLanguage('sr-Latn');
  expect(i18n.resolvedLanguage).toBe('sr-Latn');
  await setLanguage(null);
  expect(i18n.resolvedLanguage).toBe('en');
});

import { afterEach, expect, it } from 'vitest';
import { setLanguage } from '../i18n';
import { categoryLabels, categoryNameKey } from './categoryLabels';

afterEach(async () => { await setLanguage(null); });

it('uses the existing trimmed NFC case-insensitive category comparison', () => {
  expect(categoryNameKey('  c\u030Caj ')).toBe(categoryNameKey('ČAJ'));
  expect(categoryNameKey('City')).toBe(categoryNameKey(' city '));
  expect(categoryNameKey('Grad')).not.toBe(categoryNameKey('City'));
});

it('preserves original case and order, and qualifies only colliding names in both UI languages', async () => {
  const columns = [
    { id: 'city', name: 'City' }, { id: 'country', name: 'Country' },
    { id: 'custom-1', name: 'city' },
  ];
  const original = structuredClone(columns);
  expect([...categoryLabels(columns)]).toEqual([
    ['city', 'City (podrazumevana)'], ['country', 'Country'], ['custom-1', 'city (ručna)'],
  ]);
  await setLanguage('en');
  expect([...categoryLabels(columns)]).toEqual([
    ['city', 'City (default)'], ['country', 'Country'], ['custom-1', 'city (custom)'],
  ]);
  expect([...categoryLabels(columns.slice(0, 2))]).toEqual([['city', 'City'], ['country', 'Country']]);
  expect(columns).toEqual(original);
});

it('disambiguates normalized Unicode labels while keeping the original text', () => {
  const columns = [{ id: 'tea', name: 'Čaj' }, { id: 'custom-tea', name: 'c\u030Caj' }];
  expect([...categoryLabels(columns).values()]).toEqual(['Čaj (podrazumevana)', 'c\u030Caj (ručna)']);
});

it('gives same-origin and generated-label collisions distinct deterministic names', async () => {
  await setLanguage('en');
  const columns = [
    { id: 'city', name: 'City' }, { id: 'new-city', name: 'CITY' },
    { id: 'custom-1', name: 'city' }, { id: 'custom-2', name: 'City (default 1)' },
    { id: 'custom-3', name: 'City (custom)' },
  ];
  const labels = categoryLabels(columns);
  expect(labels.get('custom-2')).toBe('City (default 1)');
  expect(labels.get('custom-3')).toBe('City (custom)');
  expect(new Set([...labels.values()].map(categoryNameKey)).size).toBe(columns.length);
  expect([...categoryLabels(columns)]).toEqual([...labels]);
});

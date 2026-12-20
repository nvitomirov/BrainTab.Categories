import { expect, it } from 'vitest';
import { ApiError } from '../api/http';
import { i18n } from './index';
import { resources } from './resources';

it('resolves every declared key in the default locale', () => {
  expect(document.documentElement.lang).toBe('sr-Latn');
  for (const [ns, catalog] of Object.entries(resources['sr-Latn'])) {
    for (const [key, value] of Object.entries(catalog)) {
      expect(value.trim()).not.toBe('');
      expect(i18n.getResource('sr-Latn', ns, key)).toBe(value);
    }
  }
});

// eslint-disable-next-line no-constant-condition -- Compile-time check only. Unknown keys must fail compilation.
if (false) {
  // @ts-expect-error Unknown key in a known namespace.
  i18n.t('common:missingTranslation');
}

it('keeps transport failures independent of UI text', () => {
  expect(new ApiError(401).code).toBe('SESSION_EXPIRED');
  expect(new ApiError(0).code).toBe('NETWORK_ERROR');
});

it('distinguishes an expired vote from an unconfirmed vote', () => {
  expect(i18n.t('review:closed')).toBe('Glasanje je zatvoreno.');
  expect(i18n.t('review:unconfirmed')).toBe('Glas nije potvrđen. Proveri svoj izbor.');
});

it('renders Serbian score forms and interpolates names', () => {
  expect([1, 2, 5, 11, 21].map(count => i18n.t('results:points', { count })))
    .toEqual(['1 bod', '2 boda', '5 bodova', '11 bodova', '21 bod']);
  expect(i18n.t('common:avatar', { name: 'Ana' })).toBe('Ana avatar');
});

it('supplies every English message and preserves parameters and markup without fallback', () => {
  const tokens = (text: string) => (text.match(/{{[^}]+}}|<\/?\w+>/g) ?? []).sort();
  for (const [ns, catalog] of Object.entries(resources['sr-Latn'])) {
    const english: Record<string, string> = i18n.getResourceBundle('en', ns);
    expect(english, ns).toBeDefined();
    // English uses one and other. Serbian also needs few.
    const entries = Object.entries(catalog).filter(([key]) => !key.endsWith('_few'));
    expect(Object.keys(english).sort(), ns).toEqual(entries.map(([key]) => key).sort());
    for (const [key, source] of entries) {
      const translation = english[key];
      expect(translation.trim(), `${ns}:${key}`).not.toBe('');
      expect(tokens(translation), `${ns}:${key}`).toEqual(tokens(source));
    }
  }
});

it('uses English singular and plural forms for categories and scores', () => {
  const results = i18n.getFixedT('en', 'results');
  const game = i18n.getFixedT('en', 'game');
  expect([0, 1, 2, 21].map(count => results('points', { count })))
    .toEqual(['0 points', '1 point', '2 points', '21 points']);
  expect([1, 2].map(count => game('categories', { count }))).toEqual(['1 category', '2 categories']);
  expect(results('leaderScore', { winnerNames: 'Đorđe', count: 1 })).toBe('Đorđe leads with 1 point.');
  expect(results('tiedScore', { winnerNames: 'Ana and Iva', count: 10 }))
    .toBe('Ana and Iva share first place with 10 points each.');
});

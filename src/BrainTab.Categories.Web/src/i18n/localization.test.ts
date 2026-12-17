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

import { resources } from './resources';

const preferenceKey = 'braintab.categories.language';
const languages = [
  { id: 'sr-Latn', name: 'Srpski (latinica)' },
  { id: 'en', name: 'English' },
] as const;

export type SupportedLanguage = typeof languages[number]['id'];
export const availableLanguages = languages.filter(({ id }) => Object.hasOwn(resources, id));

export function getStoredLanguage(): SupportedLanguage | null {
  try {
    const stored = localStorage.getItem(preferenceKey);
    return availableLanguages.find(({ id }) => id === stored)?.id ?? null;
  } catch {
    return null;
  }
}

export function storeLanguage(language: SupportedLanguage | null) {
  try {
    if (language) localStorage.setItem(preferenceKey, language);
    else localStorage.removeItem(preferenceKey);
  } catch {
    // The selection still applies for this page when storage is blocked.
  }
}

export function resolveLanguage(preference: SupportedLanguage | null): SupportedLanguage {
  if (preference) return preference;
  if (typeof navigator === 'undefined') return 'sr-Latn';
  const deviceLanguages = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const locale of deviceLanguages) {
    const base = locale.split('-')[0].toLowerCase();
    const match = availableLanguages.find(({ id }) => id.split('-')[0] === base);
    if (match) return match.id;
  }
  return 'sr-Latn';
}

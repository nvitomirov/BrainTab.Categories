import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { resources } from './resources';
import { availableLanguages, getStoredLanguage, resolveLanguage, storeLanguage, type SupportedLanguage } from './language';

export let languagePreference = getStoredLanguage();
export const i18n = i18next.createInstance();
i18n.on('languageChanged', language => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = i18n.resolvedLanguage ?? language;
    document.title = i18n.t('common:logo');
  }
});

void i18n.use(initReactI18next).init({
  resources,
  lng: resolveLanguage(languagePreference),
  fallbackLng: 'sr-Latn',
  defaultNS: 'common',
  ns: Object.keys(resources['sr-Latn']),
  interpolation: { escapeValue: false },
  initAsync: false,
});

export const t = i18n.t.bind(i18n);

export async function setLanguage(language: SupportedLanguage | null) {
  if (language !== null && !availableLanguages.some(({ id }) => id === language)) return;
  languagePreference = language;
  storeLanguage(language);
  await i18n.changeLanguage(resolveLanguage(language));
}

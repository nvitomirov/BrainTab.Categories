import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { resources } from './resources';

export const i18n = i18next.createInstance();
i18n.on('languageChanged', language => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = i18n.resolvedLanguage ?? language;
    document.title = i18n.t('common:logo');
  }
});

void i18n.use(initReactI18next).init({
  resources,
  lng: 'sr-Latn',
  fallbackLng: 'sr-Latn',
  defaultNS: 'common',
  ns: Object.keys(resources['sr-Latn']),
  interpolation: { escapeValue: false },
  initAsync: false,
});

export const t = i18n.t.bind(i18n);

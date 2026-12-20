import { useTranslation } from 'react-i18next';
import { languagePreference, setLanguage } from '../i18n';
import { availableLanguages } from '../i18n/language';

export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation('profile');
  return <label className={compact ? 'min-w-0' : 'flex flex-col gap-1 font-label text-label-lg'}>
    <span className={compact ? 'sr-only' : undefined}>{t('language')}</span>
    <select value={languagePreference ?? ''} onChange={event => {
      const choice = availableLanguages.find(({ id }) => id === event.target.value);
      void setLanguage(choice?.id ?? null);
    }} className={compact
      ? 'min-h-10 max-w-full rounded-full border border-outline-variant bg-surface-container-low px-3 font-label text-label-sm'
      : 'w-full rounded-md border border-outline-variant bg-surface-container-lowest px-4 py-3 text-body-lg'}>
      <option value="">{t('deviceLanguage')}</option>
      {availableLanguages.map(({ id, name }) => <option key={id} value={id} lang={id}>{name}</option>)}
    </select>
  </label>;
}

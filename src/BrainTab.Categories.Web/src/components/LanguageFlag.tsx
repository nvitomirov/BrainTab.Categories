import type { SupportedLanguage } from '../i18n/language';

export function LanguageFlag({ language, current = false }: { language: SupportedLanguage; current?: boolean }) {
  const style = `shrink-0 rounded-full border border-outline-variant ${current ? 'size-7' : 'size-6'}`;
  if (language === 'sr-Latn') {
    return <svg aria-hidden="true" data-flag="RS" viewBox="0 0 24 24" className={style}>
      <rect width="24" height="8" fill="#C6363C" />
      <rect width="24" height="8" y="8" fill="#0C4076" />
      <rect width="24" height="8" y="16" fill="#FFFFFF" />
    </svg>;
  }

  return <svg aria-hidden="true" data-flag="GB" viewBox="0 0 24 24" className={style}>
    <rect width="24" height="24" fill="#012169" />
    <path d="M0 0 24 24 M24 0 0 24" stroke="#fff" strokeWidth="3.2" />
    <path d="M0 0 24 24 M24 0 0 24" stroke="#C8102E" strokeWidth="1.6" />
    <path d="M12 0V24 M0 12H24" stroke="#fff" strokeWidth="5" />
    <path d="M12 0V24 M0 12H24" stroke="#C8102E" strokeWidth="3" />
  </svg>;
}

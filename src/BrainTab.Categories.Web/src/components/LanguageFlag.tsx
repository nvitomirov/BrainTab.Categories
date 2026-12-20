import type { SupportedLanguage } from '../i18n/language';

export function LanguageFlag({ language }: { language: SupportedLanguage }) {
  const style = 'w-6 shrink-0 rounded-[2px] ring-1 ring-black/10';
  if (language === 'sr-Latn') {
    return <svg aria-hidden="true" data-flag="RS" viewBox="0 0 9 6" className={style}>
      <path fill="#c6363c" d="M0 0h9v2H0z" />
      <path fill="#0c4076" d="M0 2h9v2H0z" />
      <path fill="#fff" d="M0 4h9v2H0z" />
    </svg>;
  }

  return <svg aria-hidden="true" data-flag="GB" viewBox="0 0 60 30" className={style}>
    <path fill="#012169" d="M0 0h60v30H0z" />
    <path stroke="#fff" strokeWidth="6" d="m0 0 60 30M0 30 60 0" />
    <path fill="#c8102e" d="M0 0l30 15h-4.5L0 2.25zM60 30 30 15h4.5L60 27.75zM0 30l30-15v-2.25L0 27.75zM60 0 30 15v2.25L60 2.25z" />
    <path stroke="#fff" strokeWidth="10" d="M30 0v30M0 15h60" />
    <path stroke="#c8102e" strokeWidth="6" d="M30 0v30M0 15h60" />
  </svg>;
}

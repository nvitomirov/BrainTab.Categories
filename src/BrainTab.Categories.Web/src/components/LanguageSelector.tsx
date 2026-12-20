import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { languagePreference, setLanguage } from '../i18n';
import { availableLanguages, resolveLanguage } from '../i18n/language';
import { LanguageFlag } from './LanguageFlag';

export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation('profile');
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const options = [{ id: null, name: t('automaticLanguage') }, ...availableLanguages];
  const selected = options.findIndex(option => option.id === languagePreference);

  function choose(index: number) {
    setActive(null);
    void setLanguage(options[index].id);
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'ArrowDown': setActive(active === null ? selected : Math.min(active + 1, options.length - 1)); break;
      case 'ArrowUp': setActive(active === null ? selected : Math.max(active - 1, 0)); break;
      case 'Home': setActive(0); break;
      case 'End': setActive(options.length - 1); break;
      case 'Enter':
      case ' ':
        if (active === null) setActive(selected);
        else choose(active);
        break;
      case 'Escape':
        if (active === null) return;
        setActive(null);
        break;
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.altKey || event.metaKey) return;
        const match = options.findIndex(option => option.name.toLowerCase().startsWith(event.key.toLowerCase()));
        if (match < 0) return;
        setActive(match);
      }
    }
    event.preventDefault();
  }

  return <div className={compact ? 'relative min-w-0 font-label text-label-sm' : 'relative flex flex-col gap-1 font-label text-label-lg'}>
    <label htmlFor={id} className={compact ? 'sr-only' : undefined}>{t('language')}</label>
    <button id={id} type="button" role="combobox" aria-expanded={active !== null}
      aria-controls={`${id}-list`} aria-activedescendant={active === null ? undefined : `${id}-${active}`}
      onBlur={() => setActive(null)} onKeyDown={handleKey}
      onClick={event => {
        event.currentTarget.focus();
        setActive(active === null ? selected : null);
      }}
      className={`flex items-center gap-2 border border-outline-variant ${compact
        ? 'min-h-10 max-w-full rounded-full bg-surface-container-low px-3'
        : 'w-full rounded-md bg-surface-container-lowest px-4 py-3 text-body-lg'}`}>
      <LanguageFlag language={resolveLanguage(languagePreference)} />
      <span className="truncate">{options[selected].name}</span>
      <span aria-hidden="true" className="ml-auto size-2 -translate-y-0.5 rotate-45 border-b-2 border-r-2" />
    </button>
    <ul id={`${id}-list`} role="listbox" aria-label={t('language')} hidden={active === null}
      className={`absolute top-full z-10 mt-1 rounded-md border border-outline-variant bg-surface-container-lowest p-1 shadow-lg ${compact ? 'right-0 w-max max-w-[calc(100%+1.5rem)]' : 'inset-x-0'}`}>
      {options.map((option, index) => <li key={option.id ?? 'auto'} id={`${id}-${index}`}
        role="option" lang={option.id ?? undefined} aria-selected={index === selected}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}
        className={`flex min-h-11 cursor-pointer items-center gap-2 rounded px-3 hover:bg-surface-container ${index === active ? 'bg-surface-container ring-1 ring-primary' : ''}`}>
        {option.id ? <LanguageFlag language={option.id} /> :
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-6">
            <circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" />
          </svg>}
        {option.name}
        {index === selected && <span className="ml-auto" aria-hidden="true">✓</span>}
      </li>)}
    </ul>
  </div>;
}

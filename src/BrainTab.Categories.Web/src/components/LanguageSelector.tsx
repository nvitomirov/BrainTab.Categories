import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { setLanguage } from '../i18n';
import { availableLanguages as options } from '../i18n/language';
import { MaterialIcon } from '../screens/BrandAndAvatars';
import { LanguageFlag } from './LanguageFlag';

export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { t, i18n } = useTranslation('profile');
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const selected = options.findIndex(option => option.id === i18n.resolvedLanguage);
  const current = options[selected];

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

  return <div className={compact ? 'shrink-0 md:relative' : 'relative flex flex-col gap-1 font-label text-label-lg'}>
    <label htmlFor={id} className={compact ? 'sr-only' : undefined}>{t('language')}</label>
    <button id={id} type="button" role="combobox" aria-expanded={active !== null}
      aria-describedby={`${id}-value`} aria-controls={`${id}-list`}
      aria-activedescendant={active === null ? undefined : `${id}-${active}`}
      onBlur={() => setActive(null)} onKeyDown={handleKey}
      onClick={event => {
        event.currentTarget.focus();
        setActive(active === null ? selected : null);
      }}
      className={`flex items-center rounded-full border border-outline-variant bg-pastel-sky text-on-pastel-sky transition-opacity hover:opacity-90 ${compact
        ? 'gap-1 py-1 pl-1.5 pr-2' : 'w-full gap-2 py-2 pl-2 pr-4'}`}>
      <LanguageFlag language={current.id} current />
      <span id={`${id}-value`} lang={current.id} className={compact ? 'sr-only' : 'truncate'}>{current.name}</span>
      <svg aria-hidden="true" className="ml-auto size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
    <ul id={`${id}-list`} role="listbox" aria-label={t('language')} hidden={active === null}
      className={`lined-paper absolute top-full z-50 mt-2 space-y-1 rounded-xl border-2 border-outline-variant p-1.5 font-label text-label-lg ${compact ? 'right-0 w-52' : 'inset-x-0'}`}>
      {options.map((option, index) => <li key={option.id} id={`${id}-${index}`}
        role="option" lang={option.id} aria-selected={index === selected}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}
        className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors ${index === selected
          ? 'border-outline-variant bg-pastel-mint text-on-pastel-mint'
          : 'border-transparent hover:bg-surface-container-low'} ${index === active ? 'ring-1 ring-primary' : ''}`}>
        <LanguageFlag language={option.id} />
        {option.name}
        {index === selected && <MaterialIcon name="check" className="ml-auto text-body-md" />}
      </li>)}
    </ul>
  </div>;
}

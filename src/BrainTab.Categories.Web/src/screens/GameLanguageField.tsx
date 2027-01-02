import type { LanguageOption } from '../api/rooms';
import { LanguageFlag } from '../components/LanguageFlag';
import { t } from '../i18n';
import { MaterialIcon } from './BrandAndAvatars';

function LanguageName({ locale }: { locale: string }) {
  const familiar = locale === 'sr-Latn' || locale === 'en';
  let name = locale;
  if (locale === 'sr-Latn') name = 'Srpski';
  else if (locale === 'en') name = 'English';
  else {
    try {
      name = new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;
    } catch {
      // An older browser can still show the locale code.
    }
  }
  return <>
    {familiar && <LanguageFlag language={locale} />}
    <span className="min-w-0 break-words" lang={locale}>{name}</span>
  </>;
}

function Alphabet({ letters }: { letters: string[] }) {
  const range = letters.length === 1 ? letters[0] : `${letters[0]}–${letters.at(-1)}`;
  return <span aria-live="polite" className="inline-flex rounded-full bg-pastel-sky text-on-pastel-sky px-2.5 py-1 font-label text-label-sm tabular-nums">
    {t('lobby:alphabet', { range, count: letters.length })}
  </span>;
}

export function GameLanguageField({ languages, value, onSelect, excluded = [], onToggleLetter }: {
  languages: LanguageOption[]; value: LanguageOption; onSelect: (locale: string) => void;
  excluded?: string[]; onToggleLetter?: (letter: string) => void;
}) {
  return <fieldset className="min-w-0" aria-describedby="game-language-help">
    <legend className="w-full">
      <span className="flex items-center justify-between gap-gutter-sm flex-wrap">
        <span className="font-title text-title-md text-on-surface">{t('lobby:gameLanguage')}</span>
        <Alphabet letters={value.alphabet.filter(letter => !excluded.includes(letter))} />
      </span>
    </legend>
    <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-gutter-sm mt-gutter-sm">
      {languages.map(({ locale: language }) => (
        <label key={language} className="relative cursor-pointer">
          <input type="radio" name="gameLanguage" value={language} className="peer sr-only"
            checked={language === value.locale} onChange={() => onSelect(language)}
            onClick={() => { if (language === value.locale) onSelect(language); }} />
          <span className="flex min-h-11 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest pl-2.5 pr-7 py-1 font-label text-label-lg text-on-surface transition-colors duration-100 ease-state-change hover:border-primary peer-checked:border-tertiary peer-checked:bg-pastel-mint peer-checked:text-on-pastel-mint peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2">
            <LanguageName locale={language} />
          </span>
          <MaterialIcon name="check" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-title-md text-on-pastel-mint opacity-0 peer-checked:opacity-100" />
        </label>
      ))}
    </div>
    <p id="game-language-help" className="mt-gutter-sm font-body text-body-md text-on-surface-variant">
      {t('lobby:gameLanguageHelp')}
    </p>
    {onToggleLetter && <div className="mt-3">
      <p className="font-label text-label-lg">{t('lobby:allowedLetters')}</p>
      <div className="flex flex-wrap gap-2 mt-2">
        {value.alphabet.map(letter => {
          const active = !excluded.includes(letter);
          return <button type="button" key={letter} aria-pressed={active}
            disabled={active && excluded.length === value.alphabet.length - 1}
            onClick={() => onToggleLetter(letter)}
            className={`rounded-full border px-3 py-2 min-w-10 ${active ? 'border-tertiary bg-pastel-mint' : 'border-outline-variant line-through'}`}>
            {letter}
          </button>;
        })}
      </div>
    </div>}
  </fieldset>;
}

export function GameLanguageSummary({ language, alphabet }: { language: string; alphabet?: string[] | null }) {
  return <div className="flex flex-col gap-2">
    <div className="flex items-center flex-wrap gap-2 font-label text-label-lg">
      <span>{t('lobby:gameLanguage')}</span>
      <LanguageName locale={language} />
      {alphabet && <Alphabet letters={alphabet} />}
    </div>
    {alphabet && <details className="font-body text-body-md text-on-surface-variant">
      <summary className="cursor-pointer">{t('lobby:allowedLetters')}</summary>
      <p lang={language} className="break-words">{alphabet.join(' · ')}</p>
    </details>}
  </div>;
}

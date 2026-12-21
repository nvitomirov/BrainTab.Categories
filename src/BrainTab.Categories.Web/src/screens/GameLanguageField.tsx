import type { GameLanguage } from '../api/rooms';
import { LanguageFlag } from '../components/LanguageFlag';
import { t } from '../i18n';
import { MaterialIcon } from './BrandAndAvatars';

const names = { 'sr-Latn': 'Srpski', en: 'English' } satisfies Record<GameLanguage, string>;

function Alphabet({ language }: { language: GameLanguage }) {
  return <span aria-live="polite" className="inline-flex rounded-full bg-pastel-sky text-on-pastel-sky px-2.5 py-1 font-label text-label-sm tabular-nums">
    {language === 'en' ? t('lobby:englishAlphabet') : t('lobby:serbianAlphabet')}
  </span>;
}

export function GameLanguageField({ value, onSelect }: { value: GameLanguage; onSelect: (language: GameLanguage) => void }) {
  return <fieldset className="min-w-0" aria-describedby="game-language-help">
    <legend className="w-full">
      <span className="flex items-center justify-between gap-gutter-sm flex-wrap">
        <span className="font-title text-title-md text-on-surface">{t('lobby:gameLanguage')}</span>
        <Alphabet language={value} />
      </span>
    </legend>
    <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-gutter-sm mt-gutter-sm">
      {(['sr-Latn', 'en'] as const).map(language => (
        <label key={language} className="relative cursor-pointer">
          <input type="radio" name="gameLanguage" value={language} className="peer sr-only"
            checked={language === value} onChange={() => onSelect(language)}
            onClick={() => { if (language === value) onSelect(language); }} />
          <span className="flex min-h-11 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest pl-2.5 pr-2 font-label text-label-lg text-on-surface transition-colors duration-100 ease-state-change hover:border-primary peer-checked:border-tertiary peer-checked:bg-pastel-mint peer-checked:text-on-pastel-mint peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2">
            <LanguageFlag language={language} />
            <span lang={language}>{names[language]}</span>
          </span>
          <MaterialIcon name="check" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-title-md text-on-pastel-mint opacity-0 peer-checked:opacity-100" />
        </label>
      ))}
    </div>
    <p id="game-language-help" className="mt-gutter-sm font-body text-body-md text-on-surface-variant">
      {t('lobby:gameLanguageHelp')}
    </p>
  </fieldset>;
}

export function GameLanguageSummary({ language }: { language: GameLanguage }) {
  return <div className="flex flex-col gap-2">
    <div className="flex items-center flex-wrap gap-2 font-label text-label-lg">
      <span>{t('lobby:gameLanguage')}</span>
      <LanguageFlag language={language} />
      <span lang={language}>{names[language]}</span>
      <Alphabet language={language} />
    </div>
    <p className="font-body text-body-md text-on-surface-variant">
      {language === 'en' ? t('lobby:englishLetters') : t('lobby:serbianLetters')}
    </p>
  </div>;
}

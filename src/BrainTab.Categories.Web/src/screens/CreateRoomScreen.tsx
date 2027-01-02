import { GameLayout } from '../components/GameLayout';
import { t } from '../i18n';
import { useTranslation } from 'react-i18next';
import React, { useState } from 'react';
import { HomeButton } from './HomeButton';
import { MaterialIcon } from './BrandAndAvatars';
import type { GameLanguage, LanguageOption, RoomColumn } from '../api/rooms';
import { GameLanguageField } from './GameLanguageField';
import { categoryLabels, categoryNameKey } from '../shared/categoryLabels';

interface CreateRoomScreenProps {
  languages: LanguageOption[];
  onBack: () => void;
  onCreateRoom: (maxSeats: number, roundDurationSec: number, columns: RoomColumn[], gameLanguage: GameLanguage, exclusions: string[]) => void;
  serverError: string | null;
  onResumeRoom?: () => void;
}

function formatDuration(sec: number): string {
  if (sec < 120) return t('lobby:seconds', { sec });
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? t('lobby:minutes', { mins }) : t('lobby:mixedDuration', { mins, rem });
}

export const CreateRoomScreen: React.FC<CreateRoomScreenProps> = ({
  languages,
  onBack,
  onCreateRoom,
  serverError,
  onResumeRoom,
}) => {
  const [seats, setSeats] = useState(4);
  const [durationSec, setDurationSec] = useState(90);
  const { i18n } = useTranslation();
  const [chosenLanguage, setChosenLanguage] = useState<GameLanguage | null>(null);
  const language = languages.find(item => item.locale === (chosenLanguage ?? i18n.resolvedLanguage)) ?? languages[0];
  const [excludedByLocale, setExcludedByLocale] = useState<Record<string, string[]>>({});
  const excluded = language.alphabet.filter(letter => excludedByLocale[language.locale]?.includes(letter));
  const toggleLetter = (letter: string) => {
    const current = excluded;
    if (!current.includes(letter) && current.length === language.alphabet.length - 1) return;
    setExcludedByLocale(prev => ({ ...prev, [language.locale]: current.includes(letter)
      ? current.filter(item => item !== letter) : [...current, letter] }));
  };
  const [custom, setCustom] = useState<RoomColumn[]>([]);
  const [selected, setSelected] = useState(() => language.columns.map(c => c.id));
  const allCategories = [...language.columns, ...custom];
  const labels = categoryLabels(allCategories);
  const [customInput, setCustomInput] = useState('');
  const [validationError, setValidationError] = useState(false);

  const toggleCategory = (cat: string) => {
    setValidationError(false);
    setSelected((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const handleAddCustom = () => {
    const val = customInput.trim();
    if (!val) return;
    const key = categoryNameKey(val);
    const matches = allCategories.filter(c => categoryNameKey(c.name) === key);
    const existing = matches.find(c => !selected.includes(c.id)) ?? matches[0];
    const id = existing?.id ?? 'custom-' + crypto.randomUUID();
    if (!existing) setCustom(prev => [...prev, { id, name: val }]);
    if (!selected.includes(id)) setSelected(prev => [...prev, id]);
    setCustomInput('');
    setValidationError(false);
  };

  const handleSubmit = () => {
    if (selected.length === 0) {
      setValidationError(true);
      return;
    }
    setValidationError(false);
    const columns = allCategories.filter(category => selected.includes(category.id));
    onCreateRoom(seats, durationSec, columns, language.locale, excluded);
  };

  const errorMessage = validationError ? t('lobby:chooseCategory') : serverError;

  return (
    <GameLayout onHome={onBack}>
      <div className="flex items-center gap-4">
        <HomeButton onBack={onBack} />
        <div className="flex flex-col">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
            {t('lobby:createTitle')}
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            {t('lobby:settings')}
          </p>
        </div>
      </div>

      <main className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 flex-1 items-start">
        <article className="min-w-0 py-4 sm:px-4 flex flex-col gap-6">
          <GameLanguageField languages={languages} value={language} onSelect={setChosenLanguage} excluded={excluded} onToggleLetter={toggleLetter} />
          <div className="border-t border-outline-variant" />

          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex flex-col">
              <span className="font-title text-title-md text-on-surface">{t('lobby:seats')}</span>
              <span className="font-body text-body-md text-on-surface-variant">
                {t('lobby:seatLimits')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={t('lobby:decrease')}
                onClick={() => setSeats((s) => Math.max(2, s - 1))}
                className="w-10 h-10 rounded-full bg-pastel-coral border border-outline-variant text-on-pastel-coral flex items-center justify-center hover:opacity-90 cursor-pointer"
              >
                <MaterialIcon name="remove" className="text-title-lg" />
              </button>
              <span className="font-mono text-mono-lg text-primary tabular-nums w-8 text-center">
                {seats}
              </span>
              <button
                type="button"
                aria-label={t('lobby:increase')}
                onClick={() => setSeats((s) => Math.min(8, s + 1))}
                className="w-10 h-10 rounded-full bg-pastel-mint border border-outline-variant text-on-pastel-mint flex items-center justify-center hover:opacity-90 cursor-pointer"
              >
                <MaterialIcon name="add" className="text-title-lg" />
              </button>
            </div>
          </div>

          <div className="border-t border-outline-variant" />

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex flex-col">
                <span className="font-title text-title-md text-on-surface">
                  {t('lobby:durationTitle')}
                </span>
                <span className="font-body text-body-md text-on-surface-variant">
                  {t('lobby:durationLimits')}
                </span>
              </div>
              <span className="font-mono text-mono-md tabular-nums bg-secondary-container text-on-secondary-container px-2.5 py-1 rounded-full shrink-0">
                {formatDuration(durationSec)}
              </span>
            </div>
            <input
              type="range"
              min={30}
              max={300}
              step={15}
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              aria-label={t('lobby:durationLabel')}
              className="w-full accent-primary cursor-pointer"
            />
            <div className="flex items-center justify-between font-label text-label-sm text-on-surface-variant tabular-nums">
              <span>{t('lobby:thirtySeconds')}</span>
              <span>{t('lobby:ninetySeconds')}</span>
              <span>{t('lobby:threeMinutes')}</span>
              <span>{t('lobby:fiveMinutes')}</span>
            </div>
          </div>
        </article>

        <article className="min-w-0 py-4 sm:px-4 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex flex-col">
              <h2 className="font-title text-title-md text-on-surface">{t('lobby:categories')}</h2>
              <p className="font-body text-body-md text-on-surface-variant">
                {t('lobby:toggle')}
              </p>
            </div>
            <span className="font-mono text-mono-md text-primary tabular-nums whitespace-nowrap">
              {t('lobby:selected', { length: selected.length })}
            </span>
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label={t('lobby:categories')}>
            {allCategories.map(({ id, name }) => {
              const active = selected.includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleCategory(id)}
                  className={
                    active
                      ? 'inline-flex items-center gap-1 rounded-full bg-pastel-lavender text-on-pastel-lavender border border-outline-variant px-4 py-2 font-label text-label-lg transition-opacity duration-100 ease-out hover:opacity-90 cursor-pointer max-w-full'
                      : 'inline-flex items-center gap-1 rounded-full bg-surface-container-lowest border border-outline-variant text-on-surface px-4 py-2 font-label text-label-lg transition-colors duration-100 ease-out hover:bg-surface-container-low cursor-pointer max-w-full'
                  }
                >
                  {active && <MaterialIcon name="check" className="text-title-md" />}
                  <span className="min-w-0 break-words">{labels.get(id) ?? name}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-2 pt-1 border-t border-outline-variant">
            <label className="min-w-36 flex-1 flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                {t('lobby:custom')}
              </span>
              <input
                type="text"
                maxLength={28}
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustom();
                  }
                }}
                placeholder={t('lobby:categoryExample')}
                className="min-w-0 w-full rounded-md bg-surface-container-lowest border border-outline-variant px-4 py-2.5 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={handleAddCustom}
              className="h-11 px-4 rounded-full bg-pastel-peach border border-outline-variant font-label text-label-lg text-on-pastel-peach hover:opacity-90 shrink-0 cursor-pointer"
            >
              {t('lobby:add')}
            </button>
          </div>

          {errorMessage && (
            <p role="alert" className="font-label text-label-sm text-error">
              {errorMessage}
            </p>
          )}
          {!validationError && onResumeRoom && <button type="button" className="underline text-left"
            onClick={onResumeRoom}>{t('lobby:resumePreviousRoom')}</button>}
        </article>
      </main>

      <footer className="pt-2">
        <button
          type="button"
          onClick={handleSubmit}
          className="game-action w-full bg-pastel-sky text-on-pastel-sky"
        >
          <span>{t('common:create')}</span>
          <MaterialIcon name="arrow_forward" className="text-title-lg" />
        </button>
      </footer>
    </GameLayout>
  );
};

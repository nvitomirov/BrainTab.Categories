import { t } from '../i18n';
import React, { useState } from 'react';
import { HomeButton } from './HomeButton';
import { MaterialIcon } from './BrandAndAvatars';
import { defaultCategories as DEFAULT_CATS } from '../api/rooms';

interface CreateRoomScreenProps {
  onBack: () => void;
  onCreateRoom: (maxSeats: number, roundDurationSec: number, categories: string[]) => void;
  serverError: string | null;
}

function formatDuration(sec: number): string {
  if (sec < 120) return t('lobby:seconds', { sec });
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? t('lobby:minutes', { mins }) : t('lobby:mixedDuration', { mins, rem });
}

export const CreateRoomScreen: React.FC<CreateRoomScreenProps> = ({
  onBack,
  onCreateRoom,
  serverError,
}) => {
  const [seats, setSeats] = useState(4);
  const [durationSec, setDurationSec] = useState(90);
  const [allCategories, setAllCategories] = useState<string[]>(DEFAULT_CATS);
  const [selected, setSelected] = useState<string[]>(DEFAULT_CATS);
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
    if (!allCategories.some((c) => c.toLowerCase() === val.toLowerCase())) {
      setAllCategories((prev) => [...prev, val]);
    }
    if (!selected.some((c) => c.toLowerCase() === val.toLowerCase())) {
      setSelected((prev) => [...prev, val]);
    }
    setCustomInput('');
    setValidationError(false);
  };

  const handleSubmit = () => {
    if (selected.length === 0) {
      setValidationError(true);
      return;
    }
    setValidationError(false);
    onCreateRoom(seats, durationSec, selected);
  };

  const errorMessage = validationError ? t('lobby:chooseCategory') : serverError;

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-6">
      <header className="flex items-center gap-4">
        <HomeButton onBack={onBack} />
        <div className="flex flex-col">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
            {t('lobby:createTitle')}
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            {t('lobby:settings')}
          </p>
        </div>
      </header>

      <main className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 flex-1 items-start">
        <article className="bg-transparent p-4 flex flex-col gap-6">
          <div className="flex items-center justify-between gap-4">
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
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-title text-title-md text-on-surface">
                  {t('lobby:duration')}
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

        <article className="bg-transparent p-4 flex flex-col gap-4">
          <header className="flex items-center justify-between gap-2">
            <div className="flex flex-col">
              <h2 className="font-title text-title-md text-on-surface">{t('lobby:categories')}</h2>
              <p className="font-body text-body-md text-on-surface-variant">
                {t('lobby:toggle')}
              </p>
            </div>
            <span className="font-mono text-mono-md text-primary tabular-nums whitespace-nowrap">
              {t('lobby:selected', { length: selected.length })}
            </span>
          </header>

          <div className="flex flex-wrap gap-2">
            {allCategories.map((cat) => {
              const active = selected.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleCategory(cat)}
                  className={
                    active
                      ? 'inline-flex items-center gap-1 rounded-full bg-pastel-lavender text-on-pastel-lavender border border-outline-variant px-4 py-2 font-label text-label-lg transition-opacity duration-100 ease-out hover:opacity-90 cursor-pointer whitespace-nowrap'
                      : 'inline-flex items-center gap-1 rounded-full bg-surface-container-lowest border border-outline-variant text-on-surface px-4 py-2 font-label text-label-lg transition-colors duration-100 ease-out hover:bg-surface-container-low cursor-pointer whitespace-nowrap'
                  }
                >
                  {active && <MaterialIcon name="check" className="text-title-md" />}
                  <span>{cat}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-end gap-2 pt-1 border-t border-outline-variant">
            <label className="flex-1 flex flex-col gap-1">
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
                className="w-full rounded-md bg-surface-container-lowest border border-outline-variant px-4 py-2.5 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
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
        </article>
      </main>

      <footer className="pt-2">
        <button
          type="button"
          onClick={handleSubmit}
          className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-pastel-sky text-on-pastel-sky border border-outline-variant px-6 py-3.5 font-label text-label-lg transition-opacity duration-100 ease-out hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 cursor-pointer"
        >
          <span>{t('common:create')}</span>
          <MaterialIcon name="arrow_forward" className="text-title-lg" />
        </button>
      </footer>
    </div>
  );
};

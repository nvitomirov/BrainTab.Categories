import { GameLayout } from '../components/GameLayout';
import { t } from '../i18n';
import React, { useState } from 'react';
import { HomeButton } from './HomeButton';
import { normalizeRoomCode } from '../shared/roomCode';
import { MaterialIcon } from './BrandAndAvatars';

interface JoinRoomScreenProps {
  initialCode?: string;
  onBack: () => void;
  onGoCreate: () => void;
  onJoinRoom: (code: string) => void;
  serverError: string | null;
  onClearError: () => void;
  onResumeRoom?: () => void;
}

export const JoinRoomScreen: React.FC<JoinRoomScreenProps> = ({
  initialCode = '',
  onBack,
  onGoCreate,
  onJoinRoom,
  serverError,
  onClearError,
  onResumeRoom,
}) => {
  const [code, setCode] = useState(initialCode);
  const [localError, setLocalError] = useState(false);

  const errorMessage = localError ? t('lobby:missingCode') : serverError;

  const submitCode = (targetCode: string) => {
    const cleaned = targetCode.trim();
    if (!cleaned) {
      setLocalError(true);
      return;
    }
    setLocalError(false);
    onJoinRoom(normalizeRoomCode(cleaned) ?? cleaned);
  };

  return (
    <GameLayout onHome={onBack}>
      <div className="flex items-center gap-4">
        <HomeButton onBack={onBack} />
        <div className="flex flex-col">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
            {t('lobby:joinTitle')}
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            {t('lobby:joinHint')}
          </p>
        </div>
      </div>

      <main className="w-full max-w-lg mx-auto flex flex-col gap-6 flex-1 justify-center">
        <article className="py-4 sm:px-4 flex flex-col gap-4">
          <label className="w-full flex flex-col gap-1">
            <span className="font-label text-label-lg text-on-surface">{t('lobby:code')}</span>
            <div className="relative flex items-center">
              <MaterialIcon
                name="tag"
                className="absolute left-4 text-on-surface-variant text-title-lg"
              />
              <input
                type="text"
                maxLength={64}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  if (localError) setLocalError(false);
                  if (serverError) onClearError();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submitCode(code);
                  }
                }}
                placeholder={t('lobby:codeExample')}
                aria-describedby={errorMessage ? "join-error" : undefined}
                aria-invalid={errorMessage ? 'true' : undefined}
                className="min-w-0 w-full rounded-md bg-surface-container-lowest border border-outline-variant aria-invalid:border-error pl-11 pr-4 py-3.5 font-mono text-mono-lg uppercase text-on-surface placeholder:normal-case placeholder:font-body placeholder:text-body-lg placeholder:font-normal placeholder:text-on-surface-variant/45 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </div>
            <span className="font-body text-body-md text-on-surface-variant">
              {t('lobby:codeHint')}
            </span>
          </label>

          {errorMessage && (
            <div
              id="join-error" role="alert"
              className="rounded-md bg-error-container text-on-error-container p-4 flex items-start gap-2"
            >
              <MaterialIcon name="error" className="text-title-lg shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-lg">{t('lobby:joinFailed')}</span>
                <p className="font-body text-body-md">{errorMessage}</p>
                {!localError && onResumeRoom && <button type="button" className="underline text-left"
                  onClick={onResumeRoom}>{t('lobby:resumePreviousRoom')}</button>}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => submitCode(code)}
            className="game-action w-full bg-pastel-sky text-on-pastel-sky"
          >
            <span>{t('lobby:enter')}</span>
            <MaterialIcon name="arrow_forward" className="text-title-lg" />
          </button>
        </article>

      </main>

      <footer className="pt-2 border-t border-outline-variant flex flex-wrap items-center justify-between gap-2">
        <span className="font-body text-body-md text-on-surface-variant">{t('lobby:noCode')}</span>
        <button
          type="button"
          onClick={onGoCreate}
          className="font-label text-label-lg text-primary underline underline-offset-4 cursor-pointer"
        >
          {t('lobby:newRoom')}
        </button>
      </footer>
    </GameLayout>
  );
};

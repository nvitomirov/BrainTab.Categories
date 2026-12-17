import { t } from '../i18n';
import React from 'react';
import { useCountdown } from '../hooks/useCountdown';
type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';
import type { RoomStateView } from '../shared/gameTypes';
import { MaterialIcon } from './BrandAndAvatars';

interface RoundScreenProps {
  room: Pick<RoomStateView, 'phase' | 'letter' | 'roundNumber' | 'phaseEndsAt' | 'categories' | 'myAnswers'> & {
    players: { id: string; submittedRound: boolean }[];
  };
  playerId: string;
  labels?: Record<string, string>;
  sending?: boolean;
  retry?: boolean;
  error?: string;
  notice?: string;
  conflicts?: Map<string, string>;
  onResolve?: (category: string, mine: boolean) => void;
  connectionStatus: ConnectionStatus;
  autosaveState: 'idle' | 'saving' | 'saved' | 'error';
  clockOffsetMs: number;
  onUpdateAnswer: (category: string, value: string) => void;
  onFinishEarly: () => void;
}

export const RoundScreen: React.FC<RoundScreenProps> = ({
  room,
  playerId, labels, sending, retry, error, notice, conflicts, onResolve,
  connectionStatus,
  autosaveState,
  clockOffsetMs,
  onUpdateAnswer,
  onFinishEarly,
}) => {
  const { formatted, secondsLeft } = useCountdown(room.phaseEndsAt, clockOffsetMs);
  const submitted = room.players.some(player => player.id === playerId && player.submittedRound);
  const locked = room.phase !== 'answering' || submitted || sending || secondsLeft === 0;

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-4">
      {connectionStatus !== 'connected' && (
        <div
          role="status"
          className="rounded-md bg-warning-container text-on-warning-container px-4 py-2 flex items-center gap-2"
        >
          <MaterialIcon name="wifi_off" className="text-title-lg shrink-0" />
          <div className="flex flex-col">
            <span className="font-label text-label-lg">
              {t('game:reconnecting')}
            </span>
            <span className="font-body text-body-md">
              {t('game:restore')}
            </span>
          </div>
        </div>
      )}

      <header className="bg-transparent p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0">
            <span className="font-display text-display-lg-mobile md:text-display-lg">
              {room.letter}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-label text-label-sm text-on-surface-variant">{t('game:letter')}</span>
            <h1 className="font-title text-title-lg text-on-surface">
              {t('game:round', { roundNumber: room.roundNumber })}
            </h1>
            <span className="font-body text-body-md text-on-surface-variant">
              {t('game:letters')}
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end shrink-0">
          <span className="font-label text-label-sm text-on-surface-variant">{t('game:remaining')}</span>
          <span
            className={`font-mono text-mono-lg tabular-nums ${
              secondsLeft <= 10 ? 'text-error' : 'text-secondary'
            }`}
          >
            {formatted}
          </span>
        </div>
      </header>

      <div className="flex items-center justify-between gap-2 px-1">
        <span className="font-body text-body-md text-on-surface-variant">
          {t('game:private')}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-success-container text-on-success-container px-2.5 py-1 font-label text-label-sm">
          <MaterialIcon name="cloud_done" className="text-body-md" />
          <span>{t(autosaveState === 'error' ? 'game:error' : autosaveState === 'saving' ? 'game:saving'
            : autosaveState === 'idle' ? 'game:unsaved' : 'game:saved')}</span>
        </span>
      </div>

      {notice && !locked && <p role="status">{notice}</p>}
      {Array.from(conflicts ?? []).map(([category, server]) => (
        <section key={category} className="rounded-md bg-warning-container text-on-warning-container p-4 space-y-2">
          <p role="alert">{labels?.[category] ?? category} — {t('game:conflict')}</p>
          <p>{t('game:localValue')} <bdi>{room.myAnswers[category] || t('game:emptyValue')}</bdi></p>
          <p>{t('game:serverValue')} <bdi>{server || t('game:emptyValue')}</bdi></p>
          <div className="flex flex-wrap gap-3">
            {[true, false].map(mine => <button key={String(mine)} type="button"
              className="rounded-full border px-4 py-2 disabled:opacity-60"
              disabled={locked || connectionStatus !== 'connected'} onClick={() => onResolve?.(category, mine)}>
              {t(mine ? 'game:useMine' : 'game:useServer')}
            </button>)}
          </div>
        </section>
      ))}
      <main className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-4 flex-1 items-start">
        {room.categories.map((category) => {
          const val = room.myAnswers[category] ?? '';
          const filled = val.trim().length > 0;
          return (
            <label key={category} className="bg-transparent p-4 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-on-surface">{labels?.[category] ?? category}</span>
                <span
                  className={`font-label text-label-sm ${
                    filled ? 'text-success' : 'text-on-surface-variant'
                  }`}
                >
                  {filled ? (autosaveState === 'saved' ? t('game:saved') : t('game:entered')) : t('game:pending')}
                </span>
              </div>
              <input
                type="text"
                maxLength={60}
                value={val}
                onChange={(e) => onUpdateAnswer(category, e.target.value)}
                disabled={locked || retry || conflicts?.has(category)}
                placeholder={t('game:placeholder', { letter: room.letter })}
                className="w-full rounded-md bg-surface-container-low border border-outline-variant px-4 py-2.5 font-body text-body-lg text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>
          );
        })}
      </main>

      <footer className="flex flex-col gap-2 pt-2 border-t border-outline-variant">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <span className="font-body text-body-md text-on-surface-variant">
            {submitted ? t('game:submitted')
              : secondsLeft === 0 ? t('game:expired')
              : t('game:autosave')}
          </span>
          <button type="button" disabled={connectionStatus !== 'connected' || !!conflicts?.size || locked} onClick={onFinishEarly}
            className="rounded-full border border-outline-variant px-5 py-2.5 font-label text-label-lg bg-pastel-mint text-on-pastel-mint disabled:opacity-60 cursor-pointer">
            {submitted ? t('game:finished') : sending ? t('game:sending') : retry ? t('game:retrySubmit') : t('game:submit')}
          </button>
        </div>
        {error && !submitted && <p role="alert" className="text-error">{error}</p>}
      </footer>
    </div>
  );
};

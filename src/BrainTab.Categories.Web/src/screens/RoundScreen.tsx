import { MobileRoomActions } from '../components/RoomActions';
import { GameLayout, LetterTile, StatusBanner } from '../components/GameLayout';
import { t } from '../i18n';
import React from 'react';
type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';
import type { RoomStateView } from '../shared/gameTypes';
import { MaterialIcon } from './BrandAndAvatars';
import { answerError, type AnswerError } from '../features/round/answerValidation';

interface AnswerInputProps {
  value: string;
  disabled: boolean;
  letter: string;
  onUpdate: (value: string) => void;
}

function AnswerInput({ value, disabled, letter, onUpdate }: AnswerInputProps) {
  const [composition, setComposition] = React.useState<string | null>(null);
  const composing = React.useRef(false);
  const [error, setError] = React.useState<AnswerError | null>(null);
  const feedbackId = React.useId();

  React.useLayoutEffect(() => {
    if (disabled) {
      composing.current = false;
      setComposition(null);
      setError(null);
    }
  }, [disabled]);

  function commit(next: string) {
    if (disabled) return;
    const invalid = answerError(next);
    setError(invalid);
    // Reject the attempted edit as a whole; do not truncate the current answer
    // or start a save for an incomplete/over-limit value.
    if (!invalid && next !== value) onUpdate(next);
  }

  return <>
    <input
      type="text"
      value={composition ?? value}
      disabled={disabled}
      placeholder={t('game:placeholder', { letter })}
      aria-describedby={error ? feedbackId : undefined}
      onChange={event => {
        if (composing.current) setComposition(event.currentTarget.value);
        else commit(event.currentTarget.value);
      }}
      onCompositionStart={event => {
        if (disabled) return;
        composing.current = true;
        setComposition(event.currentTarget.value);
        setError(null);
      }}
      onCompositionEnd={event => {
        if (!composing.current) return;
        composing.current = false;
        setComposition(null);
        commit(event.currentTarget.value);
      }}
      onBlur={() => {
        // A cancelled composition must never become a persisted draft.
        if (!composing.current) return;
        composing.current = false;
        setComposition(null);
      }}
      className="min-w-0 w-full rounded-md bg-surface-container-low border border-outline-variant px-4 py-2.5 font-body text-body-lg text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
    />
    {error && <span id={feedbackId} role="alert" className="font-label text-label-sm text-error">{t(`errors:${error}`)}</span>}
  </>;
}

interface RoundScreenProps {
  roomVersion?: number;
  room: Pick<RoomStateView, 'phase' | 'letter' | 'roundNumber' | 'categories' | 'myAnswers'> & {
    players: { id: string; submittedRound: boolean }[];
  };
  playerId: string;
  labels?: Record<string, string>;
  pendingColumns: ReadonlySet<string>;
  sending?: boolean;
  retry?: boolean;
  error?: string;
  notice?: string;
  conflicts?: Map<string, string>;
  onResolve?: (category: string, mine: boolean) => void;
  connectionStatus: ConnectionStatus;
  autosaveState: 'idle' | 'saving' | 'saved' | 'error';
  countdown: { formatted: string; secondsLeft: number };
  onUpdateAnswer: (category: string, value: string) => void;
  onFinishEarly: () => void;
}

export const RoundScreen: React.FC<RoundScreenProps> = ({
  room, roomVersion,
  playerId, labels, pendingColumns, sending, retry, error, notice, conflicts, onResolve,
  connectionStatus,
  autosaveState,
  countdown: { formatted, secondsLeft },
  onUpdateAnswer,
  onFinishEarly,
}) => {
  const submitted = room.players.some(player => player.id === playerId && player.submittedRound);
  const locked = room.phase !== 'answering' || submitted || sending || secondsLeft === 0;

  return (
    <GameLayout compact timed stickyContent={
      <div data-room-version={roomVersion} className="round-info grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 border-b border-outline-variant py-2 md:grid-cols-3 md:py-4">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg">{t('game:letter')}</h1>
        <div className="col-start-2 row-start-1 flex flex-col items-end md:row-span-2 md:items-center">
          <span className="text-label-sm text-on-surface-variant">{t('game:remaining')}</span>
          <span role="timer" className={`font-mono text-mono-lg tabular-nums ${secondsLeft <= 10 ? 'text-error' : 'text-secondary'}`}>
            {formatted}
          </span>
        </div>
        <div className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-2 md:col-span-1 md:gap-4">
          <LetterTile compact letter={room.letter} />
          <div className="flex flex-col">
            <span className="font-title text-title-md">{t('game:round', { roundNumber: room.roundNumber })}</span>
            <span className="text-label-sm text-on-surface-variant">{t('game:categories', { count: room.categories.length })}</span>
          </div>
          <MobileRoomActions />
        </div>
      </div>
    }>
      {connectionStatus !== 'connected' && (
        <StatusBanner>
          <MaterialIcon name="wifi_off" className="text-title-lg shrink-0" />
          <div className="flex flex-col">
            <span className="font-label text-label-lg">
              {t('game:reconnecting')}
            </span>
            <span className="font-body text-body-md">
              {t('game:restore')}
            </span>
          </div>
        </StatusBanner>
      )}

      <div className="flex items-center justify-between flex-wrap gap-2 px-1">
        <span className="font-body text-body-md text-on-surface-variant">
          {t('game:private')}
        </span>
        <span role="status" className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-label text-label-sm ${
          autosaveState === 'error' ? 'bg-error-container text-on-error-container' : autosaveState === 'saved'
            ? 'bg-success-container text-on-success-container' : 'bg-surface-container text-on-surface-variant'}`}>
          <MaterialIcon name={autosaveState === 'saved' ? 'cloud_done' : autosaveState === 'error' ? 'error' : 'hourglass_top'} className="text-body-md" />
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
            <label key={category} className="min-w-0 py-3 sm:px-4 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-on-surface">{labels?.[category] ?? category}</span>
                <span
                  className={`font-label text-label-sm ${
                    filled ? 'text-success' : 'text-on-surface-variant'
                  }`}
                >
                  {!filled ? t('game:pending') : pendingColumns.has(category) ? t('game:entered') : t('game:saved')}
                </span>
              </div>
              <AnswerInput value={val} disabled={!!(locked || retry || conflicts?.has(category))}
                letter={room.letter} onUpdate={value => onUpdateAnswer(category, value)} />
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
            className="game-action bg-pastel-mint text-on-pastel-mint shrink-0">
            {submitted ? t('game:finished') : sending ? t('game:sending') : retry ? t('game:retrySubmit') : t('game:submit')}
          </button>
        </div>
        {error && !submitted && <p role="alert" className="text-error">{error}</p>}
      </footer>
    </GameLayout>
  );
};

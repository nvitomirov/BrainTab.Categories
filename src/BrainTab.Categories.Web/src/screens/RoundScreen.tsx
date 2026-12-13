import React, { useEffect, useRef, useState } from 'react';
import { useCountdown } from '../hooks/useCountdown';
type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';
import type { RoomStateView } from '../shared/gameTypes';
import { MaterialIcon } from './BrandAndAvatars';

interface RoundScreenProps {
  room: RoomStateView;
  playerId: string;
  connectionStatus: ConnectionStatus;
  autosaveState: 'idle' | 'saving' | 'saved';
  clockOffsetMs: number;
  onUpdateAnswer: (category: string, value: string) => void;
  onFinishEarly: () => void;
}

export const RoundScreen: React.FC<RoundScreenProps> = ({
  room,
  playerId,
  connectionStatus,
  autosaveState,
  clockOffsetMs,
  onUpdateAnswer,
  onFinishEarly,
}) => {
  const [answers, setAnswers] = useState<Record<string, string>>(() => ({
    ...room.myAnswers,
  }));
  const debounceTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const { formatted, secondsLeft } = useCountdown(room.phaseEndsAt, clockOffsetMs);

  const isHost = room.hostId === playerId;
  const me = room.players.find((p) => p.id === playerId);
  const hasSubmitted = Boolean(me?.submittedRound);

  // Sync incoming answers on reconnect or new round
  useEffect(() => {
    setAnswers((prev) => ({
      ...room.myAnswers,
      ...prev,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.roundNumber]);

  useEffect(() => {
    const timers = debounceTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const handleChange = (category: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [category]: value }));
    if (debounceTimers.current[category]) {
      clearTimeout(debounceTimers.current[category]);
    }
    debounceTimers.current[category] = setTimeout(() => {
      onUpdateAnswer(category, value);
    }, 300);
  };

  const handleBlur = (category: string) => {
    if (debounceTimers.current[category]) {
      clearTimeout(debounceTimers.current[category]);
      delete debounceTimers.current[category];
    }
    onUpdateAnswer(category, answers[category] ?? '');
  };

  const handleFinish = () => {
    // Flush all unsent debounces before finishing
    for (const cat of room.categories) {
      if (debounceTimers.current[cat]) {
        clearTimeout(debounceTimers.current[cat]);
        delete debounceTimers.current[cat];
      }
      onUpdateAnswer(cat, answers[cat] ?? '');
    }
    onFinishEarly();
  };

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
              Veza je prekinuta — ponovno povezivanje...
            </span>
            <span className="font-body text-body-md">
              Po povratku sa važećom sesijom vraćamo te na ovu rundu.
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
            <span className="font-label text-label-sm text-on-surface-variant">Zadato slovo</span>
            <h1 className="font-title text-title-lg text-on-surface">
              Runda {room.roundNumber}
            </h1>
            <span className="font-body text-body-md text-on-surface-variant">
              Podržana i slova Lj, Nj, Dž
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end shrink-0">
          <span className="font-label text-label-sm text-on-surface-variant">Preostalo vreme</span>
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
          Svako vidi samo svoje odgovore
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-success-container text-on-success-container px-2.5 py-1 font-label text-label-sm">
          <MaterialIcon name="cloud_done" className="text-body-md" />
          <span>{autosaveState === 'saving' ? 'Čuvanje...' : 'Sačuvano'}</span>
        </span>
      </div>

      <main className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-4 flex-1 items-start">
        {room.categories.map((category) => {
          const val = answers[category] ?? '';
          const filled = val.trim().length > 0;
          return (
            <label key={category} className="bg-transparent p-4 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-on-surface">{category}</span>
                <span
                  className={`font-label text-label-sm ${
                    filled ? 'text-success' : 'text-on-surface-variant'
                  }`}
                >
                  {filled ? 'Sačuvano' : 'Čeka unos'}
                </span>
              </div>
              <input
                type="text"
                maxLength={60}
                value={val}
                onChange={(e) => handleChange(category, e.target.value)}
                onBlur={() => handleBlur(category)}
                placeholder={`Pojam na slovo ${room.letter}...`}
                className="w-full rounded-md bg-surface-container-low border border-outline-variant px-4 py-2.5 font-body text-body-lg text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>
          );
        })}
      </main>

      <footer className="flex flex-col gap-2 pt-2 border-t border-outline-variant">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <span className="font-body text-body-md text-on-surface-variant">
            {isHost
              ? 'Možeš završiti unos ranije i preći na glasanje'
              : hasSubmitted
              ? 'Unos označen kao završen — čekamo ostale igrače'
              : 'Odgovori se automatski čuvaju do isteka vremena'}
          </span>

          {isHost || room.players.length <= 1 ? (
            <button
              type="button"
              onClick={handleFinish}
              className="rounded-full bg-pastel-mint text-on-pastel-mint border border-outline-variant px-5 py-2.5 font-label text-label-lg inline-flex items-center justify-center gap-1 hover:opacity-90 cursor-pointer whitespace-nowrap"
            >
              <span>Na pregled i glasanje</span>
              <MaterialIcon name="arrow_forward" className="text-title-md" />
            </button>
          ) : (
            <button
              type="button"
              disabled={hasSubmitted}
              onClick={handleFinish}
              className={`rounded-full border border-outline-variant px-5 py-2.5 font-label text-label-lg inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                hasSubmitted
                  ? 'bg-surface-container-low text-on-surface-variant cursor-default'
                  : 'bg-pastel-mint text-on-pastel-mint hover:opacity-90 cursor-pointer'
              }`}
            >
              <span>{hasSubmitted ? 'Završeno ✓' : 'Završi moj unos'}</span>
            </button>
          )}
        </div>
      </footer>
    </div>
  );
};

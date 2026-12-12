import React from 'react';
import type { RoomStateView } from '../shared/gameTypes';
import { AvatarImage, MaterialIcon } from './BrandAndAvatars';

interface ResultsScreenProps {
  room: RoomStateView;
  playerId: string;
  onToggleReady: (ready: boolean) => void;
  onLeave: () => void;
}

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  room,
  playerId,
  onToggleReady,
  onLeave,
}) => {
  const results = room.results;
  if (!results) return null;

  const me = room.players.find((p) => p.id === playerId);
  const myReady = Boolean(me?.readyForNext);
  const connectedPlayers = room.players.filter((p) => p.connected);
  const readyCount = connectedPlayers.filter((p) => p.readyForNext).length;
  const allReady = connectedPlayers.length > 0 && readyCount === connectedPlayers.length;

  const myBreakdown = results.breakdownByPlayer[playerId] ?? {};
  const isTie = results.topWinners.length > 1;
  const winnerNames = results.topWinners.map((w) => w.nickname).join(' i ');
  const topScore = results.topWinners[0]?.totalScore ?? 0;

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-4">
      <header className="flex items-center justify-between gap-2">
        <div className="flex flex-col">
          <span className="font-label text-label-sm text-on-surface-variant">
            Runda {results.roundNumber} · Slovo {results.letter}
          </span>
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
            Rezultati runde
          </h1>
        </div>
        <span className="font-mono text-mono-md text-primary bg-surface-container-low border border-outline-variant px-2.5 py-1 rounded-full">
          {room.code}
        </span>
      </header>

      <div className="rounded-lg bg-secondary-container text-on-secondary-container p-4 flex items-center gap-2">
        <MaterialIcon name="emoji_events" className="text-title-lg shrink-0" />
        <div className="flex flex-col">
          <span className="font-label text-label-lg">
            {isTie ? 'Izjednačeno prvo mesto' : 'Vodi u ukupnom poretku'}
          </span>
          <span className="font-body text-body-md">
            {isTie
              ? `${winnerNames} dele 1. mesto sa po ${topScore} bodova.`
              : `${winnerNames} vodi sa ${topScore} bodova.`}
          </span>
        </div>
      </div>

      <main className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 flex-1 items-start">
        <div className="md:col-span-5 flex flex-col gap-4">
          <article className="bg-transparent p-4 flex flex-col gap-2">
            <h2 className="font-title text-title-md text-on-surface">Ukupan poredak</h2>
            <ul className="flex flex-col gap-1">
              {results.leaderboard.map((entry) => {
                const isFirst = entry.rank === 1;
                const isMe = entry.playerId === playerId;
                return (
                  <li
                    key={entry.playerId}
                    className="flex items-center justify-between gap-2 rounded-md bg-surface-container-low px-4 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono text-mono-md tabular-nums w-6 ${
                          isFirst ? 'text-secondary' : 'text-on-surface-variant'
                        }`}
                      >
                        {entry.rank}.
                      </span>
                      <div
                        role="img"
                        aria-label={`Avatar ${entry.nickname}`}
                        className={`w-8 h-8 rounded-full overflow-hidden bg-surface-variant shrink-0 ${
                          isMe ? 'border border-primary' : 'border border-outline-variant'
                        }`}
                      >
                        <AvatarImage avatar={entry.avatar} alt={`${entry.nickname} avatar`} />
                      </div>
                      <span className="font-title text-title-md text-on-surface">
                        {entry.nickname}
                        {isMe ? ' (Ti)' : ''}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-mono-md tabular-nums ${
                        isFirst ? 'text-primary' : 'text-on-surface-variant'
                      }`}
                    >
                      {entry.totalScore} bodova
                    </span>
                  </li>
                );
              })}
            </ul>
          </article>

          <div className="bg-transparent p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-lg text-on-surface">
                Spremni za sledeću rundu
              </span>
              <span className="font-mono text-mono-md text-primary tabular-nums">
                {readyCount} / {connectedPlayers.length}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {connectedPlayers.map((p) => (
                <span
                  key={p.id}
                  className={
                    p.readyForNext
                      ? 'rounded-full bg-success-container text-on-success-container px-2.5 py-1 font-label text-label-sm'
                      : 'rounded-full bg-surface-container-lowest border border-outline-variant px-2.5 py-1 font-label text-label-sm text-on-surface-variant'
                  }
                >
                  {p.readyForNext ? `${p.nickname} ✓` : `${p.nickname} (čeka)`}
                </span>
              ))}
            </div>
          </div>
        </div>

        <article className="md:col-span-7 bg-transparent p-4 flex flex-col gap-2">
          <h2 className="font-title text-title-md text-on-surface">Tvoji odgovori i bodovi</h2>

          <div className="flex flex-col gap-2">
            {results.categories.map((category, idx) => {
              const item = myBreakdown[category];
              const isLast = idx === results.categories.length - 1;
              const borderClass = isLast ? '' : 'pb-2 border-b border-outline-variant';
              const example = results.examplesByCategory[category];

              if (!item || item.reason === 'empty') {
                return (
                  <div
                    key={category}
                    className={`flex items-start justify-between gap-2 ${borderClass}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {category}
                      </span>
                      <span className="font-body text-body-md text-on-surface-variant">
                        Prazno polje · 0 bodova
                      </span>
                      {example && (
                        <span className="font-label text-label-sm text-primary">
                          Primer za slovo {results.letter}: {example}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-mono-md text-on-surface-variant tabular-nums shrink-0">
                      0
                    </span>
                  </div>
                );
              }

              if (item.reason === 'rejected') {
                return (
                  <div
                    key={category}
                    className={`flex items-start justify-between gap-2 ${borderClass}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {category}
                      </span>
                      <span className="font-title text-title-md text-on-surface line-through">
                        {item.answer}
                      </span>
                      <span className="font-body text-body-md text-error">
                        {item.rejectVotes}/{item.eligibleVoters} odbilo · Odbijeno glasanjem
                      </span>
                    </div>
                    <span className="font-mono text-mono-md text-error tabular-nums shrink-0">
                      0
                    </span>
                  </div>
                );
              }

              if (item.reason === 'wrong_letter') {
                return (
                  <div
                    key={category}
                    className={`flex items-start justify-between gap-2 ${borderClass}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {category}
                      </span>
                      <span className="font-title text-title-md text-on-surface line-through">
                        {item.answer}
                      </span>
                      <span className="font-body text-body-md text-error">
                        Ne počinje na slovo {results.letter} · 0 bodova
                      </span>
                      {example && (
                        <span className="font-label text-label-sm text-primary">
                          Primer za slovo {results.letter}: {example}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-mono-md text-error tabular-nums shrink-0">
                      0
                    </span>
                  </div>
                );
              }

              if (item.reason === 'shared') {
                const accepts = item.eligibleVoters - item.rejectVotes;
                return (
                  <div
                    key={category}
                    className={`flex items-start justify-between gap-2 ${borderClass}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {category}
                      </span>
                      <span className="font-title text-title-md text-on-surface">
                        {item.answer}
                      </span>
                      <span className="font-body text-body-md text-on-surface-variant">
                        {item.eligibleVoters > 0
                          ? `${accepts}/${item.eligibleVoters} prihvatilo · `
                          : ''}
                        Isti odgovor ({item.sharedWith.join(', ')})
                      </span>
                    </div>
                    <span className="font-mono text-mono-md text-primary tabular-nums shrink-0">
                      +5
                    </span>
                  </div>
                );
              }

              const accepts = item.eligibleVoters - item.rejectVotes;
              return (
                <div
                  key={category}
                  className={`flex items-start justify-between gap-2 ${borderClass}`}
                >
                  <div className="flex flex-col">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      {category}
                    </span>
                    <span className="font-title text-title-md text-on-surface">
                      {item.answer}
                    </span>
                    <span className="font-body text-body-md text-success">
                      {item.eligibleVoters > 0
                        ? `${accepts}/${item.eligibleVoters} prihvatilo · `
                        : ''}
                      Jedinstven odgovor
                    </span>
                  </div>
                  <span className="font-mono text-mono-md text-success tabular-nums shrink-0">
                    +10
                  </span>
                </div>
              );
            })}
          </div>
        </article>
      </main>

      <footer className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-2">
        <button
          type="button"
          onClick={onLeave}
          className="font-label text-label-lg text-on-surface-variant hover:text-on-surface underline underline-offset-4 cursor-pointer"
        >
          Napusti sobu
        </button>

        <button
          type="button"
          onClick={() => onToggleReady(!myReady)}
          className="w-full sm:w-auto sm:min-w-72 inline-flex items-center justify-center gap-2 rounded-full bg-pastel-sky text-on-pastel-sky border border-outline-variant px-6 py-3.5 font-label text-label-lg transition-opacity duration-100 ease-out hover:opacity-90 cursor-pointer"
        >
          <MaterialIcon name="check_circle" className="text-title-lg" />
          <span>
            {allReady
              ? 'Potvrđeno! Pokreće se runda...'
              : myReady
              ? 'Spreman si ✓ (Čekamo ostale)'
              : 'Spreman za sledeću rundu'}
          </span>
        </button>
      </footer>
    </div>
  );
};

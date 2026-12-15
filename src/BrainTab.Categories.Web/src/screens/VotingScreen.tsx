import { t } from '../i18n';
import React from 'react';
import { useCountdown } from '../hooks/useCountdown';
import type { RoomStateView, VoteChoice } from '../shared/gameTypes';
import { MaterialIcon } from './BrandAndAvatars';

interface VotingScreenProps {
  room: RoomStateView;
  playerId: string;
  clockOffsetMs: number;
  onCastVote: (category: string, targetPlayerId: string, vote: VoteChoice) => void;
  onAdvanceVoting: () => void;
}

export const VotingScreen: React.FC<VotingScreenProps> = ({
  room,
  playerId,
  clockOffsetMs,
  onCastVote,
  onAdvanceVoting,
}) => {
  const { formatted } = useCountdown(room.phaseEndsAt, clockOffsetMs);
  const voting = room.voting;
  if (!voting) return null;

  const isHost = room.hostId === playerId;
  const progressPercent = Math.round(
    ((voting.categoryIndex + 1) / Math.max(1, voting.totalCategories)) * 100
  );
  const isLastCategory = voting.categoryIndex + 1 >= voting.totalCategories;

  const ownEntry = voting.entries.find((e) => e.playerId === playerId);
  const otherEntries = voting.entries.filter((e) => e.playerId !== playerId);

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-4">
      <header className="bg-transparent p-4 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-11 h-11 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0">
              <span className="font-headline text-headline-md">{room.letter}</span>
            </div>
            <div className="flex flex-col">
              <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
                {t('review:category', { index: voting.categoryIndex + 1, totalCategories: voting.totalCategories })}
              </span>
              <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
                {voting.category}
              </h1>
            </div>
          </div>

          <div className="flex flex-col items-end">
            <span className="font-label text-label-sm text-on-surface-variant">{t('review:title')}</span>
            <span className="font-mono text-mono-lg text-secondary tabular-nums">{formatted}</span>
          </div>
        </div>

        <div className="w-full h-2 rounded-full bg-surface-container-low overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      <div className="bg-transparent px-4 py-2 flex items-center gap-2">
        <MaterialIcon name="how_to_vote" className="text-title-md text-primary shrink-0" />
        <p className="font-body text-body-md text-on-surface-variant">
          {t('review:rule')}
        </p>
      </div>

      <main className="grid grid-cols-1 md:grid-cols-3 gap-2 md:gap-4 flex-1 items-start">
        {ownEntry && (
          <article className="bg-transparent p-4 flex flex-col gap-1">
            <header className="flex items-center justify-between gap-2">
              <h2 className="font-headline text-headline-md text-on-surface">
                {ownEntry.answer || t('review:empty')}
              </h2>
              <span className="rounded-full bg-surface-container-lowest border border-outline-variant px-2.5 py-1 font-label text-label-sm text-on-surface-variant whitespace-nowrap">
                {t('review:own', { nickname: ownEntry.nickname })}
              </span>
            </header>
            {ownEntry.answer ? (
              <>
                {!ownEntry.validLetter && (
                  <span className="font-label text-label-sm text-warning">
                    {t('review:wrongLetter', { letter: room.letter })}
                  </span>
                )}
                {ownEntry.isRejected && (
                  <span className="font-label text-label-sm text-error">
                    {t('review:rejected', { rejected: ownEntry.rejectCount, total: ownEntry.eligibleVoters })}
                  </span>
                )}
                <p className="font-body text-body-md text-on-surface-variant">
                  {t('review:voting')}
                </p>
              </>
            ) : (
              <p className="font-body text-body-md text-on-surface-variant">
                {t('review:missing')}
              </p>
            )}
          </article>
        )}

        {otherEntries.map((entry) => {
          const isAccept = entry.myVote === 'accept';
          const isReject = entry.myVote === 'reject';
          const hasAnswer = entry.answer.trim().length > 0;

          return (
            <article key={entry.playerId} className="bg-transparent p-4 flex flex-col gap-4">
              <header className="flex items-center justify-between gap-2">
                <div className="flex flex-col">
                  <h2
                    className={`font-headline text-headline-md text-on-surface ${
                      entry.isRejected ? 'line-through opacity-75' : ''
                    }`}
                  >
                    {entry.answer || t('review:empty')}
                  </h2>
                  {entry.isRejected && (
                    <span className="font-label text-label-sm text-error">
                      {t('review:rejected', { rejected: entry.rejectCount, total: entry.eligibleVoters })}
                    </span>
                  )}
                  {hasAnswer && !entry.validLetter && !entry.isRejected && (
                    <span className="font-label text-label-sm text-warning">
                      {t('review:invalid', { letter: room.letter })}
                    </span>
                  )}
                </div>
                <span className="font-label text-label-lg text-on-surface-variant shrink-0">
                  {entry.nickname}
                </span>
              </header>

              {hasAnswer ? (
                <footer className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={isAccept}
                    onClick={() => onCastVote(voting.category, entry.playerId, 'accept')}
                    className={
                      isAccept
                        ? 'rounded-full bg-pastel-mint text-on-pastel-mint border border-outline-variant px-4 py-2.5 font-label text-label-lg inline-flex items-center justify-center gap-1 cursor-pointer'
                        : 'rounded-full bg-surface-container-low border border-outline-variant text-on-surface px-4 py-2.5 font-label text-label-lg inline-flex items-center justify-center gap-1 hover:bg-surface-container cursor-pointer'
                    }
                  >
                    <MaterialIcon name="check" className="text-title-md" />
                    <span>{t('review:accept')}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={isReject}
                    onClick={() => onCastVote(voting.category, entry.playerId, 'reject')}
                    className={
                      isReject
                        ? 'rounded-full bg-pastel-coral text-on-pastel-coral border border-outline-variant px-4 py-2.5 font-label text-label-lg inline-flex items-center justify-center gap-1 cursor-pointer'
                        : 'rounded-full bg-surface-container-low border border-outline-variant text-on-surface px-4 py-2.5 font-label text-label-lg inline-flex items-center justify-center gap-1 hover:bg-surface-container cursor-pointer'
                    }
                  >
                    <MaterialIcon name="close" className="text-title-md" />
                    <span>{t('review:reject')}</span>
                  </button>
                </footer>
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  {t('review:noAnswer')}
                </p>
              )}
            </article>
          );
        })}
      </main>

      <footer className="pt-2 border-t border-outline-variant flex items-center justify-between gap-2">
        <span className="font-body text-body-md text-on-surface-variant">
          {t('review:advance')}
        </span>

        {(isHost || room.players.length <= 1) && (
          <button
            type="button"
            onClick={onAdvanceVoting}
            className="inline-flex items-center gap-1 rounded-full bg-pastel-sky text-on-pastel-sky border border-outline-variant px-4 py-2.5 font-label text-label-lg hover:opacity-90 cursor-pointer whitespace-nowrap"
          >
            <span>{isLastCategory ? t('review:results') : t('review:next')}</span>
            <MaterialIcon name="arrow_forward" className="text-title-md" />
          </button>
        )}
      </footer>
    </div>
  );
};

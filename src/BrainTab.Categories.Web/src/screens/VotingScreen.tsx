import { MobileRoomActions } from '../components/RoomActions';
import { GameLayout, LetterTile, StatusBanner } from '../components/GameLayout';
import type { ReactNode } from 'react';
import { t } from '../i18n';
import type { AvatarId } from '../shared/gameTypes';
import { AvatarImage, MaterialIcon } from './BrandAndAvatars';

interface VotingScreenProps {
  letter: string;
  category: string;
  position: number;
  total: number;
  duration: number;
  formatted: string;
  offline?: boolean;
  closed?: boolean;
  children: ReactNode;
}

export function VotingScreen({ letter, category, position, total, duration, formatted,
  offline, closed, children }: VotingScreenProps) {
  const progressPercent = Math.round(position / total * 100);
  return (
    <GameLayout compact timed>
      <div className="py-3 sm:px-4 flex flex-col gap-2">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg">{t('review:heading')}</h1>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <LetterTile letter={letter} />
            <div className="flex flex-col">
              <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
                {position > 0 && t('review:category', { index: position, totalCategories: total })}
              </span>
              <h2 className="font-headline text-headline-md">
                {category}
              </h2>
            </div>
          </div>

          <div className="flex flex-col items-end shrink-0 text-right">
            <span className="font-label text-label-sm text-on-surface-variant">{t('review:title', { seconds: duration })}</span>
            <span className="font-mono text-mono-lg text-secondary tabular-nums">{formatted}</span>
          </div>
        </div>

        <MobileRoomActions />
        {position > 0 && <div role="progressbar" aria-label={category} aria-valuenow={position} aria-valuemin={1} aria-valuemax={total} className="w-full h-2 rounded-full bg-surface-container-low overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>}
      </div>

      <div className="bg-transparent px-4 py-2 flex items-center gap-2">
        <MaterialIcon name="how_to_vote" className="text-title-md text-primary shrink-0" />
        <p className="font-body text-body-md text-on-surface-variant">
          {t('review:rule')}
        </p>
      </div>

      {offline && <StatusBanner>{t('review:reconnecting')}</StatusBanner>}
      {closed && <p role="status">{t('review:expired')}</p>}
      <main className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 md:gap-4 flex-1 items-start">
        {children}
      </main>
      <footer className="pt-2 border-t border-outline-variant text-on-surface-variant">
        {t('review:advance')}
      </footer>
    </GameLayout>
  );
}

interface AnswerProps {
  nickname: string;
  avatar: AvatarId;
  text: string;
  own: boolean;
  vote: boolean | null;
  disabled: boolean;
  error?: string;
  onVote: (accepted: boolean) => void;
}

export function VotingCard({ nickname, avatar, text, own, vote, disabled, error, onVote }: AnswerProps) {
  return <article aria-label={nickname}
    className="min-w-0 border-b border-outline-variant py-4 sm:px-2 flex flex-col gap-3">
    <div className="flex items-center gap-2">
      <div className="w-10 h-10 shrink-0 rounded-full overflow-hidden">
        <AvatarImage avatar={avatar} alt={t('common:avatar', { name: nickname })} />
      </div>
      <span className={`font-label text-label-lg ${own ? 'rounded-full bg-pastel-lemon text-on-pastel-lemon px-2 py-1' : ''}`}>
        {own ? t('review:own', { nickname }) : nickname}
      </span>
    </div>
    <h2 className="font-headline text-headline-md break-words">{text || t('review:empty')}</h2>
    {!text ? null : own ? <p>{t('review:voting')}</p> : <footer className="grid grid-cols-2 gap-2">
      {[true, false].map(accepted => {
        const selected = vote === accepted;
        const color = !selected ? 'bg-surface-container-low text-on-surface'
          : accepted ? 'bg-pastel-mint text-on-pastel-mint' : 'bg-pastel-coral text-on-pastel-coral';
        return <button key={String(accepted)} type="button" aria-pressed={selected} disabled={disabled}
          onClick={() => onVote(accepted)}
          className={`rounded-full border border-outline-variant px-1 py-2.5 font-label text-label-lg inline-flex justify-center items-center gap-1 disabled:opacity-60 aria-pressed:ring-2 ${color}`}>
          <MaterialIcon name={accepted ? 'check' : 'close'} className="text-title-md" />
          {accepted ? t('review:accept') : t('review:reject')}
        </button>;
      })}
    </footer>}
    {error && <p className="text-error" role="alert">{error}</p>}
  </article>;
}

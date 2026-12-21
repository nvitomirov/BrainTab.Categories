import { RoomOptions } from './RoomActions';
import { createContext, useContext, type ReactNode } from 'react';
import type { PlayerProfile } from '../api/profile';
import { AVATAR_OPTIONS } from '../constants/assets';
import { t } from '../i18n';
import { AvatarImage, BrandLogo } from '../screens/BrandAndAvatars';
import { LanguageSelector } from './LanguageSelector';

export const PlayerContext = createContext<PlayerProfile | null>(null);

export function ProfileChip({ player }: { player: PlayerProfile }) {
  const avatar = AVATAR_OPTIONS.find(option => option.id === player.avatar)?.id ?? 'koala';
  return <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-pastel-lemon border border-outline-variant pl-1.5 pr-3 py-1 text-on-pastel-lemon">
    <span className="size-7 shrink-0 overflow-hidden rounded-full border border-outline-variant bg-surface-variant">
      <AvatarImage key={avatar} avatar={avatar} alt="" />
    </span>
    <bdi className="truncate font-title text-title-md" title={player.nickname}>{player.nickname}</bdi>
  </span>;
}

interface LayoutProps {
  children: ReactNode;
  homeActions?: ReactNode;
  stickyContent?: ReactNode;
  onHome?: () => void;
  compact?: boolean;
  timed?: boolean;
}

export function GameLayout({ children, homeActions, stickyContent, onHome, compact, timed = false }: LayoutProps) {
  const player = useContext(PlayerContext);
  const brand = <>
    <BrandLogo compact />
    <span className="brand-caption font-title text-title-md">{t('profile:headline')}</span>
  </>;

  return <div className={`game-sheet lined-paper mx-auto flex w-full max-w-md md:max-w-4xl flex-col rounded-lg border-2 border-outline-variant px-4 md:px-8 pb-6 ${compact ? 'gap-4' : 'gap-6'}`}>
    <header className="game-header lined-paper sticky top-0 z-30 -mx-4 md:-mx-8 rounded-t-lg px-4 md:px-8 pt-4 md:pt-6">
      {homeActions ?? <div className="flex items-center justify-between gap-2 border-b border-outline-variant pb-2">
        {onHome
          ? <button type="button" className="flex min-w-0 flex-col items-start text-left" onClick={onHome}>{brand}</button>
          : <div className="flex min-w-0 flex-col items-start">{brand}</div>}
        <div className="relative flex min-w-0 max-w-[65%] items-center self-stretch gap-gutter-xs md:max-w-[60%]">
          <LanguageSelector compact />
          {player && <ProfileChip player={player} />}
          <RoomOptions timed={timed} />
        </div>
      </div>}
      {stickyContent}
    </header>
    {children}
  </div>;
}

export function LetterTile({ letter, compact = false }: { letter: string; compact?: boolean }) {
  return <span className={`flex ${compact ? 'size-12' : 'size-14'} md:size-16 shrink-0 items-center justify-center rounded-lg border border-outline-variant bg-pastel-mint text-on-pastel-mint font-display text-display-lg-mobile md:text-display-lg`}>
    {letter}
  </span>;
}

export function StatusBanner({ children }: { children: ReactNode }) {
  return <div role="status" className="rounded-md bg-warning-container text-on-warning-container px-4 py-2 flex items-center gap-2 text-body-md">
    {children}
  </div>;
}

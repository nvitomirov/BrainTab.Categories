import { GameLayout } from '../components/GameLayout';
import type { GameLanguage, RoomColumn } from '../api/rooms';
import { GameLanguageSummary } from './GameLanguageField';
import { t } from '../i18n';
import { categoryLabels } from '../shared/categoryLabels';
import React, { useState } from 'react';
import { HomeButton } from './HomeButton';
import type { AvatarId } from '../shared/gameTypes';
import { AvatarImage, MaterialIcon } from './BrandAndAvatars';

interface WaitingRoomScreenProps {
  room: {
    code: string;
    invitationPath?: string;
    maxSeats: number;
    roundDurationSec: number;
    categories: RoomColumn[];
    gameLanguage: GameLanguage;
    alphabet?: string[] | null;
    hostId: string;
    players: { id: string; nickname: string; avatar: AvatarId; connected: boolean }[];
  };
  playerId: string;
  onLeave: () => void;
  onStartRound?: () => void;
}

export const WaitingRoomScreen: React.FC<WaitingRoomScreenProps> = ({
  room,
  playerId,
  onLeave,
  onStartRound,
}) => {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const labels = categoryLabels(room.categories);
  const isHost = room.hostId === playerId;
  const emptySlots = Math.max(0, room.maxSeats - room.players.length);

  const path = room.invitationPath ?? '/join/' + room.code;
  const inviteUrl = window.location.origin + path;
  const displayInviteHost = window.location.host + path;

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      message = t('lobby:copyFailed', { text });
    }
    setCopyFeedback(message);
    setTimeout(() => {
      setCopyFeedback((current) => (current === message ? null : current));
    }, 2200);
  };

  return (
    <GameLayout onHome={onLeave}>
      <div className="flex items-center flex-wrap justify-between gap-2">
        <div className="flex items-center gap-2">
          <HomeButton onBack={onLeave} />
          <div className="flex flex-col">
            <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
              {t('lobby:title')}
            </h1>
            <span className="font-body text-body-md text-on-surface-variant tabular-nums">
              {t('lobby:occupancy', { length: room.players.length, maxSeats: room.maxSeats })}
            </span>
          </div>
        </div>

        <span className="rounded-full bg-pastel-lavender border border-outline-variant px-3 py-1 font-label text-label-sm text-on-pastel-lavender whitespace-nowrap">
          {isHost ? t('lobby:hostRole') : t('lobby:playerRole')}
        </span>
      </div>

      <main className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 flex-1 items-start">
        <div className="md:col-span-5 min-w-0 flex flex-col gap-4">
          <article className="min-w-0 py-3 sm:px-4 flex flex-col gap-4">
            <div className="flex items-center flex-wrap justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-label text-label-sm text-on-surface-variant">{t('lobby:code')}</span>
                <span className="font-mono text-mono-lg text-primary">{room.code}</span>
              </div>
              <button
                type="button"
                onClick={() => copyText(room.code, t('lobby:copiedCode', { code: room.code }))}
                className="inline-flex items-center gap-1 rounded-full bg-pastel-sky border border-outline-variant px-4 py-2 font-label text-label-lg text-on-pastel-sky hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                <MaterialIcon name="content_copy" className="text-title-md" />
                <span>{t('lobby:copyCode')}</span>
              </button>
            </div>

            <div className="flex items-center flex-wrap justify-between gap-2 pt-2 border-t border-outline-variant">
              <span className="font-mono text-mono-md text-on-surface-variant">
                {displayInviteHost}
              </span>
              <button
                type="button"
                onClick={() => copyText(inviteUrl, t('lobby:copiedLink'))}
                className="inline-flex items-center gap-1 rounded-full bg-pastel-peach text-on-pastel-peach border border-outline-variant px-4 py-2 font-label text-label-lg hover:opacity-90 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <MaterialIcon name="link" className="text-title-md" />
                <span>{t('lobby:copyLink')}</span>
              </button>
            </div>

            {copyFeedback && (
              <p role="status" className="font-label text-label-sm text-primary">{copyFeedback}</p>
            )}
          </article>

          <article className="min-w-0 py-3 sm:px-4 flex flex-col gap-2">
            <div className="flex items-center flex-wrap justify-between gap-2">
              <h2 className="font-title text-title-md text-on-surface">{t('lobby:rules')}</h2>
              <span className="font-mono text-mono-md text-primary tabular-nums">
                {t('lobby:duration', { roundDurationSec: room.roundDurationSec })}
              </span>
            </div>
            <GameLanguageSummary language={room.gameLanguage} alphabet={room.alphabet} />
            <div className="flex flex-wrap gap-1.5">
              {room.categories.map((cat) => (
                <span
                  key={cat.id}
                  className="min-w-0 max-w-full break-words rounded-full bg-surface-container-low px-2.5 py-1 font-label text-label-sm text-on-surface"
                >
                  {labels.get(cat.id) ?? cat.name}
                </span>
              ))}
            </div>
          </article>
        </div>

        <article className="md:col-span-7 min-w-0 py-3 sm:px-4 flex flex-col gap-2">
          <div className="flex items-center flex-wrap justify-between gap-2 pb-1">
            <h2 className="font-title text-title-md text-on-surface">{t('lobby:players')}</h2>
            <span
              className={`font-label text-label-sm ${
                room.players.length >= 2 ? 'text-success' : 'text-on-surface-variant'
              }`}
            >
              {room.players.length >= 2
                ? t('lobby:enough')
                : t('lobby:invite')}
            </span>
          </div>

          <ul className="flex flex-col gap-2">
            {room.players.map((p) => {
              const isMe = p.id === playerId;
              const isPlayerHost = p.id === room.hostId;
              return (
                <li
                  key={p.id}
                  className="flex items-center flex-wrap justify-between gap-2 rounded-md bg-surface-container-low px-2 sm:px-4 py-2"
                >
                  <div className="min-w-0 flex flex-1 items-center gap-2">
                    <div
                      role="img"
                      aria-label={t('common:avatarLabel', { nickname: p.nickname })}
                      className={`w-10 h-10 rounded-full overflow-hidden bg-surface-variant shrink-0 ${
                        isMe ? 'border-2 border-primary' : 'border border-outline-variant'
                      }`}
                    >
                      <AvatarImage avatar={p.avatar} alt={t('common:avatar', { name: p.nickname })} />
                    </div>
                    <div className="flex flex-col min-w-16">
                      <span className="font-title text-title-md text-on-surface">{p.nickname}</span>
                      {isMe && (
                        <span className="font-body text-body-md text-on-surface-variant">{t('lobby:me')}</span>
                      )}
                    </div>
                  </div>

                  {isPlayerHost ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-secondary-container text-on-secondary-container px-2.5 py-1 font-label text-label-sm">
                      <MaterialIcon name="star" className="text-body-md" />
                      <span>{t('lobby:host')}</span>
                    </span>
                  ) : (
                    <span className="font-label text-label-sm text-on-surface-variant">
                      {p.connected ? t('lobby:connected') : t('lobby:disconnected')}
                    </span>
                  )}
                </li>
              );
            })}

            {Array.from({ length: emptySlots }).map((_, idx) => (
              <li
                key={`empty-${idx}`}
                className="flex items-center flex-wrap justify-between gap-2 rounded-md border border-dashed border-outline-variant px-4 py-2"
              >
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container text-on-surface-variant shrink-0">
                    <MaterialIcon name="person_add" className="text-title-md" />
                  </div>
                  <span className="font-body text-body-md text-on-surface-variant">
                    {t('lobby:vacant')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </article>
      </main>

      <footer className="pt-2">
        {isHost ? (
          <button
            type="button"
            disabled={!onStartRound}
            title={onStartRound ? undefined : t('lobby:startHint')}
            onClick={onStartRound}
            className="game-action w-full bg-pastel-sky text-on-pastel-sky"
          >
            <MaterialIcon name="play_arrow" className="text-title-lg" />
            <span>{t('lobby:start')}</span>
          </button>
        ) : (
          <div className="w-full rounded-full bg-surface-container-low border border-outline-variant px-6 py-3.5 flex items-center justify-center gap-2 text-on-surface-variant">
            <MaterialIcon name="hourglass_top" className="text-title-lg" />
            <span className="font-label text-label-lg">
              {t('lobby:waiting')}
            </span>
          </div>
        )}
      </footer>
    </GameLayout>
  );
};

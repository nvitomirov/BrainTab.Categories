import React, { useState } from 'react';
import type { AvatarId } from '../shared/gameTypes';
import { AvatarImage, MaterialIcon } from './BrandAndAvatars';

interface WaitingRoomScreenProps {
  room: {
    code: string;
    invitationPath?: string;
    maxSeats: number;
    roundDurationSec: number;
    categories: string[];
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
  const isHost = room.hostId === playerId;
  const emptySlots = Math.max(0, room.maxSeats - room.players.length);

  const path = room.invitationPath ?? '/join/' + room.code;
  const inviteUrl = window.location.origin + path;
  const displayInviteHost = window.location.host + path;

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      message = 'Kopiranje nije uspelo. Kopiraj ručno: ' + text;
    }
    setCopyFeedback(message);
    setTimeout(() => {
      setCopyFeedback((current) => (current === message ? null : current));
    }, 2200);
  };

  return (
    <div className="lined-paper min-h-screen w-full max-w-md md:max-w-4xl mx-auto rounded-lg border-2 border-outline-variant flex flex-col justify-between px-4 md:px-8 py-6 gap-6">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onLeave}
            aria-label="Nazad na početnu stranicu"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-pastel-lemon border border-outline-variant text-on-pastel-lemon hover:opacity-90 shrink-0 cursor-pointer"
          >
            <MaterialIcon name="arrow_back" className="text-title-lg" />
          </button>
          <div className="flex flex-col">
            <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
              Čekaonica
            </h1>
            <span className="font-body text-body-md text-on-surface-variant tabular-nums">
              {room.players.length} / {room.maxSeats} mesta popunjeno
            </span>
          </div>
        </div>

        <span className="rounded-full bg-pastel-lavender border border-outline-variant px-3 py-1 font-label text-label-sm text-on-pastel-lavender whitespace-nowrap">
          {isHost ? 'Domaćin sobe' : 'Igrač u sobi'}
        </span>
      </header>

      <main className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 flex-1 items-start">
        <div className="md:col-span-5 flex flex-col gap-4">
          <article className="bg-transparent p-4 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-label text-label-sm text-on-surface-variant">Kod sobe</span>
                <span className="font-mono text-mono-lg text-primary">{room.code}</span>
              </div>
              <button
                type="button"
                onClick={() => copyText(room.code, `Kod sobe ${room.code} je kopiran.`)}
                className="inline-flex items-center gap-1 rounded-full bg-pastel-sky border border-outline-variant px-4 py-2 font-label text-label-lg text-on-pastel-sky hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                <MaterialIcon name="content_copy" className="text-title-md" />
                <span>Kopiraj kod</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant">
              <span className="font-mono text-mono-md text-on-surface-variant truncate">
                {displayInviteHost}
              </span>
              <button
                type="button"
                onClick={() => copyText(inviteUrl, 'Pozivni link je kopiran.')}
                className="inline-flex items-center gap-1 rounded-full bg-pastel-peach text-on-pastel-peach border border-outline-variant px-4 py-2 font-label text-label-lg hover:opacity-90 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <MaterialIcon name="link" className="text-title-md" />
                <span>Kopiraj link</span>
              </button>
            </div>

            {copyFeedback && (
              <p className="font-label text-label-sm text-success">{copyFeedback}</p>
            )}
          </article>

          <article className="bg-transparent p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-title text-title-md text-on-surface">Pravila runde</h2>
              <span className="font-mono text-mono-md text-primary tabular-nums">
                {room.roundDurationSec} sekundi
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {room.categories.map((cat) => (
                <span
                  key={cat}
                  className="rounded-full bg-surface-container-low px-2.5 py-1 font-label text-label-sm text-on-surface"
                >
                  {cat}
                </span>
              ))}
            </div>
          </article>
        </div>

        <article className="md:col-span-7 bg-transparent p-4 flex flex-col gap-2">
          <header className="flex items-center justify-between gap-2 pb-1">
            <h2 className="font-title text-title-md text-on-surface">Igrači u sobi</h2>
            <span
              className={`font-label text-label-sm ${
                room.players.length >= 2 ? 'text-success' : 'text-on-surface-variant'
              }`}
            >
              {room.players.length >= 2
                ? 'Najmanje 2 igrača spremno'
                : 'Pošalji kod prijateljima'}
            </span>
          </header>

          <ul className="flex flex-col gap-2">
            {room.players.map((p) => {
              const isMe = p.id === playerId;
              const isPlayerHost = p.id === room.hostId;
              return (
                <li
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-md bg-surface-container-low px-4 py-2"
                >
                  <div className="flex items-center gap-2">
                    <div
                      role="img"
                      aria-label={`Avatar ${p.nickname}`}
                      className={`w-10 h-10 rounded-full overflow-hidden bg-surface-variant shrink-0 ${
                        isMe ? 'border-2 border-primary' : 'border border-outline-variant'
                      }`}
                    >
                      <AvatarImage avatar={p.avatar} alt={`${p.nickname} avatar`} />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-title text-title-md text-on-surface">{p.nickname}</span>
                      {isMe && (
                        <span className="font-body text-body-md text-on-surface-variant">Ti</span>
                      )}
                    </div>
                  </div>

                  {isPlayerHost ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-secondary-container text-on-secondary-container px-2.5 py-1 font-label text-label-sm">
                      <MaterialIcon name="star" className="text-body-md" />
                      <span>Domaćin</span>
                    </span>
                  ) : (
                    <span className="font-label text-label-sm text-on-surface-variant">
                      {p.connected ? 'U sobi' : 'Prekinuta veza'}
                    </span>
                  )}
                </li>
              );
            })}

            {Array.from({ length: emptySlots }).map((_, idx) => (
              <li
                key={`empty-${idx}`}
                className="flex items-center justify-between gap-2 rounded-md border border-dashed border-outline-variant px-4 py-2"
              >
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container text-on-surface-variant shrink-0">
                    <MaterialIcon name="person_add" className="text-title-md" />
                  </div>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Slobodno mesto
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
            title={onStartRound ? undefined : 'Pokretanje runde još nije dostupno.'}
            onClick={onStartRound}
            className="disabled:opacity-50 disabled:cursor-not-allowed w-full inline-flex items-center justify-center gap-2 rounded-full bg-pastel-sky text-on-pastel-sky border border-outline-variant px-6 py-3.5 font-label text-label-lg transition-opacity duration-100 ease-out hover:opacity-90 cursor-pointer"
          >
            <MaterialIcon name="play_arrow" className="text-title-lg" />
            <span>Pokreni rundu</span>
          </button>
        ) : (
          <div className="w-full rounded-full bg-surface-container-low border border-outline-variant px-6 py-3.5 flex items-center justify-center gap-2 text-on-surface-variant">
            <MaterialIcon name="hourglass_top" className="text-title-lg" />
            <span className="font-label text-label-lg">
              Čekamo domaćina da pokrene rundu...
            </span>
          </div>
        )}
      </footer>
    </div>
  );
};

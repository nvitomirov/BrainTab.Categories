import { GameLayout, StatusBanner } from '../components/GameLayout';
import { useState } from 'react';
import type { ActiveRound, Room } from '../api/rooms';
import { AVATAR_OPTIONS } from '../constants/assets';
import { t } from '../i18n';
import { categoryLabels } from '../shared/categoryLabels';
import { AvatarImage, MaterialIcon } from './BrandAndAvatars';
import { GameStandings } from './GameStandings';

type Players = NonNullable<ActiveRound['results']>['players'];
type Member = Pick<Room['members'][number], 'playerId' | 'nickname' | 'avatar' | 'isActive' | 'readyForNext'>;

interface ResultsScreenProps {
  code: string;
  roundNumber: number;
  letter: string;
  playerId: string;
  players: Players;
  members: Member[];
  columns: Room['configuration']['columns'];
  standings?: Room['standings'];
  offline?: boolean;
  pending?: boolean;
  failed?: boolean;
  onConfirm: () => void;
  home: () => void;
}

export function ResultsScreen({ code, roundNumber, letter, playerId, players, members, columns,
  standings, offline, pending, failed, onConfirm, home }: ResultsScreenProps) {
  const [selected, select] = useState(playerId);
  const player = players.find(p => p.playerId === selected) ?? players[0];
  const active = members.filter(m => m.isActive);
  const me = active.find(m => m.playerId === playerId);
  const readyCount = active.filter(m => m.readyForNext).length;
  const labels = categoryLabels(columns);
  const winners = players.filter(p => p.rank === 1);

  return (
    <GameLayout compact onHome={home}>
      <ResultsHeader code={code} roundNumber={roundNumber} letter={letter} winners={winners} />
      {offline && <StatusBanner>{t('results:reconnecting')}</StatusBanner>}
      <main className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-6 flex-1 items-start">
        <div className="min-w-0 md:col-span-5 flex flex-col gap-4">
          <section className="py-3 sm:px-3 flex flex-col gap-2">
            <h2 className="font-title text-title-md">{t('results:roundRanking')}</h2>
            <ul className="flex flex-col gap-2">
              {players.map(entry => {
                const member = members.find(m => m.playerId === entry.playerId);
                const avatar = AVATAR_OPTIONS.find(a => a.id === member?.avatar)?.id ?? 'koala';
                const isMe = entry.playerId === playerId;
                return <li key={entry.playerId}>
                  <button type="button" aria-pressed={entry.playerId === player.playerId}
                    onClick={() => select(entry.playerId)}
                    className="flex flex-wrap w-full text-left items-center gap-2 rounded-md bg-surface-container-low px-3 py-2 aria-pressed:ring-2 ring-primary">
                    <span className={entry.rank === 1 ? 'text-secondary font-bold' : 'text-on-surface-variant'}>
                      {entry.rank}.
                    </span>
                    <span className="w-8 h-8 rounded-full overflow-hidden bg-surface-variant shrink-0">
                      <AvatarImage avatar={avatar} alt={t('common:avatar', { name: entry.nickname })} />
                    </span>
                    <span className="min-w-12 flex-1 font-title text-title-md">
                      {isMe ? t('results:you', { nickname: entry.nickname }) : entry.nickname}
                    </span>
                    <strong className="font-mono text-mono-md tabular-nums text-primary">
                      {t('results:points', { count: entry.total })}
                    </strong>
                  </button>
                </li>;
              })}
            </ul>
          </section>
          {standings && <GameStandings standings={standings} playerId={playerId} members={members} />}
          <section className="py-3 sm:px-3 flex flex-col gap-2" aria-live="polite">
            <h2 className="font-title">{t('results:ready')} · {t('results:readyCount', {
              readyCount, length: active.length })}</h2>
            <ul className="flex flex-wrap gap-2">{active.map(m =>
              <li key={m.playerId} className={`rounded-full px-2 py-1 text-label-sm font-label ${m.readyForNext
                ? 'bg-success-container text-on-success-container' : 'border border-outline-variant bg-surface-container-lowest text-on-surface-variant'}`}>
                {t(m.readyForNext ? 'results:confirmed' : 'results:waiting', { nickname: m.nickname })}
              </li>)}</ul>
          </section>
        </div>
        <section className="md:col-span-7 min-w-0 py-3 sm:px-4" aria-live="polite">
          <h2 className="font-title text-title-md break-words">{player.playerId === playerId
            ? t('results:breakdown') : t('results:playerBreakdown', { nickname: player.nickname })}</h2>
          {player.cells.map(cell => <article key={cell.columnId} className="py-3 border-b border-outline-variant last:border-0">
            <div className="flex justify-between gap-3">
              <strong className="min-w-0 break-words">{labels.get(cell.columnId) ?? cell.columnId}</strong>
              <span className="font-mono text-primary shrink-0">{t('results:points', { count: cell.points })}</span>
            </div>
            {cell.answer && <p className="whitespace-pre-wrap break-words">{cell.answer}</p>}
            <small className={cell.reason === 'rejected' ? 'text-error' : 'text-on-surface-variant'}>
              {cell.reason === 'empty' ? t('results:empty') : cell.reason === 'rejected'
                ? t('results:rejected', { rejected: cell.rejectionVotes, total: cell.eligibleVoters })
                : <>{t(cell.reason === 'unique' ? (cell.points === 20 ? 'results:onlyAnswer' : 'results:unique') : 'results:duplicate')} · {t('results:votes',
                  { rejected: cell.rejectionVotes, total: cell.eligibleVoters })}</>}
            </small>
            {cell.reason === 'empty' && <p className="text-primary break-words">
              {cell.example?.trim()
                ? t('results:example', { letter, example: cell.example })
                : t('results:exampleUnavailable', { letter })}
            </p>}
          </article>)}
        </section>
      </main>
      <footer className="border-t border-outline-variant pt-4 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="underline" onClick={home}>{t('common:home')}</button>
        {me?.readyForNext ? <p role="status">
          {readyCount === active.length ? t('results:starting') : t('results:waitingOthers')}
        </p> : me && <>
          {failed && <p className="text-error" role="alert">{t('results:retry')}</p>}
          <button type="button" className="game-action w-full md:w-auto md:min-w-72 md:ml-auto bg-pastel-sky text-on-pastel-sky"
            disabled={offline || pending} onClick={onConfirm}>
            <MaterialIcon name="check_circle" className="text-title-lg" />
            {pending ? t('results:pending') : t('results:next')}
          </button>
        </>}
      </footer>
    </GameLayout>
  );
}

function ResultsHeader({ code, roundNumber, letter, winners }: {
  code: string; roundNumber: number; letter: string; winners: Players;
}) {
  const isTie = winners.length > 1;
  const winnerNames = winners.map(w => w.nickname).join(t('results:and'));
  const topScore = winners[0]?.total ?? 0;

  return <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col min-w-0">
          <span className="font-label text-label-sm text-on-surface-variant">
            {t('results:round', { roundNumber, letter })}
          </span>
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
            {t('results:title')}
          </h1>
        </div>
        <span className="font-mono text-mono-md text-primary bg-surface-container-low border border-outline-variant px-2.5 py-1 rounded-full">
          {code}
        </span>
      </div>

      <div className="rounded-lg bg-secondary-container text-on-secondary-container p-4 flex items-center gap-2">
        <MaterialIcon name="emoji_events" className="text-title-lg shrink-0" />
        <div className="flex flex-col">
          <span className="font-label text-label-lg">
            {isTie ? t('results:tie') : t('results:winner')}
          </span>
          <span className="font-body text-body-md break-words">
            {isTie
              ? t('results:tiedScore', { winnerNames, count: topScore })
              : t('results:leaderScore', { winnerNames, count: topScore })}
          </span>
        </div>
      </div>

  </>;
}

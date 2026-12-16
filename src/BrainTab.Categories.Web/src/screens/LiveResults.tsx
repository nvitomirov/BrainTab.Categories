import { useState } from 'react';
import { ApiError } from '../api/http';
import { confirmNextRound, type ActiveRound, type Room } from '../api/rooms';
import { t } from '../i18n';
import { ResultsHeader } from './ResultsScreen';

type Props = {
  recovering: boolean;
  room: Room;
  round: ActiveRound;
  results: NonNullable<ActiveRound['results']>;
  home: () => void;
  expire: () => void;
  refresh: () => void;
};

export function LiveResults({ room, round, results, home, expire, refresh, recovering }: Props) {
  const [commandId] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const members = room.members.filter(m => m.isActive);
  const ready = members.some(m => m.playerId === room.currentPlayerId && m.readyForNext);
  async function confirm() {
    if (recovering) return;
    setPending(true);
    setFailed(false);
    try {
      await confirmNextRound(room, round.roundId, commandId);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return expire();
      setFailed(true);
    } finally {
      setPending(false);
      refresh();
    }
  }
  const [selected, select] = useState(room.currentPlayerId);
  const player = results.players.find(p => p.playerId === selected) ?? results.players[0];
  const topWinners = results.players.filter(p => p.rank === 1)
    .map(p => ({ playerId: p.playerId, nickname: p.nickname, totalScore: p.total }));
  const labels = new Map(room.configuration.columns.map(c => [c.id, c.name]));
  return <main className="lined-paper max-w-4xl mx-auto rounded-lg border-2 border-outline-variant p-5 flex flex-col gap-5">
    <ResultsHeader code={room.roomCode} results={{ roundNumber: round.number, letter: round.letter, topWinners }} />
    <div className="grid md:grid-cols-2 gap-6">
      <section>
        <h2 className="font-title text-title-md mb-3">{t('results:roundRanking')}</h2>
        {results.players.map(p => <button key={p.playerId} onClick={() => select(p.playerId)}
          aria-pressed={player.playerId === p.playerId}
          className="flex w-full justify-between gap-2 p-3 mb-2 rounded-lg bg-surface-container-low aria-pressed:ring-2 ring-primary">
          <span className="truncate">{p.rank}. {p.nickname}</span>
          <strong className="shrink-0">{t('results:points', { count: p.total })}</strong>
        </button>)}
      </section>
      <section aria-live="polite">
        <h2 className="font-title text-title-md">{player.playerId === room.currentPlayerId
          ? t('results:breakdown') : player.nickname}</h2>
        {player.cells.map(cell => <article key={cell.columnId} className="py-3 border-b border-outline-variant">
          <div className="flex justify-between gap-3">
            <strong>{labels.get(cell.columnId) ?? cell.columnId}</strong>
            <span className="font-mono text-primary">{t('results:points', { count: cell.points })}</span>
          </div>
          <p className="whitespace-pre-wrap break-words">{cell.answer}</p>
          <small>{cell.reason === 'empty' ? t('results:empty') : cell.reason === 'rejected'
            ? t('results:rejected', { rejected: cell.rejectionVotes, total: cell.eligibleVoters })
            : <>{cell.reason === 'unique' ? t('results:unique') : t('results:duplicate')} · {t('results:votes',
              { rejected: cell.rejectionVotes, total: cell.eligibleVoters })}</>}</small>
        </article>)}
      </section>
    </div>
    <section className="border-t border-outline-variant pt-4" aria-live="polite">
      <h2 className="font-title">{t('results:ready')} · {t('results:readyCount', {
        readyCount: members.filter(m => m.readyForNext).length, length: members.length })}</h2>
      <ul className="flex flex-wrap gap-3 py-3">{members.map(m => <li key={m.playerId}>
        {t(m.readyForNext ? 'results:confirmed' : 'results:waiting', { nickname: m.nickname })}
      </li>)}</ul>
      {ready ? <p>{t('results:waitingOthers')}</p> : <>
        {failed && <p role="alert">{t('results:retry')}</p>}
        <button className="rounded-lg bg-primary text-on-primary px-5 py-3 disabled:opacity-60"
          disabled={pending || recovering} onClick={() => void confirm()}>{t('results:next')}</button>
      </>}
    </section>
    <button onClick={home} className="underline self-start">{t('common:home')}</button>
  </main>;
}

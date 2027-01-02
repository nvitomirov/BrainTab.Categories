import type { Room } from '../api/rooms';
import { t } from '../i18n';

type Props = {
  standings: NonNullable<Room['standings']>;
  playerId: string;
  members: Pick<Room['members'][number], 'playerId' | 'isActive'>[];
};

export function GameStandings({ standings, playerId, members }: Props) {
  return <section className="py-3 sm:px-3 flex flex-col gap-2" aria-label={t('results:gameRanking')}>
    <h2 className="font-title text-title-md">{t('results:gameRanking')}</h2>
    {standings.length === 0 ? <p>{t('results:noScoredRounds')}</p> :
      <ol className="flex flex-col gap-2">
        {standings.map(entry => <li key={entry.playerId}
          className="flex flex-wrap items-center gap-2 rounded-md bg-surface-container-low px-3 py-2">
          <span className={entry.rank === 1 ? 'text-secondary font-bold' : 'text-on-surface-variant'}>{entry.rank}.</span>
          <span className="min-w-12 flex-1 font-title break-words">
            {entry.playerId === playerId ? t('results:you', { nickname: entry.nickname }) : entry.nickname}
            {members.some(m => m.playerId === entry.playerId && !m.isActive) && <small className="block text-on-surface-variant">{t('results:leftRoom')}</small>}
          </span>
          <strong className="font-mono text-mono-md tabular-nums text-primary">{t('results:points', { count: entry.total })}</strong>
        </li>)}
      </ol>}
  </section>;
}

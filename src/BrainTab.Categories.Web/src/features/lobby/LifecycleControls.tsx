import { ApiError } from '../../api/http';
import { useEffect, useState } from 'react';
import { changeMembership, type Room } from '../../api/rooms';
import { t } from '../../i18n';

type Props = {
  recovering: boolean;
  room: Room;
  action: 'finish' | 'leave' | null;
  choose: (action: Props['action']) => void;
  home: () => void;
  expire: () => void;
  refresh: (reason?: unknown) => void;
};

export function LifecycleControls({ room, action, choose, home, refresh, recovering, expire }: Props) {
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ids] = useState(() => ({ leave: crypto.randomUUID(), finish: crypto.randomUUID() }));
  const active = room.members.filter(m => m.isActive);
  const waiting = active.some(m => m.reconnectDeadline);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  async function confirm() {
    if (!action || busy || recovering) return;
    setBusy(true);
    setFailed(false);
    try {
      await changeMembership(room.roomCode, action, ids[action]);
      choose(null);
      if (action === 'leave') home();
      else refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return expire();
      if (error instanceof ApiError && error.code === 'INACTIVE_GAME_TAB') return;
      setFailed(true);
      refresh(error);
    } finally {
      setBusy(false);
    }
  }
  return <aside className="lined-paper mx-auto mb-2 max-w-md md:max-w-4xl rounded-lg border border-outline-variant px-4 py-2 wrap-anywhere">
    <div className="flex flex-wrap gap-x-5 gap-y-2 justify-end text-label-lg">
      {room.hostPlayerId === room.currentPlayerId && ['answering', 'reviewing', 'results'].includes(room.phase) &&
        <button className="underline text-error" onClick={() => choose('finish')}>{t('lobby:finishGame')}</button>}
      <button className="underline" onClick={() => choose('leave')}>{t('lobby:leave')}</button>
    </div>
    <div aria-live="polite">
      {room.members.map(m => m.status === 'disconnected' && m.reconnectDeadline
        ? <p key={m.playerId}>{t('lobby:lostConnection', { name: m.nickname,
          seconds: Math.max(0, Math.ceil((Date.parse(m.reconnectDeadline) - now) / 1000)) })}</p>
        : !m.isActive && <p key={m.playerId}>{t('lobby:departed', { name: m.nickname })}</p>)}
      {active.length === 1 && room.phase === 'results' && <p>{t('lobby:waitPlayer', { code: room.roomCode })}</p>}
    </div>
    {action && <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <section role="alertdialog" aria-modal="true" aria-labelledby="lifecycle-title"
        className="rounded-lg bg-surface p-6 shadow-lg max-w-md">
        <h2 id="lifecycle-title" className="font-title text-title-md">
          {action === 'finish' ? t('lobby:endQuestion') : t('lobby:leaveQuestion')}
        </h2>
        {failed && <p role="alert">{t('common:retry')}</p>}
        <div className="flex gap-4 justify-end mt-5">
          <button autoFocus disabled={busy} onClick={() => { choose(null); setFailed(false); }}>{t('lobby:cancelAction')}</button>
          <button disabled={busy || recovering} className="rounded-lg px-4 py-2 bg-primary text-on-primary"
            onClick={() => void confirm()}>{t('lobby:confirmAction')}</button>
        </div>
      </section>
    </div>}
  </aside>;
}

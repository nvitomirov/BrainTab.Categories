import { ApiError } from '../../api/http';
import { useEffect, useRef, useState } from 'react';
import { changeMembership, type Room } from '../../api/rooms';
import { t } from '../../i18n';
import { secondsUntil } from '../../shared/serverClock';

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
  const [, setTick] = useState(0);
  const dialog = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const previousMembers = useRef(new Map<string, { active: boolean; status: string }>());
  const previousPhase = useRef(room.phase);
  const [ids] = useState(() => ({ leave: crypto.randomUUID(), finish: crypto.randomUUID() }));
  const active = room.members.filter(m => m.isActive);
  const waiting = active.some(m => m.reconnectDeadline);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setTick(tick => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  useEffect(() => {
    const messages: string[] = [];
    const next = new Map<string, { active: boolean; status: string }>();
    for (const member of room.members) {
      const current = { active: member.isActive, status: member.status };
      const previous = previousMembers.current.get(member.playerId);
      next.set(member.playerId, current);
      if (member.status === 'disconnected' && previous?.status !== 'disconnected')
        messages.push(t('lobby:lostConnectionAnnouncement', { name: member.nickname }));
      else if (member.status === 'connected' && previous?.status === 'disconnected')
        messages.push(t('lobby:connectionRestored', { name: member.nickname }));
      else if (!member.isActive && previous?.active)
        messages.push(t('lobby:departed', { name: member.nickname }));
    }
    if (previousPhase.current !== room.phase)
      messages.push(t('lobby:phaseChanged'));
    previousMembers.current = next;
    previousPhase.current = room.phase;
    if (messages.length > 0) setAnnouncement(messages.join(' '));
  }, [room.members, room.phase]);
  function cancel() {
    if (busy) return;
    choose(null);
    setFailed(false);
  }
  function onDialogKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      if (!busy) cancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ) ?? []);
    if (controls.length === 0) {
      event.preventDefault();
      return;
    }
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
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
  return <>
    <div aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</div>
    <div className="empty:hidden game-message">
      {room.members.map(m => m.status === 'disconnected' && m.reconnectDeadline
        ? <p key={m.playerId}>{t('lobby:lostConnection', { name: m.nickname,
          seconds: secondsUntil(Date.parse(m.reconnectDeadline), room.clock?.offsetMs) })}</p>
        : !m.isActive && <p key={m.playerId}>{t('lobby:departed', { name: m.nickname })}</p>)}
      {active.length === 1 && room.phase === 'results' && <p>{t('lobby:waitPlayer', { code: room.roomCode })}</p>}
    </div>
    {action && <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <section ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby="lifecycle-title"
        onKeyDown={onDialogKeyDown}
        className="rounded-lg bg-surface p-6 shadow-lg max-w-md">
        <h2 id="lifecycle-title" className="font-title text-title-md">
          {action === 'finish' ? t('lobby:endQuestion') : t('lobby:leaveQuestion')}
        </h2>
        {failed && <p role="alert">{t('common:retry')}</p>}
        <div className="flex gap-4 justify-end mt-5">
          <button autoFocus disabled={busy} onClick={cancel}>{t('lobby:cancelAction')}</button>
          <button disabled={busy || recovering} className="rounded-lg px-4 py-2 bg-primary text-on-primary"
            onClick={() => void confirm()}>{t('lobby:confirmAction')}</button>
        </div>
      </section>
    </div>}
  </>;
}

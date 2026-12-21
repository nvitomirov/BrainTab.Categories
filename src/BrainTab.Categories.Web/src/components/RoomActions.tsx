import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';

type RoomActions = {
  leave: (trigger: HTMLButtonElement) => void;
  finish?: (trigger: HTMLButtonElement) => void;
};

export const RoomActionsContext = createContext<RoomActions | null>(null);

export function RoomOptions({ timed }: { timed: boolean }) {
  const actions = useContext(RoomActionsContext);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  if (!actions) return null;

  const { leave, finish } = actions;
  function select(action: RoomActions['leave']) {
    setOpen(false);
    if (trigger.current) action(trigger.current);
  }

  return <div ref={container} className={"relative shrink-0 items-center self-stretch " + (timed ? 'hidden md:flex' : 'flex')}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
    <button type="button" ref={trigger} aria-label={t('lobby:options')} aria-expanded={open}
      className="flex size-11 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-low aria-expanded:bg-surface-container-low"
      onClick={() => setOpen(!open)}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
        {[5, 12, 19].map(x => <circle key={x} cx={x} cy="12" r="1.8" />)}
      </svg>
    </button>
    {open && <div className="absolute right-0 top-full z-50 mt-[17px] w-56 rounded-[14px] border border-outline-variant bg-surface p-1.5 shadow-lg">
      <button type="button" className="room-option hover:bg-surface-container-low" onClick={() => select(leave)}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none">
          <path d="M11 4H4v16h7M10 12h11m-5-5 5 5-5 5" />
        </svg>
        {t('lobby:leave')}
      </button>
      {finish && <>
        <div className="mx-3 my-1 border-t border-outline-variant" />
        <button type="button" className="room-option text-error hover:bg-error-container/40"
          onClick={() => select(finish)}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
            <rect x="8" y="8" width="8" height="8" rx="1" />
          </svg>
          <span><span>{t('lobby:finishGame')}</span>
            <span className="block text-label-sm text-on-surface-variant">{t('lobby:everyone')}</span>
          </span>
        </button>
      </>}
    </div>}
  </div>;
}

export function MobileRoomActions() {
  const actions = useContext(RoomActionsContext);
  if (!actions) return null;
  return <div className="ml-auto flex items-center justify-end gap-1.5 whitespace-nowrap md:hidden">
    <button type="button" className="room-pill border-outline-variant text-on-surface"
      aria-label={t('lobby:leave')} onClick={event => actions.leave(event.currentTarget)}>
      <span className="max-[366px]:hidden">{t('lobby:leave')}</span>
      <span className="min-[366px]:hidden">{t('lobby:leaveShort')}</span>
    </button>
    {actions.finish && <button type="button" className="room-pill border-error/40 text-error"
      onClick={event => actions.finish?.(event.currentTarget)}>{t('lobby:finishShort')}</button>}
  </div>;
}

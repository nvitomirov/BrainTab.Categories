import { discardDraft } from '../round/draftStorage';
import { logger } from '../../observability/logger';
import { t } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createProfile, getProfile, renewSession, type ParticipantProfile, type PlayerProfile } from '../../api/profile';
import { ApiError, type ErrorCode } from '../../api/http';

type SessionStatus = 'loading' | 'anonymous' | 'saving' | 'ready' | 'error';

export function useSession() {
  const [profile, setProfile] = useState<ParticipantProfile | null>(null);
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [error, setError] = useState<ErrorCode | 'RENEW_FAILED' | 'PROFILE_FAILED' | null>(null);
  const requestVersion = useRef(0);
  const saving = useRef(false);

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [wake] = useState(() => new EventTarget());
  const [checking, setChecking] = useState(false);
  const [activeVersion, setActiveVersion] = useState(0);

  const expireVersion = useCallback((version: number) => {
    if (version !== requestVersion.current) return;
    setChecking(false);
    discardDraft();
    logger.info('session.expired');
    requestVersion.current++;
    setProfile(null);
    setStatus('anonymous');
    setError('SESSION_EXPIRED');
    setExpiresAt(null);
  }, []);

  // A late command from a previous session must not expire the current player.
  const expire = useCallback(() => expireVersion(activeVersion), [activeVersion, expireVersion]);

  const reload = useCallback(async () => {
    const version = ++requestVersion.current;
    setStatus('loading');
    setError(null);
    try {
      const restored = await getProfile();
      if (version !== requestVersion.current) return;
      const renewed = restored ? await renewSession() : null;
      if (version !== requestVersion.current) return;
      if (renewed && renewed.participant.playerId !== restored?.playerId) return expireVersion(version);
      setActiveVersion(version);
      setExpiresAt(renewed ? Date.parse(renewed.expiresAt) : null);
      if (renewed) logger.info('session.restored');
      if (!restored) discardDraft();
      setProfile(renewed?.participant ?? null);
      setStatus(restored ? 'ready' : 'anonymous');
    } catch (cause) {
      if (version !== requestVersion.current) return;
      setError(cause instanceof ApiError ? cause.code : 'UNKNOWN');
      if (cause instanceof ApiError && cause.status === 401) return expireVersion(version);
      setStatus('error');
    }
  }, [expireVersion]);

  useEffect(() => {
    if (status !== 'ready') return;
    // New profiles receive a seven-day cookie. Restored sessions include an explicit deadline.
    const day = 86_400_000;
    const delay = expiresAt ? Math.max(1000, (expiresAt - Date.now()) / 2) : day;
    let cancelled = false;
    let pending = false;
    let recovering = false;
    const checkTime = () => ({ wall: Date.now(), monotonic: performance.now() });
    let lastCheck = checkTime();
    let timer = window.setTimeout(refresh, Math.min(day, delay));
    const current = () => !cancelled && activeVersion === requestVersion.current;

    function onWake(event: Event) {
      if (!current() || document.hidden) return;
      // A device clock adjustment can hide elapsed time. Skip only when both clocks agree the check is recent.
      const elapsed = Date.now() - lastCheck.wall;
      const recent = elapsed >= 0 && elapsed < 15_000 && performance.now() - lastCheck.monotonic < 15_000;
      if (event.type !== 'online' && !('persisted' in event && event.persisted)
        && recent && !pending) return;
      if (!recovering) {
        recovering = true;
        setChecking(true);
        logger.info('session.resume_started');
      }
      void refresh();
    }

    async function refresh() {
      if (!current() || pending) return;
      pending = true;
      window.clearTimeout(timer);
      lastCheck = checkTime();
      try {
        const renewed = await renewSession();
        if (!current()) return;
        if (renewed.participant.playerId !== profile?.playerId) return expire();
        setProfile(renewed.participant);
        setExpiresAt(Date.parse(renewed.expiresAt));
        setError(null);
        if (recovering) {
          wake.dispatchEvent(new Event('resume'));
          setChecking(false);
          logger.info('session.resume_completed');
        }
      } catch (cause) {
        if (!current()) return;
        if (cause instanceof ApiError && cause.status === 401) return expire();
        if (recovering) logger.warn('session.resume_failed');
        setError('RENEW_FAILED');
        timer = window.setTimeout(refresh, 60_000);
      } finally {
        pending = false;
      }
    }

    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    window.addEventListener('online', onWake);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [expiresAt, status, profile, expire, activeVersion, wake]);

  useEffect(() => {
    void reload();
    return () => { requestVersion.current++; };
  }, [reload]);

  const save = async (draft: PlayerProfile): Promise<ParticipantProfile | null> => {
    if (profile) return profile;
    if (saving.current) return null;
    saving.current = true;
    const version = ++requestVersion.current;
    setStatus('saving');
    setError(null);
    try {
      const created = await createProfile(draft);
      if (version !== requestVersion.current) return null;
      setActiveVersion(version);
      setProfile(created);
      setStatus('ready');
      return created;
    } catch (cause) {
      if (version !== requestVersion.current) return null;
      setError(cause instanceof ApiError ? cause.code : 'PROFILE_FAILED');
      setStatus('anonymous');
      return null;
    } finally {
      saving.current = false;
    }
  };

  return { profile, status, wake, checking, error: error && t(`errors:${error}`), reload, save, expire };
}

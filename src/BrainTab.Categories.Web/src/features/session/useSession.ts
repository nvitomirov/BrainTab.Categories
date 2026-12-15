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
  const expire = useCallback(() => {
    logger.info('session.expired');
    requestVersion.current++;
    setProfile(null);
    setStatus('anonymous');
    setError('SESSION_EXPIRED');
    setExpiresAt(null);
  }, []);

  const reload = useCallback(async () => {
    const version = ++requestVersion.current;
    setStatus('loading');
    setError(null);
    try {
      const restored = await getProfile();
      if (version !== requestVersion.current) return;
      const renewed = restored ? await renewSession() : null;
      if (version !== requestVersion.current) return;
      setExpiresAt(renewed ? Date.parse(renewed.expiresAt) : null);
      if (renewed) logger.info('session.restored');
      setProfile(renewed?.participant ?? null);
      setStatus(restored ? 'ready' : 'anonymous');
    } catch (cause) {
      if (version !== requestVersion.current) return;
      setError(cause instanceof ApiError ? cause.code : 'UNKNOWN');
      if (cause instanceof ApiError && cause.status === 401) return expire();
      setStatus('error');
    }
  }, [expire]);

  useEffect(() => {
    if (status !== 'ready') return;
    // New profiles receive a seven-day cookie. Restored sessions include an explicit deadline.
    const day = 86_400_000;
    const delay = expiresAt ? Math.max(1000, (expiresAt - Date.now()) / 2) : day;
    let cancelled = false;
    async function refresh() {
      try {
        const renewed = await renewSession();
        if (cancelled) return;
        if (renewed.participant.playerId !== profile?.playerId) return expire();
        setProfile(renewed.participant);
        setExpiresAt(Date.parse(renewed.expiresAt));
        setError(null);
      } catch (cause) {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.status === 401) return expire();
        setError('RENEW_FAILED');
        timer = window.setTimeout(refresh, 60_000);
      }
    }
    let timer = window.setTimeout(refresh, Math.min(day, delay));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [expiresAt, status, profile, expire]);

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

  return { profile, status, error: error && t(`errors:${error}`), reload, save, expire };
}

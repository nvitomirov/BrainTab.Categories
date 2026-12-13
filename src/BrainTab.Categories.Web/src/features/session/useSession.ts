import { useCallback, useEffect, useRef, useState } from 'react';
import { createProfile, getProfile, type ParticipantProfile, type PlayerProfile } from '../../api/profile';

type SessionStatus = 'loading' | 'anonymous' | 'saving' | 'ready' | 'error';

export function useSession() {
  const [profile, setProfile] = useState<ParticipantProfile | null>(null);
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const saving = useRef(false);

  const reload = useCallback(async () => {
    const version = ++requestVersion.current;
    setStatus('loading');
    setError(null);
    try {
      const restored = await getProfile();
      if (version !== requestVersion.current) return;
      setProfile(restored);
      setStatus(restored ? 'ready' : 'anonymous');
    } catch (cause) {
      if (version !== requestVersion.current) return;
      setError(cause instanceof Error ? cause.message : 'Server nije dostupan.');
      setStatus('error');
    }
  }, []);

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
      setError(cause instanceof Error ? cause.message : 'Profil nije sačuvan.');
      setStatus('anonymous');
      return null;
    } finally {
      saving.current = false;
    }
  };

  return { profile, status, error, reload, save };
}

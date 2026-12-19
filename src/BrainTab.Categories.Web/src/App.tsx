import { PlayerContext } from './components/GameLayout';
import { useTranslation } from 'react-i18next';
import { t } from './i18n';
import { useState } from 'react';
import { BrowserRouter, useLocation, useMatch, useNavigate } from 'react-router';
import { useSession } from './features/session/useSession';
import { HomeScreen, type Destination } from './screens/HomeScreen';
import { LobbyRoutes } from './features/lobby/LobbyRoutes';
import type { PlayerProfile } from './api/profile';

export default function App() {
  return <BrowserRouter><SessionRoutes /></BrowserRouter>;
}

function SessionRoutes() {
  useTranslation();
  const session = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const invitation = useMatch('/join/:code')?.params.code ?? null;
  const [draft, setDraft] = useState<PlayerProfile>({ nickname: '', avatar: 'koala' });

  async function identify(next: Destination) {
    const profile = await session.save(draft);
    if (!profile || next === 'resume' || next === pathname) return;
    if (next === '/join' && invitation) return;
    navigate(next);
  }

  if (session.status === 'loading' || session.status === 'error') {
    return <main className="lined-paper max-w-md mx-auto p-6 rounded-lg">
      {session.error ? <>
        <p role="alert">{session.error}</p>
        <button type="button" onClick={() => void session.reload()}>{t('common:retry')}</button>
      </> : <p role="status">{t('profile:loading')}</p>}
    </main>;
  }

  if (!session.profile || pathname === '/') {
    return <fieldset disabled={session.checking || session.status === 'saving'} className="border-0 p-0 m-0 min-w-0">
      <HomeScreen profile={session.profile ?? draft} profileReadOnly={session.profile !== null}
        onProfileChange={setDraft} invitedRoomCode={invitation} error={session.error}
        saving={session.status === 'saving'} onContinue={next => void identify(next)} />
    </fieldset>;
  }

  return <PlayerContext value={session.profile}>
    {session.error && <p role="alert" className="game-message text-error">{session.error}</p>}
    <LobbyRoutes key={session.profile.playerId} expire={session.expire} wake={session.wake} checking={session.checking} />
  </PlayerContext>;
}

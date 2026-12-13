import { useState } from 'react';
import { BrowserRouter, useLocation, useMatch, useNavigate } from 'react-router';
import { useSession } from './features/session/useSession';
import { HomeScreen } from './screens/HomeScreen';
import { LobbyRoutes } from './features/lobby/LobbyRoutes';
import type { PlayerProfile } from './api/profile';

export default function App() {
  return <BrowserRouter><SessionRoutes /></BrowserRouter>;
}

function SessionRoutes() {
  const session = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const invitation = useMatch('/join/:code')?.params.code ?? null;
  const [draft, setDraft] = useState<PlayerProfile>({ nickname: '', avatar: 'koala' });

  async function identify(next: string) {
    const profile = await session.save(draft);
    if (profile && pathname === '/') navigate(next);
  }

  if (session.status === 'loading' || session.status === 'error') {
    return <main className="lined-paper max-w-md mx-auto p-6 rounded-lg">
      {session.error ? <>
        <p role="alert">{session.error}</p>
        <button type="button" onClick={() => void session.reload()}>Pokušaj ponovo</button>
      </> : <p role="status">Učitavanje profila…</p>}
    </main>;
  }

  return <>
    {session.error && <p role="alert" className="text-error p-3">{session.error}</p>}
    {(!session.profile || pathname === '/') ? <fieldset disabled={session.status === 'saving'} className="border-0 p-0 m-0 min-w-0">
      {session.status === 'saving' && <p role="status">Čuvanje profila…</p>}
      <HomeScreen
        profile={session.profile ?? draft}
        profileReadOnly={session.profile !== null}
        onProfileChange={setDraft}
        invitedRoomCode={invitation}
        onGoCreate={() => void identify('/create')}
        onGoJoin={() => void identify('/join')}
        onJoinInvited={() => void identify('/join')}
      />
    </fieldset> : <LobbyRoutes key={session.profile.playerId} expire={session.expire} />}
  </>;
}

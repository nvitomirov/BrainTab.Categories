import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router';
import { useSession } from './features/session/useSession';
import { HomeScreen } from './screens/HomeScreen';
import { CreateRoomScreen } from './screens/CreateRoomScreen';
import { JoinRoomScreen } from './screens/JoinRoomScreen';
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
  const [notice, setNotice] = useState<string | null>(null);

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
    {notice && <p role="status">{notice}</p>}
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
    </fieldset> : <Routes>
      <Route path="/create" element={<CreateRoomScreen serverError={null} onBack={() => navigate('/')}
        onCreateRoom={() => setNotice('Pravljenje soba još nije dostupno.')} />} />
      <Route path="/join/:code?" element={<JoinRoomScreen onBack={() => navigate('/')}
        initialCode={invitation ?? ''} onGoCreate={() => navigate('/create')}
        onJoinRoom={() => setNotice('Pridruživanje sobama još nije dostupno.')}
        serverError={null} onClearError={() => setNotice(null)} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>}
  </>;
}

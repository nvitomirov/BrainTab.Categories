import { useState } from 'react';
import { useSession } from './features/session/useSession';
import { HomeScreen } from './screens/HomeScreen';
import { CreateRoomScreen } from './screens/CreateRoomScreen';
import { JoinRoomScreen } from './screens/JoinRoomScreen';
import type { PlayerProfile } from './api/profile';

export default function App() {
  const session = useSession();
  const [draft, setDraft] = useState<PlayerProfile>({ nickname: '', avatar: 'koala' });
  const [screen, setScreen] = useState<'home' | 'create' | 'join'>('home');
  const [notice, setNotice] = useState<string | null>(null);
  const invitation = window.location.pathname.match(/^\/join\/([^/]+)\/?$/)?.[1] ?? null;

  async function navigate(next: 'create' | 'join') {
    if (await session.save(draft)) setScreen(next);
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
    {notice && <p role="status" className="p-3">{notice}</p>}
    {screen === 'home' && <fieldset disabled={session.status === 'saving'} className="border-0 p-0 m-0 min-w-0">
      {session.status === 'saving' && <p role="status">Čuvanje profila…</p>}
      <HomeScreen
        profile={session.profile ?? draft}
        profileReadOnly={session.profile !== null}
        onProfileChange={setDraft}
        invitedRoomCode={invitation}
        onGoCreate={() => void navigate('create')}
        onGoJoin={() => void navigate('join')}
        onJoinInvited={() => void navigate('join')}
      />
    </fieldset>}
    {screen === 'create' && <CreateRoomScreen serverError={null} onBack={() => setScreen('home')}
      onCreateRoom={() => setNotice('Pravljenje soba još nije dostupno.')} />}
    {screen === 'join' && <JoinRoomScreen onBack={() => setScreen('home')}
      initialCode={invitation ?? ''} onGoCreate={() => setScreen('create')}
      onJoinRoom={() => setNotice('Pridruživanje sobama još nije dostupno.')}
      serverError={null} onClearError={() => setNotice(null)} />}
  </>;
}

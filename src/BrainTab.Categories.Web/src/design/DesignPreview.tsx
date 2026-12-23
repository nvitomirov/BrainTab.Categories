import { RoomActionsContext } from '../components/RoomActions';
import { useTranslation } from 'react-i18next';
import { catalog } from './previewLanguages';
import { PlayerContext } from '../components/GameLayout';
import { HomeScreen } from '../screens/HomeScreen';
import { CreateRoomScreen } from '../screens/CreateRoomScreen';
import { JoinRoomScreen } from '../screens/JoinRoomScreen';
import { WaitingRoomScreen } from '../screens/WaitingRoomScreen';
import { RoundScreen } from '../screens/RoundScreen';
import { useCountdown } from '../hooks/useCountdown';
import { VotingCard, VotingScreen } from '../screens/VotingScreen';
import { ResultsScreen } from '../screens/ResultsScreen';
import type { RoomStateView } from '../shared/gameTypes';

export const previewScreens = ['home', 'create', 'join', 'waiting', 'round', 'voting', 'results',
  'home-first', 'waiting-full', 'round-offline', 'voting-closed', 'results-tie'];
const noop = () => {};

// Presentation fixtures are independent of API contracts and game rules.
function previewRoom(): RoomStateView {
  const player = { id: 'preview-host', nickname: 'Ana', avatar: 'fox' as const,
    isHost: true, connected: true, score: 10, readyForNext: false, submittedRound: false };
  return {
    code: 'ABC123', maxSeats: 4, roundDurationSec: 90, categories: ['Grad'],
    phase: 'lobby', roundNumber: 1, letter: 'B', phaseEndsAt: Date.now() + 60_000,
    serverNow: Date.now(), hostId: player.id,
    players: [player, { ...player, id: 'preview-guest', nickname: 'Iva', avatar: 'koala', isHost: false }],
    myAnswers: { Grad: 'Beograd' },
  };
}

export function DesignPreview({ screen }: { screen: string }) {
  const room = previewRoom();
  if (screen === 'waiting-full') {
    room.maxSeats = 8;
    const names = ['Aleksandra Petrović', 'Ljubomir', 'Đorđe', 'Snežana', 'Nikola', 'Anđelija'];
    names.forEach((nickname, index) => room.players.push({
      ...room.players[1], id: 'guest-' + index, nickname, connected: index !== 2,
    }));
  }
  if (screen === 'round-offline') {
    room.categories = ['Grad', 'Država', 'Planina', 'Životinja', 'Biljka', 'Predmet', 'Znamenitost ili spomenik'];
  }
  const playerId = room.hostId;
  return <PlayerContext value={room.players[0]}>
    <RoomActionsContext value={/^(waiting|round|voting|results)/.test(screen)
      ? { leave: noop, finish: screen.startsWith('waiting') ? undefined : noop } : null}>
      <PreviewContent screen={screen} room={room} playerId={playerId} />
    </RoomActionsContext>
  </PlayerContext>;
}

function PreviewContent({ screen, room, playerId }: { screen: string; room: RoomStateView; playerId: string }) {
  useTranslation();
  const offline = screen === 'round-offline';
  const countdown = useCountdown(offline || screen === 'round' ? room.phaseEndsAt : null, 0);
  const closed = screen === 'voting-closed';
  const tie = screen === 'results-tie';
  switch (screen) {
    case 'home-first': return <HomeScreen profile={{ nickname: '', avatar: 'koala' }} onProfileChange={noop}
      invitedRoomCode={null} profileReadOnly={false} onContinue={noop} />;
    case 'create': return <CreateRoomScreen onBack={noop} onCreateRoom={noop} serverError={null}
      languages={catalog} />;
    case 'join': return <JoinRoomScreen onBack={noop} onGoCreate={noop} onJoinRoom={noop}
      serverError={null} onClearError={noop} />;
    case 'waiting-full':
    case 'waiting': return <WaitingRoomScreen room={{
      ...room, gameLanguage: catalog[0].locale, alphabet: catalog[0].alphabet,
      categories: room.categories.map(name => ({ id: name, name })),
    }} playerId={playerId} onLeave={noop} onStartRound={noop} />;
    case 'round-offline':
    case 'round': return <RoundScreen room={{ ...room, phase: 'answering' }} playerId={playerId}
      pendingColumns={new Set(offline ? Object.keys(room.myAnswers) : [])}
      connectionStatus={offline ? 'reconnecting' : 'connected'} autosaveState={offline ? 'idle' : 'saved'} countdown={countdown}
      onUpdateAnswer={noop} onFinishEarly={noop} />;
    case 'voting-closed':
    case 'voting': return <VotingScreen letter={room.letter} category="Grad" position={1}
      total={1} duration={20} closed={closed} formatted={closed ? '00:00' : '00:20'}>
      {room.players.map(player => <VotingCard key={player.id} nickname={player.nickname} avatar={player.avatar}
        own={player.id === playerId} text={player.id === playerId ? 'Beograd' : 'Beč'}
        vote={closed && player.id !== playerId ? true : null} disabled={closed || player.id === playerId} onVote={noop} />)}
    </VotingScreen>;
    case 'results-tie':
    case 'results': return <ResultsScreen code={room.code} roundNumber={room.roundNumber}
      letter={room.letter} playerId={playerId} columns={[{ id: 'city', name: 'Grad' }]}
      members={room.players.map(p => ({ playerId: p.id, nickname: p.nickname, avatar: p.avatar,
        isActive: p.connected, readyForNext: p.readyForNext }))}
      players={room.players.map((p, index) => ({ playerId: p.id, nickname: p.nickname,
        total: index && !tie ? 0 : 10, rank: tie ? 1 : index + 1,
        cells: [{ columnId: 'city', answer: index ? (tie ? 'Beč' : '') : 'Beograd',
          points: index && !tie ? 0 : 10, reason: index && !tie ? 'empty' : 'unique', rejectionVotes: 0, eligibleVoters: 1,
          example: index && !tie ? 'Berlin' : null }] }))}
      onConfirm={noop} home={noop} />;
    default: return <HomeScreen profile={{ nickname: 'Ana', avatar: 'fox' }} onProfileChange={noop}
      invitedRoomCode={null} profileReadOnly onContinue={noop} />;
  }
}

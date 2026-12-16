import { HomeScreen } from '../screens/HomeScreen';
import { CreateRoomScreen } from '../screens/CreateRoomScreen';
import { JoinRoomScreen } from '../screens/JoinRoomScreen';
import { WaitingRoomScreen } from '../screens/WaitingRoomScreen';
import { RoundScreen } from '../screens/RoundScreen';
import { VotingCard, VotingScreen } from '../screens/VotingScreen';
import { ResultsScreen } from '../screens/ResultsScreen';
import type { RoomStateView } from '../shared/gameTypes';

export const previewScreens = ['home', 'create', 'join', 'waiting', 'round', 'voting', 'results'];
const noop = () => {};

// Presentation fixtures are independent of API contracts and game rules.
function previewRoom(): RoomStateView {
  const player = { id: 'preview-host', nickname: 'Ana', avatar: 'fox' as const,
    isHost: true, connected: true, score: 10, readyForNext: false, submittedRound: false };
  return {
    code: 'PREVIEW', maxSeats: 4, roundDurationSec: 90, categories: ['Grad'],
    phase: 'lobby', roundNumber: 1, letter: 'B', phaseEndsAt: Date.now() + 60_000,
    serverNow: Date.now(), hostId: player.id,
    players: [player, { ...player, id: 'preview-guest', nickname: 'Iva', avatar: 'koala', isHost: false }],
    myAnswers: { Grad: 'Beograd' },
    results: {
      roundNumber: 1, letter: 'B', categories: ['Grad'],
      examplesByCategory: { Grad: 'Berlin' },
      breakdownByPlayer: { [player.id]: { Grad: {
        playerId: player.id, nickname: player.nickname, answer: 'Beograd', normalizedAnswer: 'beograd',
        validLetter: true, rejected: false, rejectVotes: 0, eligibleVoters: 1,
        points: 10, reason: 'unique', sharedWith: [],
      } } },
      leaderboard: [{ playerId: player.id, nickname: player.nickname, avatar: player.avatar,
        totalScore: 10, roundScore: 10, rank: 1 }],
      topWinners: [{ playerId: player.id, nickname: player.nickname, totalScore: 10 }],
    },
  };
}

export function DesignPreview({ screen }: { screen: string }) {
  const room = previewRoom();
  const playerId = room.hostId;
  switch (screen) {
    case 'create': return <CreateRoomScreen onBack={noop} onCreateRoom={noop} serverError={null} />;
    case 'join': return <JoinRoomScreen onBack={noop} onGoCreate={noop} onJoinRoom={noop}
      serverError={null} onClearError={noop} />;
    case 'waiting': return <WaitingRoomScreen room={room} playerId={playerId} onLeave={noop} onStartRound={noop} />;
    case 'round': return <RoundScreen room={{ ...room, phase: 'answering' }} playerId={playerId}
      connectionStatus="connected" autosaveState="saved" clockOffsetMs={0}
      onUpdateAnswer={noop} onFinishEarly={noop} />;
    case 'voting': return <VotingScreen letter={room.letter} category="Grad" position={1}
      total={1} duration={20} formatted="00:20">
      {room.players.map(player => <VotingCard key={player.id} nickname={player.nickname} avatar={player.avatar}
        own={player.id === playerId} text={player.id === playerId ? 'Beograd' : 'Beč'}
        vote={player.id === playerId ? null : true} disabled={false} onVote={noop} />)}
    </VotingScreen>;
    case 'results': return <ResultsScreen room={{ ...room, phase: 'results' }} playerId={playerId}
      onToggleReady={noop} onLeave={noop} />;
    default: return <HomeScreen profile={{ nickname: 'Ana', avatar: 'fox' }} onProfileChange={noop}
      invitedRoomCode={null} onGoCreate={noop} onGoJoin={noop} onJoinInvited={noop} />;
  }
}

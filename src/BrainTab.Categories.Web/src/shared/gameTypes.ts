export type AvatarId = 'fox' | 'frog' | 'koala' | 'panda' | 'bear';

export type GamePhase = 'lobby' | 'answering' | 'reviewing' | 'results' | 'finished';

export interface PlayerPublic {
  id: string;
  nickname: string;
  avatar: AvatarId;
  isHost: boolean;
  connected: boolean;
  score: number;
  readyForNext: boolean;
  submittedRound: boolean;
}

export interface RoomStateView {
  code: string;
  maxSeats: number;
  roundDurationSec: number;
  categories: string[];
  phase: GamePhase;
  roundNumber: number;
  letter: string;
  phaseEndsAt: number | null;
  serverNow: number;
  hostId: string;
  players: PlayerPublic[];
  myAnswers: Record<string, string>;
}

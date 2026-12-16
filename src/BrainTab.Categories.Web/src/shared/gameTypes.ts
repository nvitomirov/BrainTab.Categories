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

export type AnswerScoreReason =
  | 'unique'
  | 'shared'
  | 'rejected'
  | 'empty'
  | 'wrong_letter';

export interface CategoryResultItem {
  playerId: string;
  nickname: string;
  answer: string;
  normalizedAnswer: string;
  validLetter: boolean;
  rejected: boolean;
  rejectVotes: number;
  eligibleVoters: number;
  points: number;
  reason: AnswerScoreReason;
  sharedWith: string[];
}

export interface LeaderboardEntry {
  playerId: string;
  nickname: string;
  avatar: AvatarId;
  totalScore: number;
  roundScore: number;
  rank: number;
}

export interface RoundResults {
  roundNumber: number;
  letter: string;
  categories: string[];
  breakdownByPlayer: Record<string, Record<string, CategoryResultItem>>;
  examplesByCategory: Record<string, string>;
  leaderboard: LeaderboardEntry[];
  topWinners: Array<{ playerId: string; nickname: string; totalScore: number }>;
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
  results: RoundResults | null;
}

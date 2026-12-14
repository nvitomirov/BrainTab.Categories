export type AvatarId = 'fox' | 'frog' | 'koala' | 'panda' | 'bear';

export type GamePhase = 'lobby' | 'answering' | 'reviewing' | 'results' | 'finished';

export type VoteChoice = 'accept' | 'reject';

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

export interface VotingEntryView {
  playerId: string;
  nickname: string;
  answer: string;
  myVote: VoteChoice;
  rejectCount: number;
  eligibleVoters: number;
  isRejected: boolean;
  validLetter: boolean;
}

export interface VotingStateView {
  categoryIndex: number;
  totalCategories: number;
  category: string;
  entries: VotingEntryView[];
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
  voting: VotingStateView | null;
  results: RoundResults | null;
}

export type ClientMessage =
  | {
      type: 'room:create';
      playerId: string;
      nickname: string;
      avatar: AvatarId;
      maxSeats: number;
      roundDurationSec: number;
      categories: string[];
    }
  | {
      type: 'room:join';
      code: string;
      playerId: string;
      nickname: string;
      avatar: AvatarId;
    }
  | {
      type: 'room:reconnect';
      code: string;
      playerId: string;
    }
  | {
      type: 'room:leave';
      code: string;
      playerId: string;
    }
  | {
      type: 'round:start';
      code: string;
      playerId: string;
    }
  | {
      type: 'answer:update';
      code: string;
      playerId: string;
      category: string;
      value: string;
    }
  | {
      type: 'round:finish_early';
      code: string;
      playerId: string;
    }
  | {
      type: 'vote:cast';
      code: string;
      playerId: string;
      category: string;
      targetPlayerId: string;
      vote: VoteChoice;
    }
  | {
      type: 'voting:advance';
      code: string;
      playerId: string;
    }
  | {
      type: 'round:ready';
      code: string;
      playerId: string;
      ready: boolean;
    };

export type ServerMessage =
  | {
      type: 'room:state';
      room: RoomStateView;
    }
  | {
      type: 'room:error';
      code: 'NOT_FOUND' | 'FULL' | 'IN_PROGRESS' | 'INVALID_INPUT' | 'UNAUTHORIZED';
      message: string;
    }
  | {
      type: 'room:left';
    }
  | {
      type: 'answer:ack';
      category: string;
      savedAt: number;
    };

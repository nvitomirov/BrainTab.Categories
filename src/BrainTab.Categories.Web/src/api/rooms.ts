import { z } from 'zod';
import { ApiError, post, request } from './http';
import { sampleClock, type ClockSample } from '../shared/serverClock';
import { normalizeRoomCode, roomCodePattern } from '../shared/roomCode';

const id = z.string().min(1);
const alphabet = z.array(z.string().trim().min(1)).nonempty().refine(items => new Set(items).size === items.length);
const columns = z.array(z.object({ id, name: id })).nonempty();
const languageOption = z.object({ locale: id, alphabet, columns });
export type LanguageOption = z.infer<typeof languageOption>;

export function getGameLanguages(signal?: AbortSignal) {
  return request('gameLanguages', '/game-languages', z.array(languageOption).nonempty(), { signal });
}

const review = z.object({
  column: z.object({ id, name: id }), endsAt: z.iso.datetime({ offset: true }),
  answers: z.array(z.object({ answerId: id, authorId: id, canVote: z.boolean(), myVote: z.boolean().nullable(),
    authorNickname: z.string().nullable(), text: z.string() }))
    .refine(answers => new Set(answers.map(answer => answer.answerId)).size === answers.length),
});
const results = z.object({
  mock: z.literal(false),
  players: z.array(z.object({
    playerId: id, nickname: z.string(), total: z.int().nonnegative(), rank: z.int().positive(),
    cells: z.array(z.object({
      columnId: id, answer: z.string(), example: z.string().nullish(), points: z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(20)]),
      reason: z.enum(['empty', 'rejected', 'duplicate', 'unique']),
      rejectionVotes: z.int().nonnegative(), eligibleVoters: z.int().nonnegative(),
    })),
  })).min(1),
});
const round = z.object({
  roundId: id, number: z.int().positive(), letter: id, endsAt: z.iso.datetime({ offset: true }),
  submittedAt: z.iso.datetime({ offset: true }).nullable(),
  myAnswers: z.array(z.object({ columnId: id, answer: z.string() })).nullable(),
  waitingForNext: z.boolean().default(false), canRedraw: z.boolean().default(false), activeColumnId: id.nullish(), review: review.nullable(), results: results.nullish(),
});
export type ActiveRound = z.infer<typeof round>;
const snapshot = z.object({
  roomId: id, roomCode: z.string().regex(roomCodePattern), invitationPath: id,
  stateVersion: z.int().positive(), phase: z.enum(['lobby', 'answering', 'reviewing', 'results', 'finished', 'preview']), round: round.nullable(),
  currentPlayerId: id, hostPlayerId: id, mock: z.literal(false),
  standings: z.array(z.object({ playerId: id, nickname: z.string(), total: z.int().nonnegative(), rank: z.int().positive() })).nullish(),
  configuration: z.object({
    gameLanguage: id.default('sr-Latn'), alphabet: alphabet.nullish(),
    playerCapacity: z.int().min(2).max(8), roundDurationSeconds: z.int().min(30).max(300),
    reviewDurationSeconds: z.int().positive(), columns,
  }),
  members: z.array(z.object({
    playerId: id, nickname: id, avatar: z.string().nullable(), isHost: z.boolean(), isActive: z.boolean(), submittedRound: z.boolean().default(false),
    status: z.enum(['connected', 'disconnected', 'left']).default('connected'), reconnectDeadline: z.string().nullish(),
    readyForNext: z.boolean().default(false),
  })),
}).refine(room => {
  const members = new Set(room.members.map(member => member.playerId));
  if (room.invitationPath !== '/join/' + room.roomCode ||
      !members.has(room.currentPlayerId) || !members.has(room.hostPlayerId)) return false;

  if (room.standings && (room.standings.some(player => !members.has(player.playerId)) ||
      new Set(room.standings.map(player => player.playerId)).size !== room.standings.length)) return false;

  const { phase, round } = room;
  if (phase === 'lobby' || phase === 'finished') return round === null;
  if (!round) return false;
  const columns = new Set(room.configuration.columns.map(column => column.id));
  const { review, activeColumnId, myAnswers, results, waitingForNext } = round;
  if (myAnswers?.some(answer => !columns.has(answer.columnId))) return false;
  const noReview = review === null && activeColumnId == null;
  switch (phase) {
    case 'preview':
      return noReview && !results && myAnswers === null && !waitingForNext;
    case 'answering':
      return noReview && !results && !waitingForNext && myAnswers !== null;
    case 'reviewing':
      if (results) return false;
      if (waitingForNext) return noReview;
      return !!review && activeColumnId === review.column.id && columns.has(activeColumnId) &&
        review.answers.some(answer => answer.authorId === room.currentPlayerId) &&
        review.answers.every(answer => members.has(answer.authorId));
    case 'results':
      return noReview && (!results || results.players.every(player => members.has(player.playerId) &&
        player.cells.every(cell => columns.has(cell.columnId))));
  }
});
const command = z.object({ snapshot, mock: z.literal(false) });
export type Room = z.infer<typeof snapshot> & { clock?: ClockSample; readStartedAt?: number };

export type GameLanguage = Room['configuration']['gameLanguage'];
export type RoomColumn = Room['configuration']['columns'][number];

export function isTransientRoomError(error: unknown) {
  return error instanceof ApiError && (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR' ||
    error.status === 408 || error.status >= 500);
}

export function isUncertainRoomCommand(error: unknown) {
  return isTransientRoomError(error) || (error instanceof ApiError && error.code === 'INVALID_RESPONSE');
}

function checkCode(code: string) {
  const normalized = normalizeRoomCode(code);
  if (!normalized) throw new ApiError(0, 'INVALID_CODE');
  return normalized;
}

export function prepareCreateRoom(playerCapacity: number, roundDurationSeconds: number, columns: RoomColumn[], gameLanguage: GameLanguage, excludedLetters?: string[]) {
  const options = post({
    commandId: crypto.randomUUID(), pronounceableCode: true, configuration: { playerCapacity, roundDurationSeconds, columns, gameLanguage, ...(excludedLetters ? { excludedLetters, previewLetters: true } : {}) },
  });
  return async () => (await request('createRoom', '/rooms', command, options)).snapshot;
}

export function prepareJoinRoom(code: string) {
  const options = post({ commandId: crypto.randomUUID() });
  return async () => {
    const normalized = checkCode(code);
    const result = await request('joinRoom', '/rooms/' + normalized + '/join',
      command.refine(data => data.snapshot.roomCode === normalized), options);
    return result.snapshot;
  };
}

export async function getRoom(code: string, signal?: AbortSignal): Promise<Room> {
  const normalized = checkCode(code);
  const readStartedAt = performance.now();
  let clock: ClockSample | undefined;
  const data = await request('loadRoom', '/rooms/' + normalized, snapshot.refine(room => room.roomCode === normalized),
    { signal }, (date, elapsedMs) => { clock = sampleClock(date, elapsedMs); });
  return { ...data, clock, readStartedAt };
}

export async function startRound(code: string, commandId: string): Promise<Room> {
  let clock: ClockSample | undefined;
  const result = await request('startRound', '/rooms/' + code + '/start',
    command.refine(data => data.snapshot.roomCode === code && !!data.snapshot.round), post({ commandId }),
    (date, elapsedMs) => { clock = sampleClock(date, elapsedMs); });
  return { ...result.snapshot, clock };
}

export async function changeLetterPreview(code: string, roundId: string, commandId: string, redraw: boolean) {
  const result = await request('changeLetterPreview', '/rooms/' + code + '/rounds/' + roundId + '/letter-preview',
    command.refine(data => data.snapshot.roomCode === code && data.snapshot.round?.roundId === roundId),
    post({ commandId, redraw }));
  return result.snapshot;
}

export function saveAnswer(code: string, roundId: string, columnId: string, answer: string, commandId: string) {
  return request('saveAnswer', '/rooms/' + code + '/rounds/' + roundId + '/answers/' + encodeURIComponent(columnId),
    z.object({ mock: z.literal(false), commandId: z.literal(commandId), roomCode: z.literal(code),
      roundId: z.literal(roundId), columnId: z.literal(columnId) }),
    { ...post({ commandId, answer }), method: 'PUT' });
}

export function submitAnswers(code: string, roundId: string, commandId: string) {
  return request('submitAnswers', '/rooms/' + code + '/rounds/' + roundId + '/submit', z.object({
    mock: z.literal(false), commandId: z.literal(commandId), roomCode: z.literal(code),
    roundId: z.literal(roundId), submitted: z.literal(true),
    stateVersion: z.int().positive(), phase: z.enum(['answering', 'reviewing']),
  }), post({ commandId }));
}

export function castVote(room: Room, roundId: string, columnId: string, answerId: string, accepted: boolean, commandId: string) {
  return request('vote', '/rooms/' + room.roomCode + '/rounds/' + roundId + '/reviews/' + answerId + '/votes',
    z.object({
      mock: z.literal(false), commandId: z.literal(commandId), roomCode: z.literal(room.roomCode),
      roundId: z.literal(roundId), voterId: z.literal(room.currentPlayerId),
      answerId: z.literal(answerId), accepted: z.literal(accepted),
    }), post({ commandId, columnId, accepted }));
}

export function confirmNextRound(room: Pick<Room, 'roomCode' | 'currentPlayerId'>, roundId: string, commandId: string) {
  return request('confirmNextRound', '/rooms/' + room.roomCode + '/rounds/' + roundId + '/continue', z.object({
    commandId: z.literal(commandId), roomCode: z.literal(room.roomCode), roundId: z.literal(roundId),
    playerId: z.literal(room.currentPlayerId), ready: z.literal(true), mock: z.literal(false),
  }), post({ commandId }));
}

export function changeMembership(code: string, action: 'leave' | 'finish', commandId: string) {
  return request(action, '/rooms/' + code + '/' + action,
    z.object({ mock: z.literal(false), [action === 'leave' ? 'left' : 'finished']: z.literal(true) }),
    post({ commandId }));
}

import { afterEach, expect, it, vi } from 'vitest';
import { getRoom, prepareJoinRoom, prepareCreateRoom } from './rooms';

const city = { id: 'city', name: 'City' };
const member = { playerId: 'host', nickname: 'Ana', isHost: true, isActive: true, avatar: null };
const room = {
  roomId: 'room', roomCode: 'ABC123', invitationPath: '/join/ABC123', stateVersion: 1, mock: false,
  currentPlayerId: 'host', hostPlayerId: 'host', members: [member],
  configuration: { columns: [city, { id: 'river', name: 'River' }], playerCapacity: 4,
    roundDurationSeconds: 90, reviewDurationSeconds: 15 },
};
const endsAt = '2030-12-01T12:00:00Z';
const round = { roundId: 'r1', number: 1, letter: 'A', endsAt, submittedAt: null,
  myAnswers: null, review: null, activeColumnId: null };
const answer = { answerId: 'a', authorId: 'host', authorNickname: 'Ana', text: 'Athens', canVote: false, myVote: null };
const review = { column: city, endsAt, answers: [answer] };
const voting = { ...round, review, activeColumnId: 'city' };
const player = { playerId: 'host', nickname: 'Ana', total: 10, rank: 1, cells: [
  { columnId: 'city', answer: 'Athens', reason: 'unique', points: 10, rejectionVotes: 0, eligibleVoters: 0 },
] };

function read(phase: string, data: unknown, overrides = {}) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...room, phase, round: data, ...overrides })));
  return getRoom(room.roomCode);
}

afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  ['lobby', 'unexpected round', round],
  ['finished', 'unexpected round', round],
  ['answering', 'missing round', null],
  ['answering', 'missing answers', round],
  ['answering', 'unexpected review', { ...voting, myAnswers: [] }],
  ['answering', 'waiting participant', { ...round, myAnswers: [], waitingForNext: true }],
  ['answering', 'unknown column', { ...round, myAnswers: [{ columnId: 'other', answer: 'A' }] }],
  ['reviewing', 'missing round', null],
  ['reviewing', 'missing review', round],
  ['reviewing', 'missing active column', { ...voting, activeColumnId: undefined }],
  ['reviewing', 'different active column', { ...voting, activeColumnId: 'river' }],
  ['reviewing', 'unknown column', { ...voting, activeColumnId: 'other',
    review: { ...review, column: { ...city, id: 'other' } } }],
  ['reviewing', 'unknown author', { ...voting,
    review: { ...review, answers: [answer, { ...answer, answerId: 'b', authorId: 'other' }] } }],
  ['reviewing', 'missing current participant', { ...voting, review: { ...review, answers: [] } }],
  ['reviewing', 'review for a waiting player', { ...voting, waitingForNext: true }],
  ['results', 'missing round', null],
  ['results', 'unexpected review', voting],
  ['results', 'unknown player', { ...round, results: { mock: false, players: [{ ...player, playerId: 'other' }] } }],
  ['results', 'unknown column', { ...round, results: { mock: false, players: [
    { ...player, cells: [{ ...player.cells[0], columnId: 'other' }] },
  ] } }],
] as const)('rejects %s with %s', async (phase, _reason, data) => {
  await expect(read(phase, data)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it('rejects duplicate answer IDs but allows identical text from different players', async () => {
  const guest = { ...member, playerId: 'guest', nickname: 'Iva', isHost: false };
  const other = { ...answer, authorId: guest.playerId, authorNickname: guest.nickname, canVote: true };
  const readReview = (answerId: string) => read('reviewing', {
    ...voting, review: { ...review, answers: [answer, { ...other, answerId }] },
  }, { members: [member, guest] });

  await expect(readReview('b')).resolves.toMatchObject({ phase: 'reviewing' });
  await expect(readReview(answer.answerId)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it.each(['hostPlayerId', 'currentPlayerId'])('requires membership for %s', async key => {
  await expect(read('lobby', null, { [key]: 'other' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it.each([
  ['lobby', null],
  ['answering', { ...round, myAnswers: [] }],
  ['reviewing', voting],
  ['reviewing', { ...round, waitingForNext: true, myAnswers: [] }],
  ['results', { ...round, results: null }],
  ['results', { ...round, waitingForNext: true, results: { mock: false, players: [player] } }],
  ['finished', null],
] as const)('accepts a valid %s snapshot', async (phase, data) => {
  await expect(read(phase, data)).resolves.toMatchObject({ phase });
});

it('accepts a pronounceable room code for read and join, including its lower-case invitation', async () => {
  const code = 'ZEPakOTIVA';
  const snapshot = { ...room, roomCode: code.toUpperCase(), invitationPath: '/join/' + code.toUpperCase(),
    phase: 'lobby', round: null };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(Response.json({ snapshot, mock: false }));
  vi.stubGlobal('fetch', fetch);
  await expect(getRoom(' ' + code + ' ')).resolves.toMatchObject({ roomCode: code.toUpperCase() });
  await expect(prepareJoinRoom(code)()).resolves.toMatchObject({ roomCode: code.toUpperCase() });
  expect(fetch.mock.calls[0][0]).toBe('/api/rooms/ZEPAKOTIVA');
  expect(fetch.mock.calls[1][0]).toBe('/api/rooms/ZEPAKOTIVA/join');
});

it('new clients opt in to pronounceable room codes and accept their response', async () => {
  const snapshot = { ...room, roomCode: 'ZEPAKOTIVA', invitationPath: '/join/ZEPAKOTIVA',
    phase: 'lobby', round: null };
  const fetch = vi.fn().mockResolvedValue(Response.json({ snapshot, mock: false }));
  vi.stubGlobal('fetch', fetch);
  await expect(prepareCreateRoom(4, 90, [city], 'sr-Latn')()).resolves.toMatchObject({ roomCode: 'ZEPAKOTIVA' });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ pronounceableCode: true });
});

it('accepts 20-point cells and preserves the independent cumulative standings', async () => {
  const standings = [{ playerId: 'host', nickname: 'Ana', total: 35, rank: 1 }];
  const scored = { ...round, results: { mock: false, players: [
    { ...player, total: 20, cells: [{ ...player.cells[0], points: 20 }] },
  ] } };
  await expect(read('results', scored, { standings })).resolves.toMatchObject({
    phase: 'results', standings, round: { results: { players: [{ total: 20, cells: [{ points: 20 }] }] } },
  });
  await expect(read('finished', null, { standings })).resolves.toMatchObject({ phase: 'finished', standings, round: null });
});

it.each(['unknown', 'duplicate'])('rejects %s member in cumulative standings', async kind => {
  const entry = { playerId: 'host', nickname: 'Ana', total: 35, rank: 1 };
  const bad = kind === 'unknown' ? [{ ...entry, playerId: 'other' }] : [entry, entry];
  await expect(read('finished', null, { standings: bad })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it.each(['ABC123', 'ZEPAKOTIVA'])('reads 20-point results and final cumulative scores in %s', async code => {
  const standings = [{ playerId: 'host', nickname: 'Ana', total: 35, rank: 1 }];
  const snapshot = { ...room, roomCode: code, invitationPath: '/join/' + code, standings };
  const scored = { ...round, results: { mock: false, players: [
    { ...player, total: 20, cells: [{ ...player.cells[0], points: 20 }] },
  ] } };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...snapshot, phase: 'results', round: scored }))
    .mockResolvedValueOnce(Response.json({ ...snapshot, phase: 'finished', round: null }));
  vi.stubGlobal('fetch', fetch);
  await expect(getRoom(code.toLowerCase())).resolves.toMatchObject({
    roomCode: code, standings, phase: 'results', round: { results: { players: [{ total: 20, cells: [{ points: 20 }] }] } },
  });
  await expect(getRoom(code)).resolves.toMatchObject({ roomCode: code, standings, phase: 'finished', round: null });
});

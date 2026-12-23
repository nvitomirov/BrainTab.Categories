// @vitest-environment node
import { HubConnectionBuilder } from '@microsoft/signalr';
import { afterEach, expect, it, vi } from 'vitest';
import { createProfile, getProfile, renewSession } from './api/profile';
import { type Room, getGameLanguages, prepareCreateRoom, getRoom, prepareJoinRoom, startRound, saveAnswer, submitAnswers, castVote, confirmNextRound } from './api/rooms';

const origin = process.env.BRAINTAB_LOBBY_TEST_URL;
const http = globalThis.fetch;

function participant() {
  let cookie = '';
  return {
    use() {
      vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
        const headers = new Headers(options.headers);
        if (cookie) headers.set('Cookie', cookie);
        const response = await http(new URL(path, origin), { ...options, headers });
        const session = response.headers.getSetCookie().find(value => value.startsWith('__Host-braintab-session='));
        if (session) cookie = session.split(';')[0];
        return response;
      });
    },
    get cookie() { return cookie; },
  };
}

afterEach(() => vi.unstubAllGlobals());

it.skipIf(!origin)('recovers lost create and join responses without duplicating membership', async () => {
  const host = participant();
  const guest = participant();
  host.use();
  await createProfile({ nickname: 'Ana', avatar: 'fox' });
  const create = prepareCreateRoom(4, 90, [{ id: 'city', name: 'Grad' }, { id: 'custom-1', name: 'Reka' }], 'sr-Latn');
  const created = await loseResponse(create);

  guest.use();
  await createProfile({ nickname: 'Iva', avatar: 'frog' });
  const join = prepareJoinRoom(created.roomCode);
  const joined = await loseResponse(join);
  expect(await join()).toMatchObject({ roomId: created.roomId, currentPlayerId: joined.currentPlayerId });

  host.use();
  const recovered = await create();
  expect(recovered).toMatchObject({ roomId: created.roomId, roomCode: created.roomCode, currentPlayerId: created.currentPlayerId });
  const current = await getRoom(recovered.roomCode);
  expect(current.stateVersion).toBe(joined.stateVersion);
  expect(current.stateVersion).toBeGreaterThan(created.stateVersion);
  expect(current.members.map(member => member.playerId)).toEqual([created.currentPlayerId, joined.currentPlayerId]);
}, 20000);

async function loseResponse(send: () => Promise<Room>) {
  const transport = globalThis.fetch;
  let committed: Room | undefined;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const response = await transport(...args);
    if (!response.ok) return response;
    committed = (await response.json()).snapshot;
    throw new TypeError('connection lost after commit');
  });
  try {
    await expect(send()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(committed).toBeDefined();
    return committed!;
  } finally {
    vi.stubGlobal('fetch', transport);
  }
}

it.skipIf(!origin)('persists two independent memberships across fresh reads', async () => {
  const host = participant();
  const guest = participant();
  host.use();
  const ana = await createProfile({ nickname: 'Ana', avatar: 'fox' });
  expect((await renewSession()).participant).toEqual(ana);
  const languages = await getGameLanguages();
  const english = languages.find(item => item.locale === 'en')!;
  expect(english.columns[0]).toEqual({ id: 'city', name: 'City' });
  const columns = [english.columns[0], { id: 'custom-1', name: 'Reka' }];
  const room = await prepareCreateRoom(4, 90, columns, english.locale)();
  expect(room.configuration.alphabet).toEqual(english.alphabet);
  expect(room.currentPlayerId).toBe(room.hostPlayerId);
  const read = () => getRoom(room.roomCode, AbortSignal.timeout(5000));
  guest.use();
  expect(await getProfile()).toBeNull();
  await expect(read()).rejects.toMatchObject({ status: 401 });
  await createProfile({ nickname: 'Iva', avatar: 'frog' });
  await expect(read()).rejects.toMatchObject({ status: 403 });
  const joined = await prepareJoinRoom(room.roomCode)();
  expect(joined.currentPlayerId).not.toBe(room.currentPlayerId);
  expect((await read()).currentPlayerId).toBe(joined.currentPlayerId);
  host.use();
  const restored = await read();
  expect(restored.currentPlayerId).toBe(room.currentPlayerId);
  expect(restored.members).toHaveLength(2);
  expect(restored.members).toEqual(joined.members);
  expect(restored.configuration).toMatchObject({ gameLanguage: 'en', columns });
  expect(joined.configuration).toEqual(restored.configuration);
}, 20000);

it.skipIf(!origin)('delivers a committed join to the subscribed host', async () => {
  const host = participant();
  const guest = participant();
  host.use();
  await createProfile({ nickname: 'Ana', avatar: 'fox' });
  const room = await prepareCreateRoom(4, 90, [{ id: 'city', name: 'Grad' }], 'sr-Latn')();
  const hub = new HubConnectionBuilder()
    .withUrl(origin + '/hubs/game', { headers: { Cookie: host.cookie } })
    .build();
  const joined = vi.fn();
  hub.on('PlayerJoined', joined);
  try {
    await hub.start();
    await hub.invoke('Subscribe', room.roomCode);
    guest.use();
    await createProfile({ nickname: 'Iva', avatar: 'frog' });
    const result = await prepareJoinRoom(room.roomCode)();
    await vi.waitFor(() => expect(joined).toHaveBeenCalledWith(expect.objectContaining({
      roomId: room.roomId, memberId: result.currentPlayerId, roomVersion: result.stateVersion,
    })), { timeout: 10000 });
    host.use();
    expect((await getRoom(room.roomCode, AbortSignal.timeout(5000))).members).toEqual(result.members);
    await hub.invoke('Unsubscribe', room.roomCode);
  } finally {
    await hub.stop();
  }
}, 30000);

it.skipIf(!origin)('reviews two categories, restores private votes and starts a fresh second round', async () => {
  const host = participant();
  const guest = participant();
  host.use();
  await createProfile({ nickname: 'Ana', avatar: 'fox' });
  const columns = [{ id: 'city', name: 'City' }, { id: 'country', name: 'Country' }];
  const room = await prepareCreateRoom(4, 90, columns, 'en')();
  const hub = new HubConnectionBuilder()
    .withUrl(origin + '/hubs/game', { headers: { Cookie: host.cookie } })
    .build();
  const submitted = vi.fn();
  const reviewing = vi.fn();
  hub.on('AnswersSubmitted', submitted);
  hub.on('RoundReviewStarted', reviewing);
  const ready = vi.fn();
  const next = vi.fn();
  const waiting = vi.fn();
  hub.on('RoundStarted', next);
  hub.on('PlayerReady', waiting);
  hub.on('ResultsReady', ready);
  try {
    await hub.start();
    await hub.invoke('Subscribe', room.roomCode);
    guest.use();
    await createProfile({ nickname: 'Iva', avatar: 'frog' });
    const member = await prepareJoinRoom(room.roomCode)();
    host.use();
    const active = await startRound(room.roomCode, crypto.randomUUID());
    expect(active.configuration).toMatchObject({ gameLanguage: 'en', columns });
    expect(active.round!.letter).toMatch(/^[A-Z]$/);
    const roundId = active.round!.roundId;
    guest.use();
    await saveAnswer(room.roomCode, roundId, 'city', 'Atina', crypto.randomUUID());
    await saveAnswer(room.roomCode, roundId, 'country', 'Austrija', crypto.randomUUID());
    const commandId = crypto.randomUUID();
    const first = await submitAnswers(room.roomCode, roundId, commandId);
    expect(first.phase).toBe('answering');
    expect(await submitAnswers(room.roomCode, roundId, commandId)).toEqual(first);
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledWith(expect.objectContaining({
      memberId: member.currentPlayerId, roundId, roomVersion: first.stateVersion,
    })), { timeout: 10000 });
    host.use();
    const read = () => getRoom(room.roomCode, AbortSignal.timeout(5000));
    expect((await read()).round!.myAnswers).toEqual([]);
    await saveAnswer(room.roomCode, roundId, 'city', 'Amsterdam', crypto.randomUUID());
    await saveAnswer(room.roomCode, roundId, 'country', 'Argentina', crypto.randomUUID());
    const last = await submitAnswers(room.roomCode, roundId, crypto.randomUUID());
    expect(last.phase).toBe('reviewing');
    await vi.waitFor(() => expect(reviewing).toHaveBeenCalledWith(expect.objectContaining({
      columnId: 'city', roundId, roomVersion: last.stateVersion,
    })), { timeout: 10000 });
    const snapshot = await read();
    function answerBy(view: typeof snapshot, authorId: string) {
      const answer = view.round!.review!.answers.find(item => item.authorId === authorId);
      if (!answer) throw new Error(`Missing answer for player ${authorId}`);
      return answer;
    }
    const answer = answerBy(snapshot, member.currentPlayerId);
    expect(answer.text).toBe('Atina');
    const voteId = crypto.randomUUID();
    const vote = await castVote(snapshot, roundId, 'city', answer.answerId, true, voteId);
    expect(vote.commandId).toBe(voteId);
    expect(answerBy(await read(), member.currentPlayerId).myVote).toBe(true);
    guest.use();
    const guestCity = await read();
    expect(guestCity.round!.letter).toBe(active.round!.letter);
    expect(guestCity.round!.review!.column).toEqual(columns[0]);
    expect(answerBy(guestCity, member.currentPlayerId).myVote).toBeNull();
    await castVote(guestCity, roundId, 'city', answerBy(guestCity, active.currentPlayerId).answerId, false, crypto.randomUUID());
    expect((await read()).round!.review!.column.id).toBe('country');
    await vi.waitFor(() => expect(reviewing).toHaveBeenCalledWith(expect.objectContaining({
      columnId: 'country', roundId,
    })), { timeout: 30000, interval: 250 });
    host.use();
    expect(await hub.invoke<boolean>('Heartbeat')).toBe(true);
    expect(await castVote(snapshot, roundId, 'city', answer.answerId, true, voteId)).toEqual(vote);
    const country = await read();
    const nextAnswer = answerBy(country, member.currentPlayerId);
    expect(nextAnswer.text).toBe('Austrija');
    expect(nextAnswer.myVote).toBeNull();
    await castVote(country, roundId, 'country', nextAnswer.answerId, false, crypto.randomUUID());
    await hub.stop();
    await hub.start();
    await hub.invoke('Subscribe', room.roomCode);
    const restored = await read();
    expect(restored.round!.review!.column).toEqual(columns[1]);
    expect(restored.round!.review!.endsAt).toBe(country.round!.review!.endsAt);
    expect(answerBy(restored, member.currentPlayerId).myVote).toBe(false);
    guest.use();
    const guestCountry = await read();
    expect(answerBy(guestCountry, member.currentPlayerId).myVote).toBeNull();
    await castVote(guestCountry, roundId, 'country', answerBy(guestCountry, active.currentPlayerId).answerId, false, crypto.randomUUID());
    expect((await read()).phase).toBe('results');
    await vi.waitFor(() => expect(ready).toHaveBeenCalled(), { timeout: 30000, interval: 250 });
    const final = await read();
    expect(final.phase).toBe('results');
    expect(final.configuration).toEqual(active.configuration);
    expect(final.round!.results!.players[0]).toMatchObject({ playerId: member.currentPlayerId, rank: 1, total: 10 });
    const readyId = crypto.randomUUID();
    const receipt = await confirmNextRound(final, roundId, readyId);
    expect(await confirmNextRound(final, roundId, readyId)).toEqual(receipt);
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled(), { timeout: 5000 });
    host.use();
    const hostView = await read();
    expect(hostView.members.find(m => m.playerId === member.currentPlayerId)?.readyForNext).toBe(true);
    await confirmNextRound(hostView, roundId, crypto.randomUUID());
    await vi.waitFor(() => expect(next).toHaveBeenCalled(), { timeout: 5000 });
    const second = await read();
    expect(second.phase).toBe('answering');
    expect(second.configuration).toEqual(active.configuration);
    expect(second.round!.letter).toMatch(/^[A-Z]$/);
    expect(second.round!.number).toBe(2);
    expect(next).toHaveBeenCalledTimes(1);
    expect(second.round!.myAnswers).toEqual([]);
    expect(second.members.every(m => !m.readyForNext)).toBe(true);
  } finally {
    await hub.stop();
  }
}, 90000);

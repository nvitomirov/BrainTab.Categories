import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isReady } from './deploy-render.mjs';
import { createRecipientEventTracker, voteAcrossHostDisconnect } from './signalr-recipient-tracker.mjs';

export async function eventually(check, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(500);
  }
  throw new Error('The game did not reach the expected state before the smoke-test deadline.');
}
async function call(origin, path, actor, method = 'GET', body) {
  const headers = { 'Content-Type': 'application/json' };
  if (actor?.cookie) headers.Cookie = actor.cookie;
  if (actor?.tab) headers['X-Game-Tab'] = actor.tab;
  const response = await fetch(new URL(path, origin), { method, headers,
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  assert.ok(response.ok, `${method} ${path.replace(/(\/rooms\/)[^/?]+/g, '$1:room')} returned ${response.status}`);
  const result = await response.json();
  if (actor && path === '/api/profile' && method === 'POST') {
    const cookie = response.headers.getSetCookie().find(value => value.startsWith('__Host-braintab-session='));
    assert.ok(cookie && /; secure/i.test(cookie) && /; httponly/i.test(cookie) && /; samesite=lax/i.test(cookie));
    actor.cookie = cookie.split(';')[0];
    actor.profileId = result.playerId;
  }
  return result;
}

export async function verifyBuildTuple(origin) {
  const [frontendResponse, apiResponse] = await Promise.all([
    fetch(new URL('/build-info.json', origin)),
    fetch(new URL('/api/health', origin)),
  ]);
  assert.equal(frontendResponse.status, 200);
  assert.equal(apiResponse.status, 200);
  const frontend = await frontendResponse.json();
  const api = await apiResponse.json();
  for (const field of ['revision', 'releaseVersion', 'backendVersion', 'frontendVersion']) {
    assert.equal(frontend[field], api[field],
      `Frontend/API ${field} mismatch: ${frontend[field]} !== ${api[field]}`);
  }
  return api;
}

export async function verifyStaticSite(origin, revision) {
  const home = await fetch(new URL('/', origin), { redirect: 'error' });
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /<html/i);
  for (const path of ['/join/ABC123', '/join/ABC123?source=pilot', '/room/ABC123', '/join/ZEPAKOTIVA', '/room/ZEPAKOTIVA']) {
    const page = await fetch(new URL(path, origin), { redirect: 'error' });
    assert.equal(page.status, 200);
    assert.equal(await page.text(), html);
    assert.match(page.headers.get('cache-control'), /no-cache/);
  }
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script);
  const bundle = await fetch(new URL(script, origin));
  assert.equal(bundle.status, 200);
  assert.match(bundle.headers.get('content-type'), /javascript/);
  assert.match(bundle.headers.get('cache-control'), /immutable/);
  for (const path of ['/api/unknown', '/hubs/unknown', '/assets/missing.js', '/assets/missing']) {
    assert.equal((await fetch(new URL(path, origin))).status, 404);
  }
  assert.ok(await isReady(origin, revision), 'The API readiness check failed or the deployed revision did not match');
  assert.equal((await fetch(new URL('/hubs/game/negotiate?negotiateVersion=1', origin), { method: 'POST' })).status, 401);
}

export async function smokeGame(origin, { compatibility = false } = {}) {
  const { HubConnectionBuilder, HubConnectionState, LogLevel } = createRequire(
    new URL('../src/BrainTab.Categories.Web/package.json', import.meta.url))('@microsoft/signalr');
  const host = { tab: crypto.randomUUID() };
  const guest = { tab: crypto.randomUUID() };
  const hubs = [];
  const heartbeat = [];
  const received = createRecipientEventTracker();
  let code;
  try {
    await call(origin, '/api/profile', host, 'POST', { nickname: 'Deployment host', avatar: 'fox' });
    await call(origin, '/api/profile', guest, 'POST', { nickname: 'Deployment guest', avatar: 'frog' });
    assert.notEqual(host.profileId, guest.profileId);
    const created = await call(origin, '/api/rooms', host, 'POST', { commandId: crypto.randomUUID(),
      configuration: { playerCapacity: 2, roundDurationSeconds: 90, columns: [{ id: 'city', name: 'City' }] } });
    code = created.snapshot.roomCode;
    const roomId = created.snapshot.roomId;
    const roomPath = `/api/rooms/${code}`;

    async function connect(actor, role) {
      const hub = new HubConnectionBuilder().withUrl(new URL('/hubs/game', origin).href,
        { headers: { Cookie: actor.cookie } }).configureLogging(LogLevel.None).build();
      for (const name of ['PlayerJoined', 'GameStarted', 'AnswersSubmitted', 'RoundReviewStarted', 'ResultsReady', 'RoundStarted']) {
        hub.on(name, payload => received.record(role, name, payload));
      }
      hubs.push(hub);
      await hub.start();
      assert.equal((await hub.invoke('TakeOver', code, actor.tab)).subscribed, true);
      heartbeat.push(setInterval(() => {
        if (hub.state === HubConnectionState.Connected) void hub.invoke('Heartbeat').catch(() => {});
      }, 10_000));
      return hub;
    }

    async function expectRecipients(step, event, recipients, roundId) {
      const expectation = { step, event, recipients, roomId, roundId };
      try {
        await eventually(() => received.hasAll(expectation));
      } catch {
        received.assertAll(expectation);
      }
    }

    const hostHub = await connect(host, 'host');
    await call(origin, `${roomPath}/join`, guest, 'POST', { commandId: crypto.randomUUID() });
    await expectRecipients('guest joins', 'PlayerJoined', ['host']);
    const guestHub = await connect(guest, 'guest');
    const active = (await call(origin, `${roomPath}/start`, host, 'POST', { commandId: crypto.randomUUID() })).snapshot;
    const roundId = active.round.roundId;
    await expectRecipients('game starts', 'GameStarted', ['host', 'guest'], roundId);
    for (const [actor, suffix] of [[host, 'host'], [guest, 'guest']]) {
      await call(origin, `${roomPath}/rounds/${roundId}/answers/city`, actor, 'PUT',
        { commandId: crypto.randomUUID(), answer: active.round.letter + suffix });
    }
    const privateView = await call(origin, roomPath, host);
    assert.equal(privateView.round.myAnswers.length, 1);
    assert.equal(privateView.round.myAnswers[0].answer, active.round.letter + 'host');
    const submit = { commandId: crypto.randomUUID() };
    const submitted = await call(origin, `${roomPath}/rounds/${roundId}/submit`, guest, 'POST', submit);
    assert.deepEqual(await call(origin, `${roomPath}/rounds/${roundId}/submit`, guest, 'POST', submit), submitted);
    await call(origin, `${roomPath}/rounds/${roundId}/submit`, host, 'POST', { commandId: crypto.randomUUID() });
    await expectRecipients('answers are submitted', 'AnswersSubmitted', ['host', 'guest'], roundId);
    await expectRecipients('round review starts', 'RoundReviewStarted', ['host', 'guest'], roundId);
    await voteAcrossHostDisconnect({
      host,
      guest,
      readReview: actor => call(origin, roomPath, actor),
      castVote: (actor, answer) => call(origin,
        `${roomPath}/rounds/${roundId}/reviews/${answer.answerId}/votes`, actor, 'POST',
        { commandId: crypto.randomUUID(), columnId: 'city', accepted: true }),
      disconnectHost: () => hostHub.stop(),
    });
    await expectRecipients('results are ready while host is disconnected', 'ResultsReady', ['guest'], roundId);
    const recovered = await call(origin, roomPath, host);
    assert.equal(recovered.phase, 'results');
    assert.equal(recovered.round.roundId, roundId);
    await hostHub.start();
    assert.equal((await hostHub.invoke('Resume', code, host.tab)).subscribed, true);
    assert.equal(await guestHub.invoke('Heartbeat'), true);
    const results = await call(origin, `${roomPath}/rounds/${roundId}/results`, host);
    assert.equal(results.players.length, 2);
    assert.ok(results.players.every(player => player.total > 0));
    for (const actor of [guest, host]) {
      await call(origin, `${roomPath}/rounds/${roundId}/continue`, actor, 'POST', { commandId: crypto.randomUUID() });
    }
    await expectRecipients('next round starts after host resumes', 'RoundStarted', ['host', 'guest']);
    const second = await call(origin, roomPath, host);
    received.assertAll({ step: 'next round identity', event: 'RoundStarted', recipients: ['host', 'guest'],
      roomId, roundId: second.round.roundId });
    assert.equal(second.round.number, 2);
    assert.equal(second.phase, 'answering');
    const state = { host, guest, code, roundId: second.round.roundId };
    if (!compatibility) return state;
    const answer = second.round.letter + 'compatibility';
    await call(origin, `${roomPath}/rounds/${state.roundId}/answers/city`, host, 'PUT',
      { commandId: crypto.randomUUID(), answer });
    const saved = await call(origin, roomPath, host);
    assert.equal(saved.round.myAnswers[0].answer, answer);
    const deadline = saved.round.endsAt;
    return { ...state, answer, deadline };
  } catch (error) {
    if (code) await cleanupGame(origin, { host, guest, code });
    throw error;
  } finally {
    for (const timer of heartbeat) clearInterval(timer);
    await Promise.allSettled(hubs.map(hub => hub.stop()));
  }
}


export async function prepareCompatibilityGame(origin) {
  return smokeGame(origin, { compatibility: true });
}

export async function verifyCompatibilityGame(origin, state, { castVote = false } = {}) {
  await verifyPersistedGame(origin, state);
  const roomPath = `/api/rooms/${state.code}`;
  const hostView = await call(origin, roomPath, state.host);
  assert.equal(hostView.phase, 'answering');
  assert.equal(hostView.round.endsAt, state.deadline);
  assert.equal(hostView.round.myAnswers[0].answer, state.answer);
  if (!castVote) return;

  const { HubConnectionBuilder, LogLevel } = createRequire(
    new URL('../src/BrainTab.Categories.Web/package.json', import.meta.url))('@microsoft/signalr');
  const hubs = [];
  try {
    for (const actor of [state.host, state.guest]) {
      const hub = new HubConnectionBuilder().withUrl(new URL('/hubs/game', origin).href,
        { headers: { Cookie: actor.cookie } }).configureLogging(LogLevel.None).build();
      await hub.start();
      assert.equal((await hub.invoke('TakeOver', state.code, actor.tab)).subscribed, true);
      hubs.push(hub);
    }
    const submitPath = `${roomPath}/rounds/${state.roundId}/submit`;
    const submit = { commandId: crypto.randomUUID() };
    await call(origin, submitPath, state.guest, 'POST', submit);
    const repeatedSubmit = await call(origin, submitPath, state.guest, 'POST', submit);
    assert.ok(repeatedSubmit, 'Repeating submission after a lost response must return the persisted result.');
    await call(origin, submitPath, state.host, 'POST', { commandId: crypto.randomUUID() });
    await eventually(async () => (await call(origin, roomPath, state.host)).phase === 'reviewing');
    const guestView = await call(origin, roomPath, state.guest);
    const answer = guestView.round.review.answers.find(candidate => candidate.canVote);
    assert.ok(answer, 'The previous session must retain the right to vote after the API switch.');
    const vote = { commandId: crypto.randomUUID(), columnId: 'city', accepted: true };
    const votePath = `${roomPath}/rounds/${state.roundId}/reviews/${answer.answerId}/votes`;
    await call(origin, votePath, state.guest, 'POST', vote);
    const repeated = await call(origin, votePath, state.guest, 'POST', vote);
    assert.ok(repeated, 'Repeating the vote after a lost response must return the persisted result.');
    return {
      lostResponse: { participantId: state.guest.profileId, commandId: submit.commandId },
      replacedTab: {
        path: `/api/rooms/${state.code}/finish`,
        body: { commandId: crypto.randomUUID() },
      },
    };
  } finally {
    await Promise.allSettled(hubs.map(hub => hub.stop()));
  }
}

export async function verifyPersistedGame(origin, state) {
  for (const actor of [state.host, state.guest]) {
    const profile = await call(origin, '/api/profile', actor);
    assert.equal(profile.playerId, actor.profileId);
    const room = await call(origin, `/api/rooms/${state.code}`, actor);
    assert.equal(room.round.roundId, state.roundId);
  }
}

export async function cleanupGame(origin, state) {
  // Only finish and leave the room created by this run. Retention of its receipts is intentional.
  await call(origin, `/api/rooms/${state.code}/finish`, state.host, 'POST', { commandId: crypto.randomUUID() }).catch(() => {});
  for (const actor of [state.host, state.guest]) {
    await call(origin, `/api/rooms/${state.code}/leave`, actor, 'POST', { commandId: crypto.randomUUID() }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = new URL(process.env.BRAINTAB_DEPLOY_URL);
  if (origin.protocol !== 'https:') throw new Error('Hosted smoke tests require HTTPS.');
  let state;
  try {
    await verifyStaticSite(origin, process.env.DEPLOY_REVISION);
    state = await smokeGame(origin);
    await verifyPersistedGame(origin, state);
    console.log('Hosted frontend, cookies, two-player game and SignalR checks passed.');
  } finally {
    if (state) await cleanupGame(origin, state);
  }
}


import { test, expect } from '../fixtures/players';
import { RoundPage } from '../pages/RoundPage';

test('FE-12 recovers a lost save response and rejects the displaced tab', async ({ host, guest }) => {
  test.setTimeout(120_000);
  const room = await host.createRoom(2, true);
  await guest.followInvitation(room, 'Boris');

  const started = host.response('POST', '/api/rooms/' + room.roomCode + '/start');
  await host.button('Pokreni rundu').click();
  const { snapshot } = await (await started).json();
  const ana = new RoundPage(host, room);
  const boris = new RoundPage(guest, room);
  await Promise.all([ana.expectRound(1, snapshot.round), boris.expectRound(1, snapshot.round)]);

  const path = ana.path + '/rounds/' + snapshot.round.roundId
    + '/answers/' + encodeURIComponent(room.configuration.columns[0].id);
  const originalTab = await host.page.evaluate(() => sessionStorage.getItem('gameTab'));
  expect(originalTab).toBeTruthy();
  const command = { commandId: crypto.randomUUID(), answer: snapshot.round.letter + 'lost' };
  const options = { headers: { 'X-Game-Tab': originalTab! }, data: command };

  const first = await host.page.request.put(path, options);
  expect(first.ok()).toBe(true);
  const recovered = await host.page.request.put(path, options);
  expect(recovered.ok()).toBe(true);
  expect(await recovered.json()).toEqual(await first.json());

  await host.page.reload();
  await ana.expectPrivate([command.answer, '', ''], []);

  const replacement = await host.page.context().newPage();
  const replacementTab = crypto.randomUUID();
  await replacement.addInitScript(tab => sessionStorage.setItem('gameTab', tab), replacementTab);
  let roomReads = 0;
  replacement.on('response', response => {
    if (response.ok() && response.request().method() === 'GET'
      && new URL(response.url()).pathname === '/api/rooms/' + room.roomCode)
      roomReads++;
  });
  await replacement.goto('/room/' + room.roomCode);
  await expect.poll(() => roomReads).toBeGreaterThanOrEqual(2);
  await expect(replacement.getByText('Runda 1', { exact: true })).toBeVisible();

  const accepted = await replacement.request.put(path, {
    headers: { 'X-Game-Tab': replacementTab },
    data: { commandId: crypto.randomUUID(), answer: snapshot.round.letter + 'active' },
  });
  expect(accepted.ok()).toBe(true);

  const displaced = await host.page.request.put(path, {
    headers: { 'X-Game-Tab': originalTab! },
    data: { commandId: crypto.randomUUID(), answer: snapshot.round.letter + 'stale' },
  });
  expect(displaced.status()).toBe(409);
  expect((await displaced.json()).code).toBe('INACTIVE_GAME_TAB');

  const current = await replacement.request.get(ana.path);
  expect(current.ok()).toBe(true);
  expect((await current.json()).round.myAnswers).toEqual([
    expect.objectContaining({ answer: snapshot.round.letter + 'active' }),
  ]);
  await replacement.close();
});

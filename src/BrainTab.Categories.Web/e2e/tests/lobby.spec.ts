import { expect, test } from '../fixtures/players';

test('E2E-04 @smoke opens a private room as host', async ({ host }) => {
  const room = await host.createRoom();
  expect(room.currentPlayerId).toBe(room.hostPlayerId);
  await expect(host.page.getByText('Domaćin sobe', { exact: true })).toBeVisible();
  await expect(host.page.getByText('1 / 4 mesta popunjeno')).toBeVisible();
  await expect(host.button('Pokreni rundu')).toBeDisabled();
});

test('E2E-05 @smoke joins by code with an independent session', async ({ host, guest }) => {
  const room = await host.createRoom();
  const joined = await guest.join(room.roomCode);
  expect(joined.roomId).toBe(room.roomId);
  expect(joined.currentPlayerId).not.toBe(room.currentPlayerId);
  await expect(guest.page.getByText('Igrač u sobi', { exact: true })).toBeVisible();
  await expect(guest.button('Pokreni rundu')).toHaveCount(0);
});

test('E2E-06 follows the invitation and confirms its prefilled code', async ({ host, guest }) => {
  const room = await host.createRoom();
  const { roomCode, invitationPath } = room;
  expect(invitationPath).toBe('/join/' + roomCode);
  await guest.followInvitation(room, 'Iva');
  await expect(host.page.getByRole('main').getByText('Iva', { exact: true })).toBeVisible();
});

test('E2E-07 rejects a malformed room code', async ({ guest }) => {
  await guest.identify('Iva', 'join');
  await guest.enterCode('ABC');
  await expect(guest.page.getByRole('alert')).toContainText('Unesi kod od deset slova u obliku reči ili raniji kod od šest slova ili cifara.');
  await expect(guest.page).toHaveURL('/join');
});

test('E2E-08 rejects a third player in a two-seat room', async ({ host, guest, third }) => {
  const { roomCode } = await host.createRoom(2);
  await guest.join(roomCode);
  await expect(host.page.getByText('2 / 2 mesta popunjeno')).toBeVisible();
  await third.identify('Mila', 'join');
  const denied = third.response('POST', '/api/rooms/' + roomCode + '/join');
  await third.enterCode(roomCode);
  expect((await denied).status()).toBe(409);
  await expect(third.page.getByRole('alert')).toContainText('Soba je puna.');
  await expect(host.page.getByText('Mila', { exact: true })).toHaveCount(0);
});

test('E2E-09 @smoke updates both lobbies through SignalR without reloading', async ({ host, guest }) => {
  const socket = host.page.waitForEvent('websocket', ws => new URL(ws.url()).pathname === '/hubs/game');
  const { roomCode } = await host.createRoom();
  const joined = (await socket).waitForEvent('framereceived', frame => frame.payload.toString().includes('PlayerJoined'));
  await Promise.all([joined, guest.join(roomCode)]);
  for (const player of [host, guest]) {
    await expect(player.page.getByRole('main').getByText('Ana', { exact: true })).toBeVisible();
    await expect(player.page.getByRole('main').getByText('Iva', { exact: true })).toBeVisible();
    await expect(player.page.getByText('2 / 4 mesta popunjeno')).toBeVisible();
  }
  await expect(host.button('Pokreni rundu')).toBeEnabled();
});

test('E2E-10 @smoke starts the same round for both players', async ({ host, guest }) => {
  const { roomCode } = await host.createRoom();
  await guest.join(roomCode);
  const started = host.response('POST', '/api/rooms/' + roomCode + '/start');
  await host.button('Pokreni rundu').click();
  const { snapshot } = await (await started).json();
  expect(snapshot.phase).toBe('answering');
  expect(snapshot.round.number).toBe(1);
  for (const player of [host, guest]) {
    await expect(player.page.getByText('Runda 1', { exact: true })).toBeVisible();
    await expect(player.page.getByText(snapshot.round.letter, { exact: true })).toBeVisible();
    await expect(player.page.getByRole('textbox')).toHaveCount(snapshot.configuration.columns.length);
    await expect(player.button('Završi moj unos')).toBeEnabled();
  }
});

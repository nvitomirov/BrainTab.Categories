import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const origin = 'http://localhost:8080';

test('Nginx serves the React bundle, invitation links and local artwork', async () => {
  const home = await fetch(origin);
  assert.equal(home.status, 200);
  const html = await home.text();
  const invitation = await fetch(origin + '/join/GEOG42');
  assert.equal(invitation.status, 200);
  assert.equal(await invitation.text(), html);

  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script, 'Expected a production JavaScript bundle');
  const bundle = await (await fetch(origin + script)).text();
  const logo = bundle.match(/\/assets\/braintab-hedgehog-logo-v5-[\w-]+\.png/)?.[0];
  assert.ok(logo, 'Expected a versioned hedgehog logo');
  const image = await fetch(origin + logo);
  const source = new URL('../src/BrainTab.Categories.Web/src/assets/braintab-hedgehog-logo-v5.png', import.meta.url);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile(source));
  assert.equal((await fetch(origin + '/assets/missing.png')).status, 404);
});

test('the same origin forwards API responses and the anonymous session cookie', async () => {
  const profile = origin + '/api/profile';
  assert.equal((await fetch(profile)).status, 401);
  const created = await fetch(profile, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: 'Docker smoke test', avatar: 'fox' }),
  });
  assert.equal(created.status, 200);
  const player = await created.json();
  assert.ok(player.playerId);
  assert.equal(player.mock, false);
  const cookie = created.headers.getSetCookie().find(value => value.startsWith('__Host-braintab-session='));
  assert.ok(cookie && /; secure/i.test(cookie) && /; httponly/i.test(cookie), 'Expected the secure session cookie');
  const restored = await fetch(profile, { headers: { Cookie: cookie.split(';')[0] } });
  assert.equal(restored.status, 200);
  assert.deepEqual(await restored.json(), player);
  assert.equal((await fetch(origin + '/api/unknown')).status, 404);
});

test('SignalR negotiation and WebSocket handshake work through Nginx', { timeout: 10000 }, async () => {
  const hub = origin + '/hubs/game';
  const negotiation = await fetch(hub + '/negotiate?negotiateVersion=1', { method: 'POST' });
  assert.equal(negotiation.status, 200);
  const { connectionToken } = await negotiation.json();
  assert.ok(connectionToken);
  const socket = new WebSocket(hub.replace('http:', 'ws:') + '?id=' + encodeURIComponent(connectionToken));
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(4000) });
    const reply = once(socket, 'message', { signal: AbortSignal.timeout(4000) });
    socket.send('{"protocol":"json","version":1}\x1e');
    const [message] = await reply;
    assert.deepEqual(JSON.parse(message.data.split('\x1e')[0]), {});
  } finally {
    socket.close();
  }
});

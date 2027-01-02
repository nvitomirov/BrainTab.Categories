import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const origin = 'http://localhost:' + (process.env.BRAINTAB_WEB_PORT || '8080');

test('Nginx serves the React bundle, invitation links and local artwork', async () => {
  const home = await fetch(origin);
  assert.equal(home.status, 200);
  const html = await home.text();
  for (const route of ['/join/GEOG42', '/room/GEOG42']) {
    const page = await fetch(origin + route);
    assert.equal(page.status, 200, route);
    assert.equal(await page.text(), html, route);
  }

  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script, 'Expected a production JavaScript bundle');
  const response = await fetch(origin + script);
  assert.equal(response.status, 200);
  const bundle = await response.text();
  const logo = bundle.match(/\/assets\/braintab-[\w-]+\.png/)?.[0];
  assert.ok(logo, 'Expected a versioned hedgehog logo');
  const image = await fetch(origin + logo);
  assert.equal(image.status, 200);
  const source = new URL('../src/BrainTab.Categories.Web/src/assets/brand/braintab.png', import.meta.url);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), await readFile(source));
  for (const size of [16, 32]) {
    const path = '/assets/brand/favicon-' + size + '.png';
    assert.match(html, new RegExp('rel="icon"[^>]*sizes="' + size + 'x' + size + '"[^>]*href="' + path + '"'));
    const icon = await fetch(origin + path);
    assert.equal(icon.status, 200, path);
    const bytes = Buffer.from(await icon.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
    assert.deepEqual(bytes, await readFile(new URL('../src/BrainTab.Categories.Web/public' + path, import.meta.url)));
  }
  for (const path of ['/assets/missing.png', '/assets/missing.js', '/assets/missing.css']) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
});

const profile = origin + '/api/profile';

async function createSession() {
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
  return { player, headers: { Cookie: cookie.split(';')[0] } };
}

test('the same origin forwards API responses and the anonymous session cookie', async () => {
  assert.equal((await fetch(profile)).status, 401);
  const { player, headers } = await createSession();
  const restored = await fetch(profile, { headers });
  assert.equal(restored.status, 200);
  assert.deepEqual(await restored.json(), player);
  assert.equal((await fetch(origin + '/api/unknown')).status, 404);
});

test('SignalR rejects missing sessions and supports authenticated WebSockets through Nginx', { timeout: 10000 }, async () => {
  const hub = origin + '/hubs/game';
  const negotiate = hub + '/negotiate?negotiateVersion=1';
  assert.equal((await fetch(negotiate, { method: 'POST' })).status, 401);
  const { headers } = await createSession();
  const negotiation = await fetch(negotiate, { method: 'POST', headers });
  assert.equal(negotiation.status, 200);
  const { connectionToken } = await negotiation.json();
  assert.ok(connectionToken);
  const socket = new WebSocket(hub.replace('http:', 'ws:') + '?id=' + encodeURIComponent(connectionToken), { headers });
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

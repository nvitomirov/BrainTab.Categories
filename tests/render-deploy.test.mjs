import assert from 'node:assert/strict';
import test from 'node:test';
import { triggerDeploy, waitForRevision, validateRevision } from '../scripts/deploy-render.mjs';
import { verifyBuildTuple, verifyStaticSite } from '../scripts/smoke-render.mjs';
import { compatibilityMatrix, compatibilityRecoveryScenarios, compatibilityRunPlan, observeBrowserRecovery } from '../scripts/mixed-version-compatibility.mjs';

const revision = 'a'.repeat(40);

test('the smoke check requires direct game routes and readiness even without a pinned revision', async t => {
  const origin = 'https://smoke.invalid';
  const pages = new Set();
  let health;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname } = url;
    if (pathname === '/api/health/ready') return health;
    if (pathname === '/assets/app.js')
      return new Response('', { headers: { 'content-type': 'text/javascript', 'cache-control': 'immutable' } });
    if (pathname === '/hubs/game/negotiate') return new Response(null, { status: 401 });
    if (['/', '/join/ABC123', '/room/ABC123', '/join/ZEPAKOTIVA', '/room/ZEPAKOTIVA'].includes(pathname)) {
      assert.equal(url.origin, origin);
      assert.equal(options?.redirect, 'error', 'game navigation must stay on the requested host and path');
      pages.add(pathname + url.search);
      return new Response('<html><script src="/assets/app.js"></script></html>', { headers: { 'cache-control': 'no-cache' } });
    }
    return new Response(null, { status: 404 });
  });

  const ready = { status: 'ready', revision };
  health = Response.json(ready);
  await verifyStaticSite(origin, revision);
  assert.ok(pages.has('/join/ABC123?source=pilot'), 'check a direct invitation with a query string');
  assert.ok(pages.has('/join/ZEPAKOTIVA') && pages.has('/room/ZEPAKOTIVA'), 'check direct word-code routes');
  health = Response.json(ready);
  await verifyStaticSite(origin);
  health = Response.json({ ...ready, revision: revision.toUpperCase() });
  await verifyStaticSite(origin);
  health = Response.json({ ...ready, revision: 'unknown' });
  await verifyStaticSite(origin);
  health = Response.json(ready);
  await assert.rejects(verifyStaticSite(origin, 'b'.repeat(40)));
  for (const response of [
    Response.json(ready, { status: 202 }),
    new Response(JSON.stringify(ready), { headers: { 'content-type': 'text/html' } }),
    Response.json({ status: 'ready' }),
    Response.json({ ...ready, revision: ' ' }),
    Response.json({ ...ready, revision: 'typo' }),
    Response.json({ ...ready, revision: 'g'.repeat(40) }),
    Response.json({ ...ready, status: 'unavailable' }),
  ]) {
    health = response;
    await assert.rejects(verifyStaticSite(origin), /readiness check failed/);
  }
});

test('requires a full immutable Git commit, not a branch name or shell expression', () => {
  assert.equal(validateRevision(revision), revision);
  for (const value of ['main', 'abc1234', '../main', 'a'.repeat(40) + '\n', '$(anything)']) {
    assert.throws(() => validateRevision(value));
  }
});

test('triggers the exact SHA without following redirects or exposing the secret hook', async () => {
  let called;
  const fetchImpl = async (url, options) => {
    called = { url: new URL(url), options };
    return new Response('{}', { status: 200 });
  };
  await triggerDeploy({ hook: 'https://api.render.com/deploy/srv-test?key=secret', revision, fetchImpl });
  assert.equal(called.url.searchParams.get('ref'), revision);
  assert.equal(called.options.method, 'POST');
  assert.equal(called.options.redirect, 'error');
  await assert.rejects(triggerDeploy({ hook: 'https://example.com/?key=secret', revision, fetchImpl }));
  await assert.rejects(triggerDeploy({ hook: 'https://api.render.com/deploy/srv-test?key=secret', revision,
    fetchImpl: async () => { throw new Error('request failed at ?key=secret'); } }), error => !error.message.includes('secret'));
});

test('waits through old deployments, unavailable responses and cold-start HTML', async () => {
  let attempts = 0;
  await waitForRevision({ origin: 'https://categories.onrender.com', revision, sleep: async () => {},
    fetchImpl: async () => {
      attempts++;
      if (attempts === 1) return new Response('cold start', { status: 503 });
      if (attempts === 2) return new Response('<html>Loading</html>');
      return Response.json({ status: 'ready', revision: attempts === 3 ? 'b'.repeat(40) : revision });
    } });
  assert.equal(attempts, 4);
});

test('only HTTP 200 with a JSON readiness response confirms the revision', async () => {
  const body = { status: 'ready', revision };
  const replies = [
    Response.json(body, { status: 202 }),
    new Response(JSON.stringify(body), { headers: { 'content-type': 'text/html' } }),
    new Response('{', { headers: { 'content-type': 'application/json' } }),
    Response.json(body),
  ];
  await waitForRevision({ origin: 'https://categories.onrender.com', revision, timeoutMs: 1000,
    sleep: async () => {}, fetchImpl: async () => replies.shift() });
  assert.equal(replies.length, 0);
});

test('never accepts the right revision without a ready database', async () => {
  await assert.rejects(waitForRevision({ origin: 'https://categories.onrender.com', revision, timeoutMs: 5,
    sleep: async () => new Promise(resolve => setTimeout(resolve, 10)),
    fetchImpl: async () => Response.json({ status: 'unavailable', revision }) }), /not ready/i);
});


test('rejects a frontend and API build tuple mismatch', async t => {
  const tuple = {
    revision,
    releaseVersion: '0.1.0',
    backendVersion: '0.1.0',
    frontendVersion: '0.1.0',
  };
  t.mock.method(globalThis, 'fetch', async ({ pathname }) => Response.json(
    pathname === '/build-info.json' ? tuple : { ...tuple, frontendVersion: '0.1.1' }));
  await assert.rejects(verifyBuildTuple('https://smoke.invalid'), /frontendVersion/);
});


test('plans the two mixed-version deployment compatibility gates from immutable revisions', () => {
  const sourceRevision = '1'.repeat(40);
  const targetRevision = '2'.repeat(40);

  assert.deepEqual(compatibilityMatrix({ sourceRevision, targetRevision }), [
    {
      name: 'previous API after candidate migration',
      apiRevision: sourceRevision,
      schemaRevision: targetRevision,
      clientRevision: sourceRevision,
    },
    {
      name: 'previous client after candidate API',
      apiRevision: targetRevision,
      schemaRevision: targetRevision,
      clientRevision: sourceRevision,
    },
  ]);
});

test('rejects ambiguous or identical mixed-version revisions before building images', () => {
  const revision = 'a'.repeat(40);
  for (const sourceRevision of ['main', 'abc1234', '../main', '$(anything)']) {
    assert.throws(() => compatibilityMatrix({ sourceRevision, targetRevision: revision }));
  }
  assert.throws(() => compatibilityMatrix({ sourceRevision: revision, targetRevision: revision }));
});


test('plans isolated source and target images, candidate migration and both compatibility gates', () => {
  const sourceRevision = '1'.repeat(40);
  const targetRevision = '2'.repeat(40);

  assert.deepEqual(compatibilityRunPlan({ sourceRevision, targetRevision }), {
    sourceImage: 'categories-compat-source:' + sourceRevision.slice(0, 12),
    targetImage: 'categories-compat-target:' + targetRevision.slice(0, 12),
    phases: [
      {
        name: 'previous API after candidate migration',
        migrationImage: 'categories-compat-target:' + targetRevision.slice(0, 12),
        apiImage: 'categories-compat-source:' + sourceRevision.slice(0, 12),
        clientImage: 'categories-compat-source:' + sourceRevision.slice(0, 12),
      },
      {
        name: 'previous client after candidate API',
        migrationImage: 'categories-compat-target:' + targetRevision.slice(0, 12),
        apiImage: 'categories-compat-target:' + targetRevision.slice(0, 12),
        clientImage: 'categories-compat-source:' + sourceRevision.slice(0, 12),
      },
    ],
  });
});


test('requires a second browser WebSocket before accepting mixed-version recovery', async () => {
  const listeners = new Map();
  const page = { on: (name, listener) => listeners.set(name, listener) };
  const recovery = observeBrowserRecovery(page);
  const opened = listeners.get('websocket');
  assert.equal(typeof opened, 'function');

  opened({ url: () => 'ws://localhost/hubs/game?id=old' });
  assert.equal(recovery.count, 1);

  const reconnected = recovery.waitForCount(2, 100);
  opened({ url: () => 'ws://localhost/hubs/game?id=new' });
  await reconnected;
  assert.equal(recovery.count, 2);
});


test('requires the complete FE-12 recovery matrix in the mixed-version gate', () => {
  assert.deepEqual(compatibilityRecoveryScenarios(), [
    {
      name: 'lost response',
      expected: 'repeating the same command observes one persisted action',
    },
    {
      name: 'replaced tab',
      expected: 'the new tab takes over and the previous tab cannot mutate the game',
    },
    {
      name: 'expired session',
      expected: 'the open client cannot mutate the game after its session expires',
    },
  ]);
});

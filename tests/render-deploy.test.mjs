import assert from 'node:assert/strict';
import test from 'node:test';
import { triggerDeploy, waitForRevision, validateRevision } from '../scripts/deploy-render.mjs';

const revision = 'a'.repeat(40);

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

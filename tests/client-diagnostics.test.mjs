import assert from 'node:assert/strict';
import test from 'node:test';
import { createBatchReporter } from '../src/BrainTab.Categories.Web/src/observability/reporters/batchReporter.ts';

const revision = 'abc1234';
const event = { revision, event: 'performance.cls', value: 0.125, answer: 'private-marker' };

function fixture(statuses) {
  const calls = [];
  const pending = [];
  const report = createBatchReporter(revision, async (url, options) => {
    calls.push({ url, options });
    const status = statuses.shift();
    if (!status) throw new Error('offline');
    return { status };
  }, (run, delay) => pending.push({ run, delay }));
  async function drain() {
    for (let i = 0; pending.length && i < 20; i++) await pending.shift().run();
    assert.equal(pending.length, 0, 'delivery must stop without a reporting loop');
  }
  return { calls, report, pending, drain };
}

test('bounded diagnostics batch is same-origin, credential-free and explicitly projected', async () => {
  const { calls, report, pending, drain } = fixture([202, 202, 202, 202]);
  report({ ...event, event: 'private-marker' });
  report({ ...event, value: Number.NaN });
  report({ ...event, revision: 'private-marker' });
  assert.equal(pending.length, 0);
  for (let i = 0; i < 100; i++) report(event);
  assert.equal(pending.length, 1);
  await drain();
  assert.equal(calls.length, 4);
  for (const { url, options } of calls) {
    assert.equal(url, '/api/diagnostics/v1');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { revision,
      events: Array(8).fill({ name: 'performance.cls', value: 0.125 }) });
  }
});

test('HTTP 429 backs off once and offline failure cannot trigger unbounded delivery', async () => {
  const { calls, report, pending, drain } = fixture([429, 0, 202]);
  report(event);
  await pending.shift().run();
  assert.equal(calls.length, 1);
  assert.ok(pending[0].delay >= 1000);
  await drain();
  assert.equal(calls.length, 2);
  report({ ...event, event: 'round.answer_save_failed' });
  await drain();
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[2].options.body).events, [{ name: 'round.answer_save_failed' }]);
});

test('a disabled endpoint stops subsequent sends for this page', async () => {
  const { calls, report, drain } = fixture([404]);
  report(event);
  await drain();
  report(event);
  await drain();
  assert.equal(calls.length, 1);
});

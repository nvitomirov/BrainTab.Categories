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

test('Grafana requires both accepted signals for the same exact build', async () => {
  const { hasClientSignals } = await import('../src/BrainTab.Categories.Web/scripts/client-dashboard.mjs');
  const sha = 'a'.repeat(40);
  const sample = (event, revision = sha, count = '1') => ({ metric: { event, revision }, value: [1, count] });
  const failed = sample('round.answer_save_failed');
  const recovered = sample('signalr.reconnected');
  assert.equal(hasClientSignals([failed, recovered], sha), true);
  assert.equal(hasClientSignals([failed, failed], sha), false);
  assert.equal(hasClientSignals([failed, sample('signalr.reconnected', 'b'.repeat(40))], sha), false);
  assert.equal(hasClientSignals([failed, sample('signalr.reconnected', sha, '0')], sha), false);
  assert.equal(hasClientSignals([failed, sample('signalr.reconnected', sha, 'Infinity')], sha), false);
  assert.equal(hasClientSignals([failed, recovered], sha.slice(0, 8)), false);
});

test('the pilot panel groups by build and event and is checked after the browser run', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const path = 'observability/grafana/dashboards/client-pilot.json';
  assert.ok(existsSync(path), 'Missing revision panel for client diagnostics');
  const panel = JSON.parse(readFileSync(path, 'utf8')).panels[0];
  assert.equal(panel.datasource.uid, 'prometheus');
  assert.match(panel.targets[0].expr, /sum by \(revision, event\) \(client_events_total/);
  const script = readFileSync('src/BrainTab.Categories.Web/scripts/e2e.mjs', 'utf8');
  assert.match(script, /if \(diagnostics && result.status === 0\) await checkClientDashboard/);
  const overlay = readFileSync('docker/compose.client-pilot.yaml', 'utf8');
  assert.match(overlay, /Observability__Traffic: synthetic/);
  assert.match(overlay, /Diagnostics__SyntheticExport: "true"/);
  assert.match(overlay, /127\.0\.0\.1::3000/);
  assert.doesNotMatch(overlay, /::431[78]/);
});

test('pilot export is isolated from non-synthetic workloads and other meters', async () => {
  const { readFileSync } = await import('node:fs');
  const receiver = readFileSync('src/BrainTab.Categories.Api/Endpoints/ClientDiagnostics.cs', 'utf8');
  assert.match(receiver, /GetValue<bool>\("Diagnostics:SyntheticExport"\) &&\s*configuration\["Observability:Traffic"\] == "synthetic"/);
  assert.match(receiver, /\.AddMeter\(MeterName\)\s*\.AddOtlpExporter/);
  const rules = readFileSync('observability/collector/client-pilot.yaml', 'utf8');
  assert.match(rules, /keep_keys\(datapoint.attributes, \["event"\]\)/);
  assert.match(rules, /set\(datapoint.attributes\["revision"\], resource.attributes\["service.version"\]\) where IsMatch/);
  assert.doesNotMatch(rules, /logs:|traces:/);
});

test('each terminal recovery outcome carries only its bounded duration and reaches the pilot allowlist', async () => {
  const names = ['signalr.recovery_succeeded', 'signalr.recovery_failed', 'signalr.recovery_replaced', 'signalr.recovery_cancelled'];
  const { calls, report, drain } = fixture([202]);
  for (const name of names) {
    report({ ...event, event: name, durationMs: 150, roomId: 'private-marker' });
    report({ ...event, event: name, durationMs: -1 });
  }
  report({ ...event, event: 'signalr.recovery_unknown', durationMs: 5 });
  await drain();
  assert.equal(calls.length, 1, 'terminal recovery samples were dropped');
  assert.deepEqual(JSON.parse(calls[0].options.body), { revision,
    events: names.map(name => ({ name, value: 150 })) });
  const { readFileSync } = await import('node:fs');
  const rules = readFileSync('observability/collector/client-pilot.yaml', 'utf8');
  for (const name of names) assert.ok(rules.includes('attributes["event"] != "' + name + '"'));
});

test('the pilot acknowledges receipt and display once without exporting game identifiers', async () => {
  const { calls, report, drain } = fixture([202]);
  for (const name of ['signalr.delivery_received', 'signalr.delivery_displayed']) {
    report({ ...event, event: name, roomId: 'private-marker', durationMs: 210 });
    report({ ...event, event: name, durationMs: Infinity });
  }
  await drain();
  assert.equal(calls.length, 1, 'delivery measurements were dropped');
  assert.deepEqual(JSON.parse(calls[0].options.body), { revision, events: [
    { name: 'signalr.delivery_received', value: 210 }, { name: 'signalr.delivery_displayed', value: 210 },
  ] });
});

test('the acknowledgement measures the successful response separately and never invents a missing one', async () => {
  const { acknowledgeDelivery, acknowledgementSummary } =
    await import('../src/BrainTab.Categories.Web/e2e/helpers/acknowledge.ts');
  const view = { receiptMs: 220, visibleMs: 345 };
  const requests = [];
  const send = async (url, init) => {
    requests.push({ url, init });
    return { status: 202 };
  };
  assert.equal(await acknowledgeDelivery(revision, view, send, () => 415), 70);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/diagnostics/v1');
  assert.equal(requests[0].init.credentials, 'omit');
  assert.deepEqual(JSON.parse(requests[0].init.body).events, [
    { name: 'signalr.delivery_received', value: 220 }, { name: 'signalr.delivery_displayed', value: 345 },
  ]);
  assert.equal(await acknowledgeDelivery(revision, { ...view, receiptMs: null }, send, () => 500), null);
  assert.equal(requests.length, 1);
  assert.equal(await acknowledgeDelivery(revision, view, async () => ({ status: 404 }), () => 500), null);
  assert.deepEqual(acknowledgementSummary([70, null, 55]), { acknowledged: 2, acknowledgementP95Ms: 70 });
  assert.deepEqual(acknowledgementSummary([null]), { acknowledged: 0, acknowledgementP95Ms: null });
});

test('the delivery trial leaves capacity for automatic diagnostics in every one-minute window', async () => {
  const { trialPauseMs } = await import('../src/BrainTab.Categories.Web/e2e/helpers/acknowledge.ts');
  assert.equal(trialPauseMs(undefined, 0), 0);
  const starts = [];
  for (let i = 0; i < 10; i++) {
    const now = (starts.at(-1) ?? 0) + 4000;
    starts.push(now + trialPauseMs(starts.at(-1), now));
  }
  for (const start of starts) {
    assert.ok(starts.filter(t => t >= start && t < start + 60000).length <= 6);
  }
  assert.equal(trialPauseMs(500, 15500), 0);
});

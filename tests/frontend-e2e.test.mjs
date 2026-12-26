import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

test('both PR and deployment verification run the selected revision and retain the failure report', () => {
  const workflow = readFileSync('.github/workflows/verify.yml', 'utf8');
  assert.match(workflow, /frontend-e2e:[\s\S]*uses: \.\/\.github\/workflows\/frontend-e2e.yml\s+with:\s+revision: \$\{\{ inputs.revision \}\}/);
  const e2e = readFileSync('.github/workflows/frontend-e2e.yml', 'utf8');
  assert.match(e2e, /workflow_dispatch:[\s\S]*options: \[smoke, all\]/);
  const job = e2e.match(/^  frontend-e2e:[\s\S]*?(?=^  [\w-]+:|(?![\s\S]))/m)?.[0] ?? '';
  assert.match(job, /npm run test:e2e/);
  assert.match(job, /if: always\(\)[\s\S]*actions\/upload-artifact@[a-f0-9]{40}[\s\S]*playwright-report/);
  assert.doesNotMatch(job, /continue-on-error/);
});

test('rollback gets the suite from the workflow commit and builds the requested application separately', () => {
  const job = readFileSync('.github/workflows/frontend-e2e.yml', 'utf8');
  assert.match(job, /ref: \$\{\{ github.workflow_sha \}\}\s+path: harness/);
  assert.match(job, /ref: \$\{\{ inputs.revision \|\| github.sha \}\}\s+path: application/);
  assert.match(job, /working-directory: harness\s+run: node --test tests\/frontend-e2e.test.mjs/);
  assert.match(job, /working-directory: harness\/src\/BrainTab.Categories.Web\s+run: \|\s+npm ci/);
  assert.match(job, /E2E_APP_ROOT: \$\{\{ github.workspace \}\}\/application/);
  const runner = readFileSync('src/BrainTab.Categories.Web/scripts/e2e.mjs', 'utf8');
  assert.match(runner, /\.\.\.composeFiles\(process\.env\.E2E_APP_ROOT\)/);
  assert.match(job, /path: harness\/src\/BrainTab.Categories.Web\/playwright-report\//);
});

test('a pre-Playwright application supplies both build contexts without supplying test files', async t => {
  const { composeFiles } = await import('../src/BrainTab.Categories.Web/scripts/e2e-compose.mjs');
  const app = mkdtempSync(join(tmpdir(), 'previous release '));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  mkdirSync(join(app, 'docker', 'web'), { recursive: true });
  mkdirSync(join(app, 'src', 'BrainTab.Categories.Web'), { recursive: true });
  copyFileSync('docker/compose.yaml', join(app, 'docker', 'compose.yaml'));
  const config = JSON.parse(execFileSync('docker', ['compose', '-p', 'rollback-test',
    ...composeFiles(app), 'config', '--format', 'json'], {
    env: { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', POSTGRES_PASSWORD: 'unused' },
  }));
  for (const service of ['api', 'migrate']) assert.equal(resolve(config.services[service].build.context), app);
  assert.equal(resolve(config.services.web.build.context), join(app, 'src', 'BrainTab.Categories.Web'));
  assert.equal(config.volumes['postgres-data'].name, 'rollback-test_postgres-data');
  assert.equal(config.services.api.ports?.length ?? 0, 0);
  assert.deepEqual(composeFiles(), ['-f', resolve('docker/compose.yaml'), '-f', resolve('docker/compose.e2e.yaml')]);
});

test('Compose isolates E2E ports and ignores development volume settings', () => {
  const project = 'categories-e2e-test';
  const config = JSON.parse(execFileSync('docker', ['compose', '-p', project, '-f', 'docker/compose.yaml',
    '-f', 'docker/compose.e2e.yaml', 'config', '--format', 'json'], {
    env: { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', POSTGRES_PASSWORD: 'unused',
      POSTGRES_VOLUME_NAME: 'development', POSTGRES_VOLUME_EXTERNAL: 'true' },
  }));
  const volume = config.volumes['postgres-data'];
  assert.equal(volume.name, project + '_postgres-data');
  assert.ok(!volume.external);
  assert.equal(config.services.api.ports?.length ?? 0, 0);
  assert.equal(config.services.web.ports.length, 1);
  assert.equal(config.services.web.ports[0].host_ip, '127.0.0.1');
  assert.ok(!config.services.web.ports[0].published);
});

test('count each new round once per viewer despite batched frames and outbox retries', async () => {
  const { startedRounds } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  const start = roundId => JSON.stringify({ type: 1, target: 'RoundStarted', arguments: [{ roundId }] }) + '\x1e';
  const frames = ['{"type":6}\x1e' + start('second'), start('second')];
  assert.deepEqual(startedRounds(frames), ['second']);
  assert.deepEqual(startedRounds([...frames, start('third')]), ['second', 'third']);
  assert.deepEqual(startedRounds([]), []);
});

test('failure timeline preserves only time, service and known severities or status codes', async () => {
  const { serviceTimeline } = await import('../src/BrainTab.Categories.Web/scripts/e2e-logs.mjs');
  const time = '2026-12-24T10:12:15.123Z';
  const lines = [
    'api-1 | ' + time + ' {"@l":"Warning","@mt":"private answer"}',
    'api-1 | ' + time + ' {"@mt":"private value"}',
    'web-1 | ' + time + ' 127.0.0.1 - - [date] "GET /secret HTTP/1.1" 409 100 "-"',
    'migrate-1 | ' + time + ' {"@l":"private"}',
    'api-1 | ' + time + ' invalid secret',
  ];
  assert.deepEqual(serviceTimeline(lines.join('\n')), [
    time + ' api Warning', time + ' api Information', time + ' web 409',
  ]);
});


test('mixed-version gate keeps the previous Chromium page open across the API switch', () => {
  const workflow = readFileSync('.github/workflows/verify.yml', 'utf8');
  assert.match(workflow, /npx playwright install --with-deps chromium[\s\S]*node scripts\/test-mixed-version-compatibility\.mjs/);
  const runner = readFileSync('scripts/test-mixed-version-compatibility.mjs', 'utf8');
  assert.match(runner, /chromium\.launch/);
  assert.match(runner, /verifyOpenPreviousClient/);
  assert.doesNotMatch(runner, /page\.reload/);
});

test('measure the first committed start per room, round and version despite batched frames', async () => {
  const { firstStartReceipt } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  const target = { roomId: 'test-room', roundId: 'round-one', roomVersion: 3 };
  const start = value => JSON.stringify({ type: 1, target: 'GameStarted', arguments: [value] }) + '\x1e';
  const frames = [
    { at: 3, payload: start({ ...target, roomVersion: 2 }) },
    { at: 5, payload: start({ ...target, roomId: 'other' }) },
    { at: 8, payload: '{"type":6}\x1e' + start(target) + start(target) },
    { at: 9, payload: start(target) },
  ];
  assert.equal(firstStartReceipt(frames, target), 8);
  assert.equal(firstStartReceipt(frames, { ...target, roundId: 'next' }), undefined);
});

test('delivery requires both the committed snapshot and display after receipt', async () => {
  const { observedDelivery } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  const target = { roomId: 'test-room', roundId: 'round-one', roomVersion: 3 };
  const view = { roomId: target.roomId, round: { roundId: target.roundId }, stateVersion: 3 };
  const observation = (at, shown, snapshot = view) => observedDelivery(target, snapshot, at, shown);
  assert.equal(observation(960, 160), false, 'the command response can render before fan-out');
  assert.equal(observation(undefined, 1200), false);
  assert.equal(observation(960, 1200, { ...view, stateVersion: 2 }), false);
  assert.equal(observation(960, 1200, { ...view, roomId: 'other' }), false);
  assert.equal(observation(960, 1200, { ...view, round: { roundId: 'other' } }), false);
  assert.equal(observation(960, 1200), true);
});

test('derive event origin from the persisted round and reject clock drift outside the command', async () => {
  const { roundEventOrigin } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  const epoch = Date.parse('2026-12-26T00:00:00Z');
  const endsAt = '2026-12-26T00:01:30.250Z';
  assert.equal(roundEventOrigin(endsAt, 90, epoch, 120, 310), 250);
  assert.throws(() => roundEventOrigin(endsAt, 90, epoch, 251, 310), /clock/);
  assert.throws(() => roundEventOrigin(endsAt, 90, epoch, 120, 249), /clock/);
  assert.throws(() => roundEventOrigin('invalid', 90, epoch, 120, 310), /clock/);
});

test('separate missing receipts from the nearest rank percentile at two seconds', async () => {
  const { receiptSummary } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  assert.deepEqual(receiptSummary([null, 2000, 100]), { missing: 1, p95Ms: 2000, belowTarget: false });
  assert.deepEqual(receiptSummary([null, null]), { missing: 2, p95Ms: null, belowTarget: null });
  assert.deepEqual(receiptSummary([...Array(19).fill(1999), 2150]), { missing: 0, p95Ms: 1999, belowTarget: true });
});

test('invalid observation times cannot count towards the two second target', async () => {
  const { receiptSummary } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  for (const value of [-1, NaN, Infinity]) assert.throws(() => receiptSummary([value]), /clock/);
});

test('summarize individual recipients across games without counting missing values as zero', async () => {
  const { deliverySummary } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  const games = [
    [{ receiptMs: null, visibleMs: null }, { receiptMs: 1, visibleMs: 10 }],
    ...Array.from({ length: 9 }, () => [
      { receiptMs: 100, visibleMs: 110 }, { receiptMs: 1999, visibleMs: 2200 },
    ]),
    [{ receiptMs: 2000, visibleMs: 2300 }, { receiptMs: 2100, visibleMs: 2500 }],
  ];
  assert.deepEqual(deliverySummary(games), {
    expected: 22, missing: 1, notDisplayed: 1, receiptP95Ms: 2000,
    visibleP95Ms: 2300, atOrAboveTarget: 2, belowTarget: false,
  });
  assert.throws(() => deliverySummary([[{ receiptMs: 5, visibleMs: 4 }]]), /clock/);
});

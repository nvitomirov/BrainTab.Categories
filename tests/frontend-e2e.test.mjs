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

test('pilot layout also runs in Firefox and WebKit on pull requests', () => {
  const workflow = readFileSync('.github/workflows/frontend-e2e.yml', 'utf8');
  const config = readFileSync('src/BrainTab.Categories.Web/playwright.config.ts', 'utf8');
  assert.match(workflow, /playwright install --with-deps chromium firefox webkit/);
  assert.match(workflow, /PILOT_BROWSERS: .*github.event_name == 'pull_request'/);
  for (const name of ['firefox', 'webkit']) {
    assert.ok(config.includes("name: '" + name + "-pilot'"));
    assert.ok(config.includes("browserName: '" + name + "'"));
  }
  assert.match(config, /testMatch: '\*\*\/pilot-layout\.spec\.ts'/);
});

test('WebKit loopback uses a verified HTTPS origin and forwards application traffic', async t => {
  const { createServer } = await import('node:http');
  const { get } = await import('node:https');
  const { once } = await import('node:events');
  const { startPilotTls } = await import('../src/BrainTab.Categories.Web/scripts/pilot-tls.mjs');
  const upstream = createServer((req, res) => res.end(req.url));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => upstream.close());
  const relay = await startPilotTls(upstream.address().port);
  t.after(() => relay.close());
  const { X509Certificate } = await import('node:crypto');
  const anchor = new X509Certificate(readFileSync(relay.cert));
  assert.equal(anchor.ca, true, 'WebKit requires an isolated issuer trust anchor');
  assert.match(relay.url, /^https:\/\/127\.0\.0\.1:\d+$/);
  const text = await new Promise((resolve, reject) => {
    get(relay.url + '/api/profile', { ca: readFileSync(relay.cert), agent: false }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve(body));
    }).on('error', reject);
  });
  assert.equal(text, '/api/profile');
});

test('pilot browsers trust only the disposable issuer inside the web test network', async () => {
  const { browserArguments } = await import('../src/BrainTab.Categories.Web/scripts/pilot-tls.mjs');
  const args = browserArguments('a'.repeat(64), '/project/web', '/tmp/issuer', '1.66.0', ['--grep', 'layout']);
  assert.ok(args.includes('--network=container:' + 'a'.repeat(64)));
  assert.ok(args.includes('/tmp/issuer/ca.pem:/etc/ssl/certs/ca-certificates.crt:ro'));
  assert.ok(args.includes('mcr.microsoft.com/playwright:v1.66.0-noble'));
  assert.ok(args.includes('--rm'));
  assert.deepEqual(args.slice(-2), ['--grep', 'layout']);
  assert.doesNotMatch(args.join(' '), /docker\.sock|privileged|--network=host|ignoreHTTPSErrors/);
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

test('observe round confirmation only after each recipient received and displayed the prior preview', async () => {
  const { observedPreview } = await import('../src/BrainTab.Categories.Web/e2e/helpers/events.ts');
  const target = { roomId: 'test-room', roundId: 'round-one', roomVersion: 4, letter: 'Ć' };
  const preview = { roomId: target.roomId, stateVersion: 4, phase: 'preview',
    round: { roundId: target.roundId, letter: target.letter } };
  const frame = value => ({ at: 100, payload: JSON.stringify({ type: 1, target: 'GameStarted',
    arguments: [value] }) + '\x1e' });
  // Reproduce the failed CI trace: the last prior snapshot was lobby v3,
  // and the first new GET already showed answering v5.
  const observed = (view, frames = [frame(target)], shown = true, inputsLocked = true) =>
    observedPreview(target, view, frames, shown, inputsLocked);
  assert.equal(observed({ ...preview, phase: 'lobby', stateVersion: 3, round: null }), false);
  assert.equal(observed({ ...preview, phase: 'answering', stateVersion: 5 }), false);
  assert.equal(observed(preview, []), false);
  assert.equal(observed(preview, [frame({ ...target, roomVersion: 3 })]), false);
  assert.equal(observed(preview, [frame(target)], false), false);
  assert.equal(observed(preview, [frame(target)], true, false), false);
  assert.equal(observed({ ...preview, round: { ...preview.round, letter: 'A' } }), false);
  assert.equal(observed(preview), true);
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

test('the isolated pilot forwards the PR event and SHA for diagnostics without forwarding credentials', () => {
  const source = readFileSync('src/BrainTab.Categories.Web/scripts/pilot-tls.mjs', 'utf8');
  for (const key of ['GITHUB_EVENT_NAME', 'GITHUB_SHA']) {
    assert.ok(source.includes("'-e', '" + key + "'"), 'missing pilot variable ' + key);
  }
  assert.doesNotMatch(source, /GITHUB_TOKEN|GRAFANA_ADMIN_PASSWORD|POSTGRES_PASSWORD|--env-file/);
});

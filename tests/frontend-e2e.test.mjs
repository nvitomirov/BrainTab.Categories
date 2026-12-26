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

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('both PR and deployment verification run the selected revision and retain the failure report', () => {
  const workflow = readFileSync('.github/workflows/verify.yml', 'utf8');
  assert.match(workflow, /frontend-e2e:[\s\S]*uses: \.\/\.github\/workflows\/frontend-e2e.yml\s+with:\s+revision: \$\{\{ inputs.revision \}\}/);
  const e2e = readFileSync('.github/workflows/frontend-e2e.yml', 'utf8');
  assert.match(e2e, /workflow_dispatch:[\s\S]*options: \[smoke, all\]/);
  const job = e2e.match(/^  frontend-e2e:[\s\S]*?(?=^  [\w-]+:|(?![\s\S]))/m)?.[0] ?? '';
  assert.match(job, /ref: \$\{\{ inputs.revision \|\| github.sha \}\}/);
  assert.match(job, /npm run test:e2e/);
  assert.match(job, /if: always\(\)[\s\S]*actions\/upload-artifact@[a-f0-9]{40}[\s\S]*playwright-report/);
  assert.doesNotMatch(job, /continue-on-error/);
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

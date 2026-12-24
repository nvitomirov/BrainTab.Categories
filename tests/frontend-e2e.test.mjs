import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('both PR and deployment verification run the selected revision and retain the failure report', () => {
  const workflow = readFileSync('.github/workflows/verify.yml', 'utf8');
  const job = workflow.match(/^  frontend-e2e:[\s\S]*?(?=^  [\w-]+:|(?![\s\S]))/m)?.[0] ?? '';
  assert.match(job, /ref: \$\{\{ inputs.revision \}\}/);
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

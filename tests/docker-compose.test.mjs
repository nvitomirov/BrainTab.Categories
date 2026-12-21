import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = join(root, 'docker');

function config(overrides = {}) {
  const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', POSTGRES_PASSWORD: 'test-only' };
  for (const key of ['COMPOSE_PROJECT_NAME', 'COMPOSE_ENV_FILES', 'POSTGRES_VOLUME_NAME', 'POSTGRES_VOLUME_EXTERNAL']) {
    delete env[key];
  }
  return JSON.parse(execFileSync('docker', ['compose', '-f', 'compose.yaml', 'config', '--format', 'json'],
    { cwd: directory, env: { ...env, ...overrides }, encoding: 'utf8' }));
}

test('Compose defaults to braintab-categories and keeps local ports and build contexts', async () => {
  const { name, services, volumes, networks } = config();
  assert.equal(name, 'braintab-categories');
  assert.equal(networks.default.name, 'braintab-categories_default');
  assert.equal(volumes['postgres-data'].name, 'braintab-categories_postgres-data');
  assert.ok(!volumes['postgres-data'].external);
  assert.equal(services.postgres.volumes[0].source, 'postgres-data');
  assert.deepEqual(services.api.build, services.migrate.build);
  assert.equal(resolve(services.api.build.context), resolve(root));
  assert.equal(resolve(services.web.build.context), join(root, 'src', 'BrainTab.Categories.Web'));
  for (const [service, port] of [['api', 5188], ['web', 8080]]) {
    const { build, ports } = services[service];
    assert.equal(ports[0].host_ip, '127.0.0.1');
    assert.equal(Number(ports[0].published), port);
    const dockerfile = resolve(build.context, build.dockerfile);
    assert.equal(dockerfile, join(directory, service, 'Dockerfile'));
    await access(dockerfile);
    await access(dockerfile + '.dockerignore');
  }
  await access(join(services.web.build.additional_contexts.nginx_config, 'nginx.conf'));
});

test('Web waits for a healthy API and only the API runs the HTTP probe', () => {
  const { api, migrate, web } = config().services;
  assert.equal(web.depends_on.api.condition, 'service_healthy');
  assert.equal(api.depends_on.migrate.condition, 'service_completed_successfully');
  assert.equal(migrate.depends_on.postgres.condition, 'service_healthy');
  assert.equal(migrate.healthcheck, undefined);
  assert.deepEqual(api.healthcheck.test, ['CMD', 'dotnet', 'BrainTab.Categories.Api.dll', 'healthcheck']);
});

test('an existing external volume can be reused without changing the project name', () => {
  const { name, volumes } = config({
    POSTGRES_VOLUME_NAME: 'igrice_postgres-data',
    POSTGRES_VOLUME_EXTERNAL: 'true',
  });
  assert.equal(name, 'braintab-categories');
  assert.equal(volumes['postgres-data'].name, 'igrice_postgres-data');
  assert.equal(volumes['postgres-data'].external, true);
});

test('custom project names still isolate their database by default', () => {
  const { volumes } = config({ COMPOSE_PROJECT_NAME: 'isolated-test' });
  assert.equal(volumes['postgres-data'].name, 'isolated-test_postgres-data');
});

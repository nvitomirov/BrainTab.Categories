import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = join(root, 'docker');

test('Compose keeps the existing database, local ports and build contexts', async () => {
  const env = { ...process.env, POSTGRES_PASSWORD: 'test-only' };
  delete env.COMPOSE_PROJECT_NAME;
  delete env.COMPOSE_FILE;
  const { name, services, volumes } = JSON.parse(execFileSync('docker',
    ['compose', '--env-file', '.env.example', 'config', '--format', 'json'],
    { cwd: directory, env, encoding: 'utf8' }));
  assert.equal(name, 'igrice');
  assert.equal(volumes['postgres-data'].name, 'igrice_postgres-data');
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

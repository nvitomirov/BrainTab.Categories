import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { accessSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const directory = fileURLToPath(new URL('../docker/', import.meta.url));
const overlay = 'compose.observability.yaml';
const monitoring = ['collector', 'grafana', 'loki', 'prometheus', 'tempo'];

test('Collector retains the worker metric dimension without expanding log or trace labels', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  assert.ok(config.includes('keep_keys(datapoint.attributes, ["workload", "worker", "db.client.connection.state"])'));
  for (const signal of ['log', 'span']) assert.ok(config.includes(`keep_keys(${signal}.attributes, ["workload"])`));
});

function config(files, password = 'test-only') {
  const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', POSTGRES_PASSWORD: 'test-only',
    GRAFANA_ADMIN_PASSWORD: password };
  for (const key of ['COMPOSE_ENV_FILES', 'COMPOSE_PROJECT_NAME', 'POSTGRES_VOLUME_NAME',
    'POSTGRES_VOLUME_EXTERNAL', 'GRAFANA_PORT', 'OTLP_HTTP_PORT', 'OTLP_GRPC_PORT']) delete env[key];
  return JSON.parse(execFileSync('docker', ['compose', ...files.flatMap(f => ['-f', f]),
    'config', '--format', 'json'], { cwd: directory, env, encoding: 'utf8', stdio: 'pipe' }));
}

test('monitoring leaves game services, health gates and database storage unchanged', () => {
  const base = config(['compose.yaml'], '');
  const merged = config(['compose.yaml', overlay]);
  assert.deepEqual(Object.keys(base.services).sort(), ['api', 'migrate', 'postgres', 'web']);
  for (const [name, service] of Object.entries(base.services)) {
    assert.deepEqual(merged.services[name], service);
  }
  assert.deepEqual(merged.volumes['postgres-data'], base.volumes['postgres-data']);
  assert.deepEqual(Object.keys(merged.services).filter(s => !base.services[s]).sort(), monitoring);
});

test('standalone monitoring keeps storage private and publishes only local ingestion and Grafana', () => {
  const { services, volumes } = config([overlay]);
  assert.deepEqual(Object.keys(services).sort(), monitoring);
  assert.ok(!volumes['postgres-data']);
  for (const [name, service] of Object.entries(services)) {
    assert.match(service.image, /:v?\d+\.\d+\.\d+$/);
    assert.deepEqual(Object.keys(service.networks), ['monitoring']);
    assert.ok(service.mem_limit);
    const ports = service.ports ?? [];
    assert.deepEqual(ports.map(p => Number(p.published)).sort(),
      name === 'grafana' ? [3000] : name === 'collector' ? [4317, 4318] : []);
    for (const port of ports) assert.equal(port.host_ip, '127.0.0.1');
    const configs = service.volumes.filter(v => v.type === 'bind');
    assert.ok(configs.length);
    for (const mount of configs) {
      assert.equal(mount.read_only, true);
      accessSync(mount.source);
    }
    if (name !== 'collector') assert.ok(service.volumes.some(v => v.type === 'volume' && volumes[v.source]));
  }
});

test('Grafana requires a supplied password only for the optional stack', () => {
  assert.throws(() => config([overlay], ''), /GRAFANA_ADMIN_PASSWORD/);
  const { services } = config([overlay], 'injected-test-value');
  assert.equal(services.grafana.environment.GF_SECURITY_ADMIN_PASSWORD, 'injected-test-value');
  assert.equal(services.grafana.environment.GF_AUTH_ANONYMOUS_ENABLED, 'false');
});

test('pool state is bounded and no-data is distinct from zero on the PostgreSQL dashboard', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const config = read('observability/collector/config.yaml');
  assert.ok(config.includes('metric.name != "db.client.connection.count"'), 'missing bounded pool state');
  for (const value of ['used', 'idle']) assert.ok(config.includes('["db.client.connection.state"] != "' + value + '"'));
  assert.ok(read('docker/compose.observability.yaml').includes('postgres-pool.json:ro'), 'missing provisioned dashboard');
  const dashboard = JSON.parse(read('observability/grafana/dashboards/postgres-pool.json'));
  assert.equal(dashboard.uid, 'braintab-postgres');
  const expressions = dashboard.panels.map(panel => panel.targets[0].expr);
  assert.match(expressions[0], /db_client_connection_count.*used.*db_client_connection_max/);
  assert.match(expressions[1], /database_connection_acquisition_seconds_sum.*database_connection_acquisition_seconds_count/);
  assert.match(expressions[2], /postgres_lock_waiters.*postgres_statistics_available == 1/);
  assert.equal(dashboard.panels[2].fieldConfig.defaults.noValue, 'No data');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('optional alerting stack provisions incident rules, existing worker rules and a strictly local receiver', () => {
  const rules = read('observability/prometheus/pilot-alerts.yaml');
  for (const alert of ['ApiUnavailable','DatabaseUnavailable','HighServerErrorRate','PoolSaturation','ReconnectFailures','TelemetryMissing','WorkerStalled']) {
    assert.match(rules, new RegExp('alert: BrainTab' + alert));
  }
  const config = read('observability/prometheus/pilot-prometheus.yaml');
  assert.equal((config.match(/worker-alerts\.yaml/g) ?? []).length, 1);
  assert.match(config, /pilot-alerts\.yaml/);
  const routes = read('observability/alertmanager/alertmanager.yaml');
  assert.match(routes, /group_by: \[environment, service, incident\]/);
  assert.match(routes, /equal: \[environment, service, incident\]/);
  assert.match(routes, /send_resolved: true/);
  assert.deepEqual([...routes.matchAll(/url: ([^\n]+)\n/g)].map(x=>x[1]), ['http://alert-receiver:8080/alerts']);
  const compose = read('docker/compose.alerting.yaml');
  assert.match(compose, /prometheus:/);
  assert.match(compose, /alertmanager:/);
  assert.match(compose, /alert-receiver:/);
  assert.doesNotMatch(compose, /\bports:/);
});

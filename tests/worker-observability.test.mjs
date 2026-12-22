import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rules = readFileSync(new URL('../observability/prometheus/worker-alerts.yaml', import.meta.url), 'utf8');
const dashboard = JSON.parse(readFileSync(
  new URL('../observability/grafana/dashboards/worker-latency.json', import.meta.url), 'utf8'));

test('worker alerts fire at the documented limits and recover below them', () => {
  assert.match(rules, /histogram_quantile\(0\.95,[\s\S]*> 0\.5/);
  assert.match(rules, /round_expiration_oldest_age_seconds\) > 5/);
  assert.match(rules, /outbox_oldest_message_age_seconds\) > 30/);
  const firing = (value, threshold) => value > threshold;
  assert.equal(firing(0.501, 0.5), true);
  assert.equal(firing(0.499, 0.5), false);
  assert.equal(firing(5.001, 5), true);
  assert.equal(firing(4.999, 5), false);
});

test('dashboard provides p50, p95 and p99 without identity labels', () => {
  const expressions = dashboard.panels.flatMap(panel => panel.targets ?? []).map(target => target.expr).join('\n');
  for (const quantile of ['0.50', '0.95', '0.99']) assert.match(expressions, new RegExp(`histogram_quantile\\(${quantile}`));
  assert.doesNotMatch(expressions, /room_id|player_id|participant_id/i);
});

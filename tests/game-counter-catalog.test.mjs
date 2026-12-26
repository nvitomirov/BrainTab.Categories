import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('committed game counter names match the observability catalog', () => {
  const catalog = readFileSync('docs/observability/metrics-catalog.md', 'utf8');
  const telemetry = readFileSync('src/BrainTab.Categories.Application/Diagnostics/GameTelemetry.cs', 'utf8');
  const counters = [...telemetry.matchAll(/CreateCounter<long>\("([^"]+)"/g)].map(match => match[1]);
  assert.ok(counters.length > 0);
  for (const name of counters) assert.ok(catalog.includes('`' + name + '`'), 'Missing catalog entry for ' + name);
});

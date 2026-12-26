import test from 'node:test';
import assert from 'node:assert/strict';
import { probeValue, hasProbeValue } from '../scripts/monitoring-failure-probe.mjs';

test('recovery must see a newly submitted sample, never the retained outage sample', () => {
  assert.equal(probeValue('outage'), 17);
  assert.equal(probeValue('recovery'), 23);
  const retained = { data: { result: [{ value: [123, '17'] }] } };
  const recovered = { data: { result: [{ value: [124, '23'] }] } };
  assert.equal(hasProbeValue(retained, probeValue('recovery')), false);
  assert.equal(hasProbeValue(recovered, probeValue('recovery')), true);
  assert.equal(hasProbeValue({}, probeValue('recovery')), false);
});
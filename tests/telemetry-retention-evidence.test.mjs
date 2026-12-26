import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionCohorts, classifyRetention } from '../scripts/telemetry-retention-evidence.mjs';

test('creates distinct records on both sides of the 24-hour threshold', () => {
  const now = Date.UTC(2026, 11, 26, 23);
  const ages = retentionCohorts(now).map(c => (now - c.timeMs) / 3600000);
  assert.deepEqual(ages, [26, 24, 22]);
});
test('missing baseline or unavailable query cannot prove expiration', () => {
  assert.equal(classifyRetention([true, false, true], [false, false, true]).verified, false);
  assert.equal(classifyRetention([true, true, true], [null, false, true]).verified, false);
  assert.equal(classifyRetention([true, true, true], [false, true, true]).verified, false);
  assert.deepEqual(classifyRetention([true, true, true], [false, false, true]),
    { verified: true, expired: 2, retained: 1, unverified: 0 });
});
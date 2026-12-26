import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionCohorts, classifyRetention, hasDistinctTimedBlock } from '../scripts/telemetry-retention-evidence.mjs';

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
test('a retained or delayed outage block cannot count as a fresh persisted block', () => {
  const timeMs = Date.UTC(2026, 11, 26, 23);
  const fresh = { path: 'fresh/meta.json', startTime: new Date(timeMs).toISOString(), endTime: new Date(timeMs+1).toISOString() };
  const retained = { ...fresh, path: 'retained/meta.json' };
  const outage = { ...fresh, path: 'outage/meta.json', startTime: new Date(timeMs-7200000).toISOString(),
    endTime: new Date(timeMs-7200000+1).toISOString() };
  const mixed = { ...fresh, path: 'mixed/meta.json', startTime: outage.startTime };
  const known = new Set([retained.path]);
  assert.equal(hasDistinctTimedBlock([retained, outage, mixed], known, timeMs), false);
  assert.equal(hasDistinctTimedBlock([retained, outage, mixed, fresh], known, timeMs), true);
});
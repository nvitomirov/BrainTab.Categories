import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { retentionCohorts, classifyRetention, hasDistinctTimedBlock, inventoryLokiFiles, classifyLokiStorage } from '../scripts/telemetry-retention-evidence.mjs';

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


test('retention rehearsal executes seed restart and both query-path diagnostic checkpoints', () => {
  const script = readFileSync(new URL('../scripts/test-telemetry-retention.mjs', import.meta.url), 'utf8');
  // Regress literal escaped newlines inside a // comment swallowing the seed restart.
  const lines = script.split('\n').map(line => line.trim());
  const checkpoints = [
    "stage('persist and reopen Loki index under seed policy');",
    "compose('stop', '-t', '60', 'loki');",
    "compose('start', 'loki');",
    "60000, 'all historical logs after seed restart');",
    "await diagnoseLogQueryPaths(loki, 'persisted seed baseline');",
    "stage('enforce configured 24-hour retention');",
    'configure(true);',
    "compose('restart', 'loki', 'tempo');",
    "await diagnoseLogQueryPaths(loki, 'after bounded retention observation');"
  ];
  let previous = -1;
  for (const checkpoint of checkpoints) {
    const index = lines.indexOf(checkpoint);
    assert.ok(index > previous, 'missing or out-of-order executable checkpoint: ' + checkpoint);
    previous = index;
  }
});

function chunk(cohort, checksum = 'ab', fingerprint = '1') {
  const time = cohort.timeMs.toString(16);
  return '/loki/chunks/fake/' + fingerprint + '/' + Buffer.from(time + ':' + time + ':' + checksum).toString('base64');
}
test('Loki v13 filesystem inventory strictly identifies synthetic cohort objects and separates indexes', () => {
  const cohorts = retentionCohorts(Date.UTC(2026, 11, 26, 23));
  const paths = [...cohorts.map(c => chunk(c)), '/loki/chunks/index_123/file.tsdb',
    '/loki/tsdb-shipper-active/a', '/loki/tsdb-shipper-cache/b', '/loki/wal/0001'];
  const inventory = inventoryLokiFiles(paths, cohorts);
  assert.equal(inventory.valid, true);
  assert.deepEqual(inventory.cohorts.map(c => c.identities.length), [1, 1, 1]);
  assert.match(inventory.cohorts[0].identities[0], /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.values(inventory.indexes).map(i => i.count), [1, 1, 1]);
  assert.equal(inventoryLokiFiles([...paths, '/loki/chunks/fake/1/not-base64'], cohorts).valid, false);
  assert.equal(inventoryLokiFiles([...paths, paths[0]], cohorts).valid, false);
  assert.equal(inventoryLokiFiles([...paths, chunk({timeMs: cohorts[0].timeMs + 10})], cohorts).valid, false);
  assert.equal(inventoryLokiFiles([...paths, paths[0].replace(/=+$/, '')], cohorts).valid, false);
});
test('Loki retention storage proof rejects missing baseline, recreated expired chunks and replaced control', () => {
  const cohorts = retentionCohorts(Date.UTC(2026, 11, 26, 23));
  const paths = cohorts.map(c => chunk(c));
  const inv = p => inventoryLokiFiles(p, cohorts);
  const before = inv(paths);
  assert.equal(classifyLokiStorage(before, inv([paths[2]])).verified, true);
  assert.equal(classifyLokiStorage(inv(paths.slice(1)), inv([paths[2]])).verified, false);
  assert.equal(classifyLokiStorage(before, inv([chunk(cohorts[0], 'cd'), paths[2]])).verified, false);
  assert.equal(classifyLokiStorage(before, inv([chunk(cohorts[2], 'cd')])).verified, false);
  assert.equal(classifyLokiStorage(before, inv([paths[2], '/loki/chunks/fake/1/bad'])).verified, false);
  assert.equal(classifyLokiStorage(before, null).verified, false);
});

test('physical inventory is required before automatic acceptance, and restart is diagnostic only', () => {
  const script = readFileSync(new URL('../scripts/test-telemetry-retention.mjs', import.meta.url), 'utf8');
  const sequence = ["const beforeStorage = readLokiInventory();", "stage('enforce configured 24-hour retention');",
    "storageEvidence = classifyLokiStorage(beforeStorage, afterStorage);", "storageEvidence.verified",
    "retentionVerified = true;", "lokiInventory: 'automatic-retention-observation'",
    "if (storageEvidence?.oldAbsent && after?.logs.slice(0, 2).some(v => v === true))",
    "stage('diagnostic-only disposable Loki restart');", "lokiInventory: 'diagnostic-restart'",
    "stage('collector privacy and bounded dimensions');", "if (retentionError)"];
  let last = -1;
  for (const part of sequence) {
    const index = script.indexOf(part, last + 1);
    assert.ok(index > last, 'missing or out-of-order checkpoint: ' + part);
    last = index;
  }
  const restart = script.slice(script.indexOf("stage('diagnostic-only disposable Loki restart');"),
    script.indexOf("stage('same active bounded disk exhaust and release');"));
  assert.doesNotMatch(restart, /retentionVerified\s*=|retentionError\s*=/);
});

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
    "const beforePaths = await diagnoseLogQueryPaths(loki, 'persisted seed baseline');",
    "stage('enforce configured 24-hour retention');",
    'configure(true);',
    "compose('restart', 'loki', 'tempo');",
    "const finalPaths = await diagnoseLogQueryPaths(loki, 'after bounded retention observation');"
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

import * as lokiEvidence from '../scripts/telemetry-retention-evidence.mjs';

const baseLokiConfig = 'limits_config:\n  retention_period: 24h\ncompactor:\n  retention_enabled: true\n';

test('disposable Loki uses explicit 30-second embedded chunk TTL with unchanged 24h policy and 90s delete delay', () => {
  for (const enforce of [false, true]) {
    const config = lokiEvidence.prepareLokiRetentionConfig(baseLokiConfig, enforce);
    const actual = lokiEvidence.lokiEffectiveCacheConfig(config);
    assert.equal(actual.retentionSeconds, 86400);
    assert.equal(actual.retentionEnabled, enforce);
    assert.equal(actual.retentionDeleteDelaySeconds, 90);
    assert.equal(actual.chunkDefaultValiditySeconds, 30);
    assert.equal(actual.chunkEmbeddedTtlSeconds, 30);
    assert.equal(actual.chunkEmbeddedEnabled, true);
    assert.ok(actual.chunkEmbeddedTtlSeconds < actual.retentionDeleteDelaySeconds);
  }
  assert.equal(baseLokiConfig.includes('chunk_store_config'), false);
});

test('effective Loki cache evidence is allowlisted and missing, duplicate or malformed settings are unknown', () => {
  const yaml = [
    'limits_config:', '    retention_period: 1d',
    'compactor:', '    retention_enabled: true', '    retention_delete_delay: 1m30s',
    'chunk_store_config:', '    chunk_cache_config:', '        default_validity: 30s',
    '        embedded_cache:', '            enabled: true', '            ttl: 30s',
    'query_range:', '    cache_results: false',
    'not_a_cache:', '    ttl: 900s', '    password: do-not-return'
  ].join('\n');
  const fields = { retentionSeconds: 86400, retentionEnabled: true, retentionDeleteDelaySeconds: 90,
    chunkDefaultValiditySeconds: 30, chunkEmbeddedTtlSeconds: 30, chunkEmbeddedEnabled: true,
    resultCacheEnabled: false };
  assert.deepEqual(lokiEvidence.lokiEffectiveCacheConfig(yaml), fields);
  assert.equal(lokiEvidence.lokiEffectiveCacheConfig(yaml.replace('            ttl: 30s', '            ttl: invalid')).chunkEmbeddedTtlSeconds, null);
  assert.equal(lokiEvidence.lokiEffectiveCacheConfig(yaml.replace('            ttl: 30s', '            ttl: 30s\n            ttl: 1h')).chunkEmbeddedTtlSeconds, null);
  assert.ok(Object.values(lokiEvidence.lokiEffectiveCacheConfig(null)).every(v => v === null));
});

test('Loki query cache statistics preserve numeric hits, misses and unknown values without logging labels', () => {
  const actual = lokiEvidence.lokiQueryCacheStats({ cache: {
    chunk: { entriesFound: 2, entriesRequested: 3, entriesStored: 0, secret: 'not evidence' },
    index: { entriesFound: -1, entriesRequested: '1', entriesStored: 1 },
    result: { entriesFound: 0, entriesRequested: 0, entriesStored: 0 },
    unrelated: { entriesFound: 50 }
  }});
  assert.deepEqual(actual, {
    chunk: { entriesFound: 2, entriesRequested: 3, entriesStored: 0 },
    index: { entriesFound: null, entriesRequested: null, entriesStored: 1 },
    result: { entriesFound: 0, entriesRequested: 0, entriesStored: 0 }
  });
  assert.ok(Object.values(lokiEvidence.lokiQueryCacheStats(null)).every(v => Object.values(v).every(x => x === null)));
});

test('Loki automatic acceptance cannot pass while a historical query returns stale data or is unavailable', () => {
  const path = (broad, historical) => broad.map((present, i) => ({
    broad: { present }, historical: { present: historical[i] }
  }));
  const baseline = path([true,true,true], [true,true,true]);
  const clear = path([false,false,true], [false,false,true]);
  assert.equal(lokiEvidence.classifyLokiQueryPaths(baseline, clear).verified, true);
  assert.equal(lokiEvidence.classifyLokiQueryPaths(baseline, path([false,false,true], [true,false,true])).verified, false);
  assert.equal(lokiEvidence.classifyLokiQueryPaths(baseline, path([false,false,true], [null,false,true])).verified, false);
  assert.equal(lokiEvidence.classifyLokiQueryPaths(path([true,true,true],[false,true,true]), clear).verified, false);
});

// Historical retention and same-filesystem recovery; disposable Compose only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifySignals } from './smoke-observability.mjs';
import { retentionCohorts, classifyRetention, hasDistinctTimedBlock, inventoryLokiFiles, classifyLokiStorage,
  prepareLokiRetentionConfig, lokiEffectiveCacheConfig, lokiQueryCacheStats, classifyLokiQueryPaths } from './telemetry-retention-evidence.mjs';

const project = 'be29-' + randomBytes(8).toString('hex');
const helper = project + '-reader';
const volumes = { tempo: project + '-tempo', loki: project + '-loki' };
const temp = mkdtempSync(join(tmpdir(), project + '-'));
const files = { tempo: join(temp, 'tempo.yaml'), loki: join(temp, 'loki.yaml') };
const override = join(temp, 'compose.json');
const password = randomBytes(24).toString('hex');
const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', GRAFANA_ADMIN_PASSWORD: password,
  GRAFANA_PORT: '0', OTLP_HTTP_PORT: '0', OTLP_GRPC_PORT: '0' };
delete env.COMPOSE_ENV_FILES;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: 'pipe', timeout: 120_000 }).trim();
const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.observability.yaml',
  '-f', override, ...args], { cwd: resolve('docker'), env, encoding: 'utf8', stdio: 'pipe', timeout: 180_000 }).trim();
const endpoint = (service, port) => {
  const bound = compose('port', service, String(port));
  assert.match(bound, /^127\.0\.0\.1:\d+$/);
  return 'http://' + bound;
};
const targets = { tempo: '/etc/tempo.yaml', loki: '/etc/loki/local-config.yaml' };
let phase = 'initialization';
const stage = p => { phase = p; console.log('BE-29 stage: ' + p); };
const tempoBase = readFileSync(new URL('../observability/tempo/config.yaml', import.meta.url), 'utf8');
const lokiBase = readFileSync(new URL('../observability/loki/config.yaml', import.meta.url), 'utf8');
assert.match(tempoBase, /block_retention: 24h/);
assert.match(lokiBase, /retention_period: 24h/);
assert.match(lokiBase, /retention_enabled: true/);

function configure(enforce) {
  // Seed with grace before enforcing the actual 24h policy, so missing baseline
  // records cannot pass as expired. Shortened timers and historical-ingestion slack
  // are local test acceleration only; the policy itself stays 24h on enforcement.
  const tempo = tempoBase
    .replace('block_retention: 24h', `block_retention: ${enforce ? '24h' : '48h'}\n    compaction_cycle: 5s\n    compacted_block_retention: 8s`)
    .replace('    backend: local', '    backend: local\n    blocklist_poll: 2s')
    .replace('      path: /var/tempo/wal', '      path: /var/tempo/wal\n      ingestion_time_range_slack: 72h')
    + '\ningester:\n  trace_idle_period: 1s\n  flush_check_period: 1s\n  max_block_duration: 4s\n  complete_block_timeout: 8s\n';
  // Keep Loki's 24h policy from ingestion and accelerate only its disposable
  // compactor/index/chunk cache timers. Verify effective values after startup.
  const loki = prepareLokiRetentionConfig(lokiBase, enforce);
  writeFileSync(files.tempo, tempo, { mode: 0o644 });
  writeFileSync(files.loki, loki, { mode: 0o644 });
}
writeFileSync(override, JSON.stringify({
  services: {
    tempo: { volumes: [files.tempo + ':' + targets.tempo + ':ro'], ports: ['127.0.0.1::3200'] },
    loki: { volumes: [files.loki + ':' + targets.loki + ':ro'], ports: ['127.0.0.1::3100'] }
  },
  volumes: { 'tempo-data': { external: true, name: volumes.tempo }, 'loki-data': { external: true, name: volumes.loki } }
}));

async function request(url, options = {}) {
  try { return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(3000) }); }
  catch { return null; }
}
async function waitFor(check, timeout, label) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(1000);
  }
  throw new Error('Timed out: ' + label);
}

const cohorts = retentionCohorts(Date.now()).map(c => ({ ...c, trace: randomBytes(16).toString('hex') }));
const resource = { attributes: [{ key: 'service.name', value: { stringValue: 'obs-smoke' } },
  { key: 'service.instance.id', value: { stringValue: 'smoke-instance' } }] };
const bounds = { start: BigInt(cohorts[0].timeMs - 60000) * 1000000n,
  end: BigInt(Date.now() + 3600000) * 1000000n };

async function pushLog(loki, cohort) {
  const body = { streams: [{ stream: { service_name: 'retention-probe', age_bucket: cohort.name },
    values: [[String(BigInt(cohort.timeMs) * 1000000n), 'Synthetic retention ' + cohort.name]] }] };
  const response = await request(loki + '/loki/api/v1/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.equal(response?.status, 204, 'Historical log must be accepted');
}
async function pushTrace(collector, traceId, timeMs) {
  const start = BigInt(timeMs) * 1000000n;
  const body = { resourceSpans: [{ resource, scopeSpans: [{ spans: [{
    traceId, spanId: randomBytes(8).toString('hex'), name: 'obs-smoke', kind: 2,
    startTimeUnixNano: String(start), endTimeUnixNano: String(start + 1000000n)
  }] }] }] };
  const response = await request(collector + '/v1/traces', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.equal(response?.ok, true, 'Historical trace must be accepted');
  const result = await response.json();
  assert.equal(Number(result.partialSuccess?.rejectedSpans ?? 0), 0);
}
async function logPresent(loki, cohort, queryBounds = bounds, details = false) {
  const query = new URL(loki + '/loki/api/v1/query_range');
  query.searchParams.set('query', '{service_name="retention-probe",age_bucket="' + cohort.name + '"}');
  query.searchParams.set('start', String(queryBounds.start));
  query.searchParams.set('end', String(queryBounds.end));
  const response = await request(query);
  if (!response?.ok) return null;
  const result = await response.json();
  if (result.status !== 'success' || !Array.isArray(result.data?.result)) return null;
  const present = result.data.result.some(row => row.values?.some(v => v[1] === 'Synthetic retention ' + cohort.name));
  if (!details) return present;
  // Only aggregate numeric execution statistics; never return labels or log lines.
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const stats = result.data.stats;
  return { present, ingestersReached: count(stats?.ingester?.totalReached),
    ingesterChunksMatched: count(stats?.ingester?.totalChunksMatched),
    ingesterLinesSent: count(stats?.ingester?.totalLinesSent),
    storeChunkRefs: count(stats?.querier?.store?.totalChunksRef),
    storeChunksDownloaded: count(stats?.querier?.store?.totalChunksDownloaded),
    splits: count(stats?.summary?.splits), cache: lokiQueryCacheStats(stats) };
}
// Loki 3.5.7 querier.go buildQueryIntervals uses the query END and the
// default 3h ingester lookback; a query ending 22h+ ago excludes ingesters,
// whereas the original broad query may include them (or be split).
// See https://github.com/grafana/loki/blob/v3.5.7/pkg/querier/querier.go
// These bounded probes are diagnostic only; no replacement for broad acceptance.
async function diagnoseLogQueryPaths(loki, checkpoint, emit = true) {
  const read = (cohort, queryBounds) => logPresent(loki, cohort, queryBounds, true).catch(() => null);
  const observations = await Promise.all(cohorts.map(async cohort => {
    const narrow = { start: BigInt(cohort.timeMs - 60000) * 1000000n,
      end: BigInt(cohort.timeMs + 60000) * 1000000n };
    const [broad, historical] = await Promise.all([read(cohort, bounds), read(cohort, narrow)]);
    return { cohort: cohort.name, broad, historical };
  }));
  if (emit) console.log(JSON.stringify({ lokiQueryPathDiagnostic: checkpoint, observations }));
  return observations;
}
async function verifyLokiCacheConfig(loki, enforce) {
  const response = await request(loki + '/config');
  const yaml = response?.ok ? await response.text().catch(() => null) : null;
  const effective = lokiEffectiveCacheConfig(yaml);
  console.log(JSON.stringify({ lokiCacheConfig: enforce ? 'enforced' : 'seed', effective }));
  assert.ok(effective.retentionSeconds === 86400 && effective.retentionEnabled === enforce &&
    effective.retentionDeleteDelaySeconds === 90 && effective.chunkDefaultValiditySeconds === 30 &&
    effective.chunkEmbeddedTtlSeconds === 30 && effective.chunkEmbeddedEnabled === true,
    'Expected actual 24h policy, 90s delete delay, and 30s embedded chunk cache TTL');
}
async function tracePresent(tempo, traceId) {
  const response = await request(tempo + '/api/traces/' + traceId);
  if (response?.status === 404) return false;
  if (!response?.ok) return null;
  const data = await response.json();
  const spans = (data.batches ?? data.resourceSpans ?? []).flatMap(batch => batch.scopeSpans ?? [])
    .flatMap(scope => scope.spans ?? []);
  return spans.some(s => [traceId, Buffer.from(traceId, 'hex').toString('base64')].includes(s.traceId));
}
function blocks() {
  return docker('exec', helper, 'find', '/tempo/blocks', '-name', 'meta.json', '-type', 'f')
    .split('\n').filter(Boolean).map(path => ({ ...JSON.parse(docker('exec', helper, 'cat', path)), path }));
}
function blockFor(timeMs) {
  return blocks().some(meta => {
    const start = Date.parse(meta.startTime ?? meta.start_time);
    const end = Date.parse(meta.endTime ?? meta.end_time);
    return Math.abs(start - timeMs) <= 300000 && Math.abs(end - timeMs) <= 300000;
  });
}
// Snapshot the bounded disposable filesystem, not live telemetry. All path
// identities are hashed before logging; failed reads are unknown, not empty.
function readLokiInventory() {
  try {
    const paths = docker('exec', helper, 'find', '/loki', '-type', 'f').split('\n').filter(Boolean);
    return inventoryLokiFiles(paths, cohorts);
  } catch { return null; }
}
function measure() {
  const size = path => Number(docker('exec', helper, 'sh', '-c', 'if test -d "$1"; then du -sk "$1"; else printf "0\\tmissing\\n"; fi', 'sh', path).split(/\s+/)[0]) * 1024;
  return { lokiBytes: size('/loki'), tempoBytes: size('/tempo'),
    lokiChunksBytes: size('/loki/chunks'), tempoBlocksBytes: size('/tempo/blocks') };
}
async function readings(loki, tempo) {
  return { logs: await Promise.all(cohorts.map(c => logPresent(loki, c))),
    traces: await Promise.all(cohorts.map(c => tracePresent(tempo, c.trace))) };
}

let failure;
try {
  stage('bounded volumes');
  for (const [service, volume] of Object.entries(volumes)) {
    docker('volume', 'create', '--driver', 'local', '--opt', 'type=tmpfs', '--opt', 'device=tmpfs',
      '--opt', `o=size=${service === 'tempo' ? 16 : 64}m,mode=1777`, volume);
  }
  docker('run', '-d', '--name', helper, '--network', 'none',
    '--mount', 'type=volume,src=' + volumes.tempo + ',dst=/tempo,volume-nocopy',
    '--mount', 'type=volume,src=' + volumes.loki + ',dst=/loki,volume-nocopy', 'alpine:3.22', 'sleep', 'infinity');
  const capacity = Number(docker('exec', helper, 'sh', '-c', 'df -k /tempo | tail -1 | awk "{print \\$2}"'));
  assert.ok(capacity > 0 && capacity <= 16 * 1024);
  configure(false);
  stage('seed services');
  compose('up', '-d');
  let loki = endpoint('loki', 3100), tempo = endpoint('tempo', 3200);
  const collector = endpoint('collector', 4318), grafana = endpoint('grafana', 3000);
  await waitFor(async () => (await request(loki + '/ready'))?.ok && (await request(tempo + '/ready'))?.ok,
    60000, 'both stores ready');
  await verifyLokiCacheConfig(loki, false);
  const empty = measure();
  stage('seed three historical cohorts');
  for (const cohort of cohorts) {
    await pushLog(loki, cohort);
    await pushTrace(collector, cohort.trace, cohort.timeMs);
    // Wait for this trace's distinct persisted block before sending another cohort.
    await waitFor(async () => blockFor(cohort.timeMs), 60000, 'historical ' + cohort.name + ' trace block');
    await waitFor(() => tracePresent(tempo, cohort.trace), 20000, 'historical ' + cohort.name + ' trace query');
  }
  assert.equal((await request(loki + '/flush', { method: 'POST' }))?.ok, true, 'Loki flush endpoint');
  let before;
  await waitFor(async () => {
    before = await readings(loki, tempo);
    return [...before.logs, ...before.traces].every(v => v === true);
  }, 30000, 'all historical baseline queries');
  // Require actual persisted log chunks before enabling retention.
  await waitFor(async () => docker('exec', helper, 'find', '/loki/chunks', '-type', 'f').split('\n').filter(Boolean).length >= 3,
    30000, 'historical log chunks');
  const seeded = measure();
  console.log(JSON.stringify({ seedAgesHours: [26,24,22], before, empty, seeded }));

  // Force a graceful writer shutdown to finish the TSDB head and ship the
  // index before enabling retention; confirm all original cohorts survived.
  // Loki's normal head rotation is 15 minutes, longer than this CI job.
  stage('persist and reopen Loki index under seed policy');
  compose('stop', '-t', '60', 'loki');
  compose('start', 'loki');
  loki = endpoint('loki', 3100);
  await waitFor(async () => (await request(loki + '/ready'))?.ok, 60000, 'seed loki restarted');
  await waitFor(async () => (await Promise.all(cohorts.map(c => logPresent(loki, c)))).every(v => v === true),
    60000, 'all historical logs after seed restart');
  const beforePaths = await diagnoseLogQueryPaths(loki, 'persisted seed baseline');
  assert.ok(beforePaths.every(p => p.broad?.present === true && p.historical?.present === true),
    'All persisted seed cohorts must be queryable in both paths');
  const beforeStorage = readLokiInventory();
  console.log(JSON.stringify({ lokiInventory: 'persisted-seed-baseline', inventory: beforeStorage }));
  stage('enforce configured 24-hour retention');
  configure(true);
  compose('restart', 'loki', 'tempo');
  loki = endpoint('loki', 3100); tempo = endpoint('tempo', 3200);
  await waitFor(async () => (await request(loki + '/ready'))?.ok && (await request(tempo + '/ready'))?.ok,
    60000, 'retention services restarted');
  const retentionContainer = compose('ps', '-q', 'loki');
  const retentionStartedAt = docker('inspect', '--format', '{{.State.StartedAt}}', retentionContainer);
  await verifyLokiCacheConfig(loki, true);
  const retentionStart = performance.now();
  let after, evidence, afterStorage, storageEvidence;
  let retentionVerified = false, blockPresent, retentionError, physicalDeletionObservedMs;
  try {
    await waitFor(async () => {
      after = await readings(loki, tempo);
      evidence = { logs: classifyRetention(before.logs, after.logs), traces: classifyRetention(before.traces, after.traces) };
      blockPresent = cohorts.map(c => blockFor(c.timeMs));
      afterStorage = readLokiInventory();
      storageEvidence = classifyLokiStorage(beforeStorage, afterStorage);
      if (storageEvidence.oldAbsent && physicalDeletionObservedMs === undefined) {
        physicalDeletionObservedMs = Math.round(performance.now() - retentionStart);
        await diagnoseLogQueryPaths(loki, 'first observed physical deletion');
      }
      if (!evidence.logs.verified || !evidence.traces.verified || !storageEvidence.verified ||
          blockPresent[0] || blockPresent[1] || !blockPresent[2]) return false;
      const paths = await diagnoseLogQueryPaths(loki, 'automatic acceptance candidate', false);
      return classifyLokiQueryPaths(beforePaths, paths).verified;
    }, 360000, 'retention boundary and retained cohort');
    retentionVerified = true;
  } catch (error) {
    if (error.message !== 'Timed out: retention boundary and retained cohort') throw error;
    retentionError = error;
  }
  console.log(JSON.stringify({ lokiInventory: 'automatic-retention-observation',
    inventory: afterStorage, storageEvidence }));
  const compacted = measure();
  const finalPaths = await diagnoseLogQueryPaths(loki, 'after bounded retention observation');
  const finalQueryPaths = classifyLokiQueryPaths(beforePaths, finalPaths);
  const sameLokiProcess = compose('ps', '-q', 'loki') === retentionContainer &&
    docker('inspect', '--format', '{{.State.StartedAt}}', retentionContainer) === retentionStartedAt;
  // Recheck after the observation; a later stale query or changed start time
  // cannot silently preserve an automatic pass. The restart diagnostic is below.
  if (retentionVerified && (!finalQueryPaths.verified || !sameLokiProcess)) {
    retentionVerified = false;
    retentionError = new Error('Final Loki query paths or process identity not verified');
  }
  // No raw log lines, tenant labels, paths, or arbitrary metric dimensions:
  // only totals for upstream Loki 3.5.7 compactor metric families are emitted.
  const metricNames = new Set([
    'loki_boltdb_shipper_compact_tables_operation_total',
    'loki_boltdb_shipper_compactor_running',
    'loki_compactor_apply_retention_operation_total',
    'loki_compactor_apply_retention_last_successful_run_timestamp_seconds',
    'loki_boltdb_shipper_retention_marker_table_processed_total',
    'loki_boltdb_shipper_retention_marker_count_total',
    'loki_boltdb_shipper_retention_sweeper_marker_files_current',
    'loki_boltdb_shipper_retention_sweeper_marker_files_deleted_total',
    'loki_boltdb_shipper_retention_sweeper_chunk_deleted_duration_seconds_count'
  ]);
  const metricsResponse = await request(loki + '/metrics');
  const metricsText = metricsResponse?.ok ? await metricsResponse.text().catch(() => null) : null;
  const compactorMetrics = {};
  if (metricsText !== null) {
    for (const line of metricsText.split('\n')) {
      const sample = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(\S+)/.exec(line);
      if (!sample || !metricNames.has(sample[1])) continue;
      const value = Number(sample[3]);
      if (!Number.isFinite(value)) continue;
      const status = /(?:^|,)status="(success|failure|notfound)"(?:,|$)/.exec(sample[2] ?? '')?.[1];
      const action = /(?:^|,)action="(modified|deleted|none)"(?:,|$)/.exec(sample[2] ?? '')?.[1];
      const key = [sample[1], status, action].filter(Boolean).join(':');
      compactorMetrics[key] = (compactorMetrics[key] ?? 0) + value;
    }
  }
  console.log(JSON.stringify({ lokiCompactorMetricsAvailable: metricsText !== null, compactorMetrics }));
  console.log(JSON.stringify({ policyHours: 24, boundaryAtSeed: 'nominally 24h; elapsed during compaction',
    observedRetentionMs: Math.round(performance.now() - retentionStart), physicalDeletionObservedMs: physicalDeletionObservedMs ?? null,
    after, evidence, blockPresent, retentionVerified, sameLokiProcess, queryPathEvidence: finalQueryPaths, compacted,
    growthSinceEmpty: { logBytes: seeded.lokiBytes - empty.lokiBytes, traceBytes: seeded.tempoBytes - empty.tempoBytes },
    changeAfterCompaction: { logBytes: compacted.lokiBytes - seeded.lokiBytes, traceBytes: compacted.tempoBytes - seeded.tempoBytes }
  }));

  // This conditional restart only diagnoses residual reads when matching expired
  // persisted objects are absent. The automatic retention result above is final;
  // restart success cannot turn its red result green. Do not remove any files.
  if (storageEvidence?.oldAbsent && after?.logs.slice(0, 2).some(v => v === true)) {
    stage('diagnostic-only disposable Loki restart');
    try {
      compose('restart', 'loki');
      loki = endpoint('loki', 3100);
      await waitFor(async () => (await request(loki + '/ready'))?.ok, 60000, 'diagnostic loki restarted');
      await diagnoseLogQueryPaths(loki, 'after diagnostic restart');
      const restartedStorage = readLokiInventory();
      console.log(JSON.stringify({ lokiInventory: 'diagnostic-restart', inventory: restartedStorage,
        storageEvidence: classifyLokiStorage(beforeStorage, restartedStorage) }));
    } catch {
      console.log(JSON.stringify({ lokiInventory: 'diagnostic-restart', unavailable: true }));
    }
  }

  stage('same active bounded disk exhaust and release');
  const container = compose('ps', '-q', 'tempo');
  const startedAt = docker('inspect', '--format', '{{.State.StartedAt}}', container);
  const diskStart = performance.now();
  let full = false;
  try { docker('exec', helper, 'dd', 'if=/dev/zero', 'of=/tempo/be29-fill', 'bs=1M', 'count=17'); }
  catch (error) { full = /No space left on device/i.test(String(error.stderr)); }
  assert.equal(full, true);
  const free = Number(docker('exec', helper, 'sh', '-c', 'df -k /tempo | tail -1 | awk "{print \\$4}"'));
  assert.equal(free, 0);
  const outageId = randomBytes(16).toString('hex');
  // Disjoint timestamp from the subsequent fresh probe prevents delayed outage
  // data from satisfying the fresh-block assertion.
  await pushTrace(collector, outageId, Date.now() - 2 * 3600000);
  await delay(5000);
  const whileFull = await tracePresent(tempo, outageId);
  docker('exec', helper, 'rm', '-f', '/tempo/be29-fill');
  const knownBlockPaths = new Set(blocks().map(meta => meta.path));
  const freshId = randomBytes(16).toString('hex'), freshTime = Date.now();
  await pushTrace(collector, freshId, freshTime);
  await waitFor(() => tracePresent(tempo, freshId), 30000, 'fresh trace on same released disk');
  await waitFor(async () => hasDistinctTimedBlock(blocks(), knownBlockPaths, freshTime), 60000, 'fresh persisted block on same disk');
  assert.equal(compose('ps', '-q', 'tempo'), container);
  assert.equal(docker('inspect', '--format', '{{.State.StartedAt}}', container), startedAt,
    'The service must recover on the same disk without restart');
  const afterFull = await tracePresent(tempo, outageId);
  console.log(JSON.stringify({ diskRecoveryMs: Math.round(performance.now() - diskStart), capacityKiB: capacity,
    exhaustedFreeKiB: free, acceptedDuringFull: 1, duringFullQueryable: whileFull,
    absentAfterRecovery: afterFull === false ? 1 : afterFull === true ? 0 : null,
    sameContainerAndMount: true, freshPersistedBlock: true, note: 'bounded observation, not permanent loss proof' }));
  stage('collector privacy and bounded dimensions');
  await verifySignals({ collector, grafana, password, expiry: false, postgres: false });
  console.log('BE-29 synthetic collector privacy, label and counter probes passed.');
  if (retentionError) { stage('retention acceptance remains unverified'); throw retentionError; }
} catch (error) {
  failure = error;
} finally {
  const failures = [];
  const attempt = (name, run) => { try { run(); } catch { failures.push(name); } };
  attempt('monitoring', () => compose('down', '--volumes'));
  try { docker('container', 'inspect', helper); attempt('helper', () => docker('rm', '-fv', helper)); } catch { }
  for (const [service, volume] of Object.entries(volumes)) {
    try { docker('volume', 'inspect', volume); attempt(service + ' volume', () => docker('volume', 'rm', volume)); } catch { }
  }
  rmSync(temp, { recursive: true, force: true });
  if (failures.length) throw new Error('BE-29 cleanup failed: ' + failures.join(', '));
}
if (failure) {
  const message = String(failure.message ?? '');
  const safeTimeout = /^Timed out: [a-z ]+$/.test(message);
  console.error('BE-29 failed at ' + phase + ': ' + (failure.code === 'ERR_ASSERTION' ? 'assertion failed' :
    safeTimeout ? message : Number.isInteger(failure.status) ? 'subprocess exit ' + failure.status : 'runtime/dependency failure'));
  process.exitCode = 1;
}

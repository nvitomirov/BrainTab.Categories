// Isolated storage, scrape and game-outcome rehearsal. Never run against a hosted service.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isReady } from './deploy-render.mjs';
import { verifySignals } from './smoke-observability.mjs';
import { probeValue, hasProbeValue } from './monitoring-failure-probe.mjs';
import { cleanupGame, eventually, smokeGame, verifyPersistedGame } from './smoke-render.mjs';

const project = 'obs16-' + randomBytes(8).toString('hex');
const volume = project + '-tempo';
const filler = project + '-filler';
const db = project + '-db';
const api = project + '-api';
const gameNetwork = project + '-game';
const password = randomBytes(24).toString('hex');
const grafanaPassword = randomBytes(24).toString('hex');
const revision = process.env.DEPLOY_REVISION;
const image = process.env.BRAINTAB_TEST_IMAGE;
assert.match(revision ?? '', /^[a-f0-9]{40}$/);
assert.equal(image, 'categories-observability-failure:test');
const tmp = mkdtempSync(join(tmpdir(), project + '-'));
const overlay = join(tmp, 'bounded-tempo.yaml');
const volumeLimitMiB = 16;
writeFileSync(overlay, `volumes:\n  tempo-data:\n    external: true\n    name: ${volume}\n`);
const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', GRAFANA_ADMIN_PASSWORD: grafanaPassword,
  GRAFANA_PORT: '0', OTLP_HTTP_PORT: '0', OTLP_GRPC_PORT: '0' };
delete env.COMPOSE_ENV_FILES;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000, stdio: 'pipe' }).trim();
const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.observability.yaml',
  '-f', overlay, ...args], { cwd: resolve('docker'), env, encoding: 'utf8', timeout: 180_000, stdio: 'pipe' }).trim();
const endpoint = (service, port) => {
  const address = compose('port', service, String(port));
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return 'http://' + address;
};
let origin;
let state;
const stages = [];
let baseline;
let phase = 'initialization';
function stage(name) { phase = name; console.log('OBS-16 stage: ' + name); }
const auth = 'Basic ' + Buffer.from('admin:' + grafanaPassword).toString('base64');
const attr = (key, stringValue) => ({ key, value: { stringValue } });
const resource = { attributes: [attr('service.name', 'obs-smoke'), attr('service.instance.id', 'smoke-instance'),
  attr('deployment.environment.name', 'local')] };

async function boundedFetch(url, init = {}) {
  try { return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(3000) }); }
  catch { return null; }
}

function mark(name, begin, evidence) {
  const record = { name, elapsedMs: Math.round(performance.now() - begin), ...evidence };
  stages.push(record);
  console.log(JSON.stringify(record));
}

async function sendTrace(collector) {
  const traceId = randomBytes(16).toString('hex');
  const now = BigInt(Date.now()) * 1_000_000n;
  const body = { resourceSpans: [{ resource, scopeSpans: [{ spans: [{
    traceId, spanId: randomBytes(8).toString('hex'), name: 'obs-smoke', kind: 2,
    startTimeUnixNano: String(now - 1_000_000n), endTimeUnixNano: String(now),
    attributes: [attr('workload', 'synthetic')]
  }] }] }] };
  const response = await boundedFetch(collector + '/v1/traces', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const reply = response?.ok ? await response.json() : {};
  return { traceId, accepted: !!response?.ok && !(Number(reply.partialSuccess?.rejectedSpans) > 0) };
}

async function sendMetric(collector, phase) {
  const now = String(BigInt(Date.now()) * 1_000_000n);
  const body = { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [{
    name: 'obs16_scrape_probe', gauge: { dataPoints: [{ timeUnixNano: now, asDouble: probeValue(phase) }] }
  }] }] }] };
  const response = await boundedFetch(collector + '/v1/metrics', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const reply = response?.ok ? await response.json() : {};
  return !!response?.ok && !(Number(reply.partialSuccess?.rejectedDataPoints) > 0);
}

async function query(grafana, source, path) {
  const response = await boundedFetch(grafana + '/api/datasources/proxy/uid/' + source + path,
    { headers: { Authorization: auth, Accept: 'application/json' } });
  if (!response) return { status: 0, data: null };
  let data = null;
  try { data = await response.json(); } catch { /* Store can be unavailable. */ }
  return { status: response.status, data };
}

async function traceStatus(grafana, traceId) {
  const result = await query(grafana, 'tempo', '/api/traces/' + traceId);
  const spans = (result.data?.batches ?? result.data?.resourceSpans ?? [])
    .flatMap(batch => batch.scopeSpans ?? []).flatMap(scope => scope.spans ?? []);
  return { status: result.status, retrieved: spans.some(span =>
    [traceId, Buffer.from(traceId, 'hex').toString('base64')].includes(span.traceId)) };
}

async function metricStatus(grafana, phase) {
  const result = await query(grafana, 'prometheus', '/api/v1/query?query=obs16_scrape_probe');
  return { status: result.status, retrieved: hasProbeValue(result.data, probeValue(phase)) };
}

async function expectUnavailable(read) {
  let last;
  await eventually(async () => {
    last = await read();
    return last.status === 0 || last.status >= 500;
  }, 20_000);
  return last;
}

function sql(statement) {
  return docker('exec', db, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', statement);
}

async function startGameStack() {
  docker('network', 'create', gameNetwork);
  docker('run', '-d', '--name', db, '--network', gameNetwork, '--network-alias', 'postgres',
    '-e', 'POSTGRES_PASSWORD=' + password, 'postgres:17-alpine');
  await eventually(() => {
    try { docker('exec', db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'); return true; }
    catch { return false; }
  });
  const connection = 'Host=postgres;Database=postgres;Username=postgres';
  docker('run', '--rm', '--network', gameNetwork, '-e', 'BRAINTAB_POSTGRESQL=' + connection,
    '-e', 'BRAINTAB_POSTGRES_PASSWORD=' + password, image, 'migrate');
  const bootstrap = 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;\n' +
    readFileSync(new URL('../deploy/supabase/bootstrap.sql', import.meta.url), 'utf8') +
    "\nALTER ROLE categories_app PASSWORD '" + password + "';";
  execFileSync('docker', ['exec', '-i', db, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: bootstrap, encoding: 'utf8', timeout: 30_000, stdio: 'pipe' });
  docker('run', '-d', '--name', api, '--network', gameNetwork, '--memory', '512m', '--cpus', '0.5',
    '-p', '127.0.0.1::8080', '-e', 'BRAINTAB_POSTGRESQL=Host=postgres;Database=postgres;Username=categories_app',
    '-e', 'BRAINTAB_POSTGRES_PASSWORD=' + password, image);
  const addr = docker('port', api, '8080/tcp');
  assert.match(addr, /^127\.0\.0\.1:\d+$/);
  origin = 'http://' + addr;
  await eventually(() => isReady(origin, revision));
}

let primaryFailure;
try {
  // The volume is physically bounded by tmpfs, not a host directory or a retention target.
  stage('bounded-volume-create');
  docker('volume', 'create', '--driver', 'local', '--opt', 'type=tmpfs', '--opt', 'device=tmpfs',
    '--opt', 'o=size=' + volumeLimitMiB + 'm,mode=1777', volume);
  stage('bounded-volume-helper');
  docker('run', '-d', '--name', filler, '--network', 'none', '--mount',
    'type=volume,src=' + volume + ',dst=/bounded,volume-nocopy', 'alpine:3.22', 'sleep', 'infinity');
  stage('bounded-volume-capacity');
  const capacityKiB = Number(docker('exec', filler, 'sh', '-c', 'df -k /bounded | tail -1 | awk "{print \\$2}"'));
  assert.ok(capacityKiB > 0 && capacityKiB <= volumeLimitMiB * 1024, 'The temporary volume must have the configured hard maximum.');
  stage('monitoring-start');
  compose('up', '-d');
  const grafana = endpoint('grafana', 3000), collector = endpoint('collector', 4318);
  const endpoints = { grafana, collector, password: grafanaPassword };
  let started = performance.now();
  stage('baseline-signals');
  await verifySignals({ ...endpoints, expiry: false, postgres: false });
  stage('game-stack-start');
  await startGameStack();
  baseline = true;
  mark('baseline', started, { signals: 'queryable', gameReady: true, capacityKiB });

  started = performance.now();
  stage('bounded-storage-fill');
  let full = false;
  try { docker('exec', filler, 'dd', 'if=/dev/zero', 'of=/bounded/obs16-fill', 'bs=1M', 'count=17'); }
  catch (error) { full = /No space left on device/i.test(String(error.stderr)); }
  assert.equal(full, true, 'A bounded write must fail specifically with ENOSPC.');
  const freeKiB = Number(docker('exec', filler, 'sh', '-c', 'df -k /bounded | tail -1 | awk "{print \\$4}"'));
  assert.equal(freeKiB, 0, 'Independent filesystem probe must see exhausted capacity.');
  stage('full-storage-probe');
  const fullTrace = await sendTrace(collector);
  assert.equal(fullTrace.accepted, true, 'Collector should accept a synthetic trace even when storage is full.');
  await delay(5000);
  const fullRead = await traceStatus(grafana, fullTrace.traceId);
  mark('space-exhausted', started, { full: true, freeKiB, accepted: fullTrace.accepted,
    retrievedWhileFull: fullRead.retrieved, queryStatus: fullRead.status,
    note: 'A queryable trace may be in memory; this is not evidence of durable storage.' });

  started = performance.now();
  stage('stop-tempo-prometheus');
  compose('stop', 'tempo', 'prometheus');
  const stoppedTrace = await sendTrace(collector);
  const stoppedMetric = await sendMetric(collector, 'outage');
  assert.equal(stoppedTrace.accepted, true);
  assert.equal(stoppedMetric, true);
  stage('outage-query-probes');
  const traceOutage = await expectUnavailable(() => traceStatus(grafana, stoppedTrace.traceId));
  const metricsOutage = await expectUnavailable(() => metricStatus(grafana, 'outage'));
  assert.equal(traceOutage.retrieved, false);
  assert.equal(metricsOutage.retrieved, false);

  // Use real two-player game HTTP and SignalR behavior during both store outages.
  // Current architecture does not export game traces to this collector.
  assert.equal(await isReady(origin, revision), true);
  stage('game-smoke-during-outage');
  state = await smokeGame(origin);
  assert.equal(await isReady(origin, revision), true);
  stage('game-persisted-results');
  assert.equal(sql('SELECT count(*) FROM round_player_results p JOIN rounds r ON p.round_id=r.id WHERE r.round_number=1'), '2');
  assert.equal(sql('SELECT count(*) FROM round_answer_results a JOIN rounds r ON a.round_id=r.id WHERE r.round_number=1'), '2');
  assert.equal(sql('SELECT count(*) FROM round_player_results WHERE total_score <= 0'), '0');
  await eventually(() => sql('SELECT count(*) FROM outbox_messages WHERE processed_at IS NULL') === '0');
  assert.ok(Number(sql('SELECT count(*) FROM outbox_messages WHERE processed_at IS NOT NULL')) > 0);
  stage('game-api-restart');
  docker('restart', api);
  // Docker may allocate a different host port when restarting a container
  // published on an ephemeral port. Resolve the current loopback endpoint again.
  const restartedAddress = docker('port', api, '8080/tcp');
  assert.match(restartedAddress, /^127\.0\.0\.1:\d+$/);
  origin = 'http://' + restartedAddress;
  await eventually(() => isReady(origin, revision));
  await verifyPersistedGame(origin, state);
  mark('stores-stopped-and-game-restarted', started, {
    traceAccepted: true, metricAccepted: true, traceQueryStatus: traceOutage.status,
    metricQueryStatus: metricsOutage.status, scoreRows: 2, answerRows: 2, gameReady: true,
    privateAnswerReplayAndNextRound: 'verified by smokeGame', pendingOutbox: 0, restart: true
  });

  started = performance.now();
  stage('storage-release');
  docker('exec', filler, 'rm', '-f', '/bounded/obs16-fill');
  stage('monitoring-restart');
  compose('start', 'tempo', 'prometheus');
  stage('recovery-signals');
  await verifySignals({ ...endpoints, expiry: false, postgres: false });
  stage('fresh-recovery-probes');
  const newTrace = await sendTrace(collector);
  assert.equal(newTrace.accepted, true);
  await eventually(async () => (await traceStatus(grafana, newTrace.traceId)).retrieved, 30_000);
  const newMetric = await sendMetric(collector, 'recovery');
  assert.equal(newMetric, true);
  await eventually(async () => (await metricStatus(grafana, 'recovery')).retrieved, 30_000);
  const afterFull = await traceStatus(grafana, fullTrace.traceId);
  const afterStopped = await traceStatus(grafana, stoppedTrace.traceId);
  mark('recovered', started, { freshTraceAndMetric: true,
    observedAcceptedTraces: 2, absentOnRecoveryRead: Number(!afterFull.retrieved) + Number(!afterStopped.retrieved),
    note: 'Absent traces are a bounded observation, not proof of permanent loss; queued data may arrive later.' });
  assert.equal(await isReady(origin, revision), true);
  console.log(JSON.stringify({ revision, storageLimitMiB: volumeLimitMiB, baseline, stages }));
} catch (error) {
  primaryFailure = error;
} finally {
  const failures = [];
  const attempt = (name, action) => { try { action(); } catch { failures.push(name); } };
  if (state && origin) await cleanupGame(origin, state).catch(() => {});
  attempt('monitoring project', () => compose('down', '--volumes'));
  for (const name of [api, db, filler]) {
    try { docker('container', 'inspect', name); }
    catch { continue; }
    attempt(name, () => docker('rm', '-fv', name));
  }
  for (const [kind, name] of [['network', gameNetwork], ['volume', volume]]) {
    try { docker(kind, 'inspect', name); }
    catch { continue; }
    attempt(name, () => docker(kind, 'rm', name));
  }
  rmSync(tmp, { recursive: true, force: true });
  if (failures.length) throw new Error('OBS-16 cleanup failed for disposable resources: ' + failures.join(', '));
}
if (primaryFailure) {
  // Do not emit Docker arguments, environment values, or player snapshots.
  const message = String(primaryFailure.message ?? '');
  const safeProbe = /^(?:Grafana data sources|Collector (?:logs|metrics|traces)|Prometheus metric|Loki log|Tempo trace): (?:HTTP [0-9]{3}|unavailable or invalid response|no matching data)$/.test(message);
  const safeSmoke = /^The game did not reach the expected state before the smoke-test deadline\.$/.test(message);
  const reason = primaryFailure.code === 'ERR_ASSERTION'
    ? 'assertion failed'
    : safeProbe || safeSmoke ? message : Number.isInteger(primaryFailure.status)
      ? 'subprocess exit ' + primaryFailure.status : 'runtime or dependency failure';
  console.error('OBS-16 rehearsal failed at ' + phase + ': ' + reason);
  process.exitCode = 1;
}

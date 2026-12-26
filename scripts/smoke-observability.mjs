import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const randomId = size => randomBytes(size).toString('hex');
const attribute = (key, stringValue) => ({ key, value: { stringValue } });
const marker = 'obs-forbidden-marker';
const metricName = 'braintab_smoke_value';

function sample() {
  const traceId = randomId(16);
  const spanId = randomId(8);
  const value = parseInt(traceId.slice(0, 12), 16);
  const line = 'Synthetic request ' + traceId;
  const now = BigInt(Date.now()) * 1_000_000n;
  const timeUnixNano = String(now);
  const resource = { attributes: [
    attribute('service.name', 'obs-smoke'), attribute('deployment.environment.name', 'local'),
    attribute('service.instance.id', 'smoke-instance'), attribute('service.version', marker + '-version'),
  ] };
  const untrustedResource = { attributes: resource.attributes.map(({ key }) => attribute(key, marker + '-' + key)) };
  const attributes = [attribute('workload', marker + '-' + traceId), attribute('test.private', marker)];
  const span = { traceId, spanId, attributes, name: marker + '-operation', kind: 2,
    status: { code: 2, message: marker + '-status' },
    startTimeUnixNano: String(now - 1_000_000n), endTimeUnixNano: timeUnixNano };
  const record = { traceId, spanId, attributes, timeUnixNano, body: { stringValue: line } };
  const privateRecord = { ...record, timeUnixNano: String(now - 1n), body: { stringValue: marker + '-log' } };
  const metricAttributes = [...attributes, attribute('worker', 'OutboxWorker')];
  const metric = { name: metricName, gauge: { dataPoints: [{ attributes: metricAttributes, timeUnixNano, asDouble: value }] } };
  // Fixed totals are independent of the number of retained spans. Only a
  // bounded client event may survive as a dimension on the counter.
  const counter = { name: 'client_events_total', sum: {
    aggregationTemporality: 2, isMonotonic: true,
    dataPoints: [['round.answer_save_failed', '3'], [marker + '-event', '2']].map(([event, asInt]) => ({
      startTimeUnixNano: String(now - 1_000_000n), timeUnixNano,
      attributes: [...attributes, attribute('event', event)], asInt,
    })),
  } };
  return { traceId, value, line, payloads: {
    traces: { resourceSpans: [{ resource: untrustedResource, scopeSpans: [{ spans: [span] }] }] },
    logs: { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [record, privateRecord] }] }] },
    metrics: { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [metric, counter] }] }] },
  } };
}

export async function verifySignals({ collector, grafana, password, request = fetch, attempts = 45, delay = 1000, expiry = false, postgres = false }) {
  const { traceId, value, line, payloads } = sample();
  if (postgres) {
    const timeUnixNano = String(BigInt(Date.now()) * 1_000_000n);
    const gauge = (name, asDouble) => ({ name, gauge: { dataPoints: [{ timeUnixNano, asDouble }] } });
    const resources = payloads.metrics.resourceMetrics;
    const metrics = resources[0].scopeMetrics[0].metrics;
    metrics.push(gauge('postgres_statistics_available', 1), gauge('postgres_lock_waiters', 0),
      gauge('db.client.connection.max', 4),
      { name: 'db.client.connection.count', gauge: { dataPoints: ['used', 'idle'].map((state, i) => ({
        timeUnixNano, asDouble: i ? 1 : 3, attributes: [attribute('db.client.connection.state', state),
          attribute('db.client.connection.pool.name', marker)],
      })) } },
      { name: 'database_connection_acquisition_seconds', unit: 's', histogram: {
        aggregationTemporality: 2, dataPoints: [{ timeUnixNano, startTimeUnixNano: String(BigInt(timeUnixNano) - 1000000000n),
          count: '2', sum: 0.5, explicitBounds: [1], bucketCounts: ['2', '0'] }],
      } });
    // The unavailable exporter must suppress a stale reading without hiding a genuine zero.
    resources.push({ resource: { attributes: [attribute('service.name', 'obs-smoke'),
      attribute('service.instance.id', 'smoke-unavailable')] },
    scopeMetrics: [{ metrics: [gauge('postgres_statistics_available', 0), gauge('postgres_lock_waiters', 7)] }] });
  }
  const auth = 'Basic ' + Buffer.from('admin:' + password).toString('base64');
  async function poll(label, url, matches, payload, limit = attempts, pause = delay) {
    let reason = 'no matching data';
    for (let i = 0; i < limit; i++) {
      if (i) await sleep(pause);
      let data;
      try {
        const response = await request(url, {
          redirect: 'error', signal: AbortSignal.timeout(3000),
          ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload) } : { headers: { Authorization: auth, Accept: 'application/json' } }),
        });
        if (!response.ok) {
          reason = 'HTTP ' + response.status;
          continue;
        }
        data = await response.json();
      } catch (error) {
        if (!(error instanceof TypeError || error instanceof SyntaxError || error.name === 'TimeoutError')) throw error;
        reason = 'unavailable or invalid response';
        continue;
      }
      if (JSON.stringify(data).includes(marker)) throw new Error(label + ' returned a forbidden attribute');
      if (matches(data)) return;
      reason = 'no matching data';
    }
    throw new Error(label + ': ' + reason);
  }

  await poll('Grafana data sources', grafana + '/api/datasources', sources =>
    Array.isArray(sources) && ['loki', 'tempo', 'prometheus'].every(uid =>
      sources.some(s => s.uid === uid && s.type === uid)));

  for (const [signal, payload] of Object.entries(payloads)) {
    await poll('Collector ' + signal, collector + '/v1/' + signal, response => {
      const rejected = Object.entries(response.partialSuccess ?? {})
        .some(([key, count]) => key.startsWith('rejected') && Number(count) > 0);
      if (rejected) throw new Error('Collector rejected ' + signal);
      return true;
    }, payload);
  }

  const proxy = grafana + '/api/datasources/proxy/uid/';
  const logs = '{service_name="obs-smoke"} | trace_id="' + traceId + '"';
  await poll('Prometheus metric', proxy + 'prometheus/api/v1/query?query=' + metricName,
    data => data.data?.result?.some(row => Number(row.value?.[1]) === value &&
      row.metric?.instance === 'smoke-instance' && row.metric.worker === 'OutboxWorker'));
  await poll('Prometheus metric', proxy + 'prometheus/api/v1/query?query=client_events_total', data => {
    const rows = data.data?.result ?? [];
    return rows.length === 2 &&
      rows.some(row => row.metric?.event === 'round.answer_save_failed' && Number(row.value?.[1]) === 3) &&
      rows.some(row => row.metric?.event === undefined && Number(row.value?.[1]) === 2);
  });
  if (postgres) {
    let panels;
    await poll('Grafana data sources dashboard', grafana + '/api/dashboards/uid/braintab-postgres', data => {
      panels = data.dashboard?.panels;
      return panels?.length >= 3;
    });
    for (const [i, title] of ['utilization', 'acquisition', 'locks'].entries()) {
      const expr = panels[i].targets[0].expr;
      await poll('Prometheus metric ' + title, proxy + 'prometheus/api/v1/query?query=' + encodeURIComponent(expr),
        data => {
          const rows = data.data?.result;
          return rows?.length === 1 && rows[0].metric.instance === 'smoke-instance' &&
            Number(rows[0].value[1]) === [75, 0.25, 0][i];
        });
    }
  }
  await poll('Loki log', proxy + 'loki/loki/api/v1/query_range?query=' + encodeURIComponent(logs),
    data => {
      const lines = data.data?.result?.flatMap(row => row.values?.map(entry => entry[1]) ?? []) ?? [];
      return lines.includes(line) && lines.includes('[redacted]');
    });
  await poll('Tempo trace', proxy + 'tempo/api/traces/' + traceId, data =>
    (data.batches ?? data.resourceSpans)?.some(batch => batch.scopeSpans?.some(scope =>
      scope.spans?.some(span => span.name === 'redacted' &&
        [traceId, Buffer.from(traceId, 'hex').toString('base64')].includes(span.traceId)))));
  if (expiry) {
    // A missing series alone could mean an outage. Require an active scrape.
    const query = 'absent(' + metricName + ') and on() (up{job="collector"} == 1)';
    await poll('Prometheus metric expiry', proxy + 'prometheus/api/v1/query?query=' + encodeURIComponent(query),
      data => data.data?.result?.some(row => Number(row.value?.[1]) === 1),
      undefined, delay ? 77 : attempts, delay * 5);
  }
}

function docker(args, env) {
  return execFileSync('docker', ['compose', ...args], {
    cwd: fileURLToPath(new URL('../docker/', import.meta.url)), env, timeout: 180_000,
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

const stores = ['prometheus', 'loki', 'tempo'];

export function storageDelta(before, after, seconds, target) {
  if (![before, after].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Number.isFinite(seconds) || seconds <= 0) throw new Error('Invalid storage sample');
  const deltaBytes = after - before;
  return { deltaBytes, bytesPerDay: deltaBytes < 0 ? null : Math.round(deltaBytes * 86400 / seconds),
    atOrOverTarget: target === undefined ? null : after >= target };
}

function sampleVolumes(project) {
  const args = ['run', '--rm', '--network=none', '--read-only', '--security-opt=no-new-privileges'];
  for (const store of stores) {
    const name = project + '_' + store + '-data';
    const owner = execFileSync('docker', ['volume', 'inspect', '--format',
      '{{ index .Labels "com.docker.compose.project" }}', name], { encoding: 'utf8', timeout: 10000 }).trim();
    if (owner !== project) throw new Error('Unexpected storage owner');
    args.push('--mount', 'type=volume,src=' + name + ',dst=/' + store + ',readonly,volume-nocopy');
  }
  const lines = execFileSync('docker', [...args, 'alpine:3.22', 'du', '-sk', ...stores.map(s => '/' + s)],
    { encoding: 'utf8', timeout: 60000 }).trim().split('\n');
  return Object.fromEntries(stores.map((store, i) => {
    const [size, path] = lines[i].split(/\s+/);
    if (path !== '/' + store || !/^\d+$/.test(size)) throw new Error('Invalid storage reading');
    return [store, Number(size) * 1024];
  }));
}

export async function runSmoke(run = docker, { ci = false, verify = verifySignals, sample } = {}) {
  const password = randomId(24);
  const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', GRAFANA_ADMIN_PASSWORD: password,
    GRAFANA_PORT: '0', OTLP_HTTP_PORT: '0', OTLP_GRPC_PORT: '0' };
  delete env.COMPOSE_ENV_FILES;
  const project = 'obs-smoke-' + randomId(8);
  const compose = (...args) => run(['-p', project, '-f', 'compose.observability.yaml', ...args], env);
  const endpoint = (service, port) => {
    const address = compose('port', service, port);
    if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Expected loopback for ' + service);
    return 'http://' + address;
  };
  let failure;
  let growth;
  try {
    if (ci) {
      run(['-p', project, '-f', 'compose.yaml', '-f', 'compose.observability.yaml', 'config', '--quiet'],
        { ...env, POSTGRES_PASSWORD: randomId(24) });
    }
    compose('up', '-d');
    const endpoints = { password, grafana: endpoint('grafana', '3000'), collector: endpoint('collector', '4318') };
    const before = sample?.(project);
    const started = performance.now();
    await verify({ ...endpoints, expiry: ci, postgres: ci });
    if (sample) {
      const after = sample(project);
      const elapsedSeconds = (performance.now() - started) / 1000;
      growth = Object.fromEntries(stores.map(store => [store, {
        beforeBytes: before[store], afterBytes: after[store], elapsedSeconds,
        ...storageDelta(before[store], after[store], elapsedSeconds,
          store === 'prometheus' ? 512 * 1024 * 1024 : undefined),
      }]));
    }
    if (ci) {
      compose('stop', 'tempo');
      try {
        await verify({ ...endpoints, expiry: false, postgres: false, attempts: 15 });
        throw new Error('expected missing Tempo trace');
      } catch (error) {
        if (!/^Tempo trace: (HTTP 5\d\d|unavailable or invalid response)$/.test(error.message)) throw error;
      }
    }
  } catch (error) {
    failure = error;
  }
  try {
    compose('down', '--volumes');
  } catch (cleanup) {
    if (!failure) throw cleanup;
    throw new AggregateError([failure, cleanup], failure.message + '\nCleanup failed: ' + cleanup.message);
  }
  if (failure) throw failure;
  return growth;
}

if (import.meta.main) {
  const ci = process.argv.includes('--ci');
  runSmoke(docker, { ci, sample: ci ? sampleVolumes : undefined }).then(growth => {
    if (growth && process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY,
        '### Disposable storage sample\n\nStartup and a short probe only. Daily rates are extrapolations. ' +
        'The Prometheus retention target is not a hard volume limit.\n\n    ' + JSON.stringify(growth) + '\n');
    }
    console.log('Verified Grafana, Prometheus, Loki and Tempo.');
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

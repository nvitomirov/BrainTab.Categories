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
    attribute('service.instance.id', 'smoke-instance'),
  ] };
  const attributes = [attribute('workload', 'synthetic'), attribute('test.private', marker)];
  const span = { traceId, spanId, attributes, name: 'obs-smoke', kind: 2,
    startTimeUnixNano: String(now - 1_000_000n), endTimeUnixNano: timeUnixNano };
  const record = { traceId, spanId, attributes, timeUnixNano, body: { stringValue: line } };
  const metricAttributes = [...attributes, attribute('worker', 'OutboxWorker')];
  const metric = { name: metricName, gauge: { dataPoints: [{ attributes: metricAttributes, timeUnixNano, asDouble: value }] } };
  return { traceId, value, line, payloads: {
    traces: { resourceSpans: [{ resource, scopeSpans: [{ spans: [span] }] }] },
    logs: { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [record] }] }] },
    metrics: { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [metric] }] }] },
  } };
}

export async function verifySignals({ collector, grafana, password, request = fetch, attempts = 45, delay = 1000, postgres = false }) {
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
  async function poll(label, url, matches, payload) {
    let reason = 'no matching data';
    for (let i = 0; i < attempts; i++) {
      if (i) await sleep(delay);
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
    data => data.data?.result?.some(row => row.values?.some(entry => entry[1] === line)));
  await poll('Tempo trace', proxy + 'tempo/api/traces/' + traceId, data =>
    (data.batches ?? data.resourceSpans)?.some(batch => batch.scopeSpans?.some(scope =>
      scope.spans?.some(span => span.name === 'obs-smoke' &&
        [traceId, Buffer.from(traceId, 'hex').toString('base64')].includes(span.traceId)))));
}

function docker(args, env) {
  return execFileSync('docker', ['compose', ...args], {
    cwd: fileURLToPath(new URL('../docker/', import.meta.url)), env, timeout: 180_000,
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  }).trim();
}

export async function runSmoke(run = docker, { ci = false, verify = verifySignals } = {}) {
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
  try {
    if (ci) {
      run(['-p', project, '-f', 'compose.yaml', '-f', 'compose.observability.yaml', 'config', '--quiet'],
        { ...env, POSTGRES_PASSWORD: randomId(24) });
    }
    compose('up', '-d');
    const endpoints = { password, grafana: endpoint('grafana', '3000'), collector: endpoint('collector', '4318') };
    await verify({ ...endpoints, postgres: ci });
    if (ci) {
      compose('stop', 'tempo');
      try {
        await verify({ ...endpoints, attempts: 15 });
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
}

if (import.meta.main) {
  runSmoke(docker, { ci: process.argv.includes('--ci') }).then(() => console.log('Verified Grafana, Prometheus, Loki and Tempo.')).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

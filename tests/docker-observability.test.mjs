import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, accessSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const directory = fileURLToPath(new URL('../docker/', import.meta.url));
const overlay = 'compose.observability.yaml';
const monitoring = ['collector', 'grafana', 'loki', 'prometheus', 'tempo'];

test('Collector retains the worker metric dimension without expanding log or trace labels', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  assert.ok(config.includes('keep_keys(datapoint.attributes, ["workload", "worker", "event", "db.client.connection.state"])'));
  assert.ok(config.includes('delete_key(datapoint.attributes, "event") where metric.name != "client_events_total"'));
  assert.ok(config.includes('datapoint.attributes["event"] != "round.answer_save_failed"'));
  for (const signal of ['log', 'span']) assert.ok(config.includes(`keep_keys(${signal}.attributes, ["workload"])`));
});

function config(files, password = 'test-only') {
  const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', POSTGRES_PASSWORD: 'test-only',
    GRAFANA_ADMIN_PASSWORD: password };
  for (const key of ['COMPOSE_ENV_FILES', 'COMPOSE_PROJECT_NAME', 'POSTGRES_VOLUME_NAME',
    'POSTGRES_VOLUME_EXTERNAL', 'GRAFANA_PORT', 'OTLP_HTTP_PORT', 'OTLP_GRPC_PORT']) delete env[key];
  return JSON.parse(execFileSync('docker', ['compose', ...files.flatMap(f => ['-f', f]),
    'config', '--format', 'json'], { cwd: directory, env, encoding: 'utf8', stdio: 'pipe' }));
}

test('monitoring leaves game services, health gates and database storage unchanged', () => {
  const base = config(['compose.yaml'], '');
  const merged = config(['compose.yaml', overlay]);
  assert.deepEqual(Object.keys(base.services).sort(), ['api', 'migrate', 'postgres', 'web']);
  for (const [name, service] of Object.entries(base.services)) {
    assert.deepEqual(merged.services[name], service);
  }
  assert.deepEqual(merged.volumes['postgres-data'], base.volumes['postgres-data']);
  assert.deepEqual(Object.keys(merged.services).filter(s => !base.services[s]).sort(), monitoring);
});

test('standalone monitoring keeps storage private and publishes only local ingestion and Grafana', () => {
  const { services, volumes } = config([overlay]);
  assert.deepEqual(Object.keys(services).sort(), monitoring);
  assert.ok(!volumes['postgres-data']);
  for (const [name, service] of Object.entries(services)) {
    assert.match(service.image, /:v?\d+\.\d+\.\d+$/);
    assert.deepEqual(Object.keys(service.networks), ['monitoring']);
    assert.ok(service.mem_limit);
    const ports = service.ports ?? [];
    assert.deepEqual(ports.map(p => Number(p.published)).sort(),
      name === 'grafana' ? [3000] : name === 'collector' ? [4317, 4318] : []);
    for (const port of ports) assert.equal(port.host_ip, '127.0.0.1');
    const configs = service.volumes.filter(v => v.type === 'bind');
    assert.ok(configs.length);
    for (const mount of configs) {
      assert.equal(mount.read_only, true);
      accessSync(mount.source);
    }
    if (name !== 'collector') assert.ok(service.volumes.some(v => v.type === 'volume' && volumes[v.source]));
  }
});

test('Grafana requires a supplied password only for the optional stack', () => {
  assert.throws(() => config([overlay], ''), /GRAFANA_ADMIN_PASSWORD/);
  const { services } = config([overlay], 'injected-test-value');
  assert.equal(services.grafana.environment.GF_SECURITY_ADMIN_PASSWORD, 'injected-test-value');
  assert.equal(services.grafana.environment.GF_AUTH_ANONYMOUS_ENABLED, 'false');
});

test('only catalog workers survive the Collector metric transform', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  const rule = config.split('\n').find(line => line.includes('delete_key(datapoint.attributes, "worker")'));
  assert.ok(rule, 'unbounded worker values must be removed');
  const conditions = ['OutboxWorker', 'RoundExpirationWorker', 'RoomLifecycleWorker']
    .map(worker => 'datapoint.attributes["worker"] != "' + worker + '"');
  assert.ok(rule.includes('where ' + conditions.join(' and ')));
});

test('local trace sampling never thins counters and the metric store has a size guard', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  const overlayConfig = readFileSync(new URL('../docker/compose.observability.yaml', import.meta.url), 'utf8');
  const pipelines = config.split('pipelines:')[1];
  const metrics = pipelines.split('metrics:')[1].split('traces:')[0];
  assert.doesNotMatch(metrics, /sampler/);
  assert.match(pipelines.split('traces:')[1], /processors: .*probabilistic_sampler/);
  assert.match(overlayConfig, /--storage.tsdb.retention.size=[1-9][0-9]*(MB|GB)/);
  assert.match(overlayConfig, /--storage.tsdb.retention.time=24h/);
});

test('local collector restricts service revisions before all three exports and clears status details', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  for (const signal of ['log', 'metric', 'trace']) {
    const statements = config.split(signal + '_statements:')[1].split(/\n    \w/)[0];
    assert.ok(statements.includes('delete_key(resource.attributes, "service.version") where resource.attributes["service.version"] != nil and not IsMatch(resource.attributes["service.version"], "^[a-f0-9]{7,40}$")'), signal + ' exports unvalidated versions');
  }
  assert.ok(config.includes('set(span.status.message, "")'), 'trace status message can contain free text');
});

test('synthetic identity dimensions and operation names have bounded values', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  for (const signal of ['log', 'metric', 'trace']) {
    const rules = config.split(signal + '_statements:')[1].split(/\n    \w/)[0];
    for (const [key, allowed] of [['service.name', 'obs-smoke'], ['deployment.environment.name', 'local'],
      ['service.instance.id', 'smoke-instance']]) {
      assert.ok(rules.includes('delete_key(resource.attributes, "' + key + '") where resource.attributes["' +
        key + '"] != "' + allowed + '"'), signal + ' exports an unrestricted ' + key);
    }
  }
  assert.ok(config.includes('set(span.name, "redacted") where span.name != "obs-smoke"'));
});

test('Prometheus expires historical blocks and sheds old data under a separate size target', () => {
  // Use the pinned image with an empty in-memory data directory. A running
  // application, an existing volume or a published port must never be needed.
  const overlayConfig = readFileSync(new URL('../docker/compose.observability.yaml', import.meta.url), 'utf8');
  const image = overlayConfig.match(/image: (prom\/prometheus:v[\d.]+)/)[1];
  const retention = overlayConfig.match(/--storage.tsdb.retention.time=(\d+h)/)[1];
  const now = Math.floor(Date.now() / 1000);
  const stamps = [now - 48 * 3600, now - 12 * 3600, now - 60];
  const probe = `
    cd /prometheus
    export TMPDIR=/prometheus
    echo 'scrape_configs: []' > config.yml
    cat > samples <<'EOF'
# TYPE history_probe gauge
history_probe 1 ${stamps[0]}
history_probe 2 ${stamps[1]}
history_probe 3 ${stamps[2]}
# EOF
EOF
    # The tiny mount must fail specifically during allocation. A larger,
    # independent scratch mount must then import the identical input.
    if TMPDIR=/bounded /bin/promtool tsdb create-blocks-from openmetrics samples /bounded/db >limit.log 2>&1; then
      echo 'Unexpected import on tiny mount' >&2
      exit 14
    fi
    grep -q 'no space left on device' limit.log || { cat limit.log >&2; exit 15; }
    echo capacity-verified
    /bin/promtool tsdb create-blocks-from openmetrics samples db
    block() {
      grep -lE '"minTime"[[:space:]]*:[[:space:]]*'"$1"'000([,[:space:]]|$)' db/*/meta.json
    }
    old=$(block ${stamps[0]})
    middle=$(block ${stamps[1]})
    recent=$(block ${stamps[2]})
    test -f "$old" && test -f "$middle" && test -f "$recent" || exit 10
    run_store() {
      /bin/prometheus --config.file=config.yml --storage.tsdb.path=db \\
        --web.listen-address=127.0.0.1:9090 "$@" >server.log 2>&1 &
      pid=$!
      for i in $(seq 1 20); do
        if wget -q -O /dev/null http://127.0.0.1:9090/-/ready; then
          kill -TERM "$pid"
          wait "$pid"
          return
        fi
        sleep 1
      done
      cat server.log >&2
      exit 11
    }
    run_store --storage.tsdb.retention.time=${retention}
    test ! -f "$old" && test -f "$middle" && test -f "$recent" || exit 12
    echo age-verified
    run_store --storage.tsdb.retention.time=${retention} --storage.tsdb.retention.size=1B
    test ! -f "$middle" || exit 13
    echo size-verified
  `;
  const result = execFileSync('docker', ['run', '--rm', '--network=none', '--read-only',
    '--security-opt=no-new-privileges', '--tmpfs', '/prometheus:rw,size=1024m,mode=1777',
    '--tmpfs', '/bounded:rw,size=8m,mode=1777',
    '--entrypoint', '/bin/sh', image, '-ec', probe], { encoding: 'utf8', timeout: 120000 });
  assert.match(result, /capacity-verified/);
  assert.match(result, /age-verified/);
  assert.match(result, /size-verified/);
});

test('Collector trace sampling preserves aggregate counters and strips free text from each output', async () => {
  const source = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  const overlayConfig = readFileSync(new URL('../docker/compose.observability.yaml', import.meta.url), 'utf8');
  const image = overlayConfig.match(/image: (otel\/opentelemetry-collector-contrib:[\d.]+)/)[1];
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 90000 }).trim();
  const timeUnixNano = String(BigInt(Date.now()) * 1000000n);
  const spans = Array.from({ length: 8 }, (_, index) => ({
    traceId: (index + 1).toString(16).repeat(32), spanId: (index + 1).toString(16).repeat(16),
    name: 'obs-smoke', startTimeUnixNano: timeUnixNano, endTimeUnixNano: timeUnixNano,
    events: [{ name: 'private-event', timeUnixNano, attributes: [
      { key: 'note', value: { stringValue: 'private-details' } },
    ] }],
  }));
  const inputs = {
    traces: { resourceSpans: [{ scopeSpans: [{ spans }] }] },
    logs: { resourceLogs: [{ scopeLogs: [{ logRecords: [{
      timeUnixNano, severityText: 'private-severity', body: { stringValue: 'private-body' },
    }] }] }] },
    metrics: { resourceMetrics: [{ scopeMetrics: [{ metrics: [{
      name: 'client_events_total', description: 'private-description',
      sum: { aggregationTemporality: 2, isMonotonic: true, dataPoints: [{ timeUnixNano, asInt: '8' }] },
    }] }] }] },
  };
  const observations = [];
  for (const percentage of [100, 0]) {
    const dir = mkdtempSync(join(tmpdir(), 'braintab-sampler-'));
    let id;
    try {
      // Preserve all receivers, processors and pipeline ordering. Capture only
      // the final exports in a private directory unique to this container.
      const prefix = source.split('\nexporters:')[0].replace('sampling_percentage: 100',
        'sampling_percentage: ' + percentage);
      const pipelines = source.slice(source.indexOf('\nservice:'))
        .replace('exporters: [otlphttp/loki]', 'exporters: [file/logs]')
        .replace('exporters: [prometheus]', 'exporters: [file/metrics]')
        .replace('exporters: [otlp/tempo]', 'exporters: [file/traces]');
      const outputs = Object.keys(inputs).map(signal =>
        '  file/' + signal + ':\n    path: /probe/' + signal + '.json').join('\n');
      writeFileSync(join(dir, 'config.yaml'), prefix + '\nexporters:\n' + outputs + '\n' + pipelines);
      id = docker('run', '-d', '--rm', '--read-only', '--security-opt=no-new-privileges',
        '--user', process.getuid() + ':' + process.getgid(), '--mount', 'type=bind,src=' + dir + ',dst=/probe',
        '-p', '127.0.0.1::4318', image, '--config=/probe/config.yaml');
      const address = docker('port', id, '4318/tcp');
      assert.match(address, /^127\.0\.0\.1:\d+$/);
      for (const [signal, payload] of Object.entries(inputs)) {
        let response;
        for (let attempt = 0; attempt < 20; attempt++) {
          response = await fetch('http://' + address + '/v1/' + signal, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
            body: JSON.stringify(payload), signal: AbortSignal.timeout(2000),
          }).catch(() => null);
          if (response) break;
          await sleep(200);
        }
        assert.equal(response?.status, 200, signal + ' ingestion');
        const reply = await response.json();
        assert.ok(!Object.entries(reply.partialSuccess ?? {}).some(([k, v]) => k.startsWith('rejected') && Number(v)));
      }
      // Graceful shutdown flushes the batch processor before inspecting zero spans.
      await sleep(1800);
      docker('stop', id);
      id = undefined;
      const raw = Object.keys(inputs).map(signal => {
        const path = join(dir, signal + '.json');
        if (signal === 'traces' && !percentage && !existsSync(path)) return '';
        return readFileSync(path, 'utf8').trim();
      }).filter(Boolean).join('\n');
      const batches = raw.trim().split('\n').map(line => JSON.parse(line));
      const records = batches.flatMap(b => b.resourceLogs ?? []).flatMap(r => r.scopeLogs).flatMap(s => s.logRecords);
      const exported = batches.flatMap(b => b.resourceSpans ?? []).flatMap(r => r.scopeSpans).flatMap(s => s.spans);
      const metrics = batches.flatMap(b => b.resourceMetrics ?? []).flatMap(r => r.scopeMetrics).flatMap(s => s.metrics);
      assert.equal(records.length, 1);
      assert.equal(metrics.length, 1);
      assert.equal(metrics[0].name, 'client_events_total');
      assert.equal(metrics[0].sum.dataPoints.length, 1);
      const count = Number(metrics[0].sum.dataPoints[0].asInt);
      console.log('Sampling %d%%, exported spans %d, counter %d', percentage, exported.length, count);
      observations.push({ spans: exported.length, count, leaks: [...new Set(raw.match(/private-[a-z]+/g) ?? [])] });
    } finally {
      try { if (id) docker('stop', id); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
  assert.deepEqual(observations, [{ spans: 8, count: 8, leaks: [] }, { spans: 0, count: 8, leaks: [] }]);
});

test('two full synthetic days report separate Prometheus block growth before compaction', () => {
  const overlayConfig = readFileSync(new URL('../docker/compose.observability.yaml', import.meta.url), 'utf8');
  const image = overlayConfig.match(/image: (prom\/prometheus:v[\d.]+)/)[1];
  const start = Math.floor(Date.now() / 86400000) * 86400 - 2 * 86400;
  const probe = `
    cd /prometheus
    export TMPDIR=/prometheus
    for day in 0 1; do
      awk -v start=${start} -v day="$day" 'BEGIN {
        print "# TYPE daily_probe gauge"
        for (i=0; i<1440; i++) printf "daily_probe %d %.0f\\n", i%60, start+day*86400+i*60
        print "# EOF"
      }' > samples
      /bin/promtool tsdb create-blocks-from openmetrics samples db >/dev/null
      echo measured "$(du -sk db | cut -f1)" "$(ls db/*/meta.json | wc -l)"
    done
  `;
  const output = execFileSync('docker', ['run', '--rm', '--network=none', '--read-only',
    '--security-opt=no-new-privileges', '--tmpfs', '/prometheus:rw,size=1024m,mode=1777',
    '--entrypoint', '/bin/sh', image, '-ec', probe], { encoding: 'utf8', timeout: 120000 });
  const days = Array.from(output.matchAll(/^measured (\d+)\s+(\d+)$/gm),
    ([, size, blocks]) => ({ bytes: Number(size) * 1024, blocks: Number(blocks) }));
  assert.deepEqual(days.map(day => day.blocks), [12, 24]);
  assert.ok(days[0].bytes > 0 && days[1].bytes > days[0].bytes);
  console.log('Synthetic 1440 samples/day, allocated byte deltas %d and %d',
    days[0].bytes, days[1].bytes - days[0].bytes);
});

test('pool state is bounded and no-data is distinct from zero on the PostgreSQL dashboard', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const config = read('observability/collector/config.yaml');
  assert.ok(config.includes('metric.name != "db.client.connection.count"'), 'missing bounded pool state');
  for (const value of ['used', 'idle']) assert.ok(config.includes('["db.client.connection.state"] != "' + value + '"'));
  assert.ok(read('docker/compose.observability.yaml').includes('postgres-pool.json:ro'), 'missing provisioned dashboard');
  assert.ok(config.includes('and resource.attributes["service.instance.id"] != "smoke-unavailable"'));
  const dashboard = JSON.parse(read('observability/grafana/dashboards/postgres-pool.json'));
  assert.equal(dashboard.uid, 'braintab-postgres');
  const expressions = dashboard.panels.map(panel => panel.targets[0].expr);
  assert.match(expressions[0], /db_client_connection_count.*used.*db_client_connection_max/);
  assert.match(expressions[1], /database_connection_acquisition_seconds_sum.*database_connection_acquisition_seconds_count/);
  assert.match(expressions[2], /postgres_lock_waiters.*postgres_statistics_available == 1/);
  assert.equal(dashboard.panels[2].fieldConfig.defaults.noValue, 'No data');
});

test('the synthetic profile preserves only bounded v1 event names including recovery and delivery', () => {
  const source = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  const filter = source.split('\n').find(line => line.includes('delete_key(datapoint.attributes, "event")'));
  const allowed = Array.from(filter.matchAll(/datapoint\.attributes\["event"\] != "([^"]+)"/g), match => match[1]);
  assert.deepEqual(allowed.sort(), [
    'round.answer_save_failed', 'performance.lcp', 'performance.inp', 'performance.cls',
    'signalr.reconnected', 'signalr.resync_completed', 'signalr.resync_failed',
    'signalr.recovery_succeeded', 'signalr.recovery_failed', 'signalr.recovery_replaced',
    'signalr.recovery_cancelled', 'signalr.delivery_received', 'signalr.delivery_displayed',
  ].sort());
});

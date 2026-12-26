import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { accessSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const directory = fileURLToPath(new URL('../docker/', import.meta.url));
const overlay = 'compose.observability.yaml';
const monitoring = ['collector', 'grafana', 'loki', 'prometheus', 'tempo'];

test('Collector retains the worker metric dimension without expanding log or trace labels', () => {
  const config = readFileSync(new URL('../observability/collector/config.yaml', import.meta.url), 'utf8');
  assert.ok(config.includes('keep_keys(datapoint.attributes, ["workload", "worker", "event"])'));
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

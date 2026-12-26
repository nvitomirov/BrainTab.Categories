import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const base = new URL('../observability/grafana/dashboards/', import.meta.url);
const domains = ['system', 'game', 'api', 'signalr', 'database', 'workers'];
test('six pilot dashboards are reproducibly provisioned with bounded selectors and diagnostic links', () => {
  const provisioning = readFileSync(new URL('../observability/grafana/provisioning/dashboards/dashboards.yaml', import.meta.url), 'utf8');
  assert.match(provisioning, /path: \/var\/lib\/grafana\/dashboards/);
  const overlay = readFileSync(new URL('../docker/compose.observability.yaml', import.meta.url), 'utf8');
  for (const domain of domains) {
    assert.ok(overlay.includes('../observability/grafana/dashboards/pilot-' + domain + '.json:/var/lib/grafana/dashboards/pilot-' + domain + '.json:ro'), 'missing read-only pilot-' + domain + ' mount');
    const dashboard = JSON.parse(readFileSync(new URL('pilot-' + domain + '.json', base), 'utf8'));
    assert.equal(dashboard.uid, 'braintab-pilot-' + domain);
    assert.equal(dashboard.editable, false);
    assert.equal(dashboard.time.from, 'now-1h');
    assert.deepEqual(dashboard.templating.list.map(v => v.name), ['environment', 'revision', 'workload']);
    assert.equal(dashboard.templating.list[2].current.value, 'live');
    assert.ok(dashboard.links.some(link => link.url.includes('/runbooks/README.md')));
    assert.ok(dashboard.panels.length >= 4);
    for (const panel of dashboard.panels) {
      assert.equal(panel.datasource.uid, 'prometheus');
      assert.equal(panel.fieldConfig.defaults.noValue, 'No data');
      assert.equal(panel.fieldConfig.defaults.custom.spanNulls, false);
      for (const target of panel.targets) {
        assert.doesNotMatch(target.expr, /(?:or\s+vector\(0\)|group_left\([^)]*(?:room|user|connection_id))/);
        if (target.expr.includes('histogram_quantile')) {
          assert.ok(panel.targets.some(candidate => candidate.expr.includes('_count') && candidate.expr.includes('increase(')), panel.title);
        }
      }
    }
  }
});

test('disposable Grafana provisions all six and real Prometheus queries isolate traffic, build and missing data', { timeout: 180000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { randomBytes } = await import('node:crypto');
  const { setTimeout: sleep } = await import('node:timers/promises');
  const { fileURLToPath } = await import('node:url');
  const password = randomBytes(24).toString('hex');
  const project = 'pilot-dashboards-' + randomBytes(6).toString('hex');
  const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', GRAFANA_ADMIN_PASSWORD: password,
    GRAFANA_PORT: '0', OTLP_HTTP_PORT: '0', OTLP_GRPC_PORT: '0' };
  delete env.COMPOSE_ENV_FILES;
  const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.observability.yaml', ...args],
    { cwd: fileURLToPath(new URL('../docker/', import.meta.url)), env, encoding: 'utf8', timeout: 120000 }).trim();
  const endpoint = (name, port) => {
    const address = compose('port', name, port);
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    return 'http://' + address;
  };
  const auth = 'Basic ' + Buffer.from('admin:' + password).toString('base64');
  const request = async (url, matches, options = {}) => {
    let observed = null;
    for (let attempt = 0; attempt < 35; attempt++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(2000), ...options });
        if (response.ok) {
          observed = await response.json();
          if (matches(observed)) return observed;
        }
      } catch (error) {
        if (error.name === 'AssertionError') throw error;
      }
      await sleep(1000);
    }
    throw new Error('Probe incomplete: ' + new URL(url).pathname + ' ' + JSON.stringify(observed));
  };
  try {
    compose('up', '-d');
    const grafana = endpoint('grafana', '3000');
    const collector = endpoint('collector', '4318');
    const dashboards = {};
    for (const domain of domains) {
      const uid = 'braintab-pilot-' + domain;
      dashboards[domain] = (await request(grafana + '/api/dashboards/uid/' + uid,
        data => data.dashboard?.uid === uid, { headers: { Authorization: auth } })).dashboard;
      assert.ok(dashboards[domain].panels.length >= 4);
    }
    const revision = 'a'.repeat(40);
    const attribute = (key, stringValue) => ({key, value: {stringValue}});
    const timeUnixNano = String(BigInt(Date.now()) * 1000000n);
    const gauge = (name, samples) => ({ name, gauge: { dataPoints: samples.map(([workload, value]) =>
      ({ attributes: [attribute('workload', workload)], timeUnixNano, asDouble: value })) } });
    const resource = (instance, version, metrics) => ({
      resource: {attributes: [attribute('service.name', 'obs-smoke'), attribute('deployment.environment.name', 'local'),
        attribute('service.instance.id', instance), attribute('service.version', version)]}, scopeMetrics: [{metrics}],
    });
    const counter = (name, value, stamp, event) => ({ name, sum: { aggregationTemporality: 2, isMonotonic: true,
      dataPoints: [{attributes:[attribute('workload','synthetic'), ...(event ? [attribute('event', event)] : [])], timeUnixNano:stamp, startTimeUnixNano:timeUnixNano, asInt:String(value)}] } });
    const histogram = (count, stamp) => ({ name:'game_command_duration_seconds', unit:'s', histogram: {
      aggregationTemporality:2, dataPoints:[{attributes:[attribute('workload','synthetic')], timeUnixNano:stamp,
        startTimeUnixNano:timeUnixNano, count:String(count), sum:count*0.25, explicitBounds:[0.5,1], bucketCounts:[String(count),'0','0']}] } });
    const payload = { resourceMetrics: [
      resource('smoke-instance', revision, [gauge('game_rooms_active', [['synthetic', 3], ['live', 8]]),
        gauge('game_players_connected', [['synthetic', 0]]),
        gauge('postgres_statistics_available', [['synthetic', 1]]), gauge('postgres_lock_waiters', [['synthetic', 0]]),
        gauge('worker_stalled', [['synthetic', 1]]), counter('game_rooms_created_total', 1, timeUnixNano),
        histogram(1, timeUnixNano), counter('client_events_total', 1, timeUnixNano, 'signalr.recovery_succeeded')]),
      resource('smoke-unavailable', 'b'.repeat(40), [gauge('game_rooms_active', [['synthetic', 9]]), gauge('postgres_statistics_available', [['synthetic', 0]]),
        gauge('postgres_lock_waiters', [['synthetic', 7]])]),
    ] };
    await request(collector + '/v1/metrics', result => !Number(result.partialSuccess?.rejectedDataPoints ?? 0),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const expression = (title, workload, environment = 'local') =>
      dashboards.game.panels.find(panel => panel.title === title).targets[0].expr
        .replaceAll('${environment:regex}', environment).replaceAll('${revision:regex}', revision)
        .replaceAll('${workload:raw}', workload);
    const query = (expr, expected) => request(grafana + '/api/datasources/proxy/uid/prometheus/api/v1/query?query=' +
      encodeURIComponent(expr), response => {
        if (response.status !== 'success') return false;
        const rows = response.data?.result;
        return expected === null ? rows?.length === 0 :
          rows?.length === 1 && Number(rows[0].value[1]) === expected;
      }, { headers: { Authorization: auth } });
    await query(expression('Open rooms (deduplicated)', 'synthetic'), 3);
    await query(expression('Open rooms (deduplicated)', 'live'), 8);
    await query(expression('Connected players (deduplicated)', 'synthetic'), 0);
    await query(expression('Connected players (deduplicated)', 'mock'), null);
    await query(expression('Open rooms (deduplicated)', 'synthetic', 'nonexistent'), null);
    const substitute = expr => expr.replaceAll('${environment:regex}', 'local')
      .replaceAll('${revision:regex}', revision).replaceAll('${workload:raw}', 'synthetic')
      .replaceAll('$__rate_interval', '1m').replaceAll('$__range', '1m');
    for (const dashboard of Object.values(dashboards)) {
      for (const panel of dashboard.panels) {
        for (const target of panel.targets) {
          await request(grafana + '/api/datasources/proxy/uid/prometheus/api/v1/query?query=' +
            encodeURIComponent(substitute(target.expr)), response => response.status === 'success',
            { headers: { Authorization: auth } });
        }
      }
    }
    const lookup = (domain, title, index = 0) => substitute(dashboards[domain].panels.find(panel => panel.title === title).targets[index].expr);
    await query(lookup('database', 'Sessions and locks', 1), 0);
    await query(lookup('workers', 'Stalled workers'), 1);
    await sleep(6000);
    const later = String(BigInt(Date.now()) * 1000000n);
    await request(collector + '/v1/metrics', result => !Number(result.partialSuccess?.rejectedDataPoints ?? 0),
      { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({resourceMetrics:[
        resource('smoke-instance',revision,[counter('game_rooms_created_total', 4, later), histogram(4,later), counter('client_events_total', 3, later, 'signalr.recovery_succeeded')])
      ]}) });
    for (const [expr, positive] of [[lookup('game','Committed game transitions since range start'), true],
      [lookup('api','Game command duration',1), true], [lookup('api','Game command duration',3), true], [lookup('signalr','Terminal recovery outcome counts'), true]]) {
      await request(grafana + '/api/datasources/proxy/uid/prometheus/api/v1/query?query=' + encodeURIComponent(expr),
        result => result.status === 'success' && result.data?.result?.length === 1 &&
          Number.isFinite(Number(result.data.result[0].value[1])) && (positive ? Number(result.data.result[0].value[1]) > 0 : true),
        { headers: {Authorization:auth} });
    }
  } finally {
    compose('down', '--volumes');
  }
});

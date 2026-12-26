import assert from 'node:assert/strict';
import test from 'node:test';
import { verifySignals, runSmoke } from '../scripts/smoke-observability.mjs';

function fixture(fault) {
  const posts = {};
  const queries = [];
  const options = {
    collector: 'http://127.0.0.1:40001', grafana: 'http://127.0.0.1:40002',
    password: 'test-only', attempts: 2, delay: 0,
    async request(url, init) {
      const { origin, pathname, searchParams } = new URL(url);
      if (init.method === 'POST') {
        assert.equal(origin, options.collector);
        assert.equal(init.headers.Authorization, undefined);
        posts[pathname] = JSON.parse(init.body);
        return Response.json(fault === 'reject' ? { partialSuccess: { rejectedSpans: '1' } } : {});
      }
      assert.equal(origin, options.grafana);
      assert.match(init.headers.Authorization, /^Basic /);
      queries.push(pathname);
      if (pathname === '/api/datasources') {
        return Response.json((fault === 'grafana' ? ['tempo'] : ['tempo', 'loki', 'prometheus'])
          .map(uid => ({ uid, type: uid })));
      }
      const span = posts['/v1/traces'].resourceSpans[0].scopeSpans[0].spans[0];
      const log = posts['/v1/logs'].resourceLogs[0].scopeLogs[0].logRecords[0];
      const metric = posts['/v1/metrics'].resourceMetrics[0].scopeMetrics[0].metrics[0];
      const query = searchParams.get('query');
      const prefix = '/api/datasources/proxy/uid/';
      if (pathname === prefix + 'prometheus/api/v1/query') {
        if (query === 'client_events_total') {
          const counter = posts['/v1/metrics'].resourceMetrics[0].scopeMetrics[0].metrics[1];
          assert.equal(counter.name, query);
          assert.equal(counter.sum.isMonotonic, true);
          const [known, privateEvent] = counter.sum.dataPoints;
          assert.equal(known.attributes.find(a => a.key === 'event').value.stringValue, 'round.answer_save_failed');
          assert.match(privateEvent.attributes.find(a => a.key === 'event').value.stringValue, /obs-forbidden-marker/);
          const result = [
            { metric: { event: fault === 'missingEvent' ? '' : 'round.answer_save_failed' }, value: [1, known.asInt] },
            { metric: fault === 'eventLeak' ? { event: 'obs-forbidden-marker' } : {},
              value: [1, fault === 'wrongCount' ? '0' : privateEvent.asInt] },
          ];
          return Response.json({ data: { result } });
        }
        assert.ok(query.includes(metric.name));
        const value = fault === 'metric' ? -1 : metric.gauge.dataPoints[0].asDouble;
        const resource = posts['/v1/metrics'].resourceMetrics[0].resource.attributes;
        const instance = resource.find(a => a.key === 'service.instance.id')?.value.stringValue;
        const worker = metric.gauge.dataPoints[0].attributes.find(a => a.key === 'worker')?.value.stringValue;
        assert.equal(instance, 'smoke-instance');
        assert.equal(worker, 'OutboxWorker');
        const labels = { instance: fault === 'instance' ? 'collector' : instance, worker: fault === 'worker' ? '' : worker };
        return Response.json({ data: { result: [{ metric: labels, value: [1, String(value)] }] } });
      }
      if (pathname === prefix + 'loki/loki/api/v1/query_range') {
        assert.ok(query.includes('trace_id="' + span.traceId + '"'));
        assert.equal(log.traceId, span.traceId);
        assert.equal(log.spanId, span.spanId);
        const line = fault === 'log' ? 'old run' : log.body.stringValue;
        const values = [['1', line]];
        if (fault !== 'missingRedaction') values.push(['2', fault === 'body' ? 'obs-forbidden-marker' : '[redacted]']);
        return Response.json({ data: { result: [{ values }] } });
      }
      assert.equal(pathname, prefix + 'tempo/api/traces/' + span.traceId);
      const stored = fault === 'privacy' ? span : {
        name: 'redacted', traceId: fault === 'trace' ? 'wrong' : span.traceId,
      };
      return Response.json({ batches: [{ scopeSpans: [{ spans: [stored] }] }] });
    },
  };
  return { options, queries, posts };
}

test('sends all three OTLP signals, queries private stores through Grafana and isolates runs', async () => {
  const { options, posts, queries } = fixture();
  await verifySignals(options);
  const records = posts['/v1/logs'].resourceLogs[0].scopeLogs[0].logRecords;
  assert.equal(posts['/v1/metrics'].resourceMetrics[0].scopeMetrics[0].metrics.length, 2);
  assert.equal(records.length, 2);
  assert.match(records[1].body.stringValue, /obs-forbidden-marker/);
  const first = posts['/v1/traces'].resourceSpans[0].scopeSpans[0].spans[0].traceId;
  assert.match(first, /^[a-f0-9]{32}$/);
  assert.equal(new Set(queries).size, 4);
  await verifySignals(options);
  assert.notEqual(posts['/v1/traces'].resourceSpans[0].scopeSpans[0].spans[0].traceId, first);
});

for (const [fault, error] of Object.entries({
  missingEvent: /Prometheus/, eventLeak: /forbidden/, wrongCount: /Prometheus/,
  grafana: /Grafana/, reject: /rejected/, metric: /Prometheus/, log: /Loki/,
  missingRedaction: /Loki/, body: /forbidden/, trace: /Tempo/, privacy: /forbidden/, worker: /Prometheus/, instance: /Prometheus/,
})) {
  test('rejects ' + fault + ' failures with a specific diagnostic', async () => {
    await assert.rejects(verifySignals(fixture(fault).options), error);
  });
}

test('keeps the startup failure visible if cleanup also fails', async () => {
  await assert.rejects(runSmoke(args => {
    throw new Error(args.includes('up') ? 'startup denied' : 'cleanup denied');
  }), /startup denied.*cleanup denied/s);
});

test('retries a temporarily unavailable data source', async () => {
  const { options } = fixture();
  const request = options.request;
  let count = 0;
  options.request = (url, init) => {
    if (url.includes('/tempo/api/traces/') && ++count === 1) return new Response('', { status: 404 });
    return request(url, init);
  };
  await verifySignals(options);
  assert.equal(count, 2);
});

test('a partial startup cleans up only the disposable monitoring project', async () => {
  const calls = [];
  await assert.rejects(runSmoke((args, env) => {
    calls.push({ args, env });
    if (args.includes('up')) throw new Error('failed startup');
  }), /failed startup/);
  const [start, stop] = calls;
  assert.match(start.args[start.args.indexOf('-p') + 1], /^obs-smoke-[a-f0-9]+$/);
  assert.ok(start.args.includes('compose.observability.yaml'));
  assert.ok(!start.args.includes('compose.yaml'));
  assert.equal(start.env.COMPOSE_DISABLE_ENV_FILE, '1');
  assert.equal(start.env.GRAFANA_PORT, '0');
  assert.deepEqual(stop.args.slice(0, stop.args.indexOf('down')), start.args.slice(0, start.args.indexOf('up')));
  assert.ok(stop.args.includes('--volumes'));
});

test('CI validates the merged config, interrupts Tempo and always removes its project', async () => {
  const calls = [];
  let probes = 0;
  const run = args => {
    if (args.includes('up')) assert.ok(calls.at(-1)?.includes('config'), 'validate before startup');
    calls.push(args);
    if (args.includes('port')) return '127.0.0.1:41000';
  };
  const verify = async options => {
    assert.equal(options.expiry, probes === 0);
    assert.equal(options.postgres, probes === 0);
    if (++probes === 2) throw new Error('Tempo trace: HTTP 502');
  };
  await runSmoke(run, { ci: true, verify });
  assert.deepEqual(calls[0].slice(-4), ['-f', 'compose.observability.yaml', 'config', '--quiet']);
  assert.ok(calls[0].includes('compose.yaml'));
  assert.deepEqual(calls.at(-2).slice(-2), ['stop', 'tempo']);
  assert.deepEqual(calls.at(-1).slice(-2), ['down', '--volumes']);
  assert.equal(probes, 2);
  for (const failure of [null, 'Loki log: HTTP 502', 'Tempo trace returned a forbidden attribute']) {
    probes = 0;
    await assert.rejects(runSmoke(run, { ci: true, verify: async () => {
      if (++probes === 2 && failure) throw new Error(failure);
    } }), /expected missing Tempo trace|Loki log|forbidden attribute/);
    assert.deepEqual(calls.at(-1).slice(-2), ['down', '--volumes']);
  }
});

test('the storage sample preserves zero, reports compaction and tests both sides of the size target', async () => {
  const { storageDelta } = await import('../scripts/smoke-observability.mjs');
  assert.deepEqual(storageDelta(80, 100, 86400, 100),
    { deltaBytes: 20, bytesPerDay: 20, atOrOverTarget: true });
  assert.deepEqual(storageDelta(99, 99, 10, 100),
    { deltaBytes: 0, bytesPerDay: 0, atOrOverTarget: false });
  assert.deepEqual(storageDelta(101, 100, 10),
    { deltaBytes: -1, bytesPerDay: null, atOrOverTarget: null });
  assert.equal(storageDelta(100, 101, 3600, 100).bytesPerDay, 24);
  assert.throws(() => storageDelta(null, 0, 60), /storage/);
  assert.throws(() => storageDelta(0, 0, 0), /storage/);
});

test('measure only the isolated project before and after the probe and still remove its volumes', async () => {
  const steps = [];
  const run = args => {
    if (args.includes('port')) return '127.0.0.1:41000';
    if (args.includes('down')) steps.push('down');
  };
  const sample = project => {
    assert.match(project, /^obs-smoke-[a-f0-9]+$/);
    steps.push('sample');
    return { prometheus: 11, loki: 21, tempo: 31 };
  };
  const verify = async () => { steps.push('probe'); };
  const result = await runSmoke(run, { verify, sample });
  assert.deepEqual(steps, ['sample', 'probe', 'sample', 'down']);
  assert.equal(result.loki.deltaBytes, 0);
  await assert.rejects(runSmoke(run, { verify, sample: () => { throw new Error('unavailable'); } }), /unavailable/);
  assert.equal(steps.at(-1), 'down');
});

test('CI waits for active gauge expiry and requires a healthy collector scrape', async () => {
  const { options } = fixture();
  const original = options.request;
  let checks = 0;
  options.request = async (url, init) => {
    const query = new URL(url).searchParams.get('query');
    if (query?.startsWith('absent(')) {
      assert.equal(query, 'absent(braintab_smoke_value) and on() (up{job="collector"} == 1)');
      checks++;
      return Response.json({ data: { result: checks === 1 ? [] : [{ value: [1, '1'] }] } });
    }
    return original(url, init);
  };
  await verifySignals({ ...options, expiry: true });
  assert.equal(checks, 2, 'expiry must be observed after the original sample');
  await assert.rejects(verifySignals({ ...options, expiry: true, request: async (url, init) =>
    new URL(url).searchParams.get('query')?.startsWith('absent(')
      ? Response.json({ data: { result: [] } }) : original(url, init) }), /Prometheus metric expiry/);
});

test('smoke challenges resource values and a free-text span name', async () => {
  const { options, posts } = fixture();
  await verifySignals(options);
  const trace = posts['/v1/traces'].resourceSpans[0];
  for (const key of ['service.name', 'service.instance.id', 'deployment.environment.name']) {
    assert.match(trace.resource.attributes.find(a => a.key === key).value.stringValue, /obs-forbidden-marker/);
  }
  assert.match(trace.scopeSpans[0].spans[0].name, /obs-forbidden-marker/);
});

test('the smoke requires three live queries from the provisioned database dashboard', async () => {
  const { options } = fixture();
  const original = options.request;
  const observed = [];
  options.request = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/api/dashboards/uid/braintab-postgres') {
      return Response.json({ dashboard: { panels: ['usage', 'seconds', 'locks'].map(expr => ({ targets: [{ expr }] })) } });
    }
    const key = searchParams.get('query');
    const values = { usage: 75, seconds: 0.25, locks: 0 };
    if (Object.hasOwn(values, key)) {
      observed.push(key);
      return Response.json({ data: { result: [{ metric: { instance: 'smoke-instance' }, value: [1, String(values[key])] }] } });
    }
    return original(url, init);
  };
  await verifySignals({ ...options, postgres: true });
  assert.deepEqual(observed, ['usage', 'seconds', 'locks']);
  const query = options.request;
  await assert.rejects(verifySignals({ ...options, postgres: true, request: async (url, init) =>
    new URL(url).searchParams.get('query') === 'locks' ? Response.json({ data: { result: [] } }) : query(url, init)
  }), /Prometheus metric locks/);
});

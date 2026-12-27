import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('optional alerting stack provisions incident rules, existing worker rules and a strictly local receiver', () => {
  const rules = read('observability/prometheus/pilot-alerts.yaml');
  for (const alert of ['ApiUnavailable','DatabaseUnavailable','HighServerErrorRate','PoolSaturation','ReconnectFailures','TelemetryMissing','WorkerStalled']) {
    assert.match(rules, new RegExp('alert: BrainTab' + alert));
  }
  const config = read('observability/prometheus/pilot-prometheus.yaml');
  assert.equal((config.match(/worker-alerts\.yaml/g) ?? []).length, 1);
  assert.match(config, /pilot-alerts\.yaml/);
  const routes = read('observability/alertmanager/alertmanager.yaml');
  assert.match(routes, /group_by: \[environment, service, incident\]/);
  assert.match(routes, /equal: \[environment, service, incident\]/);
  assert.match(routes, /send_resolved: true/);
  assert.deepEqual([...routes.matchAll(/url: ([^\n]+)\n/g)].map(x=>x[1]), ['http://alert-receiver:8080/alerts']);
  const compose = read('docker/compose.alerting.yaml');
  assert.match(compose, /prometheus:/);
  assert.match(compose, /alertmanager:/);
  assert.match(compose, /alert-receiver:/);
  assert.doesNotMatch(compose, /\bports:/);
});

test('Prometheus evaluates pilot and existing worker conditions and Alertmanager validates configuration', { timeout: 120000 }, () => {
  const docker = (...args) => execFileSync('docker', args, { encoding:'utf8', timeout:100000, stdio:'pipe' });
  const output = docker('run','--rm','--volume',root+'observability/prometheus:/rules:ro','--workdir','/rules',
    '--entrypoint','promtool','prom/prometheus:v3.8.0','test','rules','pilot-alerts.test.yaml','worker-alerts.test.yaml');
  assert.match(output,/SUCCESS/);
  console.log(output.trim());
  const config = docker('run','--rm','--volume',root+'observability/alertmanager:/config:ro',
    '--entrypoint','amtool','prom/alertmanager:v0.30.1','check-config','/config/alertmanager.yaml');
  assert.match(config,/SUCCESS/);
});

test('Alertmanager emits two firing and two resolved notifications while suppressing the dependent symptom only in its incident', { timeout: 180000 }, () => {
  const project = 'pilot-alert-' + randomBytes(6).toString('hex');
  const env = {...process.env, COMPOSE_DISABLE_ENV_FILE:'1', GRAFANA_ADMIN_PASSWORD:randomBytes(24).toString('hex')};
  delete env.COMPOSE_ENV_FILES;
  const compose = (...args) => execFileSync('docker',['compose','-p',project,'-f','compose.observability.yaml','-f','compose.alerting.yaml',...args],
    {cwd:root+'docker',env,encoding:'utf8',timeout:120000,stdio:'pipe'}).trim();
  const fixture = `
const assert = require('node:assert/strict');
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
const am = 'http://alertmanager:9093';
const receiver = 'http://alert-receiver:8080';
const poll = async (fn, description) => {
  for(let i=0;i<40;i++) { try { const result=await fn(); if(result) return result; } catch(e) { if(e.name==='AssertionError') throw e; } await sleep(500); }
  throw new Error(description);
};
(async()=>{
  await poll(async()=> (await fetch(am+'/-/ready')).ok,'Alertmanager not ready');
  await poll(async()=> (await fetch(receiver+'/received')).ok,'Receiver not ready');
  const now=Date.now();
  const base={service:'categories',incident:'availability'};
  const alert=(alertname,environment,severity)=>({labels:{...base,alertname,environment,severity},
    annotations:{runbook:'/docs/observability/runbooks/README.md#availability'},
    startsAt:new Date(now-1000).toISOString(),endsAt:new Date(now+120000).toISOString()});
  const alerts=[alert('BrainTabDatabaseUnavailable','local-a','critical'),
    alert('BrainTabHighServerErrorRate','local-a','high'),alert('BrainTabHighServerErrorRate','local-b','high')];
  const send=async items=>{const response=await fetch(am+'/api/v2/alerts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(items)});assert.equal(response.status,200)};
  const rows=async()=> (await fetch(receiver+'/received')).json();
  await send(alerts);
  await poll(async()=>{const r=await rows();return r.filter(x=>x.status==='firing').length>=2},'Two distinct firing notifications missing');
  let r=await rows();
  assert.equal(r.length,2);
  assert.ok(r.some(x=>x.alerts.some(a=>a.name==='BrainTabDatabaseUnavailable'&&a.environment==='local-a')));
  assert.ok(r.some(x=>x.alerts.some(a=>a.name==='BrainTabHighServerErrorRate'&&a.environment==='local-b')));
  assert.ok(!r.some(x=>x.alerts.some(a=>a.name==='BrainTabHighServerErrorRate'&&a.environment==='local-a')));
  // Resolve cause and dependent symptom together; no transient re-alert should be delivered.
  await send(alerts.map(a=>({...a,endsAt:new Date(Date.now()-100).toISOString()})));
  await poll(async()=>{const r=await rows();return r.filter(x=>x.status==='resolved').length>=2},'Two resolved notifications missing');
  await sleep(3000);
  r=await rows();
  assert.equal(r.filter(x=>x.status==='firing').length,2);
  assert.equal(r.filter(x=>x.status==='resolved').length,2);
  assert.ok(!r.some(x=>x.alerts.some(a=>a.name==='BrainTabHighServerErrorRate'&&a.environment==='local-a'&&a.status==='firing')));
  console.log(JSON.stringify({expectedFiring:2,actualFiring:2,expectedResolved:2,actualResolved:2,inhibitedFiring:0,independentIncidentDelivered:true}));
})().catch(error=>{console.error(error);process.exitCode=1});
`;
  try {
    compose('config','--quiet');
    compose('up','-d','alertmanager','alert-receiver');
    const result=compose('exec','-T','alert-receiver','node','-e',fixture);
    assert.match(result,/"actualFiring":2/);
    assert.match(result,/"actualResolved":2/);
    console.log(result);
  } finally {
    compose('down','--volumes');
  }
});

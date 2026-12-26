import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {evaluateReport} from '../scripts/evaluate-pilot.mjs';

const fixture = name => JSON.parse(readFileSync(new URL('./fixtures/pilot-'+name+'.json',import.meta.url),'utf8'));
const metrics = result => result.scenarios[0].metrics;
test('passing fixture uses strict p95 and inclusive maximum thresholds',()=>{
  const result=evaluateReport(fixture('pass'));
  assert.equal(result.status,'pass');
  assert.equal(result.pilotAcceptable,false);
  assert.equal(metrics(result).commands.rate,1);
  assert.equal(metrics(result).commandLatency.p95,499);
  assert.equal(metrics(result).eventLatency.p95,1999);
  assert.equal(metrics(result).transitionLatency.max,5000);
  assert.equal(metrics(result).lobbyLatency.max,3000);
});
test('known violations fail even with missing samples',()=>{
  const result=evaluateReport(fixture('fail'));
  assert.equal(result.status,'fail');
  for(const field of ['commands','commandLatency','eventLatency','transitionLatency','lobbyLatency','integrity']) assert.equal(metrics(result)[field].status,'fail');
});
test('incomplete fixture and zero samples are insufficient, not zero latency',()=>{
  const result=evaluateReport(fixture('insufficient'));
  assert.equal(result.status,'insufficient');
  assert.equal(metrics(result).eventLatency.p95,null);
  assert.equal(metrics(result).lobbyLatency.count,0);
});
test('rate denominator includes timeout and missing and excludes deliberate rejection',()=>{
  const r=fixture('pass');r.scenarios[0].commands={expected:100,attempted:99,succeeded:98,timedOut:1,missing:1,intentionalRejected:1000};
  r.scenarios[0].commandLatencyMs=r.scenarios[0].commandLatencyMs.slice(0,98);
  r.scenarios[0].missingLatency.command=2;
  const m=metrics(evaluateReport(r)).commands;
  assert.equal(m.rate,.98);assert.equal(m.status,'fail');assert.equal(m.intentionalRejected,1000);
  r.scenarios[0].commands={expected:100,attempted:100,succeeded:99,timedOut:1,missing:0,intentionalRejected:50};
  r.scenarios[0].commandLatencyMs=Array(99).fill(499);r.scenarios[0].missingLatency.command=1;
  assert.equal(metrics(evaluateReport(r)).commands.status,'pass');
});
test('invalid schema or inconsistent counters are rejected',()=>{
  const r=fixture('pass');r.scenarios[0].commands.expected=101;
  assert.throws(()=>evaluateReport(r),/counter/);
  r.scenarios[0].commands.expected=100;r.scenarios[0].eventLatencyMs=[-1];assert.throws(()=>evaluateReport(r),/latency/);
  r.scenarios[0].eventLatencyMs=[];r.schemaVersion=2;assert.throws(()=>evaluateReport(r),/schema/);
});
test('Node proxy metrics and synthetic fixtures cannot certify a real pilot',()=>{
  const r=fixture('pass');r.configuration.scope='disposable-loopback-node-http-signalr';
  const result=evaluateReport(r);
  assert.equal(result.status,'insufficient');assert.equal(result.pilotAcceptable,false);
  assert.equal(metrics(result).lobbyLatency.status,'insufficient');
});

test('otherwise passing samples do not erase incomplete scope or scenario',()=>{
  const r=fixture('pass');r.complete=false;
  assert.equal(evaluateReport(r).status,'insufficient');
  r.complete=true;r.scenarios[0].complete=false;
  assert.equal(evaluateReport(r).status,'insufficient');
});
test('empty denominators and scenario set are insufficient',()=>{
  const r=fixture('pass');
  r.scenarios[0].commands={expected:0,attempted:0,succeeded:0,timedOut:0,missing:0,intentionalRejected:10};
  r.scenarios[0].commandLatencyMs=[];
  assert.equal(metrics(evaluateReport(r)).commands.status,'insufficient');
  r.scenarios=[];
  assert.equal(evaluateReport(r).status,'insufficient');
});
test('nearest-rank percentile with nonconstant unsorted samples and no source mutation',()=>{
  const r=fixture('pass');
  r.scenarios[0].eventLatencyMs=[10000,...Array.from({length:19},(_,i)=>1900-i*100)];
  const samples=[...r.scenarios[0].eventLatencyMs];
  const m=metrics(evaluateReport(r)).eventLatency;
  assert.equal(m.p95,1900);assert.equal(m.p99,10000);assert.equal(m.status,'pass');
  assert.deepEqual(r.scenarios[0].eventLatencyMs,samples);
});
test('malformed invocation returns exit 1 without echoing input path',()=>{
  const cli=fileURLToPath(new URL('../scripts/evaluate-pilot.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[cli,'/synthetic-path-does-not-exist/private-report.json'],{encoding:'utf8'});
  assert.equal(result.status,1);assert.doesNotMatch(result.stderr,/private-report/);
});

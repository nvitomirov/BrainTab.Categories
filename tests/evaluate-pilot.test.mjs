import test from 'node:test';
import assert from 'node:assert/strict';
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

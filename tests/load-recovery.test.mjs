import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfiguration, createScenario, recordAttempt, summarizeLatency, chooseReconnects, hasExpectedMembership, pendingGateSql, commandFailure, roundPacingDelay, scenarioFailure, pendingGateEnableSql, pendingGateReleaseSql, loopbackBinding, parseDockerSample, parseDatabaseSample } from '../scripts/load-recovery.mjs';

test('only an explicitly acknowledged loopback origin is accepted', () => {
  assert.throws(() => parseConfiguration({ LOAD_ORIGIN: 'https://categories-test.onrender.com', LOAD_DISPOSABLE: 'yes' }), /loopback/);
  assert.throws(() => parseConfiguration({ LOAD_ORIGIN: 'http://localhost:8080' }), /disposable/);
  assert.throws(() => parseConfiguration({ LOAD_ORIGIN: 'http://127.0.0.1:8080/path', LOAD_DISPOSABLE: 'yes' }), /origin/);
  const c = parseConfiguration({ LOAD_ORIGIN: 'http://127.0.0.1:8080', LOAD_DISPOSABLE: 'yes' });
  assert.equal(c.rooms, 2);
  assert.equal(c.playersPerRoom, 4);
});

test('attempt denominator includes timeouts and failures but not intentional rejections', async () => {
  const s = createScenario('baseline');
  await recordAttempt(s, 'commands', async () => 'ok');
  await assert.rejects(recordAttempt(s, 'commands', async () => { throw new DOMException('timed out', 'TimeoutError'); }));
  await assert.rejects(recordAttempt(s, 'commands', async () => { throw new Error('failed'); }));
  await recordAttempt(s, 'commands', async () => 'rejected', true);
  assert.deepEqual(s.commands, { expected: 3, attempted: 3, succeeded: 1, timedOut: 1, missing: 0, intentionalRejected: 1 });
  assert.equal(s.commandLatencyMs.length, 1);
  assert.equal(s.missingLatency.command, 2);
});

test('percentiles are nearest rank on immutable samples and empty data is not zero', () => {
  const samples = [100, 5, 30, 7];
  assert.deepEqual(summarizeLatency(samples), { count: 4, p50: 7, p95: 100, p99: 100 });
  assert.deepEqual(samples, [100,5,30,7]);
  assert.deepEqual(summarizeLatency([]), { count: 0, p50: null, p95: null, p99: null });
});

test('selects a bounded reproducible reconnect cohort from unique players', () => {
  assert.equal(chooseReconnects(400, 0.075).size, 30);
  assert.equal(chooseReconnects(8, 0.075).size, 1);
  assert.deepEqual([...chooseReconnects(400, .075)], [...chooseReconnects(400, .075)]);
  assert.throws(() => chooseReconnects(8, .5));
});

 test('spike is opt-in and bounded to total disposable capacity', () => {
  const base={LOAD_ORIGIN:'http://127.0.0.1:8080',LOAD_DISPOSABLE:'yes',LOAD_ROOMS:'2'};
  assert.equal(parseConfiguration(base).spikeRooms,0);
  assert.equal(parseConfiguration({...base,LOAD_SPIKE_ROOMS:'4',LOAD_DURATION_MS:'120000',LOAD_SPIKE_DURATION_MS:'30000'}).spikeRooms,4);
  assert.throws(()=>parseConfiguration({...base,LOAD_ROOMS:'60',LOAD_SPIKE_ROOMS:'120'}));
  assert.throws(()=>parseConfiguration({...base,LOAD_SPIKE_ROOMS:'3'}));
});

test('recovery observations retain latency and count missing observations on failed attempts', async () => {
  const s=createScenario('recovery');
  await recordAttempt(s,'recoveries',async()=>true);
  await assert.rejects(recordAttempt(s,'recoveries',async()=>{throw new Error('offline');}));
  assert.equal(s.recoveryLatencyMs.length,1);
  assert.equal(s.missingLatency.recovery,1);
});

test('room members use room-specific IDs rather than anonymous profile IDs', () => {
  const actors=[{id:'profile-1',memberId:'room-member-1'},{id:'profile-2',memberId:'room-member-2'}];
  assert.equal(hasExpectedMembership({members:[{playerId:'room-member-1'},{playerId:'room-member-2'}]},actors),true);
  assert.equal(hasExpectedMembership({members:[{playerId:'profile-1'},{playerId:'profile-2'}]},actors),false);
  assert.equal(hasExpectedMembership({members:[{playerId:'room-member-1'},{playerId:'room-member-1'}]},actors),false);
});

test('pending gate is valid tagged PostgreSQL function text and scoped to submit',()=>{
  assert.match(pendingGateSql,/AS \$hold\$ BEGIN IF NEW\.event_type = 'AnswersSubmitted'/);
  assert.match(pendingGateSql,/END; \$hold\$ LANGUAGE plpgsql/);
  assert.match(pendingGateSql,/BEFORE INSERT ON outbox_messages/);
});

test('HTTP failure classification records status and operation without room or answer identifiers',()=>{
  const error=commandFailure('POST','/api/rooms/AB12CD/rounds/123/reviews/456/votes',429);
  assert.equal(error.status,429);assert.equal(error.operation,'vote');
  assert.doesNotMatch(error.message,/AB12CD|123|456/);
  assert.equal(commandFailure('PUT','/api/rooms/AB12CD/rounds/123/answers/city',409).operation,'save');
});
test('round pacing leaves at least 15 seconds between successive play cycles',()=>{
  assert.equal(roundPacingDelay(1000,4000),12000);
  assert.equal(roundPacingDelay(1000,16000),0);
});

test('pending gate starts disabled and can be activated without live trigger DDL',()=>{
  assert.match(pendingGateSql,/CREATE TABLE isolated_submit_gate/);
  assert.match(pendingGateSql,/INSERT INTO isolated_submit_gate VALUES \(false\)/);
  assert.match(pendingGateSql,/AND EXISTS \(SELECT 1 FROM isolated_submit_gate WHERE enabled\)/);
  assert.match(pendingGateEnableSql,/UPDATE isolated_submit_gate SET enabled=true/);
  assert.doesNotMatch(pendingGateEnableSql,/CREATE|DROP|ALTER/i);
  assert.match(pendingGateReleaseSql,/UPDATE isolated_submit_gate SET enabled=false/);
});
test('scenario failure reports a bounded stage and SQLSTATE without stderr or IDs',()=>{
  const error=Object.assign(new Error('password=do-not-copy'),{sqlState:'55P03',stage:'pending-gate-enable'});
  assert.deepEqual(scenarioFailure('pending-gate-enable',error),{kind:'scenario',reason:'recovery-or-load-failed',stage:'pending-gate-enable',sqlState:'55P03'});
  assert.deepEqual(scenarioFailure('secret-code',new Error('private')), {kind:'scenario',reason:'recovery-or-load-failed',stage:'unknown'});
});

test('restart binding requires a concrete valid loopback port',()=>{
  assert.equal(loopbackBinding(32789),'127.0.0.1:32789:8080');
  assert.throws(()=>loopbackBinding(0));
  assert.throws(()=>loopbackBinding(65536));
});

test('Docker and database samples expose only bounded numeric telemetry',()=>{
  assert.deepEqual(parseDockerSample({CPUPerc:'15.42%',MemUsage:'42MiB / 512MiB',Name:'synthetic'}),{cpuPercent:15.42,memoryBytes:44040192,memoryLimitBytes:536870912});
  assert.throws(()=>parseDockerSample({CPUPerc:'--',MemUsage:'--'}));
  assert.deepEqual(parseDatabaseSample('12|2'),{connections:12,lockWaiters:2});
  assert.throws(()=>parseDatabaseSample('1|2|private'));
});


import { createResourceGuard, stagedTrialPlan, assessStage, runStagedTrial } from '../scripts/staged-load.mjs';
const normalSample=(elapsedMs=0)=>({elapsedMs,api:{cpuPercent:20,memoryBytes:100,memoryLimitBytes:512},database:{cpuPercent:20,memoryBytes:10,memoryLimitBytes:512},databaseActivity:{connections:30,lockWaiters:0}});
test('staged trial preserves explicit 80/160/240 plateaus and a 30 minute 400-player run',()=>{
  assert.deepEqual(stagedTrialPlan().map(s=>[s.rooms,s.durationMs]),[[20,120000],[40,120000],[60,120000],[100,1800000]]);
  assert.ok(stagedTrialPlan().every(s=>s.rampMs<=600000));
});
test('guard tolerates one CPU peak and idle pooled clients but aborts sustained saturation',()=>{
  const guard=createResourceGuard();
  guard.observe({...normalSample(),api:{...normalSample().api,cpuPercent:99}});
  guard.observe(normalSample());
  assert.equal(guard.reason(),null);
  for(let i=0;i<3;i++) guard.observe({...normalSample(),api:{...normalSample().api,cpuPercent:95}});
  assert.equal(guard.reason(),'sustained-api-cpu');
});
test('guard trips sustained memory and lock waits, and missing measurements',()=>{
  for (const [patch,reason] of [[{api:{...normalSample().api,memoryBytes:470}},'sustained-api-memory'],[{databaseActivity:{connections:30,lockWaiters:3}},'sustained-database-locks'],[{database:null},'missing-resource-telemetry']]) {
    const guard=createResourceGuard();
    for(let i=0;i<3;i++) guard.observe({...normalSample(),...patch});
    assert.equal(guard.reason(),reason);
  }
});
const stageReport=(stage)=>({complete:true,revision:'a'.repeat(40), configuration:{rooms:stage.rooms,apiCpuLimit:1,apiMemoryLimitBytes:536870912,durationMs:stage.durationMs},
  observed:{maxConcurrentRooms:stage.rooms,steadyDurationMs:stage.durationMs,completedRounds:stage.rooms},scenarios:[{complete:true,errors:[],integrityViolations:[],commands:{expected:100,attempted:100,succeeded:100},recoveries:{expected:10,attempted:10,succeeded:10},transitionLatencyMs:[500],latencySummary:{command:{count:100,p95:100},event:{count:100,p95:500},transition:{count:1,p95:500}}}],
  resources:{samples:Array.from({length:Math.floor(stage.durationMs/10000)},(_,i)=>normalSample(i*10000)),missing:{api:0,database:0,databaseActivity:0}}});
test('stage evidence never treats absent, incomplete, wrong identity, counts or latency as passing',()=>{
  const stage=stagedTrialPlan()[0];const good=stageReport(stage);
  assert.equal(assessStage(stage,good,'a'.repeat(40)),null);
  assert.ok(assessStage(stage,null,'a'.repeat(40)));
  assert.ok(assessStage(stage,{...good,complete:false},'a'.repeat(40)));
  assert.ok(assessStage(stage,good,'b'.repeat(40)));
  assert.ok(assessStage(stage,{...good,resources:null},'a'.repeat(40)));
  assert.ok(assessStage(stage,{...good,observed:{...good.observed,maxConcurrentRooms:19}},'a'.repeat(40)));
  const slow=structuredClone(good);slow.scenarios[0].latencySummary.command.p95=501;
  assert.ok(assessStage(stage,slow,'a'.repeat(40)));
});
test('runner stops at earliest failed stage and checkpoints incomplete status before launch',async()=>{
  const calls=[],snapshots=[];
  const result=await runStagedTrial({revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,
    execute:async(stage)=>{calls.push(stage.rooms); return {exitCode:stage.rooms===40?1:0,report:stageReport(stage)};},
    checkpoint:r=>snapshots.push(structuredClone(r))});
  assert.deepEqual(calls,[20,40]);assert.equal(result.complete,false);
  assert.equal(result.stages[0].status,'passed');assert.equal(result.stages[1].status,'failed');
  assert.equal(snapshots[0].complete,false);assert.equal(snapshots[1].activeStage,20);
  assert.equal(result.activeStage,null);
});
test('runner reserves cleanup time and refuses a stage that cannot finish within budget',async()=>{
  let calls=0;const times=[0,60*60*1000];
  const result=await runStagedTrial({revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>times.shift()??60*60*1000,
    execute:async()=>{calls++;},checkpoint:()=>{}});
  assert.equal(calls,0);assert.equal(result.complete,false);assert.equal(result.abortReason,'insufficient-time-budget');
});

import {readFileSync} from 'node:fs';

test('stage rejects missing or non-finite duration rather than passing undefined evidence',()=>{
  const stage=stagedTrialPlan()[0], good=stageReport(stage);
  delete good.observed.steadyDurationMs;
  assert.equal(assessStage(stage,good,'a'.repeat(40)),'missing-steady-plateau');
});
test('staged job requires a fresh exact-head opt-in on same-repo PR 118 and normal smoke skips edits',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/load-smoke.yml',import.meta.url),'utf8');
  assert.match(workflow,/types: \[opened, synchronize, reopened, edited\]/);
  assert.match(workflow,/github\.event\.action != 'edited'/);
  assert.match(workflow,/github\.event\.pull_request\.number == 118/);
  assert.match(workflow,/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(workflow,/github\.event\.pull_request\.head\.ref == 'chore\/isolated-load-recovery'/);
  assert.match(workflow,/!contains\(github\.event\.changes\.body\.from, format\('<!-- isolated-load-staged:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(workflow,/contains\(github\.event\.pull_request\.body, format\('<!-- isolated-load-staged:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(workflow,/timeout-minutes: 60/);
});


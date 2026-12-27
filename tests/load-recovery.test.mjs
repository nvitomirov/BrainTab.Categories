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



import { parseCpuStat, cpuStatDelta, summarizeRuntimeCounters, parseTraceTopN, profilerPlan, validateProfileEvidence } from '../scripts/profile-load.mjs';
test('profile plan remains bounded at 80 and 160 players',()=>{
  assert.deepEqual(profilerPlan(),[{rooms:20,rampMs:20000,durationMs:120000},{rooms:40,rampMs:40000,durationMs:120000}]);
});
test('cgroup counters verify 1 CPU and preserve monotonic deltas, not percentages guessed from quota',()=>{
  const a=parseCpuStat('usage_usec 1000\nnr_periods 10\nnr_throttled 2\nthrottled_usec 100\n','100000 100000');
  const b=parseCpuStat('usage_usec 3000\nnr_periods 20\nnr_throttled 6\nthrottled_usec 900\n','100000 100000');
  assert.deepEqual(cpuStatDelta(a,b),{usageUsec:2000,periods:10,throttledPeriods:4,throttledUsec:800});
  assert.equal(cpuStatDelta(b,a),null);
  assert.throws(()=>parseCpuStat('usage_usec 1000','50000 100000'));
});
test('counter summary filters known runtime series and separates counter-only from trace window',()=>{
  const event=(time,name,value,provider='System.Runtime')=>({timestamp:new Date(time).toISOString(),provider,name,value,tags:'private'});
  const doc={Events:[event(1000,'CPU Usage (%)',12),event(2500,'CPU Usage (%)',82),event(2600,'GC Heap Size (MB)',10),event(2700,'ThreadPool Queue Length',4),event(2500,'secret-counter',100),event(2500,'CPU Usage (%)',999,'other')]};
  const s=summarizeRuntimeCounters(doc,{counterStart:0,loadStart:500,steadyStart:500,traceStart:2000,traceEnd:4000,loadEnd:5000});
  assert.equal(s.counterOnlySteady.cpu.count,1);assert.equal(s.trace.cpu.max,82);assert.equal(s.trace.gcHeap.max,10);assert.equal(s.trace.threadPoolQueue.max,4);
  assert.ok(!JSON.stringify(s).includes('private'));assert.ok(!JSON.stringify(s).includes('secret-counter'));
});
test('trace parser emits bounded method names and explicit thread-time percentages, not arguments',()=>{
  const rows=parseTraceTopN('Top 10 Functions (Exclusive) Inclusive Exclusive\nSystem.Threading.Monitor.Wait(secret parameters)   20.2%   15.1%\nBrainTab.Worker.Run() 7% 3%\n/private/path() 99% 99%');
  assert.deepEqual(rows,[{method:'System.Threading.Monitor.Wait',inclusiveThreadTimePercent:20.2,exclusiveThreadTimePercent:15.1,possiblyWaiting:true},{method:'BrainTab.Worker.Run',inclusiveThreadTimePercent:7,exclusiveThreadTimePercent:3,possiblyWaiting:false}]);
});
test('profiling evidence requires attach, both counter and trace samples with actual workload and verified quota',()=>{
  const good={attached:true,quotaVerified:true,preflightCheck:{status:'passed'},counterStatus:'collected',counterExitCode:0,trace:{status:'collected',methods:[{method:'X'}],start:{phase:'steady',activeRooms:20},end:{phase:'steady',activeRooms:20},durationMs:25000},counters:{trace:{cpu:{count:2},gcHeap:{count:2},threadPoolQueue:{count:2}}}};
  assert.equal(validateProfileEvidence(good,20),true);
  assert.equal(validateProfileEvidence({...good,attached:false},20),false);
  assert.equal(validateProfileEvidence({...good,trace:{...good.trace,start:{phase:'ramp',activeRooms:10}}},20),false);
  assert.equal(validateProfileEvidence({...good,quotaVerified:false},20),false);
  assert.equal(validateProfileEvidence({...good,counterExitCode:124},20),false);
  assert.equal(validateProfileEvidence({...good,preflightCheck:{status:'failed'}},20),false);
});
test('profile CI opt-in cannot run on ordinary commits, forks or other PRs and preserves staged guard',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/load-smoke.yml',import.meta.url),'utf8');
  const section=workflow.slice(workflow.indexOf('  profile-load:'));
  assert.match(section,/github\.event\.action == 'edited'/);
  assert.match(section,/github\.event\.pull_request\.number == 118/);
  assert.match(section,/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(section,/!contains\(github\.event\.changes\.body\.from, format\('<!-- isolated-load-profile:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(section,/contains\(github\.event\.pull_request\.body, format\('<!-- isolated-load-profile:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(section,/10\.0\.745401/);
  assert.doesNotMatch(section,/upload-artifact|docker\.sock|--privileged/);
});


test('numbered and truncated topN output is summarized without parameter text',()=>{
  const rows=parseTraceTopN('1. Worker.Process(secret value...          16.2%     6.7%\n2. Monitor.Wait()       13%       10%');
  assert.equal(rows.length,2);assert.equal(rows[0].method,'Worker.Process');assert.equal(rows[0].exclusiveThreadTimePercent,6.7);
  assert.ok(!JSON.stringify(rows).includes('secret'));
});



import { counterCollectArgs, counterFailureReason, validateCounterDocument, counterHelpSupported } from '../scripts/profile-load.mjs';
test('counter invocation uses native finite duration and a strictly longer emergency timeout',()=>{
  const args=counterCollectArgs('/diag/dotnet-diagnostic-1-123-socket','/out/probe.json',12);
  assert.ok(args[2].includes('--duration "$2"'));
  assert.ok(!args[2].includes('counter.pid'));
  assert.equal(args[4],'42');
  assert.equal(args[5],'00:00:00:12');
  assert.throws(()=>counterCollectArgs('/tmp/other.sock','/out/probe.json',12));
  assert.throws(()=>counterCollectArgs('/diag/dotnet-diagnostic-1-123-socket','/tmp/probe.json',12));
  assert.throws(()=>counterCollectArgs('/diag/dotnet-diagnostic-1-123-socket','/out/probe.json',0));
});
test('preflight classification never serializes collector arguments, paths or raw errors',()=>{
  const cases=[
    [{code:3,stderr:'Unrecognized command or argument /secret'},'collector-arguments'],
    [{code:1,stderr:'Failed to connect to diagnostic port /secret'},'collector-attach'],
    [{code:1,stderr:'UnauthorizedAccessException: Access to the path /out/probe.json denied secret'},'collector-write'],
    [{code:124,stderr:'secret'},'collector-timeout'],
    [{code:null,killed:true,stderr:'secret'},'collector-timeout'],
    [{code:2,stdout:'secret'},'collector-tracing'],
    [{code:5,stdout:'secret'},'collector-failed'],
    [{code:0,stdout:'secret'},null]
  ];
  for(const [result,reason] of cases)assert.equal(counterFailureReason(result),reason);
});
test('pinned tool help must expose all collector flags before attaching',()=>{
  assert.equal(counterHelpSupported({code:0,stdout:'--duration --diagnostic-port --format --output --refresh-interval --counters'}),true);
  assert.equal(counterHelpSupported({code:0,stdout:'--diagnostic-port --format --output'}),false);
  assert.equal(counterHelpSupported({code:1,stdout:'--duration --diagnostic-port --format --output --refresh-interval --counters'}),false);
});
test('preflight JSON requires multiple real numerical CPU, heap and queue samples in probe window',()=>{
  const event=(time,name,value,provider='System.Runtime')=>({timestamp:new Date(time).toISOString(),provider,name,value});
  const row=[event(2000,'CPU Usage (%)',0),event(2000,'GC Heap Size (MB)',1),event(2000,'ThreadPool Queue Length',0)];
  const actual={Events:[...row,...row.map(x=>({...x,timestamp:new Date(4000).toISOString()}))]};
  assert.equal(validateCounterDocument(actual,1000,5000).reason,null);
  assert.equal(validateCounterDocument({Events:row},1000,5000).reason,'collector-samples-insufficient');
  assert.equal(validateCounterDocument({Events:[...row,...row]},1000,5000).reason,'collector-samples-insufficient');
  assert.equal(validateCounterDocument({Events:[...row,...row]},3000,5000).reason,'collector-samples-insufficient');
  assert.equal(validateCounterDocument({Events:[]},1000,5000).reason,'collector-format');
  assert.equal(validateCounterDocument({Events:[...row,...row.map(x=>({...x,timestamp:new Date(4000).toISOString(),value:'1'}))]},1000,5000).reason,'collector-samples-insufficient');
});



import { parseFileLimit, fileLimitAllows, boundedOutputSize, classifyLimitComparison, traceCollectArgs } from '../scripts/profile-load.mjs';
test('effective file-size limits are parsed as bytes, not inferred from shell block units',()=>{
  assert.deepEqual(parseFileLimit('Max file size             4194304              4194304              bytes\n'),{softBytes:4194304,hardBytes:4194304});
  assert.deepEqual(parseFileLimit('Max file size             unlimited            unlimited            bytes\n'),{softBytes:'unlimited',hardBytes:'unlimited'});
  assert.equal(parseFileLimit('Max file size 8192 8192 blocks'),null);
  assert.equal(parseFileLimit('Max file size 9999 1 bytes'),null);
  assert.equal(fileLimitAllows({softBytes:'unlimited',hardBytes:'unlimited'},64*1024*1024),true);
  assert.equal(fileLimitAllows({softBytes:4194304,hardBytes:4194304},64*1024*1024),false);
  assert.equal(fileLimitAllows(null,64*1024*1024),false);
});
test('normal counter and trace commands do not impose the suspected low file-size limit',()=>{
  const socket='/diag/dotnet-diagnostic-1-123-socket';
  const normal=counterCollectArgs(socket,'/out/probe.json',12);
  const low=counterCollectArgs(socket,'/out/probe.json',12,{legacyLimit:true});
  assert.doesNotMatch(normal[2],/ulimit -f/);
  assert.match(low[2],/ulimit -f 8192/);
  assert.match(normal[2],/Max file size|\/proc\/self\/limits/);
  assert.deepEqual(normal.slice(3),low.slice(3));
  const trace=traceCollectArgs(socket);
  assert.doesNotMatch(trace[2],/ulimit -f/);
  assert.match(trace[2],/--duration 00:00:00:25/);
});
test('exit153 is a file-size-signal-compatible outcome, not proof of a signal from the collector',()=>{
  assert.equal(counterFailureReason({code:153,stderr:'private'}),'collector-file-limit-suspected');
  assert.equal(counterFailureReason({code:null,signal:'SIGXFSZ'}),'collector-file-limit-suspected');
  const low={exitCode:153,limit:{softBytes:4194304,hardBytes:4194304},samplesVerified:false};
  const normal={exitCode:0,limit:{softBytes:'unlimited',hardBytes:'unlimited'},samplesVerified:true};
  const control={exitCode:153,limit:{softBytes:4194304,hardBytes:4194304},bytes:4194304};
  assert.equal(classifyLimitComparison(low,normal,control),'low-limit-failure-normal-pass-with-control');
  assert.equal(classifyLimitComparison(low,{...normal,samplesVerified:false},control),'inconclusive');
  assert.equal(classifyLimitComparison({...low,exitCode:0,samplesVerified:true},normal,control),'legacy-limit-not-reproduced');
});
test('counter and trace file reads require explicit positive size within the bounded budget',()=>{
  assert.equal(boundedOutputSize('2500\n',1024*1024),2500);
  assert.throws(()=>boundedOutputSize('0',1024*1024));
  assert.throws(()=>boundedOutputSize('1048577',1024*1024));
  assert.throws(()=>boundedOutputSize('not bytes',1024*1024));
});


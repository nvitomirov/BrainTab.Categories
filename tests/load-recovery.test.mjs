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



import { cpuComparisonPlan, comparisonConfig, parseComparisonCgroup, normalizeCpuPercent, summarizeSteadyWindow, runCpuComparison } from '../scripts/cpu-comparison.mjs';
test('CPU comparison is fixed at two sequential 160-player lanes with identical time and memory',()=>{
  assert.deepEqual(cpuComparisonPlan(),[1,2].map(cpuQuota=>({cpuQuota,rooms:40,rampMs:40000,durationMs:120000,memoryBytes:536870912})));
  const env={LOAD_CPU_COMPARISON:'yes',LOAD_CPU_COMPARE_PR:'118',LOAD_DISPOSABLE:'yes',LOAD_GUARDED:'yes',LOAD_ROOMS:'40',LOAD_RAMP_MS:'40000',LOAD_DURATION_MS:'120000',LOAD_SPIKE_ROOMS:'0',LOAD_CPU_LIMIT:'2'};
  assert.equal(comparisonConfig(env).cpuQuota,2);
  assert.equal(comparisonConfig({}),null);
  assert.throws(()=>comparisonConfig({...env,LOAD_CPU_LIMIT:'3'}));
  assert.throws(()=>comparisonConfig({...env,LOAD_PROFILE:'yes'}));
  assert.throws(()=>comparisonConfig({...env,LOAD_ROOMS:'100'}));
});
test('actual two-core cgroup quota is verified separately from one-core default',()=>{
  const stats='usage_usec 1000\nnr_periods 10\nnr_throttled 2\nthrottled_usec 100\n';
  assert.equal(parseComparisonCgroup('200000 100000\n'+stats,2).cpuQuota,2);
  assert.throws(()=>parseComparisonCgroup('100000 100000\n'+stats,2));
  assert.throws(()=>parseCpuStat(stats,'200000 100000'));
  assert.equal(normalizeCpuPercent(190,2),95);
  assert.equal(normalizeCpuPercent(95,2),47.5);
  assert.equal(normalizeCpuPercent(null,2),null);
});
test('normalized CPU guard keeps the same quota-relative threshold independently of two-core raw value',()=>{
  const guard=createResourceGuard({apiCpuQuota:2,requireCgroup:true});
  const sample=raw=>({...normalSample(),api:{...normalSample().api,cpuPercent:raw},cgroup:parseComparisonCgroup('200000 100000\nusage_usec 1000\nnr_periods 10\nnr_throttled 2\nthrottled_usec 100',2)});
  for(let i=0;i<3;i++)guard.observe(sample(100));
  assert.equal(guard.reason(),null);
  for(let i=0;i<3;i++)guard.observe(sample(190));
  assert.equal(guard.reason(),'sustained-api-cpu');
  const missing=createResourceGuard({apiCpuQuota:2,requireCgroup:true});
  for(let i=0;i<3;i++)missing.observe(normalSample());
  assert.equal(missing.reason(),'missing-resource-telemetry');
});
const comparedSample=(cpu,n,phase='steady')=>{
  const progress={phase,activeRooms:phase==='steady'?40:0,commandsAttempted:n*100,completedRounds:n};
  return {...normalSample(n*5000),api:{...normalSample().api,cpuPercent:cpu*80,memoryBytes:100,memoryLimitBytes:536870912},
    cgroup:parseComparisonCgroup((cpu*100000)+' 100000\nusage_usec '+(n*5000000)+'\nnr_periods '+(n*50)+'\nnr_throttled '+(n*10)+'\nthrottled_usec '+(n*1000000),cpu),
    progressBefore:progress,progressAfter:progress};
};
test('matched steady sample windows preserve cgroup deltas, normalized CPU and attempted throughput',()=>{
  const samples=[comparedSample(2,1,'ramp'),comparedSample(2,2),comparedSample(2,3),comparedSample(2,4,'recovery')];
  const result=summarizeSteadyWindow(samples,2,40);
  assert.equal(result.windowMs,5000);assert.equal(result.attemptedCommands,100);assert.equal(result.attemptedCommandsPerSecond,20);
  assert.equal(result.cgroupDelta.throttledPeriods,10);assert.equal(result.throttledPeriodPercent,20);
  assert.equal(result.cgroupQuotaUtilizationPercent,50);assert.equal(result.dockerQuotaPercent.p95,80);
  assert.equal(summarizeSteadyWindow([comparedSample(2,1,'ramp')],2,40),null);
});
const comparisonFixture=(lane,abort=false)=>{
  const r=stageReport(lane);
  r.configuration={...r.configuration,apiCpuLimit:lane.cpuQuota,rampMs:lane.rampMs,playersPerRoom:4,spikeRooms:0,logicalCpus:4,totalMemoryBytes:16000000000,database:'postgres:17-alpine; disposable'};
  r.comparison={requestedCpu:lane.cpuQuota,dockerNanoCpus:lane.cpuQuota*1000000000,dockerMemoryBytes:536870912,
    apiImageId:'sha256:'+'a'.repeat(64),databaseImageId:'sha256:'+'b'.repeat(64),connectionPoolMax:30,profilerEnabled:false,
    initialCgroup:comparedSample(lane.cpuQuota,1).cgroup,cleanup:{verified:true}};
  r.resources={samples:Array.from({length:10},(_,i)=>comparedSample(lane.cpuQuota,i+1)),missing:{api:0,database:0,databaseActivity:0,cgroup:0}};
  if(abort){
    r.complete=false;r.guardReason='sustained-api-cpu';r.observed.steadyDurationMs=18000;
    r.scenarios[0].complete=false;r.scenarios[0].commands={expected:110,attempted:100,succeeded:100};
    r.scenarios[0].errors=[{kind:'scenario',reason:'one-or-more-rooms-failed'},{kind:'scenario',reason:'recovery-or-load-failed',stage:'baseline'}];
  }
  return r;
};
test('capacity-aborted control still permits a fresh second lane, without claiming both completed',async()=>{
  const calls=[];
  const result=await runCpuComparison({revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
    execute:async lane=>{calls.push(lane.cpuQuota);return {exitCode:lane.cpuQuota===1?1:0,report:comparisonFixture(lane,lane.cpuQuota===1)};}});
  assert.deepEqual(calls,[1,2]);assert.equal(result.lanes[0].status,'capacity-aborted');assert.equal(result.lanes[0].workloadComplete,false);
  assert.equal(result.lanes[1].status,'passed');assert.equal(result.bothWorkloadsComplete,false);assert.equal(result.bothTargetsPassed,false);
});
test('integrity or cleanup failure prevents the second lane',async()=>{
  for(const fail of ['integrity','cleanup']){
    const calls=[];
    const result=await runCpuComparison({revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
      execute:async lane=>{calls.push(lane.cpuQuota);const report=comparisonFixture(lane,true);if(fail==='integrity')report.scenarios[0].integrityViolations=['cross-room-event'];else report.comparison.cleanup.verified=false;return {exitCode:1,report};}});
    assert.deepEqual(calls,[1]);assert.ok(result.stopReason);
  }
});
test('CPU comparison workflow requires fresh exact-head opt-in and no profiling or artifact upload',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/load-smoke.yml',import.meta.url),'utf8');
  const section=workflow.slice(workflow.indexOf('  cpu-comparison:'));
  assert.match(section,/github\.event\.action == 'edited'/);
  assert.match(section,/github\.event\.pull_request\.number == 118/);
  assert.match(section,/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(section,/!contains\(github\.event\.changes\.body\.from, format\('<!-- isolated-load-cpu-compare:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(section,/contains\(github\.event\.pull_request\.body, format\('<!-- isolated-load-cpu-compare:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.doesNotMatch(section,/dotnet-trace|dotnet-counters|upload-artifact/);
});


test('a capacity guard may leave failed attempted commands but still permits isolated second lane',async()=>{
  const calls=[];
  const result=await runCpuComparison({revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
    execute:async lane=>{calls.push(lane.cpuQuota);const report=comparisonFixture(lane,lane.cpuQuota===1);
      if(lane.cpuQuota===1){report.scenarios[0].commands.succeeded=99;report.scenarios[0].errors.push({kind:'commands',reason:'timeout'});}
      return {exitCode:lane.cpuQuota===1?1:0,report};}});
  assert.deepEqual(calls,[1,2]);assert.equal(result.lanes[0].status,'capacity-aborted');assert.equal(result.lanes[0].evidence.commands.succeeded,99);
});
test('actual source-image or runner mismatch invalidates pair comparison even if both ran',async()=>{
  const result=await runCpuComparison({revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
    execute:async lane=>{const report=comparisonFixture(lane);if(lane.cpuQuota===2)report.comparison.databaseImageId='sha256:'+'c'.repeat(64);return {exitCode:0,report};}});
  assert.equal(result.matchingControls,false);assert.equal(result.bothWorkloadsComplete,false);assert.equal(result.stopReason,'runner-or-image-controls-mismatch');
});


test('two-CPU progression only admits the fixed short 240 and 400 player plateaus',()=>{
  const env={LOAD_CPU_PROGRESSION:'yes',LOAD_CPU_PROGRESS_PR:'118',LOAD_DISPOSABLE:'yes',LOAD_GUARDED:'yes',LOAD_ROOMS:'60',LOAD_RAMP_MS:'60000',LOAD_DURATION_MS:'120000',LOAD_SPIKE_ROOMS:'0',LOAD_CPU_LIMIT:'2'};
  assert.deepEqual(comparisonConfig(env),{cpuQuota:2,rooms:60,rampMs:60000,durationMs:120000,memoryBytes:536870912});
  assert.equal(comparisonConfig({...env,LOAD_ROOMS:'100',LOAD_RAMP_MS:'100000'}).rooms,100);
  for(const bad of [{LOAD_ROOMS:'40'},{LOAD_DURATION_MS:'1800000'},{LOAD_RAMP_MS:'300000'},{LOAD_SPIKE_ROOMS:'100'},{LOAD_CPU_LIMIT:'1'},{LOAD_CPU_PROGRESS_PR:'119'},{LOAD_DISPOSABLE:'no'},{LOAD_GUARDED:'no'},{LOAD_PROFILE:'yes'},{LOAD_CPU_COMPARISON:'yes'}])
    assert.throws(()=>comparisonConfig({...env,...bad}));
});
const progressionFixture=lane=>{
  const r=comparisonFixture(lane);
  for(const sample of r.resources.samples){
    sample.progressBefore={...sample.progressBefore,activeRooms:lane.rooms};
    sample.progressAfter={...sample.progressAfter,activeRooms:lane.rooms};
  }
  return r;
};
test('short progression uses only verified two-core 240 then 400 player lanes',async()=>{
  const calls=[];
  const result=await runCpuComparison({mode:'progression',revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
    execute:async (lane,timeout)=>{calls.push([lane.rooms,lane.cpuQuota,lane.rampMs,lane.durationMs,timeout]);return {exitCode:0,report:progressionFixture(lane)};}});
  assert.deepEqual(calls,[[60,2,60000,120000,420000],[100,2,100000,120000,420000]]);
  assert.equal(result.mode,'progression');assert.equal(result.bothTargetsPassed,true);assert.equal(result.matchingControls,true);
});
test('progression never attempts 400 if the 240 lane fails any existing target or safety gate',async()=>{
  for(const fail of ['capacity','latency','cleanup','missing-steady','integrity']){
    const calls=[];
    const result=await runCpuComparison({mode:'progression',revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
      execute:async lane=>{calls.push(lane.rooms);const report=progressionFixture(lane);let exitCode=0;
        if(fail==='capacity'){report.complete=false;report.guardReason='sustained-api-cpu';exitCode=1;}
        if(fail==='latency')report.scenarios[0].latencySummary.command.p95=501;
        if(fail==='cleanup')report.comparison.cleanup.verified=false;
        if(fail==='missing-steady')report.resources.samples.forEach(x=>{x.progressBefore.phase='ramp';x.progressAfter.phase='ramp';});
        if(fail==='integrity')report.scenarios[0].integrityViolations=['cross-room-event'];
        return {exitCode,report};}});
    assert.deepEqual(calls,[60]);assert.equal(result.bothTargetsPassed,false);assert.ok(result.stopReason);
  }
});
test('progression respects remaining job budget before the larger lane',async()=>{
  const calls=[];let clock=0;
  const result=await runCpuComparison({mode:'progression',revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>clock,deadlineMs:700000,checkpoint:()=>{},
    execute:async lane=>{calls.push(lane.rooms);clock=360000;return {exitCode:0,report:progressionFixture(lane)};}});
  assert.deepEqual(calls,[60]);assert.equal(result.stopReason,'insufficient-time-budget');
});
test('progression rejects mismatched source-image or runner controls even if both load targets passed',async()=>{
  const result=await runCpuComparison({mode:'progression',revision:'a'.repeat(40),headSha:'b'.repeat(40),now:()=>0,checkpoint:()=>{},
    execute:async lane=>{const report=progressionFixture(lane);if(lane.rooms===100)report.comparison.databaseImageId='sha256:'+'c'.repeat(64);return {exitCode:0,report};}});
  assert.equal(result.matchingControls,false);assert.equal(result.bothTargetsPassed,false);assert.equal(result.stopReason,'runner-or-image-controls-mismatch');
});
test('two-CPU progression requires a fresh exact-head opt-in distinct from comparison and ordinary smoke',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/load-smoke.yml',import.meta.url),'utf8');
  const start=workflow.indexOf('  cpu-progression:');assert.ok(start>=0);
  const section=workflow.slice(start);
  assert.match(section,/github\.event\.action == 'edited'/);
  assert.match(section,/github\.event\.pull_request\.number == 118/);
  assert.match(section,/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(section,/github\.event\.pull_request\.head\.ref == 'chore\/isolated-load-recovery'/);
  assert.match(section,/!contains\(github\.event\.changes\.body\.from, format\('<!-- isolated-load-cpu-progress:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(section,/contains\(github\.event\.pull_request\.body, format\('<!-- isolated-load-cpu-progress:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(section,/timeout-minutes: 25/);assert.match(section,/LOAD_CPU_PROGRESSION: 'yes'/);
  assert.doesNotMatch(section,/dotnet-trace|dotnet-counters|upload-artifact/);
});

test('latency diagnostic receipts preserve aggregate counts and exclude deadline samples without exposing unknown labels',async()=>{
  const {createEventReceiptDiagnostics}=await import('../scripts/load-latency-diagnostics.mjs');
  const d=createEventReceiptDiagnostics(summarizeLatency);
  d.record('GameStarted','ramp',10,true);
  d.record('GameStarted','ramp',20,true);
  d.record('RoundReviewStarted','steady',15,false);
  d.record('RoundReviewStarted','steady',null,false);
  d.record('ResultsReady','steady',null,true);
  d.record('RoundStarted','steady',100,true);
  d.record('secret-room-uuid','steady',1,true);
  const r=d.summary(4,2);
  assert.equal(r.groups.GameStarted.ramp.latency.count,2);
  assert.equal(r.groups.GameStarted.ramp.latency.p95,20);
  assert.equal(r.groups.RoundReviewStarted.steady.excluded,1);
  assert.equal(r.groups.RoundReviewStarted.steady.missingUnmeasured,1);
  assert.equal(r.groups.ResultsReady.steady.missingMeasured,1);
  assert.equal(r.reconciled,false);assert.equal(r.unclassified,1);
  assert.doesNotMatch(JSON.stringify(r),/secret-room-uuid/);
  const clean=createEventReceiptDiagnostics(summarizeLatency);
  clean.record('GameStarted','ramp',10,true);clean.record('RoundStarted','steady',null,true);
  assert.equal(clean.summary(1,1).reconciled,true);
});
test('phase event-loop histogram is count-qualified and converted from ns to ms; no absent zero',async()=>{
  const {summarizeLoopHistogram}=await import('../scripts/load-latency-diagnostics.mjs');
  assert.deepEqual(summarizeLoopHistogram({count:0}),{count:0,p50Ms:null,p95Ms:null,p99Ms:null});
  assert.deepEqual(summarizeLoopHistogram({count:3,percentile:n=>n*1000000}),{count:3,p50Ms:50,p95Ms:95,p99Ms:99});
});
test('existing sanitized Outbox log aggregates only exact revision, known event and clock window',async()=>{
  const {createOutboxLogDiagnostics}=await import('../scripts/load-latency-diagnostics.mjs');
  const windows={ramp:{startEpochMs:1000,endEpochMs:2000},steady:{startEpochMs:2000,endEpochMs:3000},recovery:{startEpochMs:3000,endEpochMs:4000}};
  const revision='a'.repeat(40);
  const d=createOutboxLogDiagnostics(windows,revision,summarizeLatency);
  const entry={eventName:'OutboxMessageDispatched',SourceContext:'BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxDispatcher',processRole:'api',revision,
    '@t':new Date(2000).toISOString(),outboxEventType:'RoundStarted',ageMs:600,durationMs:10,roomId:'private-id',outboxMessageId:'private-outbox'};
  d.line(JSON.stringify(entry));d.line(JSON.stringify({...entry,'@t':new Date(3000).toISOString(),ageMs:1200}));
  d.line(JSON.stringify({...entry,outboxEventType:'private-type'}));
  d.line(JSON.stringify({...entry,durationMs:'invalid'}));
  d.line(JSON.stringify({...entry,revision:'b'.repeat(40)}));d.line(JSON.stringify({...entry,eventName:'HttpRequestCompleted'}));
  const r=d.summary(true,null);
  assert.equal(r.count,2);assert.equal(r.invalidCount,3);assert.equal(r.groups.RoundStarted.steady.ageMs.p95,600);
  assert.equal(r.groups.RoundStarted.recovery.durationMs.p95,10);
  assert.doesNotMatch(JSON.stringify(r),/private-id|private-outbox|private-type/);
  assert.equal(d.summary(false,'log-timeout').complete,false);
});
test('outbox and DB samples distinguish null/missing, zero pending, and peak sampled lock waiters by phase',async()=>{
  const {parseOutboxBacklogSample,summarizeDatabaseDiagnostics}=await import('../scripts/load-latency-diagnostics.mjs');
  assert.deepEqual(parseOutboxBacklogSample('0|0'),{pending:0,oldestAgeMs:0});
  assert.deepEqual(parseOutboxBacklogSample('15|100'),{pending:15,oldestAgeMs:100});
  assert.equal(parseOutboxBacklogSample('0|5'),null);assert.equal(parseOutboxBacklogSample('not data'),null);
  const r=summarizeDatabaseDiagnostics([
    {progressBefore:{phase:'steady'},progressAfter:{phase:'steady'},databaseActivity:{connections:30,lockWaiters:4},databaseOutbox:{pending:15,oldestAgeMs:100}},
    {progressBefore:{phase:'steady'},progressAfter:{phase:'steady'},databaseActivity:{connections:30,lockWaiters:10},databaseOutbox:null},
    {progressBefore:{phase:'ramp'},progressAfter:{phase:'steady'},databaseActivity:{connections:30,lockWaiters:99},databaseOutbox:{pending:0,oldestAgeMs:0}},
    {progressBefore:{phase:'ramp'},progressAfter:{phase:'ramp'},databaseActivity:null,databaseOutbox:{pending:0,oldestAgeMs:0}}
  ],summarizeLatency);
  assert.equal(r.phases.steady.lockWaiters.p99,10);assert.equal(r.phases.steady.lockSamplesNonzero,2);
  assert.equal(r.phases.steady.backlogMissing,1);assert.equal(r.phases.ramp.backlogPending.p95,0);
  assert.equal(r.crossPhaseSamples,1);assert.equal(r.connectionAcquisition.available,false);
});
test('diagnostics are isolated progression-only, preserve original aggregate timing and contain no raw docker log emission',()=>{
  const loader=readFileSync(new URL('../scripts/load-recovery.mjs',import.meta.url),'utf8');
  const wrapper=readFileSync(new URL('../scripts/test-load-recovery.mjs',import.meta.url),'utf8');
  const workflow=readFileSync(new URL('../.github/workflows/load-smoke.yml',import.meta.url),'utf8');
  assert.match(loader,/if \(measure\) s\.eventLatencyMs\.push\(receipt\.time - from\)/);
  assert.match(loader,/receiptDiagnostics\?\.record\(event, phase, receipt\.time - from, measure\)/);
  assert.match(wrapper,/Boolean\(comparisonLane\)&&process\.env\.LOAD_CPU_PROGRESSION==='yes'/);
  assert.match(workflow,/'scripts\/load-latency-diagnostics\.mjs'/);
  assert.doesNotMatch(wrapper,/console\.log\([^\n]*docker\(['"]logs/);
});

import * as trials from '../scripts/cpu-comparison.mjs';

const batchEnv = {
  LOAD_BATCH_PR:'118', LOAD_OUTBOX_BATCH:'5', LOAD_DISPOSABLE:'yes', LOAD_GUARDED:'yes',
  LOAD_ROOMS:'60', LOAD_CPU_LIMIT:'2', LOAD_RAMP_MS:'60000', LOAD_DURATION_MS:'120000', LOAD_SPIKE_ROOMS:'0'
};
test('Outbox trial admits only the four fixed sizes on the guarded 240-player workload', () => {
  for (const size of [1,5,10,20])
    assert.equal(comparisonConfig({...batchEnv, LOAD_OUTBOX_BATCH:String(size)}).batchSize, size);
  for (const change of [{LOAD_BATCH_PR:'2'}, {LOAD_DISPOSABLE:'no'}, {LOAD_GUARDED:'no'}, {LOAD_OUTBOX_BATCH:'2'},
    {LOAD_CPU_PROGRESS_PR:'118', LOAD_CPU_PROGRESSION:'yes'}, {LOAD_ROOMS:'100'}, {LOAD_PROFILE:'yes'},
    {LOAD_CPU_LIMIT:'1'}, {LOAD_RAMP_MS:'0'}, {LOAD_DURATION_MS:'1000'}, {LOAD_SPIKE_ROOMS:'100'}])
    assert.throws(()=>comparisonConfig({...batchEnv,...change}), /batch/i);
});

const compareBatches = change => trials.runOutboxComparison({
  revision:'a'.repeat(40), headSha:'b'.repeat(40), checkpoint:()=>{}, now:()=>0, deadlineMs:1800000,
  execute:async lane=>{
    const report=progressionFixture(lane);
    report.comparison.outbox={limit:lane.batchSize, largest:lane.batchSize, rows:200, transactions:200/lane.batchSize};
    report.observed.pendingOutbox='one-held-message-processed-after-abrupt-restart';
    change(report,lane);
    return {exitCode:0,report};
  }
});
test('Outbox comparison preserves the slow control and reports each latency verdict independently', async () => {
  const result=await compareBatches((r,l)=>{if(l.batchSize===1)r.scenarios[0].latencySummary.event.p95=2485;});
  assert.deepEqual(result.lanes.map(l=>[l.batchSize,l.rooms,l.rampMs,l.durationMs,l.cpuQuota]),
    [1,5,10,20].map(size=>[size,60,60000,120000,2]));
  assert.deepEqual(result.lanes.map(l=>l.targetsPassed),[false,true,true,true]);
  assert.ok(result.complete);
  assert.equal(result.allTargetsPassed,false);
});
test('Outbox trial requires a passing default limit of 20 while preserving the other verdicts', async () => {
  for (const slow of [10, 20]) {
    const result = await compareBatches((report, lane) => {
      if (lane.batchSize === slow) report.scenarios[0].latencySummary.command.p95 = 530;
    });
    assert.equal(result.complete, true);
    assert.equal(result.allTargetsPassed, false);
    assert.equal(result.defaultTargetsPassed, slow !== 20);
    assert.equal(result.lanes.find(lane => lane.batchSize === slow).targetsPassed, false);
  }
});
test('Outbox comparison stops on unsafe or incomparable observations', async () => {
  for (const mutate of [
    r=>r.comparison.cleanup.verified=false, r=>r.scenarios[0].integrityViolations.push('duplicate'),
    r=>r.comparison.outbox.largest=1, r=>r.comparison.apiImageId='sha256:'+'c'.repeat(64),
    r=>r.resources.samples=[], r=>r.observed.pendingOutbox=null,
    r=>{ r.scenarios[0].latencySummary.event.p95=2200; r.resources.samples.splice(3); },
    r=>r.scenarios[0].latencySummary.command.count=0, r=>r.guardReason='sustained-api-cpu'
  ]) {
    const result=await compareBatches((r,l)=>{if(l.batchSize===5)mutate(r);});
    assert.equal(result.complete,false);
    assert.ok(result.stopReason);
    assert.equal(result.defaultTargetsPassed, false);
    assert.equal(result.lanes.length,2);
  }
});
test('Outbox comparison requires explicit PR-head opt-in and records actual committed group sizes', () => {
  const wf=readFileSync(new URL('../.github/workflows/load-smoke.yml',import.meta.url),'utf8');
  const job=wf.split('\n  outbox-batches:\n')[1]?.split(/\n  [a-z-]+:/)[0]??'';
  assert.match(job,/github\.event\.pull_request\.number == 118/);
  assert.match(job,/github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(job,/!contains\(github\.event\.changes\.body\.from, format\('<!-- isolated-outbox-batch:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(job,/contains\(github\.event\.pull_request\.body, format\('<!-- isolated-outbox-batch:\{0\} -->', github\.event\.pull_request\.head\.sha\)\)/);
  assert.match(job,/LOAD_BATCH_PR: '118'/);
  const wrapper=readFileSync(new URL('../scripts/test-load-recovery.mjs',import.meta.url),'utf8');
  assert.match(wrapper,/Outbox__BatchSize=/);
  assert.match(wrapper,/GROUP BY xmin/);
});

const manualEndurance = {
  LOAD_MANUAL_CPUS: '2', LOAD_DISPOSABLE: 'yes', LOAD_ROOMS: '100', LOAD_RAMP_MS: '600000',
  LOAD_DURATION_MS: '1800000', LOAD_SPIKE_ROOMS: '0', LOAD_SPIKE_DURATION_MS: '30000'
};
const manualSpike = {
  ...manualEndurance, LOAD_ROOMS: '50', LOAD_RAMP_MS: '50000',
  LOAD_DURATION_MS: '120000', LOAD_SPIKE_ROOMS: '100'
};

test('manual replays verify two CPUs only for the original endurance and spike workloads', () => {
  for (const env of [manualEndurance, manualSpike]) {
    assert.equal(comparisonConfig(env)?.cpuQuota, 2);
    assert.equal(comparisonConfig({ ...env, LOAD_MANUAL_CPUS: '1' }), null);
    for (const override of [
      { LOAD_MANUAL_CPUS: '3' }, { LOAD_DISPOSABLE: 'no' }, { LOAD_ROOMS: '40' },
      { LOAD_DURATION_MS: '60000' }, { LOAD_RAMP_MS: '0' }, { LOAD_SPIKE_ROOMS: '60' },
      { LOAD_SPIKE_DURATION_MS: '40000' }, { LOAD_PROFILE: 'yes' }, { LOAD_CPU_COMPARISON: 'yes' },
      { LOAD_CPU_PROGRESSION: 'yes' }, { LOAD_OUTBOX_BATCH: '10' }, { LOAD_BATCH_PR: '118' }
    ]) assert.throws(() => comparisonConfig({ ...env, ...override }));
  }
});

test('manual workflow defaults to one CPU; fixed guarded diagnostic replay selects two separately', () => {
  const workflow = readFileSync(new URL('../.github/workflows/load-smoke.yml', import.meta.url), 'utf8');
  const inputs = workflow.split('  workflow_dispatch:')[1].split('permissions:')[0];
  assert.match(inputs, /api_cpus:[\s\S]*?type: choice\s+default: '1'\s+options: \['1', '2'\]/);
  const step = workflow.split('- name: Manual isolated workload')[1].split('run: node')[0];
  assert.ok(step.includes('LOAD_MANUAL_CPUS: ${{ inputs.api_cpus }}'));
  assert.equal(workflow.match(/LOAD_MANUAL_CPUS:/g)?.length, 2);
  assert.match(workflow.split('  lock-endurance:')[1], /LOAD_MANUAL_CPUS: '2'/);
});

import * as lockDiagnostics from '../scripts/load-latency-diagnostics.mjs';
const guardedEnduranceEnv = {
  LOAD_LOCK_DIAGNOSTICS: 'yes', LOAD_LOCK_DIAGNOSTICS_PR: '118', LOAD_DISPOSABLE: 'yes',
  LOAD_GUARDED: 'yes', LOAD_MANUAL_CPUS: '2', LOAD_ROOMS: '100', LOAD_RAMP_MS: '600000',
  LOAD_DURATION_MS: '1800000', LOAD_SPIKE_ROOMS: '0', LOAD_SPIKE_DURATION_MS: '30000'
};
test('lock diagnostics admit only the exact guarded two-CPU endurance workload', () => {
  assert.equal(lockDiagnostics.lockDiagnosticsConfig({}), false);
  assert.equal(lockDiagnostics.lockDiagnosticsConfig(guardedEnduranceEnv), true);
  for (const [key, value] of Object.entries(guardedEnduranceEnv))
    assert.throws(() => lockDiagnostics.lockDiagnosticsConfig({...guardedEnduranceEnv, [key]: value === 'no' ? 'yes' : 'no'}), /guarded endurance/);
  assert.equal(comparisonConfig(guardedEnduranceEnv).cpuQuota, 2);
});
const lockRow = {
  waiterPid: 101, waiterOperation: 'room-row-lock', waiterState: 'active', waiterWait: 'transactionid',
  waiterTxAgeMs: 17, waiterQueryAgeMs: 3, blockerPid: 102,
  blockerOperation: 'outbox-claim', blockerState: 'idle in transaction', blockerTxAgeMs: 30, blockerQueryAgeMs: 2
};
test('lock snapshot parser returns only bounded and sanitized diagnostic evidence', () => {
  const {parseLockSnapshot, lockSnapshotSql} = lockDiagnostics;
  assert.deepEqual(parseLockSnapshot(JSON.stringify([lockRow])), [lockRow]);
  assert.deepEqual(parseLockSnapshot('[]'), []);
  assert.equal(parseLockSnapshot(JSON.stringify([{...lockRow, query: 'private room data'}])), null);
  assert.equal(parseLockSnapshot(JSON.stringify([{...lockRow, blockerOperation: 'raw private SQL'}])), null);
  assert.equal(parseLockSnapshot(JSON.stringify([{...lockRow, waiterWait: 'private'}])), null);
  assert.equal(parseLockSnapshot(JSON.stringify([{...lockRow, blockerTxAgeMs: -1}])), null);
  assert.equal(parseLockSnapshot(JSON.stringify(Array(17).fill(lockRow))), null);
  assert.equal(parseLockSnapshot(JSON.stringify([{...lockRow, waiterPid: 0}])), null);
  assert.match(lockSnapshotSql, /pg_blocking_pids\(w\.pid\)/);
  assert.match(lockSnapshotSql, /wait_event_type\s*=\s*'Lock'/);
  assert.match(lockSnapshotSql, /LIMIT 4/g);
  assert.doesNotMatch(lockSnapshotSql, /jsonb_build_object\([^)]*'query'\s*,/);
});
test('positive-sample diagnostics never treat missing or vanished locks as zero guard evidence', async () => {
  const collector = lockDiagnostics.createLockDiagnostics();
  const sample = {elapsedMs: 100, progressAfter: {phase: 'steady'}, databaseActivity: {connections: 30, lockWaiters: 2}};
  let calls = 0;
  await collector.observe({...sample, databaseActivity: {...sample.databaseActivity, lockWaiters: 0}}, () => { calls++; });
  await collector.observe(sample, async () => { calls++; return JSON.stringify([lockRow]); });
  await collector.observe({...sample, elapsedMs: 1000}, async () => { calls++; return '[]'; });
  await collector.observe({...sample, elapsedMs: 2000}, async () => { calls++; throw Error('raw SQL text'); });
  assert.equal(calls, 3);
  const evidence = collector.summary();
  assert.equal(evidence.positiveSamples, 3);
  assert.equal(evidence.capturedSamples, 1);
  assert.equal(evidence.vanishedSamples, 1);
  assert.equal(evidence.unavailableSamples, 1);
  assert.deepEqual(evidence.snapshots[0], {elapsedMs: 100, phase: 'steady', lockWaiters: 2, rows: [lockRow]});
  assert.doesNotMatch(JSON.stringify(evidence), /raw SQL text/);
  assert.equal(sample.databaseActivity.lockWaiters, 2);
  for (let i=0; i<140; i++) await collector.observe(sample, async () => { calls++; return '[]'; });
  assert.equal(calls, 128);
  assert.equal(collector.summary().omittedSamples, 15);
});
test('guarded lock endurance has an exact PR-scoped one-shot trigger and bounded configuration', () => {
  const workflow = readFileSync(new URL('../.github/workflows/load-smoke.yml', import.meta.url), 'utf8');
  const job = workflow.split('  lock-endurance:')[1];
  assert.ok(job);
  assert.match(job, /github.event.pull_request.number == 118/);
  assert.match(job, /github.event.pull_request.head.repo.full_name == github.repository/);
  assert.match(job, /github.event.pull_request.head.ref == 'chore\/isolated-load-recovery'/);
  assert.match(job, /!contains\(github.event.changes.body.from, format\('<!-- isolated-load-lock-endurance:\{0\} -->'/);
  assert.match(job, /LOAD_GUARDED: 'yes'/);
  assert.match(job, /LOAD_LOCK_DIAGNOSTICS: 'yes'/);
  assert.match(job, /LOAD_MANUAL_CPUS: '2'/);
  assert.match(job, /LOAD_ROOMS: '100'/);
  assert.match(job, /LOAD_DURATION_MS: '1800000'/);
  assert.match(job, /LOAD_RAMP_MS: '600000'/);
  assert.match(job, /timeout-minutes: 60/);
  // This historical comparison is source-head only, not the current test merge.
  assert.match(job,/DEPLOY_REVISION: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(job,/ref: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(job,/test "\$\(git rev-parse HEAD\)" = "\$LOAD_HEAD_SHA"/);
  const wrapper=readFileSync(new URL('../scripts/test-load-recovery.mjs',import.meta.url),'utf8');
  assert.match(wrapper,/guard\?\.observe\(observation\);[\s\S]*?if\(lockDiagnosticTask\)await lockDiagnosticTask;/);
  assert.match(wrapper,/SET statement_timeout='1000ms'/);
  assert.match(wrapper,/parseLockSnapshot\(await readLockSnapshot\(\)\)/);
  assert.match(wrapper,/assessStage\(\{rooms:cfg.rooms,durationMs:cfg.durationMs\},report,revision,\{apiCpuQuota,requireCgroup:true\}\)/);
});

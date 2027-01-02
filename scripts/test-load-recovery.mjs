import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { eventually } from './smoke-render.mjs';
import { isReady } from './deploy-render.mjs';
import { createProfiler } from './profile-load.mjs';
import { comparisonConfig, parseComparisonCgroup } from './cpu-comparison.mjs';
import { assessStage, createResourceGuard } from './staged-load.mjs';
import { parseConfiguration, runLoad, pendingGateSql, pendingGateEnableSql, pendingGateReleaseSql, loopbackBinding, parseDockerSample, parseDatabaseSample, summarizeLatency } from './load-recovery.mjs';
import {outboxBacklogSql,parseOutboxBacklogSample,summarizeDatabaseDiagnostics,collectOutboxLogs,lockDiagnosticsConfig,lockSnapshotSql,parseLockSnapshot,createLockDiagnostics} from './load-latency-diagnostics.mjs';

const revision = process.env.DEPLOY_REVISION;
assert.match(revision || '', /^[0-9a-f]{40}$/);
const lockDiagnosticsEnabled=lockDiagnosticsConfig(process.env);
const comparisonLane=comparisonConfig(process.env);
const apiCpuQuota=comparisonLane?.cpuQuota??1;
const latencyDiagnostics=(Boolean(comparisonLane)&&process.env.LOAD_CPU_PROGRESSION==='yes') || Boolean(comparisonLane?.batchSize);
const image = 'categories-load:test';
const prefix = 'categories-load-' + crypto.randomUUID().slice(0,12);
const db = prefix + '-db', api = prefix + '-api';
const password = crypto.randomUUID(), connection = 'Host=postgres;Database=postgres;Username=postgres;Maximum Pool Size=30';
const docker = (...args) => execFileSync('docker', args, {encoding:'utf8', timeout:120_000});
const execAsync=promisify(execFile);
const dockerAsync=async(...args)=>(await execAsync('docker',args,{encoding:'utf8',timeout:4000,maxBuffer:65536})).stdout;
const readLockSnapshot=()=>dockerAsync('exec',db,'psql','-U','postgres','-Atq','-v','ON_ERROR_STOP=1',
  '-c',"SET statement_timeout='1000ms'",'-c',lockSnapshotSql);
function resourceSampler(guard,profiler,comparisonObserver,lockDiagnostics) {
  const samples=[],started=performance.now();
  let timer, active=true, current=Promise.resolve();
  const sample=async()=>{
    const observation={elapsedMs:performance.now()-started,harnessRssBytes:process.memoryUsage().rss,api:null,database:null,databaseActivity:null};
    if(comparisonObserver)observation.progressBefore=comparisonObserver.sampleProgress();
    if(latencyDiagnostics)observation.databaseOutbox=null;
    const activitySql="SELECT count(*),count(*) FILTER (WHERE wait_event_type='Lock') FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()";
    let lockDiagnosticTask;
    const sampleDatabase=async()=>{
      const query=latencyDiagnostics?'SELECT activity.connections,activity.lock_waiters,backlog.pending,backlog.oldest_age_ms FROM ('+activitySql+
        ') AS activity(connections,lock_waiters) CROSS JOIN ('+outboxBacklogSql+') AS backlog(pending,oldest_age_ms)':activitySql;
      let raw;
      try{raw=await dockerAsync('exec',db,'psql','-U','postgres','-Atc',query);}
      catch(error){if(!latencyDiagnostics)throw error;raw=await dockerAsync('exec',db,'psql','-U','postgres','-Atc',activitySql);}
      // Launch promptly when the DB count arrives rather than waiting for Docker stats.
      // The primary sample is still returned to the resource guard unchanged.
      if(lockDiagnostics){
        let databaseActivity;
        try{databaseActivity=parseDatabaseSample(raw);}catch{ /* unavailable */ }
        if(databaseActivity?.lockWaiters>0)lockDiagnosticTask=lockDiagnostics.observe({
          elapsedMs:performance.now()-started,databaseActivity,progressAfter:comparisonObserver?.sampleProgress()
        },readLockSnapshot);
      }
      return raw;
    };
    const results=await Promise.allSettled([dockerAsync('stats','--no-stream','--format','{{json .}}',api,db),
      sampleDatabase(),...((profiler||comparisonObserver)?[(profiler??comparisonObserver).cgroup()]:[])]);
    if(results[0].status==='fulfilled') {
      try {
        const rows=results[0].value.trim().split(/\r?\n/).map(line=>JSON.parse(line));
        for(const [name,key] of [[api,'api'],[db,'database']]) {
          const row=rows.find(candidate=>candidate.Name===name);
          if(row) {try {observation[key]=parseDockerSample(row);} catch { /* unavailable */ }}
        }
      } catch { /* unavailable */ }
    }
    // One disposable query normally returns both aggregates; fallback preserves original activity evidence.
    if(results[1].status==='fulfilled'){
      const values=results[1].value.trim().split('|');
      try {observation.databaseActivity=parseDatabaseSample(latencyDiagnostics&&values.length===4?values.slice(0,2).join('|'):results[1].value);} catch { /* unavailable */ }
      if(latencyDiagnostics&&values.length===4)observation.databaseOutbox=parseOutboxBacklogSample(values.slice(2).join('|'));
    }
    if(profiler){observation.cgroup=results[2]?.status==='fulfilled'?results[2].value:null;observation.progress=profiler.sampleProgress();}
    if(comparisonObserver){observation.cgroup=results[2]?.status==='fulfilled'?results[2].value:null;observation.progressAfter=comparisonObserver.sampleProgress();observation.progressAfterElapsedMs=performance.now()-started;}
    samples.push(observation);
    guard?.observe(observation);
    // Never replace a guard measurement with an optional follow-up snapshot.
    if(lockDiagnosticTask)await lockDiagnosticTask;
    if(active) timer=setTimeout(tick,5000);
  };
  function tick(){current=sample();}
  tick();
  return async()=>{active=false;clearTimeout(timer);await current;const missing=Object.fromEntries(['api','database','databaseActivity',...(comparisonObserver?['cgroup']:[])].map(k=>[k,samples.filter(s=>s[k]===null).length]));return {intervalAfterSampleMs:5000,samples,missing};};
}
const staged=(stage,action)=>Promise.resolve().then(action).catch(error=>{
  const sqlState=String(error.stderr??'').match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1];
  throw Object.assign(new Error('Isolated step failed: '+stage),{stage,sqlState,exitCode:Number.isInteger(error.status)?error.status:undefined});
});
async function reservePort() {
  const listener=createServer();
  await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});
  const port=listener.address().port;
  await new Promise((resolve,reject)=>listener.close(error=>error?reject(error):resolve()));
  return port;
}
let profiler,comparisonReport,comparisonObserver,comparisonIdentity;
try {
  docker('network','create',prefix);
  docker('run','-d','--name',db,'--network',prefix,'--network-alias','postgres','-e','POSTGRES_PASSWORD='+password,'postgres:17-alpine');
  await eventually(()=>{
    try { docker('exec',db,'pg_isready','-h','127.0.0.1','-U','postgres'); return true; } catch { return false; }
  });
  const env=['-e','BRAINTAB_POSTGRESQL='+connection,'-e','BRAINTAB_POSTGRES_PASSWORD='+password];
  docker('run','--rm','--network',prefix,...env,image,'migrate');
  const sql=text=>docker('exec',db,'psql','-U','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atc',text).trim();
  // Create gate before API startup; no DDL is needed while workers hold database locks.
  sql(pendingGateSql);
  const lockDiagnostics=lockDiagnosticsEnabled?createLockDiagnostics():null;
  if(lockDiagnostics)assert.notEqual(parseLockSnapshot(await readLockSnapshot()),null,'Lock diagnostic query preflight failed');
  const port=await reservePort();
  if(process.env.LOAD_PROFILE==='yes'){
    assert.equal(process.env.LOAD_PROFILE_PR,'118');
    assert.equal(process.env.LOAD_DISPOSABLE,'yes');
    assert.equal(process.env.LOAD_GUARDED,'yes');
    assert.ok(['20','40'].includes(process.env.LOAD_ROOMS));
    profiler=createProfiler({docker,api,image,prefix});
  }
  if(comparisonLane?.batchSize) env.push('-e','Outbox__BatchSize='+comparisonLane.batchSize);
  docker('run','-d','--name',api,'--network',prefix,'--memory','512m','--cpus',String(apiCpuQuota),
    '-p',loopbackBinding(port),...env,...(profiler?.apiArgs??[]),image);
  const origin='http://127.0.0.1:'+port;
  assert.equal(docker('port',api,'8080/tcp').trim(),'127.0.0.1:'+port);
  await eventually(()=>isReady(origin,revision));
  const cfg=parseConfiguration({...process.env,LOAD_ORIGIN:origin,LOAD_DISPOSABLE:'yes'});
  cfg.apiMemoryLimitBytes=512*1024*1024;
  cfg.apiCpuLimit=apiCpuQuota;
  cfg.database='postgres:17-alpine; disposable';
  const guard=process.env.LOAD_GUARDED==='yes'?createResourceGuard({apiCpuQuota,requireCgroup:Boolean(comparisonLane)}):null;
  if(profiler)await profiler.attach();
  if(comparisonLane){
    assert.equal(profiler,undefined,'No profiler in CPU comparison');
    const [apiImageId,nanoCpus,memoryBytes]=docker('inspect','--format','{{.Image}}|{{.HostConfig.NanoCpus}}|{{.HostConfig.Memory}}',api).trim().split('|');
    const databaseImageId=docker('inspect','--format','{{.Image}}',db).trim();
    assert.match(apiImageId,/^sha256:[0-9a-f]{64}$/);assert.match(databaseImageId,/^sha256:[0-9a-f]{64}$/);
    assert.equal(Number(nanoCpus),apiCpuQuota*1000000000);assert.equal(Number(memoryBytes),536870912);
    const readCgroup=async()=>{
      try{return {...parseComparisonCgroup(await dockerAsync('exec',api,'sh','-c','cat /sys/fs/cgroup/cpu.max; cat /sys/fs/cgroup/cpu.stat'),apiCpuQuota),observedAtMonotonicMs:performance.now()};}
      catch{return null;}
    };
    const initialCgroup=await readCgroup();
    assert.ok(initialCgroup,'Actual cgroup v2 CPU quota not verified');
    comparisonIdentity={requestedCpu:apiCpuQuota,dockerNanoCpus:Number(nanoCpus),dockerMemoryBytes:Number(memoryBytes),apiImageId,databaseImageId,
      connectionPoolMax:30,profilerEnabled:false,initialCgroup,cleanup:{verified:false}};
    let reader=()=>({phase:'idle',activeRooms:0,commandsAttempted:0,completedRounds:0});
    comparisonObserver={observe:callback=>{reader=callback;},steady:()=>{},sampleProgress:()=>reader(),cgroup:readCgroup};
    console.log('CPU comparison quota verified: '+JSON.stringify(comparisonIdentity));
  }
  const stopSampling=resourceSampler(guard,profiler,comparisonObserver,lockDiagnostics);
  let report;
  try { report=await runLoad(cfg,revision,{
    guard,profiler:profiler??comparisonObserver,latencyDiagnostics,
    holdPending: async()=>{
      if(profiler)await profiler.finish();
      // This trigger exists only in the disposable database. Hold the next submit event regardless of dispatcher polling speed.
      await staged('pending-gate-enable',()=>sql(pendingGateEnableSql));
    },
    restart:async pending=>{
      assert.match(pending.roomId,/^[0-9a-f-]{36}$/i);
      assert.match(pending.roundId,/^[0-9a-f-]{36}$/i);
      const ids=await staged('pending-select',()=>sql("SELECT id FROM outbox_messages WHERE processed_at IS NULL AND invalid_at IS NULL AND event_type='AnswersSubmitted' AND next_attempt_at > now() AND payload->>'roomId'='"+pending.roomId+"' AND payload->>'roundId'='"+pending.roundId+"'"));
      await staged('pending-select',()=>assert.match(ids,/^[0-9a-f-]{36}$/i,'Exactly one held pending event required'));
      const started=performance.now();
      await staged('restart-kill',()=>docker('kill',api));
      await staged('pending-release',()=>sql(pendingGateReleaseSql+"; UPDATE outbox_messages SET next_attempt_at=NULL WHERE id='"+ids+"'"));
      await staged('restart-start',()=>docker('start',api));
      await staged('restart-port',()=>assert.equal(docker('port',api,'8080/tcp').trim(),'127.0.0.1:'+port));
      await staged('restart-readiness',()=>eventually(()=>isReady(origin,revision)));
      const readinessMs=performance.now()-started;
      await staged('pending-delivery',()=>eventually(()=>sql("SELECT (processed_at IS NOT NULL AND invalid_at IS NULL)::int FROM outbox_messages WHERE id='"+ids+"'")==='1'));
      return {pendingCount:1,processed:true,readinessMs,deliveryMs:performance.now()-started};
    }
  }); } finally {
    const resources=await stopSampling();
    if(profiler)await profiler.finish();
    if(report){
      if(profiler)report.profile=profiler.profile;
      if(comparisonLane){report.comparison=comparisonIdentity;comparisonReport=report;}
      report.resources=resources;
      if (comparisonLane?.batchSize && report.complete) {
        // In this fresh database each completed row was last written by the dispatch transaction.
        // Count rows per transaction after the timed run without retaining any identifiers.
        const [rows, transactions, largest] = sql(
          'SELECT sum(n), count(*), max(n) FROM (SELECT count(*) n FROM outbox_messages ' +
          'WHERE processed_at IS NOT NULL GROUP BY xmin) AS commits'
        ).split('|').map(Number);
        report.comparison.outbox = {limit:comparisonLane.batchSize, rows, transactions, largest};
      }
      if(latencyDiagnostics&&report.latencyDiagnostics){
        report.latencyDiagnostics.database=summarizeDatabaseDiagnostics(resources.samples,summarizeLatency);
        report.latencyDiagnostics.outboxLogs=await collectOutboxLogs(api,report.latencyDiagnostics.nodeEventLoop.windows,revision,summarizeLatency);
      }
      if(guard?.reason()){report.guardReason=guard.reason();report.complete=false;}
      if(lockDiagnostics){
        report.lockDiagnostics=lockDiagnostics.summary();
        report.lockEnduranceAssessment=assessStage({rooms:cfg.rooms,durationMs:cfg.durationMs},report,revision,{apiCpuQuota,requireCgroup:true});
      }
    }
  }
  writeFileSync(process.env.LOAD_REPORT||'load-report.json',JSON.stringify(report,null,2)+'\n');
  if(process.env.LOAD_QUIET_REPORT!=='yes')console.log(JSON.stringify(report,null,2));
  else console.log(JSON.stringify({complete:report.complete,guardReason:report.guardReason??null,observed:{maxConcurrentRooms:report.observed.maxConcurrentRooms,steadyDurationMs:report.observed.steadyDurationMs,completedRounds:report.observed.completedRounds}},null,2));
  if(lockDiagnostics){
    const s=report.scenarios[0];
    console.log('Guarded lock endurance evidence: '+JSON.stringify({revision,headSha:process.env.LOAD_HEAD_SHA,
      configuration:report.configuration,observed:report.observed,complete:report.complete,guardReason:report.guardReason??null,
      assessment:report.lockEnduranceAssessment,commands:s.commands,recoveries:s.recoveries,latencySummary:s.latencySummary,
      missingLatency:s.missingLatency,integrityViolations:s.integrityViolations,errors:s.errors,
      resourceSamples:report.resources.samples.length,missingResources:report.resources.missing,lockDiagnostics:report.lockDiagnostics}));
    assert.equal(report.lockEnduranceAssessment,null,'Guarded endurance targets not verified');
  }
  assert.ok(report.complete,'One or more load/recovery invariants failed or measurement incomplete');
} finally {
  const anonymousVolumes=new Set();
  let inventoryVerified=true;
  for (const name of [api,db]) {
    if(comparisonLane){
      try{
        if(docker('ps','-aq','--filter','name=^/'+name+'$').trim()){
          const mounts=JSON.parse(docker('inspect','--format','{{json .Mounts}}',name));
          if(!Array.isArray(mounts))throw new Error('Container volume inventory unavailable');
          for(const mount of mounts.filter(x=>x.Type==='volume')){
            if(!/^[0-9a-f]{64}$/.test(mount.Name??'')){inventoryVerified=false;continue;}
            anonymousVolumes.add(mount.Name);
          }
        }
      }catch{inventoryVerified=false;}
    }
    try { docker('rm',comparisonLane?'-fv':'-f',name); } catch { }
  }
  const diagnosticsClean=profiler?profiler.cleanup():true;
  try { docker('network','rm',prefix); } catch { }
  if(comparisonLane){
    let containersRemoved=false,networkRemoved=false,anonymousVolumesRemoved=false;
    try{
      containersRemoved=[api,db].every(name=>docker('ps','-aq','--filter','name=^/'+name+'$').trim()==='');
      networkRemoved=!docker('network','ls','--format','{{.Name}}').trim().split(/\r?\n/).includes(prefix);
      const volumes=docker('volume','ls','--format','{{.Name}}').trim().split(/\r?\n/);
      anonymousVolumesRemoved=[...anonymousVolumes].every(name=>!volumes.includes(name));
    }catch{}
    const cleanup={verified:inventoryVerified&&containersRemoved&&networkRemoved&&anonymousVolumesRemoved,
      inventoryVerified,containersRemoved,networkRemoved,anonymousVolumesRemoved,anonymousVolumeCount:anonymousVolumes.size};
    console.log('CPU comparison cleanup: '+JSON.stringify(cleanup));
    if(comparisonReport){
      comparisonReport.comparison.cleanup=cleanup;
      writeFileSync(process.env.LOAD_REPORT||'load-report.json',JSON.stringify(comparisonReport,null,2)+'\n');
    }
    assert.ok(cleanup.verified,'CPU comparison isolation cleanup not verified');
  }
  if(profiler){console.log(JSON.stringify({diagnosticsCleanupVerified:diagnosticsClean}));assert.ok(diagnosticsClean,'Isolated diagnostic cleanup not verified');}
}

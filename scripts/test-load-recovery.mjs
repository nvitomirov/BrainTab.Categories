import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { eventually } from './smoke-render.mjs';
import { isReady } from './deploy-render.mjs';
import { createProfiler } from './profile-load.mjs';
import { createResourceGuard } from './staged-load.mjs';
import { parseConfiguration, runLoad, pendingGateSql, pendingGateEnableSql, pendingGateReleaseSql, loopbackBinding, parseDockerSample, parseDatabaseSample } from './load-recovery.mjs';

const revision = process.env.DEPLOY_REVISION;
assert.match(revision || '', /^[0-9a-f]{40}$/);
const image = 'categories-load:test';
const prefix = 'categories-load-' + crypto.randomUUID().slice(0,12);
const db = prefix + '-db', api = prefix + '-api';
const password = crypto.randomUUID(), connection = 'Host=postgres;Database=postgres;Username=postgres;Maximum Pool Size=30';
const docker = (...args) => execFileSync('docker', args, {encoding:'utf8', timeout:120_000});
const execAsync=promisify(execFile);
const dockerAsync=async(...args)=>(await execAsync('docker',args,{encoding:'utf8',timeout:4000,maxBuffer:65536})).stdout;
function resourceSampler(guard,profiler) {
  const samples=[],started=performance.now();
  let timer, active=true, current=Promise.resolve();
  const sample=async()=>{
    const observation={elapsedMs:performance.now()-started,harnessRssBytes:process.memoryUsage().rss,api:null,database:null,databaseActivity:null};
    const results=await Promise.allSettled([dockerAsync('stats','--no-stream','--format','{{json .}}',api,db),
      dockerAsync('exec',db,'psql','-U','postgres','-Atc',"SELECT count(*),count(*) FILTER (WHERE wait_event_type='Lock') FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()"),...(profiler?[profiler.cgroup()]:[])]);
    if(results[0].status==='fulfilled') {
      try {
        const rows=results[0].value.trim().split(/\r?\n/).map(line=>JSON.parse(line));
        for(const [name,key] of [[api,'api'],[db,'database']]) {
          const row=rows.find(candidate=>candidate.Name===name);
          if(row) {try {observation[key]=parseDockerSample(row);} catch { /* unavailable */ }}
        }
      } catch { /* unavailable */ }
    }
    if(results[1].status==='fulfilled') {try {observation.databaseActivity=parseDatabaseSample(results[1].value);} catch { /* unavailable */ }}
    if(profiler){observation.cgroup=results[2]?.status==='fulfilled'?results[2].value:null;observation.progress=profiler.sampleProgress();}
    samples.push(observation);
    guard?.observe(observation);
    if(active) timer=setTimeout(tick,5000);
  };
  function tick(){current=sample();}
  tick();
  return async()=>{active=false;clearTimeout(timer);await current;const missing=Object.fromEntries(['api','database','databaseActivity'].map(k=>[k,samples.filter(s=>s[k]===null).length]));return {intervalAfterSampleMs:5000,samples,missing};};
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
let profiler;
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
  const port=await reservePort();
  if(process.env.LOAD_PROFILE==='yes'){
    assert.equal(process.env.LOAD_PROFILE_PR,'118');
    assert.equal(process.env.LOAD_DISPOSABLE,'yes');
    assert.equal(process.env.LOAD_GUARDED,'yes');
    assert.ok(['20','40'].includes(process.env.LOAD_ROOMS));
    profiler=createProfiler({docker,api,image,prefix});
  }
  docker('run','-d','--name',api,'--network',prefix,'--memory','512m','--cpus','1',
    '-p',loopbackBinding(port),...env,...(profiler?.apiArgs??[]),image);
  const origin='http://127.0.0.1:'+port;
  assert.equal(docker('port',api,'8080/tcp').trim(),'127.0.0.1:'+port);
  await eventually(()=>isReady(origin,revision));
  const cfg=parseConfiguration({...process.env,LOAD_ORIGIN:origin,LOAD_DISPOSABLE:'yes'});
  cfg.apiMemoryLimitBytes=512*1024*1024;
  cfg.apiCpuLimit=1;
  cfg.database='postgres:17-alpine; disposable';
  const guard=process.env.LOAD_GUARDED==='yes'?createResourceGuard():null;
  if(profiler)await profiler.attach();
  const stopSampling=resourceSampler(guard,profiler);
  let report;
  try { report=await runLoad(cfg,revision,{
    guard,profiler,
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
      report.resources=resources;
      if(guard?.reason()){report.guardReason=guard.reason();report.complete=false;}
    }
  }
  writeFileSync(process.env.LOAD_REPORT||'load-report.json',JSON.stringify(report,null,2)+'\n');
  if(process.env.LOAD_QUIET_REPORT!=='yes')console.log(JSON.stringify(report,null,2));
  else console.log(JSON.stringify({complete:report.complete,guardReason:report.guardReason??null,observed:{maxConcurrentRooms:report.observed.maxConcurrentRooms,steadyDurationMs:report.observed.steadyDurationMs,completedRounds:report.observed.completedRounds}},null,2));
  assert.ok(report.complete,'One or more load/recovery invariants failed or measurement incomplete');
} finally {
  for (const name of [api,db]) {
    try { docker('rm','-f',name); } catch { }
  }
  const diagnosticsClean=profiler?profiler.cleanup():true;
  try { docker('network','rm',prefix); } catch { }
  if(profiler){console.log(JSON.stringify({diagnosticsCleanupVerified:diagnosticsClean}));assert.ok(diagnosticsClean,'Isolated diagnostic cleanup not verified');}
}

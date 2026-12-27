import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { summarizeLatency } from './load-recovery.mjs';

const exec=promisify(execFile);
const sha=/^[0-9a-f]{40}$/;
export function profilerPlan(){return [{rooms:20,rampMs:20000,durationMs:120000},{rooms:40,rampMs:40000,durationMs:120000}];}
export function parseCpuStat(text,quota){
  const [capacity,period]=quota.trim().split(/\s+/).map(Number);
  if(!Number.isSafeInteger(capacity)||!Number.isSafeInteger(period)||capacity!==period||period<=0)throw new Error('Expected one-CPU quota');
  const allowed={usage_usec:'usageUsec',nr_periods:'periods',nr_throttled:'throttledPeriods',throttled_usec:'throttledUsec'};
  const result={};
  for(const line of text.trim().split(/\r?\n/)){
    const [key,value]=line.trim().split(/\s+/);
    if(!Object.hasOwn(allowed,key))continue;
    const n=Number(value);if(!Number.isSafeInteger(n)||n<0||Object.hasOwn(result,allowed[key]))throw new Error('Invalid CPU statistic');
    result[allowed[key]]=n;
  }
  if(Object.keys(result).length!==4||result.throttledPeriods>result.periods)throw new Error('Incomplete CPU statistics');
  return result;
}
export function cpuStatDelta(first,last){
  const keys=['usageUsec','periods','throttledPeriods','throttledUsec'];
  if(!first||!last||keys.some(k=>!Number.isSafeInteger(first[k])||!Number.isSafeInteger(last[k])||last[k]<first[k]))return null;
  const delta=Object.fromEntries(keys.map(k=>[k,last[k]-first[k]]));
  return delta.throttledPeriods<=delta.periods?delta:null;
}
const counters=[
  ['cpu',/^CPU Usage\b/i],['gcHeap',/^GC Heap Size\b/i],['timeInGc',/^% Time in GC\b|^Time in GC\b/i],
  ['allocRate',/^Allocation Rate\b/i],['threadPoolQueue',/^ThreadPool Queue Length\b/i],
  ['threadPoolThreads',/^ThreadPool Thread Count\b/i],['threadPoolCompleted',/^ThreadPool Completed Work Item Count\b/i],
  ['gen0',/^Gen 0 GC Count\b/i],['gen1',/^Gen 1 GC Count\b/i],['gen2',/^Gen 2 GC Count\b/i],
  ['monitorLocks',/^Monitor Lock Contention Count\b/i],['workingSet',/^Working Set\b/i],['jitTime',/^Time spent in JIT\b/i]];
const selected='EventCounters\\System.Runtime[cpu-usage,gc-heap-size,time-in-gc,alloc-rate,threadpool-thread-count,threadpool-queue-length,threadpool-completed-items-count,gen-0-gc-count,gen-1-gc-count,gen-2-gc-count,monitor-lock-contention-count,working-set,time-in-jit]';
export function summarizeRuntimeCounters(document,windows){
  const events=Array.isArray(document?.Events)?document.Events:[];
  const result={idle:{},ramp:{},counterOnlySteady:{},trace:{},afterTrace:{}};
  const metrics={idle:{},ramp:{},counterOnlySteady:{},trace:{},afterTrace:{}};
  for(const row of events.slice(0,10000)){
    if(row?.provider!=='System.Runtime'||typeof row.name!=='string'||!Number.isFinite(row.value)||row.value<0)continue;
    const key=counters.find(([,re])=>re.test(row.name))?.[0];
    const time=Date.parse(row.timestamp);
    if(!key||!Number.isFinite(time)||time<windows.counterStart||time>windows.loadEnd)continue;
    let window;
    if(time<windows.loadStart)window='idle';
    else if(time<windows.steadyStart)window='ramp';
    else if(windows.traceStart===null||time<windows.traceStart)window='counterOnlySteady';
    else if(windows.traceEnd===null||time<=windows.traceEnd)window='trace';
    else window='afterTrace';
    (metrics[window][key]??=[]).push(row.value);
  }
  for(const [window,series] of Object.entries(metrics))for(const [key,values] of Object.entries(series)){
    result[window][key]={count:values.length,mean:values.reduce((a,b)=>a+b,0)/values.length,max:Math.max(...values),p95:summarizeLatency(values).p95};
  }
  return result;
}
export function parseTraceTopN(text){
  const output=[];
  for(const line of text.split(/\r?\n/)){
    const match=line.match(/^\s*(?:\d+\.\s+)?([A-Za-z0-9_.$+<>\x60~:-]{1,220})(?:\([^\r\n]*?)?\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\s*$/);
    if(!match)continue;
    const [,method,inc,exc]=match;
    if(Number(inc)>100||Number(exc)>100)continue;
    output.push({method,inclusiveThreadTimePercent:Number(inc),exclusiveThreadTimePercent:Number(exc),
      possiblyWaiting:/Wait|Sleep|Monitor\.|Semaphore|Poll|Park|Delay/i.test(method)});
    if(output.length>=12)break;
  }
  return output;
}
export function validateProfileEvidence(profile,rooms){
  return profile?.attached===true&&profile.quotaVerified===true&&profile.trace?.status==='collected'&&
    profile.trace.durationMs>=20000&&profile.trace.durationMs<=50000&&profile.trace.methods?.length>0&&
    profile.trace.start?.phase==='steady'&&profile.trace.end?.phase==='steady'&&profile.trace.start.activeRooms===rooms&&profile.trace.end.activeRooms===rooms&&
    ['cpu','gcHeap','threadPoolQueue'].every(k=>profile.counters?.trace?.[k]?.count>=2);
}
const sidecarImage='categories-load-diag:test';
const toolVersion='10.0.745401';
const numericId=/^[0-9]{1,8}$/;
// The API's default local Unix listener is shared only with a same-UID, no-network sidecar.
export function createProfiler({docker,api,image,prefix}){
  const volume=prefix+'-diag',side=prefix+'-profiler';
  const uid=docker('run','--rm','--network','none','--entrypoint','id',image,'-u').trim();
  const gid=docker('run','--rm','--network','none','--entrypoint','id',image,'-g').trim();
  if(!numericId.test(uid)||!numericId.test(gid)||uid==='0')throw new Error('Expected non-root API identity');
  docker('volume','create',volume);
  try{
    docker('run','--rm','--network','none','--user','0','--mount','source='+volume+',target=/diag','--entrypoint','sh',sidecarImage,'-c',
      'chown "$1:$2" /diag && chmod 700 /diag','sh',uid,gid);
  }catch(error){try{docker('volume','rm',volume);}catch{}throw error;}
  const apiArgs=['--mount','source='+volume+',target=/diag','-e','TMPDIR=/diag','-e','DOTNET_EventPipeThreadSamplingRate=5'];
  const run=async(args,timeout=10000)=>{
    try{const r=await exec('docker',['exec',side,...args],{encoding:'utf8',timeout,maxBuffer:1024*1024});return {code:0,stdout:r.stdout};}
    catch(error){return {code:Number.isInteger(error.code)?error.code:null,stdout:''};}
  };
  const read=async path=>{const r=await run(['cat',path]);if(r.code!==0)throw new Error('Missing diagnostic output');return JSON.parse(r.stdout);};
  const cgroup=async()=>{
    try{const r=await exec('docker',['exec',api,'sh','-c','cat /sys/fs/cgroup/cpu.max; cat /sys/fs/cgroup/cpu.stat'],{encoding:'utf8',timeout:4000,maxBuffer:8192});
      const [quota,...stats]=r.stdout.trim().split(/\r?\n/);return parseCpuStat(stats.join('\n'),quota);
    }catch{return null;}
  };
  const profile={attached:false,quotaVerified:false,toolVersion,threadTimeNotOnCpu:true,trace:{status:'not-run',methods:[]},counters:{},cpuWindows:{}};
  let socket,reader=()=>({phase:'idle',activeRooms:0,commandsAttempted:0,completedRounds:0}),traceTimer,tracePromise=Promise.resolve(),counterPromise,finished;
  const windows={counterStart:0,loadStart:Infinity,steadyStart:Infinity,traceStart:null,traceEnd:null,loadEnd:Infinity};
  let steadyCpu,traceCpu,traceEndCpu;
  const getSnapshot=()=>({...reader(),atMs:Date.now()});
  const counterArgs=(output,seconds)=>['sh','-c',
    'ulimit -f 8192; timeout -s TERM -k 10 "$1" /tools/dotnet-counters collect --diagnostic-port "$2,connect" --refresh-interval 2 --counters "$3" --format json --output "$4" & p=$!; printf "%s" "$p" > /out/counter.pid; wait "$p"',
    'sh',String(seconds),socket,selected,output];
  const attach=async()=>{
    if(docker('exec',api,'id','-u').trim()!==uid||docker('exec',api,'id','-g').trim()!==gid)throw new Error('API identity changed');
    docker('run','-d','--name',side,'--network','none','--user',uid+':'+gid,'--cap-drop','ALL','--security-opt','no-new-privileges','--memory','512m','--cpus','1','--read-only',
      '--tmpfs','/tmp:rw,nosuid,nodev,size=16m,uid='+uid+',gid='+gid,'--tmpfs','/out:rw,nosuid,nodev,size=64m,uid='+uid+',gid='+gid,
      '--mount','source='+volume+',target=/diag,readonly','-e','DOTNET_CLI_HOME=/tmp','-e','HOME=/tmp','--entrypoint','sh',sidecarImage,'-c','sleep 900');
    assert.equal(docker('exec',side,'id','-u').trim(),uid);
    assert.equal(docker('exec',side,'id','-g').trim(),gid);
    const sockets=(await run(['find','/diag','-maxdepth','1','-type','s','-name','dotnet-diagnostic-*-socket'])).stdout.trim().split(/\r?\n/);
    if(sockets.length!==1||!/^\/diag\/dotnet-diagnostic-\d+-\d+-socket$/.test(sockets[0]))throw new Error('Expected unique diagnostic socket');
    socket=sockets[0];
    const probe=await run(counterArgs('/out/probe.json',8),22000);
    const probeData=await read('/out/probe.json');
    const probeSummary=summarizeRuntimeCounters(probeData,{counterStart:0,loadStart:Infinity,steadyStart:Infinity,traceStart:null,traceEnd:null,loadEnd:Infinity});
    if(![0,124,130].includes(probe.code)||!['cpu','gcHeap','threadPoolQueue'].every(key=>probeSummary.idle[key]?.count>0))throw new Error('Diagnostic counter attach not proven');
    profile.attached=true;
    profile.preflight=probeSummary.idle;
    // Verify Docker constraint as well as the actual cgroup v2 counters (when mounted).
    const inspected=docker('inspect','--format','{{.HostConfig.NanoCpus}}|{{.HostConfig.Memory}}',api).trim();
    if(inspected!=='1000000000|536870912')throw new Error('Unexpected API CPU/memory limits');
    profile.quotaVerified=true;
    profile.cgroupV2Available=Boolean(await cgroup());
    await run(['rm','-f','/out/probe.json','/out/counter.pid']);
    windows.counterStart=Date.now();
    counterPromise=run(counterArgs('/out/load.json',190),205000);
    await sleep(5000); // counters-only idle interval, before any player setup
    windows.loadStart=Date.now();
  };
  const observe=readProgress=>{reader=readProgress;};
  const steady=()=>{
    windows.steadyStart=Date.now();
    void cgroup().then(v=>steadyCpu=v);
    traceTimer=setTimeout(()=>{
      tracePromise=(async()=>{
        profile.trace.start=getSnapshot();
        if(profile.trace.start.phase!=='steady')return;
        windows.traceStart=Date.now();traceCpu=await cgroup();
        const trace=await run(['sh','-c','ulimit -f 65536; timeout -s INT -k 8 45 /tools/dotnet-trace collect --diagnostic-port "$1,connect" --profile dotnet-sampled-thread-time,dotnet-common --buffersize 32 --duration 00:00:00:25 --output /out/load.nettrace','sh',socket],55000);
        windows.traceEnd=Date.now();profile.trace.end=getSnapshot();traceEndCpu=await cgroup();
        profile.trace.durationMs=windows.traceEnd-windows.traceStart;
        if(trace.code!==0){profile.trace.status='capture-failed';return;}
        const report=await run(['/tools/dotnet-trace','report','/out/load.nettrace','topN','-n','12'],30000);
        profile.trace.methods=report.code===0?parseTraceTopN(report.stdout):[];
        profile.trace.status=profile.trace.methods.length?'collected':'summary-unavailable';
        await run(['rm','-f','/out/load.nettrace']);
      })().catch(()=>{profile.trace.status='capture-failed';});
    },5000);
  };
  const finish=()=>finished??=(async()=>{
    windows.loadEnd=Date.now();
    clearTimeout(traceTimer);
    const endCpu=await cgroup();
    // Signal just the dedicated timeout process, allowing the exporter to close JSON.
    if(counterPromise){
      await run(['sh','-c','if test -s /out/counter.pid; then p=$(cat /out/counter.pid); case "$p" in *[!0-9]*|"") exit 1;; esac; kill -TERM "$p" 2>/dev/null || true; fi']);
      await Promise.race([counterPromise,sleep(12000)]);
      try{profile.counters=summarizeRuntimeCounters(await read('/out/load.json'),windows);}catch{profile.counterStatus='unavailable-or-incomplete';}
    }
    await tracePromise;
    profile.cpuWindows={counterOnlySteady:cpuStatDelta(steadyCpu,traceCpu),trace:cpuStatDelta(traceCpu,traceEndCpu),wholeSteady:cpuStatDelta(steadyCpu,endCpu)};
    profile.windows=Object.fromEntries(Object.entries(windows).map(([k,v])=>[k,Number.isFinite(v)?v:null]));
    profile.end=getSnapshot();
    return profile;
  })();
  const cleanup=()=>{
    for(const action of [['rm','-f',side],['volume','rm',volume]])try{docker(...action);}catch{}
    try{
      const containers=docker('ps','-aq','--filter','name=^/'+side+'$').trim();
      const volumes=docker('volume','ls','--format','{{.Name}}','--filter','name='+volume).trim().split(/\r?\n/);
      return containers===''&&!volumes.includes(volume);
    }catch{return false;}
  };
  return {apiArgs,attach,observe,steady,finish,cleanup,cgroup,sampleProgress:getSnapshot,profile};
}

function summarizeReport(report){
  if(!report)return null;
  const s=report.scenarios?.[0]??{},o=report.observed??{};
  return {complete:report.complete,guardReason:report.guardReason??null,revision:report.revision,configuration:report.configuration,
    observed:{maxConcurrentRooms:o.maxConcurrentRooms,steadyDurationMs:o.steadyDurationMs,completedRounds:o.completedRounds,pendingOutbox:o.pendingOutbox},
    commands:s.commands,recoveries:s.recoveries,latencySummary:s.latencySummary,missingLatency:s.missingLatency,errors:s.errors,integrityViolations:s.integrityViolations,
    resourceSamples:(report.resources?.samples??[]).slice(0,80).map(x=>({elapsedMs:x.elapsedMs,apiCpuPercent:x.api?.cpuPercent??null,apiMemoryBytes:x.api?.memoryBytes??null,cgroup:x.cgroup??null,progress:x.progress??null})),
    profile:report.profile??null};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.LOAD_PROFILE_PR!=='118'||process.env.LOAD_DISPOSABLE!=='yes'||!sha.test(process.env.LOAD_HEAD_SHA??'')||!sha.test(process.env.DEPLOY_REVISION??''))throw new Error('Exact isolated PR profiling opt-in required');
  const results=[];
  for(const stage of profilerPlan()){
    const reportFile='load-profile-stage-'+stage.rooms+'.json';
    const proc=spawnSync(process.execPath,['scripts/test-load-recovery.mjs'],{stdio:'inherit',timeout:420000,killSignal:'SIGKILL',
      env:{...process.env,LOAD_ROOMS:String(stage.rooms),LOAD_DURATION_MS:String(stage.durationMs),LOAD_RAMP_MS:String(stage.rampMs),LOAD_SPIKE_ROOMS:'0',
        LOAD_GUARDED:'yes',LOAD_PROFILE:'yes',LOAD_QUIET_REPORT:'yes',LOAD_REPORT:reportFile}});
    let report=null;try{report=JSON.parse(readFileSync(reportFile,'utf8'));}catch{}
    const evidence=validateProfileEvidence(report?.profile,stage.rooms);
    const result={...stage,processExit:proc.status,profileEvidenceComplete:evidence,report:summarizeReport(report)};
    results.push(result);
    console.log('Profile evidence checkpoint: '+JSON.stringify({headSha:process.env.LOAD_HEAD_SHA,revision:process.env.DEPLOY_REVISION,results}));
    // 160-player diagnostic is permitted only after a safe completed 80-player workload and valid attach.
    if(!evidence||!report?.complete||proc.status!==0)break;
  }
  const diagnosticComplete=results.length===2&&results.every(x=>x.profileEvidenceComplete);
  console.log('Profile diagnostic result: '+JSON.stringify({headSha:process.env.LOAD_HEAD_SHA,revision:process.env.DEPLOY_REVISION,diagnosticComplete,
    workloadComplete:results.length===2&&results.every(x=>x.report?.complete),results}));
  if(!diagnosticComplete||!results.every(x=>x.report?.complete))process.exitCode=1;
}

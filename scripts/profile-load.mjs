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
export function parseCpuStat(text,quota,expectedCpu=1){
  const [capacity,period]=quota.trim().split(/\s+/).map(Number);
  if(!Number.isSafeInteger(capacity)||!Number.isSafeInteger(period)||![1,2].includes(expectedCpu)||capacity!==period*expectedCpu||period<=0)throw new Error('Unexpected CPU quota');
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

const socketPattern=/^\/diag\/dotnet-diagnostic-\d+-\d+-socket$/;
const sidecarOutputBudget=64*1024*1024;
const counterOutputBudget=1024*1024;
const traceOutputBudget=32*1024*1024;
const printEffectiveLimit="awk '/^Max file size[[:space:]]/ {print; found=1} END {if(!found) exit 1}' /proc/self/limits || exit 125; ";
export function parseFileLimit(output){
  const rows=String(output??'').split(/\r?\n/).filter(line=>/^Max file size[ \t]/.test(line));
  if(rows.length!==1)return null;
  const match=rows[0].match(/^Max file size\s+(\d+|unlimited)\s+(\d+|unlimited)\s+bytes\s*$/);
  if(!match)return null;
  const limit=token=>token==='unlimited'?token:Number(token);
  const softBytes=limit(match[1]),hardBytes=limit(match[2]);
  if([softBytes,hardBytes].some(x=>x!=='unlimited'&&(!Number.isSafeInteger(x)||x<0)))return null;
  if(hardBytes!=='unlimited'&&(softBytes==='unlimited'||softBytes>hardBytes))return null;
  return {softBytes,hardBytes};
}
export function fileLimitAllows(limit,bytes){
  return Boolean(limit)&&Number.isSafeInteger(bytes)&&bytes>0&&[limit.softBytes,limit.hardBytes].every(x=>x==='unlimited'||(Number.isSafeInteger(x)&&x>=bytes));
}
export function boundedOutputSize(text,maxBytes){
  if(!/^[0-9]+$/.test(String(text).trim()))throw new Error('Invalid isolated output size');
  const size=Number(String(text).trim());
  if(!Number.isSafeInteger(size)||size<=0||size>maxBytes)throw new Error('Isolated output outside bounded size');
  return size;
}
export function counterCollectArgs(socket,output,seconds,{legacyLimit=false}={}){
  if(!socketPattern.test(socket)||!/^\/out\/(?:probe|load)\.json$/.test(output)||!Number.isInteger(seconds)||seconds<8||seconds>180||typeof legacyLimit!=='boolean'||(legacyLimit&&output!=='/out/probe.json'))throw new Error('Invalid isolated counter configuration');
  const duration='00:00:'+String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  return ['sh','-c','ulimit -c 0; '+(legacyLimit?'ulimit -f 8192 || exit 125; ':'')+printEffectiveLimit+
    'exec timeout -k 10 "$1" /tools/dotnet-counters collect --duration "$2" --diagnostic-port "$3,connect" --refresh-interval 2 --counters "$4" --format json --output "$5"',
    'sh',String(seconds+30),duration,socket,selected,output];
}
export function traceCollectArgs(socket){
  if(!socketPattern.test(socket))throw new Error('Invalid isolated trace socket');
  return ['sh','-c','ulimit -c 0; '+printEffectiveLimit+
    'exec timeout -s INT -k 8 45 /tools/dotnet-trace collect --diagnostic-port "$1,connect" --profile dotnet-sampled-thread-time,dotnet-common --buffersize 32 --duration 00:00:00:25 --output /out/load.nettrace','sh',socket];
}
export function classifyLimitComparison(low,normal,control){
  if(normal?.exitCode!==0||normal.samplesVerified!==true||!fileLimitAllows(normal.limit,sidecarOutputBudget))return 'inconclusive';
  if(low?.exitCode===0&&low.samplesVerified===true)return 'legacy-limit-not-reproduced';
  const finite=low?.limit?.softBytes;
  if(low?.exitCode===153&&Number.isSafeInteger(finite)&&finite>0&&finite<sidecarOutputBudget){
    return control?.exitCode===153&&control.limit?.softBytes===finite&&control.bytes===finite?
      'low-limit-failure-normal-pass-with-control':'low-limit-failure-normal-pass-without-control';
  }
  return 'inconclusive';
}
export function counterFailureReason(result){
  if(result?.code===0)return null;
  if(result?.code===153||result?.signal==='SIGXFSZ')return 'collector-file-limit-suspected';
  if(result?.errorKind==='output-limit')return 'collector-output-limit';
  if(result?.killed||[124,137].includes(result?.code))return 'collector-timeout';
  const detail=(String(result?.stderr??'')+' '+String(result?.stdout??'')).slice(0,8192);
  if(/(?:\/out\/|output file|write file|write to file).*(?:denied|unauthori[sz]ed|read.only|no space|failed)|(?:unauthori[sz]ed|permission denied|read.only|no space|could not write|failed to write).*\/out\//i.test(detail))return 'collector-write';
  if(result?.code===3||/unrecognized command|unrecognized argument|unmatched argument|cannot parse argument|invalid argument|error parsing --counters|not a valid output format|only one of the --|must specify either --/i.test(detail))return 'collector-arguments';
  if(result?.code===1||/failed to connect|unable to connect|diagnostic port|diagnostics server|target process|permission denied|socket.*not found/i.test(detail))return 'collector-attach';
  if(result?.code===2)return 'collector-tracing';
  if(result?.code===4)return 'collector-platform';
  return 'collector-failed';
}
export function counterHelpSupported(result){
  return result?.code===0&&['--duration','--diagnostic-port','--format','--output','--refresh-interval','--counters'].every(flag=>result.stdout?.includes(flag));
}
export function validateCounterDocument(document,start,end){
  if(!Array.isArray(document?.Events)||!document.Events.length||document.Events.length>10000)return {reason:'collector-format'};
  const summary=summarizeRuntimeCounters(document,{counterStart:start,loadStart:Infinity,steadyStart:Infinity,traceStart:null,traceEnd:null,loadEnd:end}).idle;
  const required=['cpu','gcHeap','threadPoolQueue'];
  const timestamps=Object.fromEntries(required.map(k=>[k,new Set()]));
  for(const row of document.Events){
    if(row?.provider!=='System.Runtime'||typeof row.name!=='string'||!Number.isFinite(row.value)||row.value<0)continue;
    const k=counters.find(([,re])=>re.test(row.name))?.[0];
    const time=Date.parse(row.timestamp);
    if(Object.hasOwn(timestamps,k)&&Number.isFinite(time)&&time>=start&&time<=end)timestamps[k].add(time);
  }
  if(!required.every(k=>timestamps[k].size>=2&&summary[k]?.count>=2))return {reason:'collector-samples-insufficient'};
  return {reason:null,summary};
}
const preflightError=reason=>Object.assign(new Error('Isolated profiler preflight failed: '+reason),{diagnosticReason:reason});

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
  return profile?.attached===true&&profile.quotaVerified===true&&profile.preflightCheck?.status==='passed'&&profile.counterStatus==='collected'&&profile.counterExitCode===0&&profile.trace?.status==='collected'&&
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
    try{const r=await exec('docker',['exec',side,...args],{encoding:'utf8',timeout,maxBuffer:1024*1024});return {code:0,stdout:r.stdout,stderr:r.stderr};}
    catch(error){return {code:Number.isInteger(error.code)?error.code:null,stdout:typeof error.stdout==='string'?error.stdout.slice(0,8192):'',stderr:typeof error.stderr==='string'?error.stderr.slice(0,8192):'',
      killed:error.killed===true,signal:['SIGXFSZ','SIGKILL','SIGTERM','SIGINT'].includes(error.signal)?error.signal:null,errorKind:error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'output-limit':null};}
  };
  const outputSize=async(path,maxBytes)=>{
    if(!/^\/out\/(?:probe\.json|load\.json|load\.nettrace|file-limit-control\.bin)$/.test(path))throw preflightError('collector-format');
    const exists=await run(['test','-f',path]);
    if(exists.code!==0)throw preflightError(exists.killed?'collector-timeout':'collector-output-missing');
    const readable=await run(['test','-r',path]);
    if(readable.code!==0)throw preflightError(readable.killed?'collector-timeout':'collector-output-unreadable');
    const nonempty=await run(['test','-s',path]);
    if(nonempty.code!==0)throw preflightError(nonempty.killed?'collector-timeout':'collector-output-empty');
    const stat=await run(['stat','-c','%s',path]);
    if(stat.code!==0)throw preflightError(stat.killed?'collector-timeout':'collector-output-unreadable');
    try{return boundedOutputSize(stat.stdout,maxBytes);}catch{throw preflightError('collector-output-limit');}
  };
  const read=async path=>{
    if(!/^\/out\/(?:probe|load)\.json$/.test(path))throw preflightError('collector-format');
    await outputSize(path,counterOutputBudget);
    const r=await run(['cat',path]);
    if(r.code!==0)throw preflightError(r.errorKind==='output-limit'?'collector-output-limit':r.killed?'collector-timeout':'collector-output-unreadable');
    let doc;
    try{doc=JSON.parse(r.stdout);}catch{throw preflightError('collector-format');}
    if(!Array.isArray(doc?.Events)||!doc.Events.length||doc.Events.length>10000)throw preflightError('collector-format');
    return doc;
  };
  const removeOutput=async(path)=>{
    const deleted=await run(['rm','-f',path]);
    const absent=await run(['test','!','-e',path]);
    if(deleted.code!==0||absent.code!==0)throw preflightError('collector-output-cleanup');
  };
  const inspectLimit=async()=>{
    const result=await run(['sh','-c',printEffectiveLimit+'exit 0']);
    return result.code===0?parseFileLimit(result.stdout):null;
  };
  const limitControl=async()=>{
    // Nine MiB is safely below the 64 MiB private tmpfs even if the legacy cap is not effective.
    const result=await run(['sh','-c','ulimit -c 0; ulimit -f 8192 || exit 125; '+printEffectiveLimit+
      'exec dd if=/dev/zero of=/out/file-limit-control.bin bs=1048576 count=9 status=none'],12000);
    const evidence={exitCode:result.code,signal:result.signal??null,limit:parseFileLimit(result.stdout),reason:counterFailureReason(result),bytes:null};
    try{evidence.bytes=await outputSize('/out/file-limit-control.bin',9*1024*1024);}catch(error){evidence.outputReason=error.diagnosticReason??'collector-format';}
    await removeOutput('/out/file-limit-control.bin');
    return evidence;
  };
  const probeCounters=async(socket,legacyLimit)=>{
    const started=Date.now();
    const result=await run(counterCollectArgs(socket,'/out/probe.json',12,{legacyLimit}),60000);
    const evidence={exitCode:result.code,signal:result.signal??null,limit:parseFileLimit(result.stdout),elapsedMs:Date.now()-started,
      reason:counterFailureReason(result),samplesVerified:false,outputBytes:null};
    if(evidence.reason)return {evidence};
    if(!evidence.limit||(!legacyLimit&&!fileLimitAllows(evidence.limit,sidecarOutputBudget)))return {evidence:{...evidence,reason:'collector-file-limit-unverified-or-low'}};
    try{
      evidence.outputBytes=await outputSize('/out/probe.json',counterOutputBudget);
      const document=await read('/out/probe.json');
      const validated=validateCounterDocument(document,started,Date.now());
      evidence.reason=validated.reason;
      evidence.samplesVerified=validated.reason===null;
      return {evidence,summary:validated.summary};
    }catch(error){return {evidence:{...evidence,reason:error.diagnosticReason??'collector-format'}};}
  };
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
  const attach=async()=>{
    const check={status:'pending',sidecarIdentityVerified:false,outputWritable:false,toolVersionVerified:false,helpVerified:false,socketVerified:false,exitCode:null};
    profile.preflightCheck=check;
    let phase='collector-attach';
    try{
      if(docker('exec',api,'id','-u').trim()!==uid||docker('exec',api,'id','-g').trim()!==gid)throw preflightError('collector-identity');
      docker('run','-d','--name',side,'--network','none','--user',uid+':'+gid,'--cap-drop','ALL','--security-opt','no-new-privileges','--memory','512m','--cpus','1','--read-only',
        '--tmpfs','/tmp:rw,nosuid,nodev,size=16m,uid='+uid+',gid='+gid,'--tmpfs','/out:rw,nosuid,nodev,size=64m,uid='+uid+',gid='+gid,
        '--mount','source='+volume+',target=/diag,readonly','-e','DOTNET_CLI_HOME=/tmp','-e','HOME=/tmp','--entrypoint','sh',sidecarImage,'-c','sleep 900');
      phase='collector-identity';
      if(docker('exec',side,'id','-u').trim()!==uid||docker('exec',side,'id','-g').trim()!==gid)throw preflightError('collector-identity');
      check.sidecarIdentityVerified=true;
      phase='collector-write';
      const writable=await run(['sh','-c','set -eu; printf %s probe > /out/write-probe; test "$(cat /out/write-probe)" = probe; rm /out/write-probe']);
      if(writable.code!==0)throw preflightError(writable.killed?'collector-timeout':'collector-write');
      check.outputWritable=true;
      phase='collector-arguments';
      const version=await run(['/tools/dotnet-counters','--version'],15000);
      if(version.code!==0||!version.stdout.includes(toolVersion))throw preflightError(version.killed?'collector-timeout':'collector-arguments');
      check.toolVersionVerified=true;
      const help=await run(['/tools/dotnet-counters','collect','--help'],15000);
      if(!counterHelpSupported(help))throw preflightError(help.killed?'collector-timeout':'collector-arguments');
      check.helpVerified=true;
      phase='collector-attach';
      const found=await run(['find','/diag','-maxdepth','1','-type','s','-name','dotnet-diagnostic-*-socket']);
      const sockets=found.stdout.trim().split(/\r?\n/);
      if(found.code!==0||sockets.length!==1||!socketPattern.test(sockets[0]))throw preflightError(found.killed?'collector-timeout':'collector-attach');
      socket=sockets[0];check.socketVerified=true;
      phase='collector-file-limit-unverified-or-low';
      check.inheritedFileLimit=await inspectLimit();
      if(!fileLimitAllows(check.inheritedFileLimit,sidecarOutputBudget))throw preflightError(phase);
      // Run the independent capped synthetic control and one legacy-limit collector only
      // in the first (80-player) container, before any player exists.
      if(process.env.LOAD_ROOMS==='20'){
        check.limitControl=await limitControl();
        const low=await probeCounters(socket,true);
        check.legacyCollector=low.evidence;
        await removeOutput('/out/probe.json');
        await sleep(1000); // let an abruptly exited collector release its local session
      }
      const normal=await probeCounters(socket,false);
      check.normalCollector=normal.evidence;
      check.exitCode=normal.evidence.exitCode;
      check.elapsedMs=normal.evidence.elapsedMs;
      check.limitComparison=check.legacyCollector?classifyLimitComparison(check.legacyCollector,normal.evidence,check.limitControl):'normal-probe-only';
      if(normal.evidence.reason||!normal.evidence.samplesVerified)throw preflightError(normal.evidence.reason??'collector-samples-insufficient');
      profile.attached=true;
      profile.preflight=normal.summary;
      phase='collector-quota';
      const inspected=docker('inspect','--format','{{.HostConfig.NanoCpus}}|{{.HostConfig.Memory}}',api).trim();
      if(inspected!=='1000000000|536870912')throw preflightError('collector-quota');
      profile.quotaVerified=true;
      profile.cgroupV2Available=Boolean(await cgroup());
      await removeOutput('/out/probe.json');
      check.status='passed';
      console.log('Profiler preflight: '+JSON.stringify(check));
      windows.counterStart=Date.now();
      // Finish naturally after the early steady trace, before a normal recovery phase.
      // If a guard aborts early, wait for native export while the isolated API still exists.
      const seconds=process.env.LOAD_ROOMS==='20'?105:135;
      counterPromise=run(counterCollectArgs(socket,'/out/load.json',seconds),(seconds+48)*1000);
      await sleep(5000);
      windows.loadStart=Date.now();
    }catch(error){
      check.status='failed';check.reason=error?.diagnosticReason??phase;
      console.log('Profiler preflight: '+JSON.stringify(check));
      throw preflightError(check.reason);
    }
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
        const trace=await run(traceCollectArgs(socket),55000);
        windows.traceEnd=Date.now();profile.trace.end=getSnapshot();traceEndCpu=await cgroup();
        profile.trace.durationMs=windows.traceEnd-windows.traceStart;
        profile.trace.exitCode=trace.code;
        profile.trace.fileLimit=parseFileLimit(trace.stdout);
        if(trace.code!==0){profile.trace.status=counterFailureReason(trace)==='collector-file-limit-suspected'?'capture-file-limit-suspected':'capture-failed';return;}
        if(!fileLimitAllows(profile.trace.fileLimit,sidecarOutputBudget)){profile.trace.status='capture-limit-unverified-or-low';return;}
        try{profile.trace.outputBytes=await outputSize('/out/load.nettrace',traceOutputBudget);}
        catch{profile.trace.status='capture-output-outside-bound';return;}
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
    // Wait for native finite duration and normal exporter Stop; never treat a timeout as successful.
    if(counterPromise){
      const collected=await counterPromise;
      profile.counterExitCode=collected.code;
      profile.counterFileLimit=parseFileLimit(collected.stdout);
      const failed=counterFailureReason(collected)??(!fileLimitAllows(profile.counterFileLimit,sidecarOutputBudget)?'collector-file-limit-unverified-or-low':null);
      if(failed)profile.counterStatus=failed;
      else{
        try{
          profile.counters=summarizeRuntimeCounters(await read('/out/load.json'),windows);
          profile.counterStatus='collected';
        }catch(error){profile.counterStatus=error?.diagnosticReason??'collector-format';}
      }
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

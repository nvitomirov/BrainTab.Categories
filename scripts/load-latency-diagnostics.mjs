import {monitorEventLoopDelay} from 'node:perf_hooks';
import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';

const loadEvents=['GameStarted','RoundReviewStarted','ResultsReady','RoundStarted'];
const phases=['ramp','steady','recovery'];
const outboxEvents=['RoomLifecycle','GameStarted','PlayerJoined','AnswersSubmitted','RoundStarted','RoundReviewStarted','RoundReviewCompleted','ResultsReady','PlayerReady'];
const finite=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const integer=value=>Number.isSafeInteger(value)&&value>=0;
const maxRecords=50000;
const bucket=(eventNames,phaseNames,create)=>Object.fromEntries(eventNames.map(event=>[event,Object.fromEntries(phaseNames.map(phase=>[phase,create()]))]));
export function createEventReceiptDiagnostics(summarize){
  const groups=bucket(loadEvents,phases.slice(0,2),()=>({samples:[],missingMeasured:0,missingUnmeasured:0,excluded:0}));
  let count=0,missing=0,unclassified=0,overflow=0;
  return {
    record(event,phase,ms,measured){
      if(!loadEvents.includes(event)||!phases.slice(0,2).includes(phase)||typeof measured!=='boolean'||(ms!==null&&!finite(ms))){unclassified++;return;}
      const g=groups[event][phase];
      if(ms===null){missing++;g[measured?'missingMeasured':'missingUnmeasured']++;return;}
      if(!measured){g.excluded++;return;}
      if(count>=maxRecords){overflow++;return;}
      g.samples.push(ms);count++;
    },
    summary(aggregateCount,aggregateMissing){
      return {basis:'trigger-before-HTTP to individual Node SignalR receipt; deadline receipt excluded from timed samples',
        count,missing,unclassified,overflow,reconciled:count===aggregateCount&&missing===aggregateMissing&&unclassified===0&&overflow===0,
        groups:Object.fromEntries(loadEvents.map(event=>[event,Object.fromEntries(phases.slice(0,2).map(phase=>{
          const g=groups[event][phase];return [phase,{latency:summarize(g.samples),missingMeasured:g.missingMeasured,missingUnmeasured:g.missingUnmeasured,excluded:g.excluded}];
        }))]))};
    }
  };
}
export function summarizeLoopHistogram(hist){
  const count=integer(hist.count)?hist.count:0;
  const ms=q=>{const n=count?hist.percentile(q)/1000000:null;return finite(n)?n:null;};
  return {count,p50Ms:ms(50),p95Ms:ms(95),p99Ms:ms(99)};
}
export function createPhaseDiagnostics(){
  const histogram=monitorEventLoopDelay({resolution:20});
  const windows={};let phase=null;
  function finish(){
    if(phase===null)return;
    const endEpochMs=Date.now();
    histogram.disable();
    windows[phase].endEpochMs=endEpochMs;
    windows[phase].eventLoopDelay=summarizeLoopHistogram(histogram);
    phase=null;
  }
  return {change(next){
    finish();
    if(!phases.includes(next)||windows[next])return;
    phase=next;windows[phase]={startEpochMs:Date.now(),endEpochMs:null,eventLoopDelay:null};
    histogram.reset();histogram.enable();
  },finish,summary:()=>({resolutionMs:20,windows,basis:'Node event-loop delay histogram; not per-event causal latency'})};
}
export const outboxBacklogSql="SELECT count(*),COALESCE(GREATEST(0, EXTRACT(EPOCH FROM (now()-min(occurred_at)))*1000),0)::bigint FROM outbox_messages WHERE processed_at IS NULL AND invalid_at IS NULL";
export function parseOutboxBacklogSample(value){
  const m=String(value).trim().match(/^(\d+)\|(\d+)$/);
  if(!m)return null;
  const pending=Number(m[1]),oldestAgeMs=Number(m[2]);
  return integer(pending)&&integer(oldestAgeMs)&&(pending>0||oldestAgeMs===0)?{pending,oldestAgeMs}:null;
}
export function summarizeDatabaseDiagnostics(samples,summarize){
  const grouped=Object.fromEntries(phases.map(phase=>[phase,{connections:[],locks:[],pending:[],ages:[],activityMissing:0,backlogMissing:0}]));
  let crossPhaseSamples=0;
  for(const s of samples??[]){
    const phase=s.progressBefore?.phase;
    if(!phases.includes(phase)||phase!==s.progressAfter?.phase){crossPhaseSamples++;continue;}
    const g=grouped[phase],a=s.databaseActivity,b=s.databaseOutbox;
    if(integer(a?.connections)&&integer(a?.lockWaiters)&&a.lockWaiters<=a.connections){g.connections.push(a.connections);g.locks.push(a.lockWaiters);}else g.activityMissing++;
    if(integer(b?.pending)&&integer(b?.oldestAgeMs)&&(b.pending>0||b.oldestAgeMs===0)){g.pending.push(b.pending);g.ages.push(b.oldestAgeMs);}else g.backlogMissing++;
  }
  return {basis:'sampled disposable PostgreSQL sessions/lock waiters and pending non-invalid Outbox rows; not lock incidents or wait duration',
    crossPhaseSamples,connectionAcquisition:{available:false,reason:'existing in-process acquisition histogram has no exporter in this image'},
    phases:Object.fromEntries(phases.map(phase=>{
      const g=grouped[phase];return [phase,{connections:summarize(g.connections),lockWaiters:summarize(g.locks),lockSamplesNonzero:g.locks.filter(x=>x>0).length,activityMissing:g.activityMissing,
        backlogPending:summarize(g.pending),backlogOldestAgeMs:summarize(g.ages),backlogMissing:g.backlogMissing}];
    }))};
}
function phaseFor(windows,epochMs){
  return phases.find(phase=>Number.isFinite(windows[phase]?.startEpochMs)&&Number.isFinite(windows[phase]?.endEpochMs)&&
    epochMs>=windows[phase].startEpochMs&&epochMs<windows[phase].endEpochMs);
}
export function createOutboxLogDiagnostics(windows,revision,summarize){
  const timingFields=['transactionOpenMs','claimMs','preClaimMs','queueAgeMs'];
  const dispatchFields=['ageMs','durationMs',...timingFields];
  const groups=bucket(outboxEvents,phases,()=>Object.fromEntries(dispatchFields.map(field=>[field,[]])));
  const samplerGroups=Object.fromEntries(phases.map(phase=>[phase,{timestamps:[],pending:[],oldestAgeMs:[],durationMs:[],failures:0}]));
  const timingMissing=Object.fromEntries(timingFields.map(field=>[field,0]));
  let count=0,invalidCount=0,overflow=0,samplerCount=0,samplerInvalidCount=0;
  return {line(line){
    let obj;
    try{obj=JSON.parse(line);}catch{return;}
    const sampler=obj?.SourceContext==='BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxBacklogWorker'&&
      ['OutboxBacklogSampled','OutboxBacklogSampleFailed'].includes(obj.eventName);
    if(!sampler&&(obj?.eventName!=='OutboxMessageDispatched'||obj.SourceContext!=='BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxDispatcher'))return;
    const epoch=Date.parse(obj['@t']),phase=phaseFor(windows,epoch);
    if(sampler){
      if(obj.processRole!=='api'||obj.revision!==revision||!phase){samplerInvalidCount++;return;}
      if(samplerCount+count>=maxRecords){overflow++;return;}
      const g=samplerGroups[phase];
      if(obj.eventName==='OutboxBacklogSampleFailed'){g.failures++;samplerCount++;return;}
      if(!integer(obj.pendingCount)||!finite(obj.oldestAgeMs)||!finite(obj.durationMs)){samplerInvalidCount++;return;}
      g.timestamps.push(epoch);g.pending.push(obj.pendingCount);g.oldestAgeMs.push(obj.oldestAgeMs);g.durationMs.push(obj.durationMs);samplerCount++;return;
    }
    if(obj.processRole!=='api'||obj.revision!==revision||!outboxEvents.includes(obj.outboxEventType)||!phase||!finite(obj.ageMs)||!finite(obj.durationMs)){invalidCount++;return;}
    if(count+samplerCount>=maxRecords){overflow++;return;}
    const g=groups[obj.outboxEventType][phase];g.ageMs.push(obj.ageMs);g.durationMs.push(obj.durationMs);
    for(const field of timingFields){if(finite(obj[field]))g[field].push(obj[field]);else timingMissing[field]++;}
    count++;
  },summary(complete,reason){
    return {available:count>0,complete:complete&&overflow===0,reason:overflow?'record-limit':reason??(count?'none':'no-valid-dispatch-logs'),count,invalidCount,overflow,
      basis:'existing sanitized successful Outbox dispatch age/duration plus candidate transaction open, claim, pre-claim and occurred-to-claim age; server wall-time phase, not paired per-client receipt; transaction open includes connection acquisition and BEGIN, queue age includes retry deferral',
      timingMissing,
      groups:Object.fromEntries(outboxEvents.map(event=>[event,Object.fromEntries(phases.map(phase=>{
        const g=groups[event][phase];return [phase,Object.fromEntries(dispatchFields.map(field=>[field,summarize(g[field])]))];
      }))])),
      backlogSampler:{count:samplerCount,invalidCount:samplerInvalidCount,phases:Object.fromEntries(phases.map(phase=>{
        const g=samplerGroups[phase],times=[...g.timestamps].sort((a,b)=>a-b);
        return [phase,{samples:g.timestamps.length,failures:g.failures,pending:summarize(g.pending),oldestAgeMs:summarize(g.oldestAgeMs),
          durationMs:summarize(g.durationMs),successSpacingMs:summarize(times.slice(1).map((t,i)=>t-times[i]))}];
      }))}};
  }};
}
// Disposable container only. Stream bounded snippets privately into the allowlisted aggregate, never retain or print raw lines.
export async function collectOutboxLogs(api,windows,revision,summarize){
  const d=createOutboxLogDiagnostics(windows,revision,summarize);
  const starts=phases.map(p=>windows[p]?.startEpochMs).filter(Number.isFinite),ends=phases.map(p=>windows[p]?.endEpochMs).filter(Number.isFinite);
  if(!/^categories-load-[0-9a-f-]{12}-api$/.test(api)||!starts.length||!ends.length||Math.max(...ends)<=Math.min(...starts))return d.summary(false,'invalid-log-window');
  return new Promise(resolve=>{
    let bytes=0,reason=null,child;
    try{child=spawn('docker',['logs','--since',new Date(Math.min(...starts)).toISOString(),'--until',new Date(Math.max(...ends)).toISOString(),api],{stdio:['ignore','pipe','pipe']});}
    catch{resolve(d.summary(false,'log-launch-failed'));return;}
    let done=false;
    const finish=(complete,why)=>{if(done)return;done=true;clearTimeout(timer);resolve(d.summary(complete,why));};
    const abort=why=>{if(reason)return;reason=why;child.kill('SIGKILL');finish(false,reason);};
    const timer=setTimeout(()=>abort('log-timeout'),15000);
    function consume(stream){
      const decoder=new StringDecoder('utf8');let fragment='';
      stream.on('data',chunk=>{
        if(done)return;
        bytes+=chunk.length;if(bytes>64*1024*1024){abort('log-byte-limit');return;}
        const lines=(fragment+decoder.write(chunk)).split(/\r?\n/);fragment=lines.pop();
        if(fragment.length>65536||lines.some(l=>l.length>65536)){abort('log-line-limit');return;}
        for(const line of lines)d.line(line);
      });
      stream.on('end',()=>{if(!done){fragment+=decoder.end();if(fragment.length>65536)abort('log-line-limit');else if(fragment)d.line(fragment);}});
    }
    consume(child.stdout);consume(child.stderr);
    child.on('error',()=>finish(false,'log-launch-failed'));
    child.on('close',code=>finish(code===0&&!reason,reason??(code===0?null:'log-process-failed')));
  });
}

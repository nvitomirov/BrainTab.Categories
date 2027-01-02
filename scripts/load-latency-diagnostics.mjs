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
  const groups=bucket(outboxEvents,phases,()=>({ageMs:[],durationMs:[]}));
  let count=0,invalidCount=0,overflow=0;
  return {line(line){
    let obj;
    try{obj=JSON.parse(line);}catch{return;}
    if(obj?.eventName!=='OutboxMessageDispatched'||obj.SourceContext!=='BrainTab.Categories.Infrastructure.Persistence.Outbox.OutboxDispatcher')return;
    const phase=phaseFor(windows,Date.parse(obj['@t']));
    if(obj.processRole!=='api'||obj.revision!==revision||!outboxEvents.includes(obj.outboxEventType)||!phase||!finite(obj.ageMs)||!finite(obj.durationMs)){invalidCount++;return;}
    if(count>=maxRecords){overflow++;return;}
    const g=groups[obj.outboxEventType][phase];g.ageMs.push(obj.ageMs);g.durationMs.push(obj.durationMs);count++;
  },summary(complete,reason){
    return {available:count>0,complete:complete&&overflow===0,reason:overflow?'record-limit':reason??(count?'none':'no-valid-dispatch-logs'),count,invalidCount,overflow,
      basis:'existing sanitized successful Outbox dispatch log age since OccurredAt and duration after claim through commit; grouped by server log wall-time window, not paired per-client receipt',
      groups:Object.fromEntries(outboxEvents.map(event=>[event,Object.fromEntries(phases.map(phase=>{
        const g=groups[event][phase];return [phase,{ageMs:summarize(g.ageMs),durationMs:summarize(g.durationMs)}];
      }))]))};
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

// Only an explicit PR-scoped replay can turn on the extra disposable DB query.
const lockEnduranceInputs = {
  LOAD_LOCK_DIAGNOSTICS:'yes',LOAD_LOCK_DIAGNOSTICS_PR:'118',LOAD_DISPOSABLE:'yes',
  LOAD_GUARDED:'yes',LOAD_MANUAL_CPUS:'2',LOAD_ROOMS:'100',LOAD_RAMP_MS:'600000',
  LOAD_DURATION_MS:'1800000',LOAD_SPIKE_ROOMS:'0',LOAD_SPIKE_DURATION_MS:'30000'
};
export function lockDiagnosticsConfig(env){
  if(env.LOAD_LOCK_DIAGNOSTICS===undefined && env.LOAD_LOCK_DIAGNOSTICS_PR===undefined)return false;
  if(Object.entries(lockEnduranceInputs).some(([k,v])=>env[k]!==v))
    throw new Error('Exact guarded endurance lock diagnostics configuration required');
  return true;
}
const lockOperations=['unknown','room-row-lock','outbox-claim','outbox-update','outbox-other',
  'command-receipt','room-member','room-connection','round','room-other','advisory-lock','transaction-control','other'];
const sessionStates=['unknown','active','idle','idle in transaction','idle in transaction (aborted)','fastpath function call','disabled'];
const lockWaits=['unknown','transactionid','tuple','relation','advisory','virtualxid','object','page','extend','spectoken','userlock','frozenid'];
const sqlStrings=values=>values.map(x=>"'"+x+"'").join(',');
function operationSql(a){
  // Classification is performed in PostgreSQL. Raw statement text never leaves it.
  // A blocker can be idle in a transaction: its last statement is only a hint.
  return String.raw`CASE
    WHEN ${a}.pid IS NULL OR ${a}.query IS NULL THEN 'unknown'
    WHEN ${a}.query ~* '\moutbox_messages\M' AND ${a}.query ~* '\mfor\s+update\M' THEN 'outbox-claim'
    WHEN ${a}.query ~* '\moutbox_messages\M' AND ${a}.query ~* '^\s*UPDATE\M' THEN 'outbox-update'
    WHEN ${a}.query ~* '\moutbox_messages\M' THEN 'outbox-other'
    WHEN ${a}.query ~* '\mrooms\M' AND ${a}.query ~* '\mfor\s+update\M' THEN 'room-row-lock'
    WHEN ${a}.query ~* '\mcommand_receipts\M' THEN 'command-receipt'
    WHEN ${a}.query ~* '\mroom_members\M' THEN 'room-member'
    WHEN ${a}.query ~* '\mroom_connections\M' THEN 'room-connection'
    WHEN ${a}.query ~* '\m(rounds|round_submissions|round_answers|round_votes)\M' THEN 'round'
    WHEN ${a}.query ~* '\mrooms\M' THEN 'room-other'
    WHEN ${a}.query ~* '\mpg_advisory(_xact)?_lock\M' THEN 'advisory-lock'
    WHEN ${a}.query ~* '^\s*(begin|commit|rollback)\M' THEN 'transaction-control'
    ELSE 'other'
  END`;
}
const stateSql=a=>`CASE WHEN ${a}.state IN (${sqlStrings(sessionStates)}) THEN ${a}.state ELSE 'unknown' END`;
const ageSql=(a,key)=>`CASE WHEN ${a}.${key} IS NULL THEN NULL ELSE GREATEST(0,FLOOR(EXTRACT(EPOCH FROM (clock_timestamp()-${a}.${key}))*1000))::bigint END`;
// At most four current waiters and four distinct reported blockers per waiter.
// A NULL blocker is distinct from a missing diagnostic; pid 0 can be a prepared transaction.
export const lockSnapshotSql=`WITH waiting AS MATERIALIZED (
  SELECT pid,query,state,wait_event,xact_start,query_start
  FROM pg_stat_activity
  WHERE datname=current_database() AND backend_type='client backend'
    AND pid<>pg_backend_pid() AND wait_event_type = 'Lock'
  ORDER BY query_start NULLS LAST,pid LIMIT 4
)
SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'waiterPid',w.pid,'waiterOperation',${operationSql('w')},'waiterState',${stateSql('w')},
  'waiterWait',CASE WHEN w.wait_event IN (${sqlStrings(lockWaits)}) THEN w.wait_event ELSE 'unknown' END,
  'waiterTxAgeMs',${ageSql('w','xact_start')},'waiterQueryAgeMs',${ageSql('w','query_start')},
  'blockerPid',p.pid,'blockerOperation',${operationSql('b')},'blockerState',${stateSql('b')},
  'blockerTxAgeMs',${ageSql('b','xact_start')},'blockerQueryAgeMs',${ageSql('b','query_start')}
) ORDER BY w.pid,p.pid),'[]'::jsonb)
FROM waiting w
LEFT JOIN LATERAL (SELECT DISTINCT pid FROM unnest(pg_blocking_pids(w.pid)) AS ids(pid)
  ORDER BY pid LIMIT 4) p ON true
LEFT JOIN pg_stat_activity b ON b.pid=p.pid AND b.datname=current_database() AND b.backend_type='client backend'`;
const lockRowKeys=['waiterPid','waiterOperation','waiterState','waiterWait','waiterTxAgeMs','waiterQueryAgeMs',
  'blockerPid','blockerOperation','blockerState','blockerTxAgeMs','blockerQueryAgeMs'];
const nullableAge=value=>value===null||integer(value);
export function parseLockSnapshot(value){
  let rows;
  try{rows=JSON.parse(String(value));}catch{return null;}
  if(!Array.isArray(rows)||rows.length>16)return null;
  for(const row of rows){
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==lockRowKeys.length||
       !lockRowKeys.every(k=>Object.hasOwn(row,k))||!integer(row.waiterPid)||row.waiterPid===0||
       !(row.blockerPid===null||integer(row.blockerPid))||
       !lockOperations.includes(row.waiterOperation)||!lockOperations.includes(row.blockerOperation)||
       !sessionStates.includes(row.waiterState)||!sessionStates.includes(row.blockerState)||!lockWaits.includes(row.waiterWait)||
       !['waiterTxAgeMs','waiterQueryAgeMs','blockerTxAgeMs','blockerQueryAgeMs'].every(k=>nullableAge(row[k])))
      return null;
  }
  const counts=new Map();
  for(const row of rows){
    counts.set(row.waiterPid,(counts.get(row.waiterPid)??0)+1);
    if(counts.size>4||counts.get(row.waiterPid)>4)return null;
  }
  return rows.map(row=>Object.fromEntries(lockRowKeys.map(k=>[k,row[k]])));
}
export function createLockDiagnostics(){
  const snapshots=[],limit=128;
  let positiveSamples=0,capturedSamples=0,vanishedSamples=0,unavailableSamples=0,omittedSamples=0;
  return {
    async observe(observation,read){
      const count=observation?.databaseActivity?.lockWaiters;
      if(!integer(count)||count===0)return;
      positiveSamples++;
      if(positiveSamples>limit){omittedSamples++;return;}
      let rows;
      try{rows=parseLockSnapshot(await read());}catch{rows=null;}
      if(rows===null){unavailableSamples++;return;}
      if(!rows.length){vanishedSamples++;return;}
      capturedSamples++;
      const phase=observation.progressAfter?.phase;
      snapshots.push({
        elapsedMs:finite(observation.elapsedMs)?observation.elapsedMs:null,
        phase:['idle','ramp','steady','recovery','finalizing'].includes(phase)?phase:'unknown',
        lockWaiters:count,rows
      });
    },
    summary:()=>({basis:'bounded secondary sample after positive lock-wait aggregate; current or last statement labels, not proven lock acquisition; ephemeral disposable PostgreSQL backend PIDs',
      positiveSamples,capturedSamples,vanishedSamples,unavailableSamples,omittedSamples,maxSnapshots:limit,
      snapshots})
  };
}

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { summarizeLatency } from './load-recovery.mjs';

const revisionPattern=/^[0-9a-f]{40}$/;
export const productionTrialLimits={cpu:1,memoryBytes:512*1024*1024};
export function stagedTrialPlan(){
  return [20,40,60,100].map(rooms=>({rooms,durationMs:rooms===100?1800000:120000,rampMs:rooms===100?300000:rooms*1000}));
}
const validSample=sample=>['api','database'].every(k=>sample?.[k] && ['cpuPercent','memoryBytes','memoryLimitBytes'].every(f=>Number.isFinite(sample[k][f])&&sample[k][f]>=0)&&sample[k].memoryLimitBytes>0) &&
  Number.isSafeInteger(sample?.databaseActivity?.connections)&&sample.databaseActivity.connections>=0&&Number.isSafeInteger(sample?.databaseActivity?.lockWaiters)&&sample.databaseActivity.lockWaiters>=0;
function validGuardSample(sample,apiCpuQuota,requireCgroup){
  if(!validSample(sample))return false;
  if(!requireCgroup)return true;
  const c=sample.cgroup,s=c?.statistics;
  return c?.cpuQuota===apiCpuQuota&&Number.isSafeInteger(c.periodUsec)&&c.periodUsec>0&&Number.isSafeInteger(c.quotaUsec)&&c.quotaUsec===apiCpuQuota*c.periodUsec&&
    ['usageUsec','periods','throttledPeriods','throttledUsec'].every(k=>Number.isSafeInteger(s?.[k])&&s[k]>=0)&&s.throttledPeriods<=s.periods;
}
export function createResourceGuard({apiCpuQuota=1,requireCgroup=false}={}){
  if(![1,2].includes(apiCpuQuota)||typeof requireCgroup!=='boolean')throw new Error('Invalid resource guard quota');
  const valid=s=>validGuardSample(s,apiCpuQuota,requireCgroup);
  const counts={}; let reason=null;
  const predicates={
    'missing-resource-telemetry':s=>!valid(s),
    'sustained-api-cpu':s=>valid(s)&&s.api.cpuPercent/apiCpuQuota>=95,
    'sustained-api-memory':s=>valid(s)&&s.api.memoryBytes/s.api.memoryLimitBytes>=.9,
    'sustained-database-locks':s=>valid(s)&&s.databaseActivity.lockWaiters>0
  };
  return {
    observe(sample){
      if(reason)return;
      for(const [key,predicate] of Object.entries(predicates)){
        counts[key]=predicate(sample)?(counts[key]??0)+1:0;
        if(counts[key]>=3){reason=key;break;}
      }
    },
    reason:()=>reason
  };
}

export function assessStage(stage,report,revision,{apiCpuQuota=productionTrialLimits.cpu,requireCgroup=false}={}){
  if(!report||report.complete!==true)return report?.guardReason||'missing-or-incomplete-report';
  if(report.revision!==revision)return 'wrong-revision';
  const c=report.configuration;
  if(c?.rooms!==stage.rooms||c?.durationMs!==stage.durationMs||c?.apiCpuLimit!==apiCpuQuota||c?.apiMemoryLimitBytes!==productionTrialLimits.memoryBytes)return 'wrong-stage-configuration';
  if(report.observed?.maxConcurrentRooms!==stage.rooms||(!Number.isFinite(report.observed?.steadyDurationMs)||report.observed.steadyDurationMs<stage.durationMs)||!(report.observed.completedRounds>=stage.rooms))return 'missing-steady-plateau';
  const s=report.scenarios?.[0];
  if(s?.complete!==true||!Array.isArray(s.errors)||s.errors.length||!Array.isArray(s.integrityViolations)||s.integrityViolations.length)return 'scenario-error';
  for(const key of ['commands','recoveries']){
    const g=s[key];
    if(!Number.isSafeInteger(g?.expected)||g.expected<=0||g.attempted!==g.expected||g.succeeded!==g.expected)return 'failed-or-missing-attempt';
  }
  let missedLatency = false;
  for(const [key,limit] of [['command',500],['event',2000],['transition',5000]]){
    const summary=s.latencySummary?.[key];
    if(!(summary?.count>0)||!Number.isFinite(summary.p95))return 'latency-target-or-evidence';
    if(summary.p95>limit) missedLatency = true;
  }
  if(!Array.isArray(s.transitionLatencyMs)||s.transitionLatencyMs.length!==s.latencySummary.transition.count||s.transitionLatencyMs.some(ms=>!Number.isFinite(ms)||ms>5000))return 'deadline-target-or-evidence';
  const samples=report.resources?.samples;
  const minimum=Math.max(2,Math.floor(stage.durationMs/15000));
  const valid=s=>validGuardSample(s,apiCpuQuota,requireCgroup);
  if(!Array.isArray(samples)||samples.filter(valid).length<minimum||samples.filter(valid).length/samples.length<.8)return 'missing-resource-telemetry';
  const guard=createResourceGuard({apiCpuQuota,requireCgroup});
  samples.forEach(s=>guard.observe(s));
  return guard.reason() ?? (missedLatency ? 'latency-target-or-evidence' : null);
}
function stageEvidence(report){
  if(!report)return null;
  const o=report.observed??{},s=report.scenarios?.[0]??{},samples=Array.isArray(report.resources?.samples)?report.resources.samples:[];
  const series=key=>samples.filter(validSample).map(sample=>sample[key].cpuPercent);
  const peak=key=>{const values=samples.filter(validSample).map(sample=>sample[key].memoryBytes);return values.length?Math.max(...values):null;};
  return {complete:report.complete,configuration:report.configuration,
    observed:{maxConcurrentRooms:o.maxConcurrentRooms,steadyDurationMs:o.steadyDurationMs,completedRounds:o.completedRounds,
      deadlineTransitions:o.deadlineTransitions,reconnectCohortSize:o.reconnectCohortSize,restart:o.restart,restartDurationMs:o.restartDurationMs,pendingOutbox:o.pendingOutbox,pendingOutboxDeliveryMs:o.pendingOutboxDeliveryMs},
    commands:s.commands,recoveries:s.recoveries,latencySummary:s.latencySummary,missingLatency:s.missingLatency,errors:s.errors,integrityViolations:s.integrityViolations,
    resources:{sampleCount:samples.length,missing:report.resources?.missing,apiCpuPercent:summarizeLatency(series('api')),databaseCpuPercent:summarizeLatency(series('database')),
      apiPeakMemoryBytes:peak('api'),databasePeakMemoryBytes:peak('database')},guardReason:report.guardReason??null};
}
export async function runStagedTrial({revision,headSha,execute,checkpoint,now=Date.now,deadlineMs}){
  if(!revisionPattern.test(revision)||!revisionPattern.test(headSha))throw new Error('Exact test-merge revision and PR head required');
  const started=now(), deadline=Math.min(deadlineMs??started+55*60000,started+55*60000);
  const report={schemaVersion:1,revision,headSha,complete:false,activeStage:null,stages:[],abortReason:null,
    limits:{...productionTrialLimits,runnerHardLimitMs:3600000},spike:'not-run-separate-test'};
  checkpoint(report);
  for(const stage of stagedTrialPlan()){
    const remaining=deadline-now();
    // Reserve startup, recovery, and cleanup; do not start a stage whose target cannot fit.
    if(remaining<stage.durationMs+stage.rampMs+240000){report.abortReason='insufficient-time-budget';break;}
    report.activeStage=stage.rooms;
    checkpoint(report);
    let result;
    try{result=await execute(stage,remaining);}
    catch{result={exitCode:null,report:null};}
    const reason=assessStage(stage,result?.report,revision)??(result?.exitCode===0?null:'stage-process-failed');
    report.stages.push({...stage,status:reason?'failed':'passed',reason,reportFile:result?.reportFile??null,
      evidence:stageEvidence(result?.report)});
    report.activeStage=null;
    if(reason){report.abortReason=reason;checkpoint(report);break;}
    checkpoint(report);
  }
  report.complete=report.stages.length===4&&report.stages.every(s=>s.status==='passed');
  if(!report.complete&&!report.abortReason)report.abortReason='incomplete';
  checkpoint(report);
  return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.env.LOAD_STAGED_PR!=='118'||process.env.LOAD_DISPOSABLE!=='yes')throw new Error('Staged trial requires exact PR and disposable acknowledgement');
  const started=Number(process.env.LOAD_JOB_STARTED_MS);
  if(!Number.isSafeInteger(started)||started> Date.now()||Date.now()-started>55*60000)throw new Error('Invalid job start time');
  const report=await runStagedTrial({
    revision:process.env.DEPLOY_REVISION,headSha:process.env.LOAD_HEAD_SHA,
    deadlineMs:started+55*60000,
    checkpoint:r=>{writeFileSync('load-report-staged.json',JSON.stringify(r,null,2)+'\n');console.log('Staged evidence checkpoint: '+JSON.stringify(r));},
    execute:(stage,remaining)=>{
      const reportFile='load-report-stage-'+stage.rooms+'.json';
      if(existsSync(reportFile))throw new Error('Stage report already exists');
      const proc=spawnSync(process.execPath,['scripts/test-load-recovery.mjs'],{
        stdio:'inherit',timeout:remaining,killSignal:'SIGKILL',
        env:{...process.env,LOAD_ROOMS:String(stage.rooms),LOAD_DURATION_MS:String(stage.durationMs),LOAD_RAMP_MS:String(stage.rampMs),
          LOAD_SPIKE_ROOMS:'0',LOAD_GUARDED:'yes',LOAD_QUIET_REPORT:'yes',LOAD_REPORT:reportFile}
      });
      let evidence=null;
      try{evidence=JSON.parse(readFileSync(reportFile,'utf8'));}catch{}
      return {exitCode:proc.status,report:evidence,reportFile:existsSync(reportFile)?reportFile:null};
    }
  });
  console.log(JSON.stringify(report,null,2));
  if(!report.complete)process.exitCode=1;
}

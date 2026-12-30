import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseCpuStat, cpuStatDelta } from './profile-load.mjs';
import { assessStage, productionTrialLimits } from './staged-load.mjs';
import { summarizeLatency } from './load-recovery.mjs';

const sha=/^[0-9a-f]{40}$/;
const imageId=/^sha256:[0-9a-f]{64}$/;
export function cpuComparisonPlan(){
  return [1,2].map(cpuQuota=>({cpuQuota,rooms:40,rampMs:40000,durationMs:120000,memoryBytes:productionTrialLimits.memoryBytes}));
}
export function cpuProgressionPlan(){
  return [60,100].map(rooms=>({cpuQuota:2,rooms,rampMs:rooms*1000,durationMs:120000,memoryBytes:productionTrialLimits.memoryBytes}));
}
const batchSizes = [1, 5, 10, 20];
const batchLane = batchSize => ({ ...cpuProgressionPlan()[0], batchSize });

export function comparisonConfig(env){
  if (env.LOAD_MANUAL_CPUS !== undefined && env.LOAD_MANUAL_CPUS !== '1') {
    const endurance = env.LOAD_ROOMS === '100' && env.LOAD_RAMP_MS === '600000' &&
      env.LOAD_DURATION_MS === '1800000' && env.LOAD_SPIKE_ROOMS === '0';
    const spike = env.LOAD_ROOMS === '50' && env.LOAD_RAMP_MS === '50000' &&
      env.LOAD_DURATION_MS === '120000' && env.LOAD_SPIKE_ROOMS === '100';
    if (env.LOAD_MANUAL_CPUS !== '2' || env.LOAD_DISPOSABLE !== 'yes' ||
        (!endurance && !spike) || env.LOAD_SPIKE_DURATION_MS !== '30000' ||
        env.LOAD_PROFILE === 'yes' || env.LOAD_CPU_COMPARISON === 'yes' ||
        env.LOAD_CPU_PROGRESSION === 'yes' || env.LOAD_OUTBOX_BATCH !== undefined ||
        env.LOAD_BATCH_PR !== undefined) {
      throw new Error('Expected an isolated two-CPU endurance or spike replay');
    }
    // Reuse the Docker and cgroup checks without changing manual workload failure handling.
    return { cpuQuota: 2 };
  }
  if (env.LOAD_OUTBOX_BATCH !== undefined || env.LOAD_BATCH_PR !== undefined) {
    const size = batchSizes.find(n => String(n) === env.LOAD_OUTBOX_BATCH);
    if (!size || env.LOAD_BATCH_PR !== '118' || env.LOAD_DISPOSABLE !== 'yes' || env.LOAD_GUARDED !== 'yes' ||
        env.LOAD_CPU_PROGRESSION === 'yes' || env.LOAD_CPU_COMPARISON === 'yes' || env.LOAD_PROFILE === 'yes' ||
        env.LOAD_ROOMS !== '60' || env.LOAD_DURATION_MS !== '120000' || env.LOAD_RAMP_MS !== '60000' ||
        env.LOAD_CPU_LIMIT !== '2' || env.LOAD_SPIKE_ROOMS !== '0')
      throw new Error('Exact isolated Outbox batch configuration required');
    return batchLane(size);
  }
  if(env.LOAD_CPU_PROGRESSION==='yes'){
    const lane=cpuProgressionPlan().find(x=>env.LOAD_ROOMS===String(x.rooms)&&env.LOAD_RAMP_MS===String(x.rampMs));
    if(env.LOAD_CPU_COMPARISON==='yes'||env.LOAD_CPU_PROGRESS_PR!=='118'||env.LOAD_DISPOSABLE!=='yes'||env.LOAD_GUARDED!=='yes'||
        !lane||env.LOAD_DURATION_MS!=='120000'||env.LOAD_SPIKE_ROOMS!=='0'||env.LOAD_CPU_LIMIT!=='2'||env.LOAD_PROFILE==='yes')
      throw new Error('Exact isolated two-CPU progression configuration required');
    return lane;
  }
  if(env.LOAD_CPU_COMPARISON!=='yes')return null;
  if(env.LOAD_CPU_COMPARE_PR!=='118'||env.LOAD_DISPOSABLE!=='yes'||env.LOAD_GUARDED!=='yes'||
      env.LOAD_ROOMS!=='40'||env.LOAD_RAMP_MS!=='40000'||env.LOAD_DURATION_MS!=='120000'||env.LOAD_SPIKE_ROOMS!=='0'||
      !['1','2'].includes(env.LOAD_CPU_LIMIT)||env.LOAD_PROFILE==='yes')throw new Error('Exact isolated CPU comparison configuration required');
  return cpuComparisonPlan()[Number(env.LOAD_CPU_LIMIT)-1];
}
export function parseComparisonCgroup(text,cpuQuota){
  if(![1,2].includes(cpuQuota))throw new Error('Invalid CPU comparison quota');
  const [quota,...stats]=String(text).trim().split(/\r?\n/);
  const statistics=parseCpuStat(stats.join('\n'),quota,cpuQuota);
  const [quotaUsec,periodUsec]=quota.trim().split(/\s+/).map(Number);
  return {quotaUsec,periodUsec,cpuQuota,statistics};
}
export function normalizeCpuPercent(raw,cpuQuota){
  return Number.isFinite(raw)&&raw>=0&&[1,2].includes(cpuQuota)?raw/cpuQuota:null;
}
const compatibleQuota=(x,cpu)=>x?.cpuQuota===cpu&&Number.isSafeInteger(x.periodUsec)&&x.periodUsec>0&&
  Number.isSafeInteger(x.quotaUsec)&&x.quotaUsec===cpu*x.periodUsec&&
  ['usageUsec','periods','throttledPeriods','throttledUsec'].every(k=>Number.isSafeInteger(x.statistics?.[k])&&x.statistics[k]>=0)&&
  x.statistics.throttledPeriods<=x.statistics.periods;
const steady=(x,rooms)=>x?.progressBefore?.phase==='steady'&&x.progressAfter?.phase==='steady'&&x.progressBefore.activeRooms===rooms&&x.progressAfter.activeRooms===rooms&&
  Number.isSafeInteger(x.progressAfter.commandsAttempted)&&x.progressAfter.commandsAttempted>=0;
function summarizeWindow(samples,cpuQuota,predicate){
  const observed=Array.isArray(samples)?samples.filter(x=>predicate(x)&&compatibleQuota(x.cgroup,cpuQuota)&&Number.isFinite(x.elapsedMs)&&normalizeCpuPercent(x.api?.cpuPercent,cpuQuota)!==null):[];
  if(observed.length<2)return null;
  const first=observed[0],last=observed.at(-1);
  if(observed.some((x,i)=>i>0&&(x.elapsedMs<=observed[i-1].elapsedMs||!cpuStatDelta(observed[i-1].cgroup.statistics,x.cgroup.statistics))))return null;
  const cgroupWindowMs=(last.cgroup.observedAtMonotonicMs??last.elapsedMs)-(first.cgroup.observedAtMonotonicMs??first.elapsedMs);
  const throughputWindowMs=(last.progressAfterElapsedMs??last.elapsedMs)-(first.progressAfterElapsedMs??first.elapsedMs);
  const delta=cpuStatDelta(first.cgroup.statistics,last.cgroup.statistics);
  const attemptedCommands=last.progressAfter.commandsAttempted-first.progressAfter.commandsAttempted;
  if(!delta||cgroupWindowMs<=0||throughputWindowMs<=0||attemptedCommands<0)return null;
  return {sampleCount:observed.length,windowMs:throughputWindowMs,cgroupWindowMs,attemptedCommands,attemptedCommandsPerSecond:attemptedCommands/(throughputWindowMs/1000),
    phases:[...new Set(observed.map(x=>x.progressAfter.phase))],cgroupDelta:delta,throttledPeriodPercent:delta.periods?100*delta.throttledPeriods/delta.periods:null,
    cgroupQuotaUtilizationPercent:100*delta.usageUsec/(cgroupWindowMs*1000*cpuQuota),
    dockerQuotaPercent:summarizeLatency(observed.map(x=>normalizeCpuPercent(x.api.cpuPercent,cpuQuota))),
    dockerRawPercent:summarizeLatency(observed.map(x=>x.api.cpuPercent))};
}
export function summarizeSteadyWindow(samples,cpuQuota,rooms){
  return summarizeWindow(samples,cpuQuota,x=>steady(x,rooms));
}
export function summarizeObservedWindow(samples,cpuQuota){
  return summarizeWindow(samples,cpuQuota,x=>['ramp','steady'].includes(x?.progressBefore?.phase)&&x.progressBefore.phase===x.progressAfter?.phase&&
    Number.isSafeInteger(x.progressAfter.commandsAttempted)&&x.progressAfter.commandsAttempted>=0);
}
function identityValid(lane,report,revision){
  const c=report?.configuration,x=report?.comparison;
  return report?.revision===revision&&c?.rooms===lane.rooms&&c.playersPerRoom===4&&c.spikeRooms===0&&
    c.durationMs===lane.durationMs&&c.rampMs===lane.rampMs&&c.apiCpuLimit===lane.cpuQuota&&c.apiMemoryLimitBytes===lane.memoryBytes&&
    Number.isSafeInteger(c.logicalCpus)&&c.logicalCpus>=lane.cpuQuota&&Number.isFinite(c.totalMemoryBytes)&&c.totalMemoryBytes>0&&
    x?.requestedCpu===lane.cpuQuota&&x.dockerNanoCpus===lane.cpuQuota*1000000000&&x.dockerMemoryBytes===lane.memoryBytes&&
    imageId.test(x.apiImageId??'')&&imageId.test(x.databaseImageId??'')&&x.connectionPoolMax===30&&x.profilerEnabled===false&&compatibleQuota(x.initialCgroup,lane.cpuQuota);
}
function matchingControls(a,b){
  return a?.comparison?.apiImageId===b?.comparison?.apiImageId&&a?.comparison?.databaseImageId===b?.comparison?.databaseImageId&&
    a?.configuration?.logicalCpus===b?.configuration?.logicalCpus&&a?.configuration?.totalMemoryBytes===b?.configuration?.totalMemoryBytes&&
    a?.configuration?.database===b?.configuration?.database&&a?.comparison?.connectionPoolMax===b?.comparison?.connectionPoolMax;
}
function safeLoadAbort(report){
  const s=report?.scenarios?.[0];
  if(report?.complete!==false||!Array.isArray(s?.integrityViolations)||s.integrityViolations.length||
      ![s.commands,s.recoveries].every(g=>Number.isSafeInteger(g?.attempted)&&Number.isSafeInteger(g.succeeded)&&Number.isSafeInteger(g.expected)&&g.succeeded>=0&&g.attempted>=g.succeeded&&g.expected>=g.attempted)||
      !Array.isArray(s.errors))return null;
  const generic=e=>e?.kind==='scenario'&&(e.reason==='one-or-more-rooms-failed'||(e.reason==='recovery-or-load-failed'&&e.stage==='baseline'&&!e.sqlState&&!Number.isInteger(e.exitCode)));
  const performance=e=>['commands','recoveries'].includes(e?.kind)&&['timeout','failed'].includes(e.reason)&&
    (e.status===undefined||[429,500,502,503,504].includes(e.status));
  if(!s.errors.every(e=>generic(e)||performance(e)))return null;
  if(['sustained-api-cpu','sustained-database-locks'].includes(report.guardReason))return 'capacity-aborted';
  if(report.guardReason==='scenario-error'&&s.errors.some(performance))return 'load-aborted';
  return null;
}
const maxNumeric=values=>{const n=values.filter(Number.isFinite);return n.length?Math.max(...n):null;};
function evidenceFor(lane,r){
  if(!r)return null;
  const s=r.scenarios?.[0]??{},o=r.observed??{},samples=Array.isArray(r.resources?.samples)?r.resources.samples:[];
  const series=key=>samples.map(x=>x[key]?.cpuPercent).filter(n=>Number.isFinite(n)&&n>=0);
  const cgroupSamples=samples.filter(x=>compatibleQuota(x.cgroup,lane.cpuQuota));
  return {configuration:r.configuration,comparison:r.comparison,
    observed:{maxConcurrentRooms:o.maxConcurrentRooms,steadyDurationMs:o.steadyDurationMs,completedRounds:o.completedRounds,
      commandsPerSecond:o.commandsPerSecond,elapsedMs:o.elapsedMs,reconnectCohortSize:o.reconnectCohortSize,restart:o.restart,
      restartDurationMs:o.restartDurationMs,pendingOutbox:o.pendingOutbox,pendingOutboxDeliveryMs:o.pendingOutboxDeliveryMs,deadlineTransitions:o.deadlineTransitions},
    commands:s.commands,recoveries:s.recoveries,latencySummary:s.latencySummary,missingLatency:s.missingLatency,errors:s.errors,integrityViolations:s.integrityViolations,
    resources:{samples:samples.length,cgroupSamples:cgroupSamples.length,missing:r.resources?.missing,
      rawDockerApiCpuPercent:summarizeLatency(series('api')),quotaNormalizedApiCpuPercent:summarizeLatency(series('api').map(n=>normalizeCpuPercent(n,lane.cpuQuota))),
      databaseCpuPercent:summarizeLatency(series('database')),apiPeakMemoryBytes:maxNumeric(samples.map(x=>x.api?.memoryBytes)),
      databasePeakMemoryBytes:maxNumeric(samples.map(x=>x.database?.memoryBytes)),peakDatabaseConnections:maxNumeric(samples.map(x=>x.databaseActivity?.connections)),
      peakDatabaseLockWaiters:maxNumeric(samples.map(x=>x.databaseActivity?.lockWaiters)),
      steadyWindow:summarizeSteadyWindow(samples,lane.cpuQuota,lane.rooms),observedLoadWindow:summarizeObservedWindow(samples,lane.cpuQuota)},
    appComponentMetrics:{available:false,reason:'in-process meters have no network exporter in this image; no instrumentation or exporter added'},
    ...(r.latencyDiagnostics?{latencyDiagnostics:r.latencyDiagnostics}:{})};
}
export async function runCpuComparison({revision,headSha,execute,checkpoint,now=Date.now,deadlineMs,mode='comparison'}){
  if(!['comparison','progression'].includes(mode)||!sha.test(revision)||!sha.test(headSha))throw new Error('Exact isolated CPU trial mode, revision and source head required');
  const started=now(),deadline=Math.min(deadlineMs??started+18*60000,started+18*60000);
  const output={schemaVersion:1,revision,headSha,mode,lanes:[],activeCpu:null,activeRooms:null,stopReason:null,bothWorkloadsComplete:false,bothTargetsPassed:false,
    matchingControls:false,interpretation:mode==='progression'?'short isolated plateaus only; no endurance, browser or hosted capacity conclusion':'observed windows only; no hosted capacity conclusion'};
  checkpoint(output);
  let first;
  for(const lane of mode==='progression'?cpuProgressionPlan():cpuComparisonPlan()){
    const remaining=deadline-now();
    if(remaining<lane.rampMs+lane.durationMs+180000){output.stopReason='insufficient-time-budget';break;}
    output.activeCpu=lane.cpuQuota;output.activeRooms=lane.rooms;checkpoint(output);
    let result;
    try{result=await execute(lane,Math.min(remaining,420000));}catch{result={exitCode:null,report:null};}
    const r=result?.report,identity=identityValid(lane,r,revision);
    const evidence=evidenceFor(lane,r);
    const cleanup=r?.comparison?.cleanup?.verified===true;
    const integrity=Array.isArray(r?.scenarios?.[0]?.integrityViolations)&&r.scenarios[0].integrityViolations.length===0;
    const assessment=identity?assessStage(lane,r,revision,{apiCpuQuota:lane.cpuQuota,requireCgroup:true}):'invalid-or-missing-lane-identity';
    const safeAbort=identity&&cleanup&&integrity&&result?.exitCode===1?safeLoadAbort(r):null;
    const complete=identity&&cleanup&&integrity&&r.complete===true&&result?.exitCode===0;
    const passed=complete&&!assessment&&Boolean(evidence?.resources.steadyWindow);
    let status=passed?'passed':safeAbort??(complete?'target-or-evidence-failed':'failed');
    const reason=passed?null:!identity?'invalid-or-missing-lane-identity':!cleanup?'cleanup-not-verified':!integrity?'integrity-not-verified':assessment??(complete?'missing-steady-cgroup-window':'lane-process-failed');
    output.lanes.push({...lane,status,reason,processExit:result?.exitCode??null,cleanupVerified:cleanup,workloadComplete:complete,targetsPassed:passed,evidence});
    output.activeCpu=null;output.activeRooms=null;
    if(output.lanes.length===1)first=r;
    else output.matchingControls=identity&&matchingControls(first,r);
    checkpoint(output);
    if(mode==='progression'&&!passed){output.stopReason=reason??'lane-safety-failure';break;}
    const safeCompleted=complete&&(!assessment||['latency-target-or-evidence','deadline-target-or-evidence'].includes(assessment))&&Boolean(evidence?.resources.steadyWindow);
    if(!safeAbort&&!safeCompleted){output.stopReason=reason??'lane-safety-failure';break;}
    if(output.lanes.length>1&&!output.matchingControls){output.stopReason='runner-or-image-controls-mismatch';break;}
  }
  output.bothWorkloadsComplete=output.lanes.length===2&&output.matchingControls&&output.lanes.every(x=>x.workloadComplete);
  output.bothTargetsPassed=output.bothWorkloadsComplete&&output.lanes.every(x=>x.targetsPassed);
  checkpoint(output);
  return output;
}
// Each size runs against fresh data on the same runner. A latency miss is an
// observation at fixed load and can never authorize a larger workload.
export async function runOutboxComparison({ revision, headSha, execute, checkpoint, now = Date.now, deadlineMs }) {
  if (!sha.test(revision) || !sha.test(headSha) || !Number.isSafeInteger(deadlineMs))
    throw new Error('Missing batch comparison identity or deadline');
  const result = { revision, headSha, lanes: [], stopReason: null, complete: false, allTargetsPassed: false };
  let first;
  for (const size of batchSizes) {
    const lane = batchLane(size);
    const remaining = deadlineMs - now();
    if (remaining < lane.rampMs + lane.durationMs + 180000) {
      result.stopReason = 'insufficient-time-budget';
      break;
    }
    const { exitCode, report } = await execute(lane, Math.min(remaining, 420000));
    const outbox = report?.comparison?.outbox;
    const assessment = assessStage(lane, report, revision, { apiCpuQuota: lane.cpuQuota, requireCgroup: true });
    const evidence = evidenceFor(lane, report);
    let stop = null;
    if (exitCode !== 0 || report?.guardReason || !identityValid(lane, report, revision) ||
        !report.comparison.cleanup?.verified || !evidence.resources.steadyWindow ||
        report.observed?.pendingOutbox !== 'one-held-message-processed-after-abrupt-restart')
      stop = 'incomplete-or-unsafe-run';
    else if (first && !matchingControls(first, report))
      stop = 'runner-or-image-controls-mismatch';
    else if (outbox?.limit !== size || outbox.largest !== size ||
        !Number.isSafeInteger(outbox.rows) || !Number.isSafeInteger(outbox.transactions) ||
        outbox.transactions < 1 || outbox.transactions > outbox.rows || outbox.rows > size * outbox.transactions)
      stop = 'unverified-batch-size';
    else if (assessment && (assessment !== 'latency-target-or-evidence' ||
        !['command', 'event', 'transition'].every(k => {
          const summary = evidence.latencySummary?.[k];
          return summary?.count > 0 && Number.isFinite(summary.p95);
        })))
      stop = assessment;
    const entry = { ...lane, targetsPassed: !stop && !assessment, reason: stop ?? assessment, evidence };
    result.lanes.push(entry);
    checkpoint(entry);
    if (stop) { result.stopReason = stop; break; }
    first ??= report;
  }
  result.complete = !result.stopReason && result.lanes.length === batchSizes.length;
  result.defaultTargetsPassed = result.complete && result.lanes.some(l => l.batchSize === 20 && l.targetsPassed);
  result.allTargetsPassed = result.complete && result.lanes.every(l => l.targetsPassed);
  return result;
}

function runBatchTrial(env) {
  const started = Number(env.LOAD_CPU_JOB_STARTED_MS);
  if (env.LOAD_BATCH_PR !== '118' || env.LOAD_DISPOSABLE !== 'yes' ||
      env.LOAD_CPU_PROGRESSION === 'yes' || env.LOAD_CPU_COMPARISON === 'yes' ||
      !Number.isSafeInteger(started) || started > Date.now() || Date.now() - started > 30 * 60000)
    throw new Error('Exact isolated Outbox comparison opt-in required');
  return runOutboxComparison({
    revision: env.DEPLOY_REVISION, headSha: env.LOAD_HEAD_SHA, deadlineMs: started + 30 * 60000,
    checkpoint: entry => console.log('Outbox trial lane ' + JSON.stringify(entry)),
    execute: (lane, timeout) => {
      const reportFile = 'load-report-batch-' + lane.batchSize + '.json';
      if (existsSync(reportFile)) throw new Error('Existing batch report');
      const proc = spawnSync(process.execPath, ['scripts/test-load-recovery.mjs'], {
        stdio: 'inherit', timeout, killSignal: 'SIGKILL',
        env: { ...env, LOAD_ROOMS: String(lane.rooms), LOAD_DURATION_MS: String(lane.durationMs),
          LOAD_RAMP_MS: String(lane.rampMs), LOAD_SPIKE_ROOMS: '0', LOAD_GUARDED: 'yes',
          LOAD_OUTBOX_BATCH: String(lane.batchSize), LOAD_CPU_LIMIT: String(lane.cpuQuota),
          LOAD_QUIET_REPORT: 'yes', LOAD_REPORT: reportFile }
      });
      const report = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null;
      return { exitCode: proc.status, report };
    }
  });
}

if (import.meta.main && process.env.LOAD_BATCH_PR !== undefined) {
  const { lanes, ...summary } = await runBatchTrial(process.env);
  console.log('Outbox trial result ' + JSON.stringify({ ...summary, verdicts: lanes.map(l => [l.batchSize, l.targetsPassed]) }));
  if (!summary.defaultTargetsPassed) process.exitCode = 1;
} else if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const progression=process.env.LOAD_CPU_PROGRESSION==='yes',mode=progression?'progression':'comparison';
  const pr=progression?process.env.LOAD_CPU_PROGRESS_PR:process.env.LOAD_CPU_COMPARE_PR;
  if(pr!=='118'||process.env.LOAD_DISPOSABLE!=='yes'||!sha.test(process.env.LOAD_HEAD_SHA??'')||!sha.test(process.env.DEPLOY_REVISION??'')||
      (progression&&process.env.LOAD_CPU_COMPARISON==='yes'))throw new Error('Exact isolated CPU trial opt-in required');
  const started=Number(process.env.LOAD_CPU_JOB_STARTED_MS);
  if(!Number.isSafeInteger(started)||started>Date.now()||Date.now()-started>20*60000)throw new Error('Invalid comparison job start');
  const result=await runCpuComparison({mode,revision:process.env.DEPLOY_REVISION,headSha:process.env.LOAD_HEAD_SHA,deadlineMs:started+20*60000,
    checkpoint:r=>{writeFileSync('load-report-cpu-'+mode+'.json',JSON.stringify(r,null,2)+'\n');console.log('CPU '+mode+' checkpoint: '+JSON.stringify(r));},
    execute:(lane,timeout)=>{
      const reportFile=progression?'load-report-cpu-progress-'+lane.rooms+'.json':'load-report-cpu-'+lane.cpuQuota+'.json';
      if(existsSync(reportFile))throw new Error('Existing lane report');
      const proc=spawnSync(process.execPath,['scripts/test-load-recovery.mjs'],{stdio:'inherit',timeout,killSignal:'SIGKILL',
        env:{...process.env,LOAD_ROOMS:String(lane.rooms),LOAD_DURATION_MS:String(lane.durationMs),LOAD_RAMP_MS:String(lane.rampMs),LOAD_SPIKE_ROOMS:'0',LOAD_GUARDED:'yes',
          LOAD_PROFILE:'no',LOAD_CPU_COMPARISON:progression?'no':'yes',LOAD_CPU_PROGRESSION:progression?'yes':'no',
          LOAD_CPU_LIMIT:String(lane.cpuQuota),LOAD_QUIET_REPORT:'yes',LOAD_REPORT:reportFile}});
      let report=null;try{report=JSON.parse(readFileSync(reportFile,'utf8'));}catch{}
      return {exitCode:proc.status,report};
    }
  });
  console.log('CPU '+mode+' result: '+JSON.stringify(result));
  if(!result.bothTargetsPassed)process.exitCode=1;
}

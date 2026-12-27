import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const object = (x, label) => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new TypeError('Invalid '+label);
  return x;
};
const count = (x, label) => {
  if (!Number.isSafeInteger(x) || x < 0) throw new TypeError('Invalid '+label);
  return x;
};
const flag=(x,label)=>{
  if(typeof x!=='boolean') throw new TypeError('Invalid '+label);
  return x;
};
const list=(x,label)=>{
  if(!Array.isArray(x)) throw new TypeError('Invalid '+label);
  return x;
};
function counters(value,label) {
  const input=object(value,label+' counters');
  const result=Object.fromEntries(['expected','attempted','succeeded','timedOut','missing','intentionalRejected'].map(k=>[k,count(input[k],label+' counter '+k)]));
  if(result.expected!==result.attempted+result.missing || result.succeeded+result.timedOut>result.attempted)
    throw new TypeError('Inconsistent '+label+' counters');
  return result;
}
function rate(group) {
  const value=group.expected ? group.succeeded/group.expected : null;
  return {...group,failed:group.expected-group.succeeded,rate:value,target:.99,status:value===null?'insufficient':value>=.99?'pass':'fail'};
}
function latency(values,missing,limit,boundary,qualified=true) {
  const samples=list(values,'latency samples');
  if(samples.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0)) throw new TypeError('Invalid latency sample');
  const sorted=[...samples].sort((a,b)=>a-b);
  const at=q=>sorted.length?sorted[Math.ceil(sorted.length*q)-1]:null;
  const max=sorted.at(-1)??null, p95=at(.95);
  const statistic=boundary==='strict-p95'?p95:max;
  const passes=statistic!==null&&(boundary==='strict-p95'?statistic<limit:statistic<=limit);
  // A client-side proxy is useful diagnostic evidence, not the specified server/browser metric.
  const status=!qualified||statistic===null?'insufficient':!passes?'fail':missing>0?'insufficient':'pass';
  return {status, count:sorted.length, missing, p50:at(.5),p95,p99:at(.99),max,limit,boundary,qualified};
}
function combine(statuses) {
  return statuses.includes('fail')?'fail':statuses.includes('insufficient')?'insufficient':'pass';
}
export function evaluateReport(input) {
  const report=object(input,'report');
  if(report.schemaVersion!==1) throw new TypeError('Unsupported schema version');
  if(typeof report.revision!=='string'||!/^[a-f0-9]{40}$/i.test(report.revision)) throw new TypeError('Invalid revision');
  const cfg=object(report.configuration,'configuration');
  if(typeof cfg.scope!=='string'||!cfg.scope.trim()) throw new TypeError('Invalid evidence scope');
  for(const k of ['rooms','playersPerRoom','durationMs','rampMs']) count(cfg[k],'configuration '+k);
  if(!cfg.rooms||!cfg.playersPerRoom||!cfg.durationMs) throw new TypeError('Invalid workload');
  const complete=flag(report.complete,'report complete');
  const qualified=cfg.scope==='pilot-browser-server'||cfg.scope==='synthetic-fixture';
  const seen=new Set();
  const scenarios=list(report.scenarios,'scenarios').map(raw=>{
    const s=object(raw,'scenario');
    if(typeof s.name!=='string'||!s.name.trim()||seen.has(s.name)) throw new TypeError('Invalid scenario name');
    seen.add(s.name);
    const finished=flag(s.complete,'scenario complete');
    const commands=counters(s.commands,'command'), recoveries=counters(s.recoveries,'recovery');
    const missing=object(s.missingLatency,'missing latency');
    const arrays={};
    for(const key of ['command','event','transition','lobby','recovery']) {
      arrays[key]=list(s[key+'LatencyMs'],key+' latency');
      count(missing[key],key+' missing latency');
    }
    if(arrays.command.length>commands.succeeded||arrays.recovery.length>recoveries.succeeded)
      throw new TypeError('Latency samples exceed successful counters');
    const violations=list(s.integrityViolations,'integrity violations');
    const errors=list(s.errors,'errors');
    const metrics={
      commands:rate(commands),recoveries:rate(recoveries),
      commandLatency:latency(arrays.command,Math.max(missing.command,commands.expected-arrays.command.length),500,'strict-p95',qualified),
      eventLatency:latency(arrays.event,missing.event,2000,'strict-p95',qualified),
      transitionLatency:latency(arrays.transition,missing.transition,5000,'inclusive-max',qualified),
      lobbyLatency:latency(arrays.lobby,missing.lobby,3000,'inclusive-max',qualified),
      integrity:{status:violations.length?'fail':finished?'pass':'insufficient',count:violations.length},
    };
    // Recovery response-duration is diagnostic, not an additional SLO.
    const recoveryDuration=latency(arrays.recovery,Math.max(missing.recovery,recoveries.expected-arrays.recovery.length),Number.MAX_VALUE,'inclusive-max');
    const reasons=[];
    if(!finished) reasons.push('scenario-incomplete');
    if(!qualified) reasons.push('proxy-or-unknown-evidence-scope');
    if(errors.length) reasons.push('reported-errors');
    const statuses=Object.values(metrics).map(m=>m.status);
    if(reasons.length) statuses.push('insufficient');
    return {name:s.name,status:combine(statuses),metrics,recoveryDuration,errors:errors.length,reasons};
  });
  const statuses=scenarios.map(s=>s.status);
  if(!complete||!statuses.length) statuses.push('insufficient');
  const status=combine(statuses);
  return {schemaVersion:1,revision:report.revision,configuration:cfg,complete,status,
    pilotAcceptable: status==='pass'&&cfg.scope==='pilot-browser-server',
    scenarios,reasons:!complete?['report-incomplete']:scenarios.length?[]:['no-scenarios']};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if(process.argv.length!==3) throw new Error('Usage: node scripts/evaluate-pilot.mjs report.json');
    const result=evaluateReport(JSON.parse(readFileSync(process.argv[2],'utf8')));
    console.log(JSON.stringify(result,null,2));
    process.exitCode={pass:0,fail:2,insufficient:3}[result.status];
  } catch(error) {
    // Do not log original input or paths; the report may be malformed.
    console.error(error instanceof SyntaxError?'Invalid JSON report': 'Invalid pilot report or arguments');
    process.exitCode=1;
  }
}

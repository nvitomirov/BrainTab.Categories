// Offline orchestration contract. No network, environment, provider, GitHub or secret access.
export const DEPLOYMENT_LOCK_GROUP='categories-test-deployment';
const stable=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const fullSha=/^[0-9a-f]{40}$/i;
const safeId=/^[A-Za-z0-9_-]{1,80}$/;
const check=(condition)=>{if(!condition)throw new Error('Invalid fixture evidence');};
function sha(value){check(typeof value==='string'&&fullSha.test(value));return value.toLowerCase();}
function versions(value){
  check(value&&typeof value==='object');
  const result={release:value.release,backend:value.backend,frontend:value.frontend};
  check(Object.values(result).every(v=>typeof v==='string'&&v.length<=32&&stable.test(v)));
  return Object.freeze(result);
}
const sameVersions=(a,b)=>a.release===b.release&&a.backend===b.backend&&a.frontend===b.frontend;
function validatedInput(value){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>['tag','revision','allowBootstrap'].includes(k)));
  check(value.tag!==undefined||value.revision!==undefined);
  const input={};
  if(value.tag!==undefined){check(typeof value.tag==='string'&&value.tag.length<=33&&value.tag.startsWith('v')&&stable.test(value.tag.slice(1)));input.tag=value.tag;}
  if(value.revision!==undefined)input.revision=sha(value.revision);
  check(value.allowBootstrap===undefined||typeof value.allowBootstrap==='boolean');
  input.allowBootstrap=value.allowBootstrap===true;
  check(!input.tag||!input.allowBootstrap);
  return Object.freeze(input);
}
async function resolveTarget(input,adapter){
  const data=await adapter(input);
  check(data?.onMain===true);
  const revision=sha(data.revision);
  check(sha(data.manifestRevision)===revision);
  if(input.revision)check(revision===input.revision);
  const manifest=versions(data.manifest);
  if(input.tag)check(data.published===true&&manifest.release===input.tag.slice(1));
  return Object.freeze({revision,versions:manifest,tag:input.tag??null});
}
function activeIdentity(value,input){
  if(value===null){check(input.allowBootstrap);return null;}
  check(value&&typeof value==='object');
  return Object.freeze({revision:sha(value.revision),versions:versions(value.versions)});
}
function receipt(value){check(typeof value==='string'&&safeId.test(value));return value;}
function time(adapter){try{const value=adapter?.now?.();return Number.isSafeInteger(value)&&value>=0?value:null;}catch{return null;}}
function sameTarget(a,b){return a.tag===b.tag&&a.revision===b.revision&&sameVersions(a.versions,b.versions);}
function requireExact(evidence,target){check(evidence&&sha(evidence.revision)===target.revision&&sameVersions(versions(evidence.versions),target.versions));}
export async function simulateReleaseDeployment(rawInput,adapters){
  const report={schemaVersion:1,scope:'offline-simulation',status:'failed',stage:'input',hookCalls:0,
    lockGroup:DEPLOYMENT_LOCK_GROUP,startedAtMs:time(adapters),finishedAtMs:null,
    previousRevision:null,targetRevision:null,previousVersions:null,targetVersions:null,backupId:null,deploymentId:null};
  let lease;
  try {
    const input=validatedInput(rawInput);
    report.stage='target';
    const initial=await resolveTarget(input,adapters.resolve);
    report.targetRevision=initial.revision;report.targetVersions=initial.versions;
    report.stage='lock';
    lease=await adapters.acquireLock(DEPLOYMENT_LOCK_GROUP);
    check(lease?.group===DEPLOYMENT_LOCK_GROUP&&typeof lease.release==='function');
    report.stage='target-recheck';
    const target=await resolveTarget(input,adapters.resolve);
    check(sameTarget(initial,target));
    report.stage='active';
    const active=activeIdentity(await adapters.readActive(),input);
    report.previousRevision=active?.revision??null;report.previousVersions=active?.versions??null;
    const pair=Object.freeze({previousRevision:report.previousRevision,targetRevision:target.revision,previousVersions:report.previousVersions,targetVersions:target.versions,tag:target.tag});
    report.stage='compatibility';
    const compatibility=await adapters.compatibility(pair);
    check(compatibility?.passed===true&&compatibility.fromRevision===pair.previousRevision&&sha(compatibility.toRevision)===pair.targetRevision);
    check(active?compatibility.oldClientPassed===true:compatibility.bootstrap===true);
    report.stage='backup';
    const backup=await adapters.backup(pair);
    check(backup?.encrypted===true&&backup.uploaded===true&&backup.verified===true&&backup.previousRevision===pair.previousRevision&&sha(backup.targetRevision)===pair.targetRevision);
    report.backupId=receipt(backup.id);
    report.stage='migration';
    const migration=await adapters.migrate(Object.freeze({...pair,backupId:report.backupId}));
    check(migration?.status==='success'&&sha(migration.revision)===pair.targetRevision&&Number.isSafeInteger(migration.appliedCount)&&migration.appliedCount>=0);
    report.appliedMigrations=migration.appliedCount;
    report.stage='hook';
    report.hookCalls++;
    let hookResult;
    try{hookResult=await adapters.hook(pair);}catch{hookResult={status:'ambiguous'};}
    if(hookResult?.status==='rejected')check(false);
    let accepted=false;
    if(hookResult?.status==='accepted'){
      try {check(sha(hookResult.revision)===pair.targetRevision);report.deploymentId=receipt(hookResult.id);accepted=true;}
      catch { /* Accepted but contradictory/malformed metadata is ambiguous, not a confirmed rejection. */ }
    }
    if(!accepted){
      // Never retry: provider reconciliation must identify the selected revision without repeating the hook.
      report.stage='reconciliation';
      report.status='needs-reconciliation';
      const observed=await adapters.inspectDeployment(pair);
      check(['live','in-progress'].includes(observed?.status)&&sha(observed.revision)===pair.targetRevision);
      report.deploymentId=receipt(observed.id);
      report.status='failed';
    }
    report.stage='readiness';
    const readiness=await adapters.readiness(pair);requireExact(readiness,target);check(readiness.status==='ready');
    report.stage='bundle';
    const bundle=await adapters.embeddedBundle(pair);requireExact(bundle,target);check(bundle.verified===true);
    report.stage='gameplay';
    const gameplay=await adapters.gameplay(pair);
    check(gameplay&&sha(gameplay.revision)===target.revision&&gameplay.twoPlayer===true&&gameplay.signalR===true&&(!active||gameplay.oldClientRecovered===true));
    report.stage='complete';
    report.status='simulated-success';
  }catch{/* Fixed stage names only; untrusted exception strings and adapter payloads are never returned. */}
  finally{
    try {if(typeof lease?.release==='function') await lease.release();}
    catch{report.stage='lock-release';report.status='failed';}
    report.finishedAtMs=time(adapters);
  }
  return report;
}

// In-memory deterministic fixture only. Real deployment and recovery must use an external shared lock.
export function createFixtureLock() {
  let owner=null;
  return Object.freeze({async acquire(group) {
    if(group!==DEPLOYMENT_LOCK_GROUP||owner!==null)return null;
    const token=Symbol('fixture-lease');owner=token;
    return Object.freeze({group,async release(){if(owner===token)owner=null;}});
  }});
}

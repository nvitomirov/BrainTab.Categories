import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateReleaseDeployment, DEPLOYMENT_LOCK_GROUP, createFixtureLock} from '../scripts/release-deploy-plan.mjs';
const a='a'.repeat(40), b='b'.repeat(40), manifest={release:'0.1.1',backend:'0.1.0',frontend:'0.1.1'}, previous={revision:a,versions:{release:'0.1.0',backend:'0.1.0',frontend:'0.1.0'}};
function fixture(overrides={}) {
  const calls=[];
  const result={
    resolve:async()=>({revision:b,onMain:true,published:true,manifestRevision:b,manifest}),
    acquireLock:async group=>{assert.equal(group,DEPLOYMENT_LOCK_GROUP);return {group,release:async()=>{calls.push('release');}};},
    readActive:async()=>previous,
    compatibility:async()=>({fromRevision:a,toRevision:b,passed:true,oldClientPassed:true}),
    backup:async()=>({id:'backup-1',previousRevision:a,targetRevision:b,encrypted:true,uploaded:true,verified:true}),
    migrate:async()=>({status:'success',revision:b,appliedCount:2}),
    hook:async()=>({status:'accepted',id:'deploy-1',revision:b}),
    inspectDeployment:async()=>({status:'live',id:'deploy-1',revision:b}),
    readiness:async()=>({status:'ready',revision:b,versions:manifest}),
    embeddedBundle:async()=>({revision:b,versions:manifest,verified:true}),
    gameplay:async()=>({revision:b,twoPlayer:true,signalR:true,oldClientRecovered:true}),
    now:()=>0,...overrides,
  };
  for(const key of Object.keys(result)) if(key!=='now') {const fn=result[key];result[key]=async(...args)=>{calls.push(key);return fn(...args);};}
  return {adapters:result,calls};
}
test('tag and all target identity are rechecked under shared lock; success order is preserved',async()=>{
  const f=fixture();const r=await simulateReleaseDeployment({tag:'v0.1.1',revision:b},f.adapters);
  assert.equal(r.status,'simulated-success');assert.equal(r.hookCalls,1);assert.equal(r.previousRevision,a);assert.equal(r.targetRevision,b);
  assert.deepEqual(f.calls,['resolve','acquireLock','resolve','readActive','compatibility','backup','migrate','hook','readiness','embeddedBundle','gameplay','release']);
});
test('malformed inputs do not touch resolver or lock; contradictory tag is rejected before lock',async()=>{
  const f=fixture();assert.equal((await simulateReleaseDeployment({tag:'v01.1.1'},f.adapters)).stage,'input');assert.deepEqual(f.calls,[]);
  assert.equal((await simulateReleaseDeployment({tag:'v0.1.1',revision:a},f.adapters)).stage,'target');assert.deepEqual(f.calls,['resolve']);
});
test('mutable tag or manifest, inactive revision or compatibility mismatch under lock stop all mutation',async()=>{
  let count=0;const f=fixture({resolve:async()=>({revision:++count===1?b:a,onMain:true,published:true,manifestRevision:count===1?b:a,manifest})});
  const result=await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters);
  assert.equal(result.stage,'target-recheck');assert.equal(result.hookCalls,0);assert.ok(f.calls.includes('release'));assert.ok(!f.calls.includes('backup'));
  const g=fixture({compatibility:async()=>({fromRevision:b,toRevision:b,passed:true,oldClientPassed:true})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},g.adapters)).stage,'compatibility');assert.ok(!g.calls.includes('backup'));
});
test('shared lock unavailable prevents write, bad transfer or partial migration prevents hook',async()=>{
  const absent=fixture({acquireLock:async()=>null});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},absent.adapters)).stage,'lock');assert.ok(!absent.calls.includes('backup'));
  const transfer=fixture({backup:async()=>({id:'backup-1',previousRevision:a,targetRevision:b,encrypted:true,uploaded:false,verified:false})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},transfer.adapters)).stage,'backup');assert.ok(!transfer.calls.includes('migrate'));assert.ok(transfer.calls.includes('release'));
  const partial=fixture({migrate:async()=>({status:'partial',revision:b,appliedCount:1})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},partial.adapters)).stage,'migration');assert.ok(!partial.calls.includes('hook'));assert.ok(partial.calls.includes('release'));
});
test('ambiguous hook triggers read-only reconciliation once and never repeats',async()=>{
  const ambiguous=fixture({hook:async()=>{throw Error('secret hook URL');},inspectDeployment:async()=>({status:'unknown'})});
  const result=await simulateReleaseDeployment({tag:'v0.1.1'},ambiguous.adapters);
  assert.equal(result.status,'needs-reconciliation');assert.equal(result.hookCalls,1);assert.equal(ambiguous.calls.filter(x=>x==='hook').length,1);assert.ok(ambiguous.calls.includes('inspectDeployment'));assert.doesNotMatch(JSON.stringify(result),/secret hook/);
  const live=fixture({hook:async()=>({status:'ambiguous'})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},live.adapters)).status,'simulated-success');
});
test('wrong active SHA or stale JS bundle or old-client failure never claims success',async()=>{
  const wrong=fixture({readiness:async()=>({status:'ready',revision:a,versions:manifest})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},wrong.adapters)).stage,'readiness');
  const stale=fixture({embeddedBundle:async()=>({revision:b,versions:{...manifest,frontend:'0.1.0'},verified:true})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},stale.adapters)).stage,'bundle');
  const old=fixture({gameplay:async()=>({revision:b,twoPlayer:true,signalR:true,oldClientRecovered:false})});assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},old.adapters)).stage,'gameplay');
});
test('SHA-only bootstrap is explicit and deliberately does not assert publication or an old-client pass',async()=>{
  const f=fixture({resolve:async()=>({revision:b,onMain:true,published:false,manifestRevision:b,manifest}),readActive:async()=>null,compatibility:async()=>({fromRevision:null,toRevision:b,passed:true,bootstrap:true}),backup:async()=>({id:'bootstrap-backup',previousRevision:null,targetRevision:b,encrypted:true,uploaded:true,verified:true}),gameplay:async()=>({revision:b,twoPlayer:true,signalR:true,oldClientRecovered:false})});
  assert.equal((await simulateReleaseDeployment({revision:b,allowBootstrap:true},f.adapters)).status,'simulated-success');
  const no=fixture({readActive:async()=>null});assert.equal((await simulateReleaseDeployment({revision:b},no.adapters)).stage,'active');
});

test('manifest/release mismatch and non-main resolution are rejected before lock',async()=>{
  for(const bad of [{onMain:false},{manifestRevision:a},{published:false},{manifest:{...manifest,release:'0.1.0'}}]) {
    const f=fixture({resolve:async()=>({revision:b,onMain:true,published:true,manifestRevision:b,manifest,...bad})});
    assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters)).stage,'target');assert.deepEqual(f.calls,['resolve']);
  }
});
test('failure releasing acquired lock cannot become simulated success',async()=>{
  const f=fixture({acquireLock:async()=>({group:DEPLOYMENT_LOCK_GROUP,release:async()=>{throw Error('sensitive');}})});
  const result=await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters);
  assert.equal(result.status,'failed');assert.equal(result.stage,'lock-release');assert.doesNotMatch(JSON.stringify(result),/sensitive/);
});
test('timeout reconciliation mismatch never repeats hook or begins readiness checks',async()=>{
  const f=fixture({hook:async()=>({status:'ambiguous'}),inspectDeployment:async()=>({status:'live',revision:a,id:'old'})});
  const result=await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters);
  assert.equal(result.status,'needs-reconciliation');assert.equal(result.hookCalls,1);assert.ok(!f.calls.includes('readiness'));assert.ok(f.calls.includes('release'));
});

test('deployment and simulated recovery contend on one shared fixture lease',async()=>{
  const lock=createFixtureLock();
  const recovery=await lock.acquire(DEPLOYMENT_LOCK_GROUP);
  const f=fixture({acquireLock:group=>lock.acquire(group)});
  assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters)).stage,'lock');
  assert.ok(!f.calls.includes('backup'));
  await recovery.release();
  assert.equal((await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters)).status,'simulated-success');
  const next=await lock.acquire(DEPLOYMENT_LOCK_GROUP);
  assert.ok(next);await next.release();
});
test('contradictory or malformed accepted hook response is reconciled exactly once',async()=>{
  for(const response of [{status:'accepted',id:'valid',revision:a},{status:'accepted',id:'invalid/secret',revision:b}]){
    const f=fixture({hook:async()=>response});
    const result=await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters);
    assert.equal(result.status,'simulated-success');assert.equal(result.hookCalls,1);
    assert.equal(f.calls.filter(c=>c==='inspectDeployment').length,1);
  }
});
test('untrusted clock and lease getter failures remain bounded',async()=>{
  const f=fixture({now:()=>{throw Error('secret clock');},acquireLock:async()=>({group:DEPLOYMENT_LOCK_GROUP,get release(){throw Error('secret release');}})});
  const result=await simulateReleaseDeployment({tag:'v0.1.1'},f.adapters);
  assert.equal(result.status,'failed');assert.equal(result.startedAtMs,null);assert.equal(result.finishedAtMs,null);
  assert.doesNotMatch(JSON.stringify(result),/secret/);assert.equal(result.hookCalls,0);
});

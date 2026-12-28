import test from 'node:test';
import assert from 'node:assert/strict';
import { selectPublishedBaseline, planCandidate, publicationIntent, validateVersionOnly } from '../scripts/release-candidate-plan.mjs';
const h=n=>n.toString(16).padStart(40,'0');
const hash=n=>n.toString(16).padStart(64,'0');
const tuple=(release,backend,frontend)=>({release,backend,frontend});
const v=tuple('0.1.0','0.1.0','0.1.0');
const old={tag:'v0.1.0',sha:h(1),versions:v};
const tag=(name,sha)=>({name,sha,annotated:true});
const release=(name,sha,versions)=>({tag:name,sha,versions,published:true,draft:false,prerelease:false});
const inventory={tags:[tag(old.tag,old.sha)],releases:[release(old.tag,old.sha,v)],reachableShas:[h(1),h(2),h(3),h(4)]};
const files={manifest:v,backend:'0.1.0',package:{name:'categories',version:'0.1.0',dependencies:{react:'19.0.0'}},
  lock:{name:'categories',version:'0.1.0',packages:{'':{name:'categories',version:'0.1.0',dependencies:{react:'19.0.0'}},'node_modules/react':{version:'19.0.0'}}}};
const fixFe={sha:h(2),title:'fix(fe): preserve status',body:'Retain manual notes.',frontend:'patch'};
const shared={sha:h(3),title:'feat(be)!: adjust game contract',body:'BREAKING CHANGE: old contract changed',backend:'breaking',frontend:'patch'};
const repository={id:42,fullName:'example/project'};
const feInput={repository,publicationInventory:inventory,mainSha:h(2),nonReleaseTreeDigest:hash(17),baseline:old,history:[fixFe],baseFiles:files,
  openReleasePRs:[],requestedPromotions:[],trustedReviewerIds:[25],promotionApproval:null,migrationIds:['20261203192214_InitialGameSchema']};
const plan=(overrides={})=>planCandidate({...feInput,...overrides});
const approvals=(candidate,finalSha=h(9))=>({verified:true,reviewerId:25,repositoryId:42,candidateDigest:candidate.digest,
  sourceSha:candidate.payload.sourceSha,finalSha,promotions:candidate.payload.promotions});
const required=['Unit tests','Secret scan','Version impact on PR head','Release candidate verification'];
const final=(candidate,sha=h(9))=>({repositoryId:42,sha,mainSha:sha,reachableShas:[h(1),h(2),h(3),sha],sourceSha:candidate.payload.sourceSha,nonReleaseTreeDigest:candidate.payload.nonReleaseTreeDigest,
  files:candidate.payload.files,migrationIds:candidate.payload.migrationIds,manualNotes:candidate.payload.manualNotes,
  candidateDigest:candidate.digest,releaseNotes:candidate.payload.releaseNotes,changedPaths:candidate.payload.releasePaths,checks:required.map(name=>({name,sha,conclusion:'success'})),
  verificationRun:'https://github.com/example/project/actions/runs/9'});
const intent=(p,overrides={})=>publicationIntent({candidate:p,approval:approvals(p),trustedReviewerIds:[25],final:final(p),
  tags:inventory.tags,releases:inventory.releases,...overrides});

test('selects highest stable reachable annotated tag with matching published GitHub record; blocks orphan or incomplete publication',()=>{
  assert.deepEqual(selectPublishedBaseline(inventory),old);
  const next=tuple('0.2.0','0.2.0','0.1.0');
  const other={tags:[...inventory.tags,tag('v0.2.0',h(2)),tag('v9.9.9',h(99)),tag('v0.3.0-rc.1',h(3))],
    releases:[...inventory.releases,release('v0.2.0',h(2),next)],reachableShas:inventory.reachableShas};
  assert.equal(selectPublishedBaseline(other).tag,'v0.2.0');
  assert.throws(()=>selectPublishedBaseline({...inventory,releases:[]}),/incomplete|missing/i);
  assert.throws(()=>selectPublishedBaseline({...inventory,releases:[release('v0.1.0',h(2),v)]}),/conflict|SHA/i);
  assert.throws(()=>selectPublishedBaseline({...inventory,tags:[]}),/orphan|missing/i);
  assert.throws(()=>selectPublishedBaseline({...inventory,tags:[...inventory.tags,tag(old.tag,h(2))]}),/duplicate|conflict/i);
});

test('FE-only candidate and mixed/breaking history preserve version signals and all canonical dependency fields',()=>{
  const p=plan();
  assert.deepEqual(p.payload.versions,tuple('0.1.1','0.1.0','0.1.1'));
  assert.equal(p.payload.files.package.version,'0.1.1');
  assert.equal(p.payload.files.lock.version,'0.1.1');
  assert.equal(p.payload.files.lock.packages[''].version,'0.1.1');
  assert.equal(p.payload.files.package.dependencies.react,'19.0.0');
  assert.equal(p.payload.files.lock.packages['node_modules/react'].version,'19.0.0');
  assert.equal(files.package.version,'0.1.0','pure planning does not mutate inputs');
  const mixed=plan({mainSha:h(3),history:[fixFe,shared]});
  assert.deepEqual(mixed.payload.versions,tuple('0.2.0','0.2.0','0.1.1'));
  assert.match(mixed.payload.history[1].title,/!/);
  assert.match(mixed.payload.history[1].body,/BREAKING CHANGE:/);
  assert.equal(validateVersionOnly(files,p.payload.files,p.payload.versions),true);
  assert.throws(()=>validateVersionOnly(files,{...p.payload.files,package:{...p.payload.files.package,dependencies:{react:'evil'}}},p.payload.versions),/version.only|dependency/i);
});

test('no shipped effect, duplicate history, incomplete baseline files and explicit independent 1.0 approval',()=>{
  const n=plan({history:[{sha:h(2),title:'docs: explain game',body:'',backend:'none',frontend:'none'}]});
  assert.equal(n.action,'no-release');
  assert.throws(()=>plan({history:[fixFe,fixFe]}),/duplicate/i);
  assert.throws(()=>plan({baseFiles:{...files,backend:'0.1.1'}}),/version/i);
  assert.throws(()=>plan({requestedPromotions:['backend']}),/approval/i);
  assert.throws(()=>plan({requestedPromotions:['backend'],promotionApproval:{verified:true,reviewerId:25,repositoryId:42,sourceSha:h(2),targets:['frontend']}}),/approval|promotion/i);
  const p=plan({requestedPromotions:['backend'],promotionApproval:{verified:true,reviewerId:25,repositoryId:42,sourceSha:h(2),targets:['backend']}});
  assert.deepEqual(p.payload.versions,tuple('0.2.0','1.0.0','0.1.1'));
});

test('only one release PR slot; preserve reviewed manual notes and replace outdated candidate after concurrent merge',()=>{
  const first=plan({openReleasePRs:[{number:7,digest:hash(9),manualNotes:'Keep this note.'}]});
  assert.equal(first.action,'update-release-pr');
  assert.equal(first.prNumber,7);
  assert.equal(first.payload.manualNotes,'Keep this note.');
  const second=plan({mainSha:h(3),history:[fixFe,shared],openReleasePRs:[{number:7,digest:first.digest,manualNotes:'Keep this note.'}]});
  assert.notEqual(first.digest,second.digest);
  assert.equal(second.prNumber,7);
  assert.equal(second.payload.manualNotes,'Keep this note.');
  assert.equal(plan({openReleasePRs:[{number:7,digest:first.digest,manualNotes:'Keep this note.'}]}).action,'unchanged-release-pr');
  assert.throws(()=>plan({openReleasePRs:[{number:7,digest:hash(9),manualNotes:''},{number:8,digest:hash(10),manualNotes:''}]}),/more than one|duplicate/i);
  assert.throws(()=>intent(second,{approval:approvals(first)}),/approval|digest/i);
});

test('publication is intent only: reviewed digest, merged SHA, source tree, notes, files, migrations and checks must match',()=>{
  const p=plan();
  const result=intent(p);
  assert.deepEqual(result.operations.map(o=>o.kind),['create-annotated-tag-intent','create-release-intent']);
  assert.equal(result.tag,'v0.1.1');
  assert.equal(result.sha,h(9));
  assert.deepEqual(result.record.versions,p.payload.versions);
  assert.deepEqual(result.record.migrations,p.payload.migrationIds);
  for(const fail of [
    {approval:null},{approval:{...approvals(p),verified:false}},{approval:{...approvals(p),reviewerId:26}},
    {final:{...final(p),mainSha:h(10)}},{final:{...final(p),nonReleaseTreeDigest:hash(1)}},
    {final:{...final(p),manualNotes:'tampered'}},{final:{...final(p),releaseNotes:'tampered'}},{final:{...final(p),changedPaths:[...p.payload.releasePaths,'src/Extra.cs']}},{final:{...final(p),migrationIds:[]}},
    {final:{...final(p),checks:required.map(name=>({name,sha:h(10),conclusion:'success'}))}},
    {final:{...final(p),files:{...p.payload.files,package:{...p.payload.files.package,dependencies:{react:'evil'}}}}},
  ]) assert.throws(()=>intent(p,fail),/approval|SHA|digest|content|check|migration|notes|version.only/i);
});

test('same SHA orphan tag retry fills only missing Release, matching publication is a no-op, conflicts stop',()=>{
  const p=plan(), first=intent(p);
  const existing=[...inventory.tags,tag(first.tag,first.sha)];
  const retry=intent(p,{tags:existing});
  assert.deepEqual(retry.operations.map(o=>o.kind),['create-release-intent']);
  const record={...first.record,published:true,draft:false,prerelease:false};
  assert.deepEqual(intent(p,{tags:existing,releases:[...inventory.releases,record]}).operations,[]);
  assert.throws(()=>intent(p,{tags:[...inventory.tags,tag(first.tag,h(10))]}),/conflict/i);
  assert.throws(()=>intent(p,{releases:[...inventory.releases,record]}),/orphan/i);
  assert.throws(()=>intent(p,{tags:existing,releases:[...inventory.releases,{...record,sha:h(10)}]}),/conflict/i);
});

test('malformed or contradictory breaking metadata and stale candidate/digest are not publishable',()=>{
  assert.throws(()=>plan({history:[{...fixFe,title:'fix(fe)!: changed protocol'}]}),/breaking/i);
  assert.throws(()=>plan({history:[{...fixFe,frontend:'breaking'}]}),/breaking/i);
  const p=plan();
  const altered={...p,payload:{...p.payload,manualNotes:'different'}};
  assert.throws(()=>intent(altered),/digest/i);
});

test('candidate and final publication revalidate complete reachable published baseline; a new higher tag makes old plan stale',()=>{
  assert.throws(()=>plan({publicationInventory:{...inventory,releases:[]}}),/incomplete|missing/i);
  const p=plan();
  const newer=tuple('0.2.0','0.2.0','0.1.0');
  assert.throws(()=>intent(p,{tags:[...inventory.tags,tag('v0.2.0',h(3))],releases:[...inventory.releases,release('v0.2.0',h(3),newer)]}),/baseline|stale/i);
  assert.throws(()=>intent(p,{tags:[...inventory.tags,tag('v0.2.0',h(3))],releases:inventory.releases}),/missing|incomplete/i);
  assert.throws(()=>intent(p,{tags:[],releases:[]}),/baseline|missing/i);
});
test('completed idempotent retry preserves original verification URL instead of replacing it',()=>{
  const p=plan(),first=intent(p);
  const done={...first.record,published:true,draft:false,prerelease:false};
  const retry=intent(p,{tags:[...inventory.tags,tag(first.tag,first.sha)],releases:[...inventory.releases,done],
    final:{...final(p),verificationRun:'https://github.com/example/project/actions/runs/10'}});
  assert.deepEqual(retry.operations,[]);
  assert.equal(retry.record.verificationRun,done.verificationRun);
});

test('approved repository is bound to candidate, promotion, final SHA and verification URL; Release-As is not authorization',()=>{
  assert.throws(()=>plan({history:[{...fixFe,body:'Release-As: 1.0.0'}]}),/Release-As|approval/i);
  const p=plan();
  assert.throws(()=>intent(p,{approval:{...approvals(p),repositoryId:99}}),/repository|approval/i);
  assert.throws(()=>intent(p,{final:{...final(p),repositoryId:99}}),/repository|approval/i);
  assert.throws(()=>intent(p,{final:{...final(p),verificationRun:'https://github.com/other/project/actions/runs/9'}}),/repository|verification/i);
  assert.throws(()=>plan({requestedPromotions:['backend'],promotionApproval:{verified:true,reviewerId:25,repositoryId:99,sourceSha:h(2),targets:['backend']}}),/repository|approval/i);
});

test('an already created exact immutable tag can finish missing Release after main advances, but stale initial tagging is forbidden',()=>{
  const p=plan(),first=intent(p);
  const advanced={...final(p),mainSha:h(11),reachableShas:[...final(p).reachableShas,h(11)]};
  assert.throws(()=>intent(p,{final:advanced}),/main|stale|tag|approval/i);
  const tags=[...inventory.tags,tag(first.tag,first.sha)];
  const repair=intent(p,{final:advanced,tags});
  assert.deepEqual(repair.operations.map(o=>o.kind),['create-release-intent']);
  const done={...first.record,published:true,draft:false,prerelease:false};
  const retry=intent(p,{final:advanced,tags,releases:[...inventory.releases,done]});
  assert.deepEqual(retry.operations,[]);
  assert.throws(()=>intent(p,{final:{...advanced,reachableShas:final(p).reachableShas},tags}),/reachability|SHA/i);
});

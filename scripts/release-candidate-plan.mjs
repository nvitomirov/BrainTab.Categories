// Pure dry-run planning only. This module has no network client, Git command,
// filesystem writer, repository token or publication adapter.
import { createHash } from 'node:crypto';
import { calculate, compareVersions } from './version.mjs';

const sha=/^[a-f0-9]{40}$/;
const hexDigest=/^[a-f0-9]{64}$/;
const stable=/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/;
const targets=['release','backend','frontend'];
const levels=['none','patch','minor','breaking'];
const requiredChecks=['Unit tests','Secret scan','Version impact on PR head','Release candidate verification'];
const normalPaths=['release-manifest.json','src/VERSION.backend','src/BrainTab.Categories.Web/package.json','src/BrainTab.Categories.Web/package-lock.json'];

function fail(message) { throw new Error(message); }
function object(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))) fail('Expected structured data object');
  return value;
}
function keys(value,allowed) {
  object(value);
  if(Object.keys(value).some(k=>!allowed.includes(k))) fail('Unexpected structured data field');
  return value;
}
function array(value,label) { if(!Array.isArray(value)) fail('Invalid '+label); return value; }
function canonical(value) {
  if(value===null||typeof value==='boolean'||typeof value==='string')return value;
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(canonical);
  object(value);
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
}
const serialized=value=>JSON.stringify(canonical(value));
const digest=value=>createHash('sha256').update(serialized(value)).digest('hex');
const equal=(a,b)=>serialized(a)===serialized(b);
const copy=value=>structuredClone(canonical(value));
function validSha(value,label='SHA'){ if(typeof value!=='string'||!sha.test(value))fail('Invalid '+label);return value; }
function validDigest(value){if(typeof value!=='string'||!hexDigest.test(value))fail('Invalid candidate or tree digest');return value;}
function tuple(value){
  keys(value,targets);
  if(Object.keys(value).length!==3||!targets.every(t=>typeof value[t]==='string'&&stable.test(value[t]))) fail('Invalid version tuple');
  return value;
}
function uniqueStrings(values,label){
  array(values,label);
  if(values.some(x=>typeof x!=='string'||!x)||new Set(values).size!==values.length)fail('Invalid or duplicate '+label);
  return values;
}
function byUnique(items,key,label) {
  const result=new Map();
  for(const item of array(items,label)) {
    object(item);
    if(typeof item[key]!=='string'||!item[key]||result.has(item[key]))fail('Invalid or duplicate '+label);
    result.set(item[key],item);
  }
  return result;
}
function isStableTag(name){return typeof name==='string'&&name.startsWith('v')&&stable.test(name.slice(1));}
function validateTag(tag) {
  validSha(tag.sha,'tag SHA');
  if(tag.annotated!==true)fail('Stable product tag must be annotated');
}
function validatePublished(release,tag) {
  if(release?.published!==true||release.draft!==false||release.prerelease!==false)fail('Incomplete publication; reconcile missing stable GitHub Release');
  if(release.sha!==tag.sha||tuple(release.versions).release!==tag.name.slice(1))fail('Release SHA or version conflicts with tag');
  return release.versions;
}

export function selectPublishedBaseline({tags,releases,reachableShas}) {
  const reachable=new Set(uniqueStrings(reachableShas,'reachable commit SHA').map(v=>validSha(v)));
  const tagMap=byUnique(tags,'name','tag');
  const releaseMap=byUnique(releases,'tag','release record');
  for(const r of releaseMap.values()) if(isStableTag(r.tag)&&reachable.has(r.sha)&&r.published===true&&!tagMap.has(r.tag))
    fail('Orphan published release without tag');
  const candidates=[];
  const targetShas=new Set();
  for(const tag of tagMap.values()) {
    if(!isStableTag(tag.name)||!reachable.has(tag.sha))continue;
    validateTag(tag);
    if(targetShas.has(tag.sha))fail('Conflicting product tags for one SHA');
    targetShas.add(tag.sha);
    const record=releaseMap.get(tag.name);
    if(!record)fail('Missing stable GitHub Release; incomplete publication must be reconciled');
    candidates.push({tag:tag.name,sha:tag.sha,versions:copy(validatePublished(record,tag))});
  }
  if(!candidates.length)fail('No complete published baseline reachable from main');
  candidates.sort((a,b)=>compareVersions(b.versions.release,a.versions.release));
  return candidates[0];
}

function canonicalTuple(files) {
  keys(files,['manifest','backend','package','lock']);
  if(Object.keys(files).length!==4)fail('Missing canonical version inputs');
  const v=tuple(files.manifest);
  object(files.package);object(files.lock);object(files.lock.packages);object(files.lock.packages['']);
  if(files.backend!==v.backend||files.package.version!==v.frontend||
      files.lock.version!==v.frontend||files.lock.packages[''].version!==v.frontend)fail('Canonical version inputs drift');
  return v;
}
function expectedFiles(base,versions) {
  canonicalTuple(base);tuple(versions);
  const result=copy(base);
  result.manifest=copy(versions);
  result.backend=versions.backend;
  result.package.version=versions.frontend;
  result.lock.version=versions.frontend;
  result.lock.packages[''].version=versions.frontend;
  return result;
}
export function validateVersionOnly(base,proposed,versions) {
  if(!equal(expectedFiles(base,versions),proposed))fail('Candidate contains a non-version-only edit, including possible dependency changes');
  canonicalTuple(proposed);
  return true;
}
function filePaths(baseVersions,next) {
  const result=['CHANGELOG.md',normalPaths[0]];
  if(baseVersions.backend!==next.backend)result.push(normalPaths[1]);
  if(baseVersions.frontend!==next.frontend)result.push(normalPaths[2],normalPaths[3]);
  return result.sort();
}
function validateRepository(repo) {
  keys(repo,['id','fullName']);
  if(!Number.isSafeInteger(repo.id)||repo.id<=0||typeof repo.fullName!=='string'||! /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.fullName)||repo.fullName.split('/').some(p=>p==='.'||p==='..'))fail('Invalid repository identity');
  return repo;
}
function validateBaseline(b) {
  keys(b,['tag','sha','versions']);
  validSha(b.sha,'baseline SHA');tuple(b.versions);
  if(b.tag!=='v'+b.versions.release)fail('Invalid published baseline tag/tuple');
}
function validateHistory(history,mainSha,baselineSha) {
  array(history,'reviewed history');validSha(mainSha,'main SHA');
  const seen=new Set();
  const normalized=history.map(entry=>{
    keys(entry,['sha','title','body','backend','frontend','product','reverts']);
    validSha(entry.sha,'history SHA');
    if(seen.has(entry.sha)||entry.sha===baselineSha)fail('Duplicate or baseline commit in reviewed history');
    seen.add(entry.sha);
    if(typeof entry.title!=='string'||!/^([a-z]+)(?:\([a-z][a-z0-9._/-]*\))?(!)?: \S/.test(entry.title)||/[\x00-\x1f]/.test(entry.title)||
        typeof entry.body!=='string'||entry.body.length>65536)fail('Invalid reviewed conventional commit metadata');
    if(/^Release-As\s*:/im.test(entry.body)) fail('Release-As footer is not promotion approval');
    const breaking=/^[a-z]+(?:\([^)]*\))?!: /.test(entry.title)||/^BREAKING(?: CHANGE|-CHANGE):\s*\S/m.test(entry.body);
    const changes={id:entry.sha};
    if(Object.hasOwn(entry,'reverts')) {
      if(!/^revert(?:\([^)]*\))?: /.test(entry.title)||breaking||['backend','frontend','product'].some(k=>Object.hasOwn(entry,k)))
        fail('Invalid reviewed revert');
      changes.reverts=validSha(entry.reverts,'reverted SHA');
    } else {
      for(const key of ['backend','frontend','product'])if(Object.hasOwn(entry,key)){
        if(!levels.includes(entry[key]))fail('Invalid reviewed impact');
        changes[key]=entry[key];
      }
      if(Object.keys(changes).length===1)fail('Reviewed commit is missing impact');
      const marked=changes.backend==='breaking'||changes.frontend==='breaking';
      if(breaking!==marked||changes.product==='breaking')fail('Contradictory breaking metadata');
    }
    return {entry:copy(entry),change:changes};
  });
  if((history.length===0&&mainSha!==baselineSha)||(history.length>0&&history.at(-1).sha!==mainSha))
    fail('Reviewed history does not end at exact source SHA');
  return normalized;
}
function trustedReviewer(ids,approval) {
  if(!Array.isArray(ids)||ids.some(x=>!Number.isSafeInteger(x)||x<=0)||new Set(ids).size!==ids.length||
      !approval||approval.verified!==true||!Number.isSafeInteger(approval.reviewerId)||!ids.includes(approval.reviewerId))
    fail('Missing separately verified approval authority');
}
function validatePromotions(requested,approval,ids,sourceSha,repositoryId) {
  const promotions=uniqueStrings(requested,'promotions').slice().sort();
  if(promotions.some(x=>!targets.includes(x)))fail('Unknown promotion target');
  if(promotions.length) {
    trustedReviewer(ids,approval);
    const approved=uniqueStrings(approval.targets,'promotion approval').slice().sort();
    if(!equal(promotions,approved)||approval.sourceSha!==sourceSha||approval.repositoryId!==repositoryId)fail('Promotion approval does not match source or targets');
  } else if(approval!==null&&approval!==undefined)fail('Unexpected promotion approval');
  return promotions;
}
function validateMigrations(migrations) {
  const ordered=uniqueStrings(migrations,'migration IDs');
  if(ordered.some(x=>!/^\d{14}_[A-Za-z0-9_]+$/.test(x))||!equal(ordered,[...ordered].sort()))fail('Invalid ordered migration inventory');
  return ordered;
}
function renderNotes(history,manualNotes) {
  return history.map(entry=>'- '+entry.title+' ('+entry.sha+')'+(entry.body?'\n\n'+entry.body:'')).join('\n\n')+
    (manualNotes?'\n\nManual notes:\n'+manualNotes:'');
}
export function planCandidate({repository,publicationInventory,mainSha,nonReleaseTreeDigest,baseline,history,baseFiles,openReleasePRs,
  requestedPromotions=[],trustedReviewerIds=[],promotionApproval=null,migrationIds}) {
  validateRepository(repository);validateBaseline(baseline);validSha(mainSha,'main SHA');validDigest(nonReleaseTreeDigest);
  const selected=selectPublishedBaseline(publicationInventory??{});
  if(!equal(selected,baseline)||!publicationInventory.reachableShas.includes(mainSha)) fail('Published baseline or source reachability changed');
  if(!equal(canonicalTuple(baseFiles),baseline.versions))fail('Current canonical version files differ from published baseline');
  const releasePRs=array(openReleasePRs,'release PR inventory');
  if(releasePRs.length>1)fail('More than one open release PR; reconcile duplicate candidates');
  const open=releasePRs[0];
  if(open&&(!Number.isSafeInteger(open.number)||open.number<=0||!hexDigest.test(open.digest??'')||
      typeof open.manualNotes!=='string'||open.manualNotes.length>65536))fail('Invalid existing release PR identity or notes');
  const promotions=validatePromotions(requestedPromotions,promotionApproval,trustedReviewerIds,mainSha,repository.id);
  const reviewed=validateHistory(history,mainSha,baseline.sha);
  const versions=calculate({baseline:baseline.versions,changes:reviewed.map(r=>r.change),promote:promotions});
  if(equal(versions,baseline.versions))return {action:'no-release',stalePrNumber:open?.number??null};
  const files=expectedFiles(baseFiles,versions);
  const notes=open?.manualNotes??'';
  const payload={
    schemaVersion:1,repository:copy(repository),sourceSha:mainSha,nonReleaseTreeDigest,baseline:copy(baseline),
    history:reviewed.map(r=>r.entry),baseFiles:copy(baseFiles),files,
    versions,promotions,manualNotes:notes,releaseNotes:renderNotes(reviewed.map(r=>r.entry),notes),
    releasePaths:filePaths(baseline.versions,versions),migrationIds:[...validateMigrations(migrationIds)],
  };
  const hash=digest(payload);
  return {action:!open?'create-release-pr':open.digest===hash?'unchanged-release-pr':'update-release-pr',
    prNumber:open?.number??null,digest:hash,payload};
}

function verifyCandidate(candidate) {
  if(!candidate||!['create-release-pr','unchanged-release-pr','update-release-pr'].includes(candidate.action)||!candidate.payload)
    fail('No release candidate to publish');
  validDigest(candidate.digest);
  if(digest(candidate.payload)!==candidate.digest)fail('Candidate content digest changed');
  const p=candidate.payload;
  if(p.schemaVersion!==1)fail('Unsupported candidate schema version');
  validateRepository(p.repository);validateBaseline(p.baseline);validSha(p.sourceSha,'candidate source SHA');validDigest(p.nonReleaseTreeDigest);
  if(!equal(canonicalTuple(p.baseFiles),p.baseline.versions))fail('Candidate baseline version files disagree');
  const reviewed=validateHistory(p.history,p.sourceSha,p.baseline.sha);
  const recomputed=calculate({baseline:p.baseline.versions,changes:reviewed.map(r=>r.change),promote:p.promotions});
  if(!equal(recomputed,p.versions)||equal(recomputed,p.baseline.versions))fail('Candidate version calculation changed');
  validateVersionOnly(p.baseFiles,p.files,p.versions);
  if(!equal(p.releasePaths,filePaths(p.baseline.versions,p.versions))||
      p.releaseNotes!==renderNotes(p.history,p.manualNotes))fail('Candidate notes or version-only paths changed');
  validateMigrations(p.migrationIds);
  return p;
}
function validateChecks(checks,finalSha) {
  const map=byUnique(checks,'name','check');
  for(const name of requiredChecks){
    const item=map.get(name);
    if(!item||item.sha!==finalSha||item.conclusion!=='success')fail('Required check absent, unsuccessful or not on final SHA');
  }
  for(const item of map.values())if(item.sha!==finalSha||item.conclusion!=='success')fail('Reported candidate check is stale or failed');
}
function verificationURL(value,repository){
  if(typeof value!=='string')fail('Missing verification run URL');
  let url;try{url=new URL(value);}catch{fail('Invalid verification run URL');}
  if(url.origin!=='https://github.com'||url.username||url.password||url.search||url.hash||
      !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+$/.test(url.pathname)||!url.pathname.startsWith('/'+repository.fullName+'/actions/runs/'))
    fail('Invalid verification run URL');
  return value;
}
// Authority, final-tree identity and reachability are *fixture inputs*. No
// caller in this module can verify real GitHub approval, commit ancestry or
// permissions; a future protected, owner-approved adapter must supply them.
export function publicationIntent({candidate,approval,trustedReviewerIds,final,tags,releases}) {
  const p=verifyCandidate(candidate);
  trustedReviewer(trustedReviewerIds,approval);
  const finalSha=validSha(final?.sha,'final merged SHA');
  if(approval.repositoryId!==p.repository.id||final.repositoryId!==p.repository.id)fail('Approval or final repository identity changed');
  const currentMain=validSha(final.mainSha,'current main SHA');
  if(finalSha===p.sourceSha||final.sourceSha!==p.sourceSha||
      approval.finalSha!==finalSha||approval.sourceSha!==p.sourceSha||approval.candidateDigest!==candidate.digest||
      !equal(approval.promotions,p.promotions))fail('Approval does not bind the final SHA, candidate digest or promotion set');
  if(final.candidateDigest!==candidate.digest||final.nonReleaseTreeDigest!==p.nonReleaseTreeDigest)fail('Final reviewed tree digest changed');
  validateVersionOnly(p.baseFiles,final.files,p.versions);
  if(!equal(final.files,p.files)||final.manualNotes!==p.manualNotes||final.releaseNotes!==p.releaseNotes||
      !equal(uniqueStrings(final.changedPaths,'final changed paths').slice().sort(),p.releasePaths)||
      !equal(validateMigrations(final.migrationIds),p.migrationIds))
    fail('Final release content, notes, version-only paths or migrations changed');
  validateChecks(final.checks,finalSha);
  const tag='v'+p.versions.release,tagMap=byUnique(tags,'name','tag'),releaseMap=byUnique(releases,'tag','release record');
  const existing=tagMap.get(tag), priorRelease=releaseMap.get(tag);
  const finalReachable=uniqueStrings(final.reachableShas,'final reachable SHAs');
  if(![p.baseline.sha,p.sourceSha,finalSha,currentMain].every(x=>finalReachable.includes(x)))fail('Final SHA reachability proof missing');
  const baselineAtPublication=selectPublishedBaseline({tags:tags.filter(t=>t.name!==tag),releases:releases.filter(r=>r.tag!==tag),reachableShas:finalReachable});
  if(!equal(baselineAtPublication,p.baseline))fail('Published baseline changed; stale release candidate');
  if(existing&&(!existing.annotated||existing.sha!==finalSha))fail('Conflicting existing tag SHA');
  if(!existing&&currentMain!==finalSha)fail('Stale main; initial tag creation requires exact approved current main');
  if(!existing&&priorRelease)fail('Orphan Release without target tag; reconcile first');
  const record={tag,sha:finalSha,versions:copy(p.versions),migrations:[...p.migrationIds],
    verificationRun:verificationURL(final.verificationRun,p.repository),candidateDigest:candidate.digest};
  if(priorRelease) {
    const observed={tag:priorRelease.tag,sha:priorRelease.sha,versions:priorRelease.versions,
      migrations:priorRelease.migrations,verificationRun:verificationURL(priorRelease.verificationRun,p.repository),candidateDigest:priorRelease.candidateDigest};
    if(priorRelease.published!==true||priorRelease.draft!==false||priorRelease.prerelease!==false||!equal(observed,{...record,verificationRun:observed.verificationRun}))
      fail('Conflicting existing Release record; do not overwrite');
    return {tag,sha:finalSha,record:observed,operations:[]};
  }
  return {tag,sha:finalSha,record,operations:[
    ...(existing?[]:[{kind:'create-annotated-tag-intent',tag,sha:finalSha}]),
    {kind:'create-release-intent',record:copy(record),releaseNotes:p.releaseNotes},
  ]};
}

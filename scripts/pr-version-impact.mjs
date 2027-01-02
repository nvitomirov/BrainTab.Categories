import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const LEVELS = ['none','patch','minor','breaking'];
const types = new Set(['feat','fix','perf','build','ci','chore','refactor','docs','test','style','revert']);
const canonical = ['release-manifest.json','src/VERSION.backend','src/BrainTab.Categories.Web/package.json','src/BrainTab.Categories.Web/package-lock.json'];
const feRoot = 'src/BrainTab.Categories.Web/';
const beRoot = /^src\/BrainTab\.Categories\.(Api|Application|Domain|Infrastructure)\//;
const shaPattern = /^[a-f0-9]{40}$/;
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const tupleKeys = ['release','backend','frontend'];

class ValidationError extends Error {}
function fail(message) { throw new ValidationError(message); }
const validRepository = value => typeof value==='string' && repositoryPattern.test(value) && value.split('/').every(part=>part!=='.'&&part!=='..');
function version(v) { return typeof v === 'string' && /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(v); }
function validTuple(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 3 || !tupleKeys.every(k => version(value[k]))) fail('Invalid version tuple');
  return value;
}
const sameTuple = (a,b) => tupleKeys.every(k => a[k] === b[k]);

// Canonical inputs are data, never executed. Duplicate object keys are invalid.
function strictJson(raw) {
  if (typeof raw !== 'string') fail('Missing version input');
  let data;
  try { data=JSON.parse(raw); } catch { fail('Malformed version JSON'); }
  const scopes=[];
  for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const key=JSON.parse(token.slice(0,-1));
      if (scopes.at(-1)?.has(key)) fail('Duplicate key in version input');
      scopes.at(-1)?.add(key);
    }
  }
  return data;
}
export function parseVersions(files) {
  const tuple=validTuple(strictJson(files[canonical[0]]));
  const backend=files[canonical[1]]?.replace(/\r?\n$/,'');
  const pkg=strictJson(files[canonical[2]]);
  const lock=strictJson(files[canonical[3]]);
  if (backend !== tuple.backend || pkg?.version !== tuple.frontend ||
      lock?.version !== tuple.frontend || lock?.packages?.['']?.version !== tuple.frontend)
    fail('Canonical version inputs disagree');
  return tuple;
}
function metadata(title, body) {
  if (typeof title !== 'string' || /[\x00-\x1f\x7f]/.test(title) || title.length > 500)
    fail('Invalid Conventional Commits title');
  const match=/^([a-z]+)(?:\(([a-z][a-z0-9._/-]*)\))?(!)?: (\S(?:.*\S)?)$/.exec(title);
  if (!match || !types.has(match[1])) fail('Expected Conventional Commits title');
  if (body !== null && body !== undefined && typeof body !== 'string') fail('Invalid PR body');
  const fields=new Map();
  let breaking=Boolean(match[3]), fence=null;
  const keys=['Backend-Impact','Frontend-Impact','Product-Impact','Backend-Impact-Reason','Frontend-Impact-Reason'];
  for(const line of (body??'').split(/\r?\n/)) {
    const mark=/^\s*(`{3,}|~{3,})/.exec(line);
    if(mark) { if(!fence) fence=mark[1][0]; else if(fence===mark[1][0]) fence=null; continue; }
    if(fence) continue;
    const entry=/^(Backend-Impact(?:-Reason)?|Frontend-Impact(?:-Reason)?|Product-Impact):[ \t]*(.*)$/i.exec(line);
    if(entry) {
      const key=keys.find(k=>k.toLowerCase()===entry[1].toLowerCase());
      if(key!==entry[1]) fail('Invalid impact trailer spelling');
      if(fields.has(key)) fail('Duplicate impact trailer');
      const value=entry[2].trim();
      if(key.endsWith('-Reason')) { if(!value) fail('Missing impact reason'); }
      else if(!LEVELS.includes(value)) fail('Invalid impact trailer value');
      fields.set(key,value);
    }
    if(/^BREAKING(?: CHANGE|-CHANGE):/.test(line)) {
      if(!/^BREAKING(?: CHANGE|-CHANGE):[ \t]*\S/.test(line)) fail('Invalid BREAKING CHANGE footer');
      breaking=true;
    }
  }
  return {type:match[1],scope:match[2],breaking,fields};
}
function normalizePath(path) {
  if(typeof path!=='string'||!path||path.length>1024||/[\x00-\x1f\x7f\\]/.test(path)||path.startsWith('/')||
      path.split('/').some(p=>!p||p==='.'||p==='..')) fail('Invalid changed path');
  return path;
}
function changedPaths(files) {
  if(!Array.isArray(files)||files.length<1||files.length>3000) fail('Invalid changed-file list');
  const paths=new Set(), seen=new Set();
  for(const file of files) {
    const p=normalizePath(file?.filename);
    if(seen.has(p)) fail('Duplicate changed path');
    seen.add(p); paths.add(p);
    if(!['added','modified','removed','renamed','copied','changed','unchanged'].includes(file?.status)) fail('Invalid changed-file status');
    if(file.status==='renamed'||file.status==='copied') paths.add(normalizePath(file.previous_filename));
    else if(file.previous_filename!==undefined) fail('Unexpected previous path');
  }
  return [...paths];
}
function nonRuntime(path) {
  return /(?:^|\/)(?:README|AGENTS|CHANGELOG|LICENSE)(?:\.[^/]*)?$/i.test(path) ||
    /\.md$/i.test(path) || /^(?:tests?|docs)\//.test(path) || /^src\/BrainTab\.Categories\.Web\/(?:e2e|test-results|playwright-report)\//.test(path) || /(?:^|\/)(?:__tests__|__mocks__)\//.test(path) ||
    /\.(?:test|spec)\.[A-Za-z0-9]+$/.test(path) || /^docs\//.test(path);
}
function classify(paths) {
  const state={backend:false,frontend:false,shared:false,sharedRuntime:false,packaging:false};
  for(const path of paths) {
    if(nonRuntime(path)) continue;
    if(path.startsWith(feRoot)) {
      // Vite/Playwright/etc tooling is explicitly ambiguous unless classified in trailers.
      if(/(?:^|\/)(?:playwright|vitest|eslint)\.config\./.test(path)) state.shared=true;
      else state.frontend=true;
    } else if(beRoot.test(path)) state.backend=true;
    else if(/^docker\/(?:render|api|web)\/Dockerfile(?:\.dockerignore)?$/.test(path)) state.packaging=true;
    else if(path==='src/Directory.Build.props'||path.startsWith('src/')) {
      state.shared=true; state.sharedRuntime=true;
    } else state.shared=true;
  }
  return state;
}
export function validateVersionImpact({pull,files,baseVersions,headVersions,policy={releaseCandidates:[]}}) {
  validTuple(baseVersions); validTuple(headVersions);
  const paths=changedPaths(files);
  const {type,scope,breaking,fields}=metadata(pull?.title,pull?.body);
  // Release automation remains disabled until BE-31 establishes a separately reviewed source.
  // A base-tree policy cannot pin its own hash or safely authorize a descendant candidate.
  if (!policy || Object.keys(policy).length!==1 || !Array.isArray(policy.releaseCandidates) || policy.releaseCandidates.length!==0)
    fail('Release policy must remain empty until a verified release mechanism is implemented');
  if(!sameTuple(baseVersions,headVersions)||paths.includes(canonical[0])||paths.includes(canonical[1]))
    fail('Unauthorized version change; release exemption disabled pending verified mechanism');
  if(scope==='release') fail('Release exemption is disabled pending verified mechanism');
  const state=classify(paths), runtime=state.backend||state.frontend||state.sharedRuntime;
  const explicitBe=fields.get('Backend-Impact'), explicitFe=fields.get('Frontend-Impact');
  const primary=state.backend&&!state.frontend?'be':state.frontend&&!state.backend?'fe':undefined;
  const inferred=breaking?'breaking':type==='feat'?'minor':type==='fix'||type==='perf'?'patch':undefined;
  const ambiguous=state.shared||state.packaging||(state.backend&&state.frontend)||
    (runtime&&(scope!==primary||inferred===undefined));
  if(ambiguous&&(explicitBe===undefined||explicitFe===undefined)) fail('Mixed, shared or ambiguous changes require both impact trailers');
  const backend=explicitBe??(state.backend&&inferred?inferred:'none');
  const frontend=explicitFe??(state.frontend&&inferred?inferred:'none');
  const product=fields.get('Product-Impact')??'none';
  if(backend!=='none'&&!state.backend&&!state.sharedRuntime) fail('Backend impact conflicts with changed component paths');
  if(frontend!=='none'&&!state.frontend&&!state.sharedRuntime) fail('Frontend impact conflicts with changed component paths');
  for(const [component,impact,changed] of [['Backend',backend,state.backend||state.sharedRuntime],['Frontend',frontend,state.frontend||state.sharedRuntime]]) {
    if(changed&&impact==='none'&&!fields.get(component+'-Impact-Reason')) fail(component+' runtime none requires an impact reason');
  }
  const max=Math.max(LEVELS.indexOf(backend),LEVELS.indexOf(frontend));
  if(breaking&&max!==3) fail('Breaking title/footer requires a breaking component');
  if(!breaking&&max===3) fail('Breaking impact requires ! or BREAKING CHANGE footer');
  if(runtime&&inferred&&!breaking&&max!==LEVELS.indexOf(inferred)) fail('Conventional title contradicts component impact');
  if(state.packaging&&!runtime&&product!=='patch') fail('Packaging-only change requires Product-Impact: patch');
  if(product!=='none'&&(!state.packaging||runtime||product!=='patch'||max!==0)) fail('Product-Impact: patch is only permitted for packaging-only changes');
  return {backend,frontend,product,releaseCandidate:false};
}

function snapshot(p) {
  if(!p||p.state!=='open'||!Number.isSafeInteger(p.number)||p.number<=0||!shaPattern.test(p.base?.sha??'')||
      !shaPattern.test(p.head?.sha??'')||p.base?.ref!=='main'||!validRepository(p.base.repo?.full_name)||
      !validRepository(p.head.repo?.full_name)||!Number.isSafeInteger(p.base.repo.id)||!Number.isSafeInteger(p.head.repo.id)||
      !Number.isSafeInteger(p.changed_files)||p.changed_files<1||p.changed_files>3000) fail('Invalid PR metadata');
  return JSON.stringify({number:p.number,title:p.title,body:p.body,base:p.base.sha,head:p.head.sha,
    baseRepo:p.base.repo.id,headRepo:p.head.repo.id,headRef:p.head.ref,author:p.user?.id,files:p.changed_files});
}

// A workflow_run can have no linked PR for a fork. Resolve the open PR from
// GitHub even when a link is present, then cross-check the link if supplied.
async function auditPull(event,api,repository,baseSha) {
  const run=event.workflow_run;
  const baseRepo=event.repository;
  const headRepo=run?.head_repository;
  if(event.action!=='completed'||run?.status!=='completed'||run.event!=='pull_request'||
      run.name!=='Version impact on PR head'||run.path!=='.github/workflows/version-check-head.yml'||
      !validRepository(repository)||baseRepo?.full_name!==repository||run.repository?.full_name!==repository||
      !Number.isSafeInteger(baseRepo.id)||run.repository.id!==baseRepo.id||
      !validRepository(headRepo?.full_name)||!Number.isSafeInteger(headRepo.id)||
      !shaPattern.test(baseSha??'')||!shaPattern.test(run.head_sha??'')||
      typeof run.head_branch!=='string'||!run.head_branch)
    fail('Unexpected version audit workflow source');

  const matches=await api.readOpenPulls(headRepo.full_name,run.head_branch);
  const linked=run.pull_requests;
  const aligned=p=>p?.head?.sha===run.head_sha&&p.head.ref===run.head_branch&&
    p.head.repo?.id===headRepo.id&&p.base?.ref==='main'&&p.base.sha===baseSha&&p.base.repo?.id===baseRepo.id;
  if(!Array.isArray(matches)||matches.length!==1||!aligned(matches[0])||
      matches[0].state!=='open'||matches[0].head.repo.full_name!==headRepo.full_name||
      matches[0].base.repo.full_name!==repository||!Array.isArray(linked)||linked.length>1||
      (linked.length===1&&(!aligned(linked[0])||linked[0].number!==matches[0].number)))
    fail('Missing, ambiguous or stale workflow PR association');
  return matches[0];
}

export async function validatePullRequest({event,api,policy,repository,baseSha}) {
  let expected;
  if(event?.action==='completed') {
    expected=await auditPull(event,api,repository,baseSha);
  } else {
    if(!['opened','edited','reopened','synchronize'].includes(event?.action)) fail('Unsupported PR event');
    expected=event.pull_request;
    if(repository&&expected?.base?.repo?.full_name!==repository) fail('Event repository differs from workflow repository');
  }
  if(!expected||!Number.isSafeInteger(expected.number)||expected.number<=0) fail('Invalid PR event');
  const current=await api.readPull(expected.number);
  const initial=snapshot(current);
  if(current.number!==expected.number||current.head.sha!==expected.head?.sha||current.base.sha!==expected.base?.sha||
      current.base.repo.id!==expected.base?.repo?.id||current.head.repo.id!==expected.head?.repo?.id||
      current.base.repo.full_name!==expected.base.repo.full_name||current.head.repo.full_name!==expected.head.repo.full_name||
      current.head.ref!==expected.head.ref)
    fail('PR head or base changed; rerun validation');
  const files=await api.readFiles(current.number);
  if(files.length!==current.changed_files) fail('Incomplete changed-file inventory');
  const [baseVersions,headVersions]=await Promise.all([
    api.readVersions(current.base.repo.full_name,current.base.sha),
    api.readVersions(current.head.repo.full_name,current.head.sha),
  ]);
  const result=validateVersionImpact({pull:current,files,baseVersions,headVersions,policy});
  if(snapshot(await api.readPull(current.number))!==initial) fail('PR metadata changed during validation; rerun');
  return result;
}

export function githubReader(repository,token,fetchImpl=fetch) {
  if(!validRepository(repository)||typeof token!=='string'||!token) fail('Invalid trusted repository or read token');
  const request=async(path)=>{
    const response=await fetchImpl('https://api.github.com'+path,{
      headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'},
      redirect:'error',signal:AbortSignal.timeout(20000),
    });
    if(!response.ok) fail('GitHub metadata read failed: HTTP '+response.status);
    const content=await response.text();
    if(content.length>16*1024*1024) fail('GitHub metadata response too large');
    try { return JSON.parse(content); } catch { fail('Malformed GitHub metadata response'); }
  };
  const repoPath=repo=>{if(!validRepository(repo))fail('Invalid repository');return '/repos/'+repo.split('/').map(encodeURIComponent).join('/');};
  const getRepo=repoPath(repository);
  const pullPath=number=>{if(!Number.isSafeInteger(number)||number<=0)fail('Invalid PR number');return getRepo+'/pulls/'+number;};
  return {
    readPull:number=>request(pullPath(number)),
    readOpenPulls(headRepository,branch) {
      const owner=headRepository.split('/')[0];
      const query=new URLSearchParams({state:'open',base:'main',head:owner+':'+branch,per_page:'2'});
      return request(getRepo+'/pulls?'+query);
    },
    async readFiles(number) {
      let files=[];
      for(let page=1;page<=30;page++) {
        const response=await request(pullPath(number)+'/files?per_page=100&page='+page);
        if(!Array.isArray(response)||response.length>100) fail('Invalid changed-file page');
        files.push(...response);
        if(response.length<100) return files;
      }
      return files; // caller cross-checks the PR changed_files count and fails if >3000
    },
    async readVersions(repo,sha) {
      if(!shaPattern.test(sha)) fail('Invalid commit SHA');
      const prefix=repoPath(repo)+'/git/';
      const commit=await request(prefix+'commits/'+sha);
      if(commit.sha!==sha||!shaPattern.test(commit.tree?.sha??'')) fail('Unverified commit tree');
      const cache=new Map();
      async function tree(sha) {
        if(!shaPattern.test(sha)) fail('Invalid tree SHA');
        if(!cache.has(sha)) cache.set(sha,request(prefix+'trees/'+sha));
        const value=await cache.get(sha);
        if(value.sha!==sha||value.truncated||!Array.isArray(value.tree)) fail('Incomplete version tree');
        return value.tree;
      }
      const files={};
      for(const path of canonical) {
        let hash=commit.tree.sha;
        const segments=path.split('/');
        for(let i=0;i<segments.length;i++) {
          const entry=(await tree(hash)).find(e=>e.path===segments[i]);
          if(!entry||!shaPattern.test(entry.sha??'')) fail('Missing canonical version path');
          if(i<segments.length-1) {
            if(entry.type!=='tree'||entry.mode!=='040000') fail('Unsafe version directory');
            hash=entry.sha;
          } else {
            if(entry.type!=='blob'||entry.mode!=='100644'||!Number.isSafeInteger(entry.size)||entry.size>8*1024*1024) fail('Unsafe canonical version file');
            const blob=await request(prefix+'blobs/'+entry.sha);
            if(blob.sha!==entry.sha||blob.encoding!=='base64'||typeof blob.content!=='string') fail('Invalid version blob');
            const bytes=Buffer.from(blob.content,'base64');
            if(bytes.length!==entry.size) fail('Incomplete version blob');
            files[path]=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
          }
        }
      }
      return parseVersions(files);
    },
  };
}
if(import.meta.main) {
  try {
    const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
    const repository=process.env.GITHUB_REPOSITORY;
    const policy=JSON.parse(readFileSync(resolve('scripts/version-release-policy.json'),'utf8'));
    const result=await validatePullRequest({event,api:githubReader(repository,process.env.GITHUB_TOKEN),policy,
      repository,baseSha:process.env.GITHUB_SHA});
    console.log(JSON.stringify(result));
  } catch(error) {
    // Do not log untrusted metadata, titles, file paths, response bodies or tokens.
    console.error('PR version impact rejected: '+(error instanceof ValidationError?error.message:'Invalid input or metadata read failed'));
    process.exitCode=1;
  }
}

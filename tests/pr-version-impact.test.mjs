import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateVersionImpact, validatePullRequest, parseVersions, githubReader } from '../scripts/pr-version-impact.mjs';

const sha = 'a'.repeat(40);
const base = 'b'.repeat(40);
const versions = { release:'0.1.0', backend:'0.1.0', frontend:'0.1.0' };
const pull = { number:1, state:'open', title:'fix(be): preserve score', body:'', user:{id:100,login:'developer',type:'User'},
  base:{sha:base,ref:'main',repo:{id:42,full_name:'owner/project'}}, head:{sha,ref:'fix/preserve-score',repo:{id:42,full_name:'owner/project'}}, changed_files:1 };
const file = (filename, previous_filename) => ({ filename, status:previous_filename?'renamed':'modified', ...(previous_filename?{previous_filename}:{}) });
const be = 'src/BrainTab.Categories.Api/Game.cs';
const fe = 'src/BrainTab.Categories.Web/src/Game.tsx';
const shared = 'src/Directory.Build.props';
const pack = 'docker/render/Dockerfile';
const inspect = (title, body, paths, options = {}) => validateVersionImpact({
  pull:{...pull,title,body}, files:paths.map(path=>typeof path==='string'?file(path):path),
  baseVersions:versions, headVersions:versions, policy:{releaseCandidates:[]}, ...options,
});
const fails = (fn, text) => assert.throws(fn,text);

test('single component conventional title infers correct impact; docs and tests are non-shipped', () => {
  assert.deepEqual(inspect('fix(be): preserve score','',[be]),{backend:'patch',frontend:'none',product:'none',releaseCandidate:false});
  assert.deepEqual(inspect('feat(fe): show status','',[fe]),{backend:'none',frontend:'minor',product:'none',releaseCandidate:false});
  assert.equal(inspect('test(fe): verify score','',['src/BrainTab.Categories.Web/src/Game.test.tsx']).frontend,'none');
  assert.equal(inspect('docs: clarify setup','',['docs/README.md']).product,'none');
});

test('mixed paths, mismatched scope, shared files, and renamed runtime paths demand both trailers', () => {
  for (const paths of [[be,fe],[shared],[file(fe,be)]]) fails(()=>inspect('fix(be): adjust score','',paths),/both impact trailers/i);
  fails(()=>inspect('feat(fe): adjust score','',[be]),/both impact trailers/i);
  assert.deepEqual(inspect('feat: adjust score','Backend-Impact: minor\nFrontend-Impact: patch',[be,fe]),{backend:'minor',frontend:'patch',product:'none',releaseCandidate:false});
  fails(()=>inspect('fix: adjust shared properties','Backend-Impact: none\nFrontend-Impact: none',[shared]),/reason/i);
  assert.equal(inspect('refactor: preserve shared behavior','Backend-Impact: none\nFrontend-Impact: none\nBackend-Impact-Reason: Only reorganized unchanged build behavior.\nFrontend-Impact-Reason: No shipped web behavior changes.',[shared]).backend,'none');
});

test('untrusted title and trailers are data, never commands; contradictory and duplicate inputs fail closed', () => {
  fails(()=>inspect('"; touch /tmp/owned #','',[be]),/conventional/i);
  fails(()=>inspect('fix(be): score','Backend-Impact: patch\nBackend-Impact: minor',[be]),/duplicate/i);
  fails(()=>inspect('feat(be): score','Backend-Impact: patch',[be]),/contradict/i);
  fails(()=>inspect('fix(be): score','Frontend-Impact: minor',[be]),/path|component/i);
  fails(()=>inspect('fix(be): score','Backend-Impact: unexpected',[be]),/invalid/i);
  fails(()=>inspect('fix(be): score','Backend-Impact: none',[be]),/reason/i);
});

test('breaking marker and footer require at least one breaking component; misplaced incompatible trailer fails', () => {
  assert.equal(inspect('feat(be)!: change scoring','',[be]).backend,'breaking');
  assert.equal(inspect('fix(fe): replace protocol','BREAKING CHANGE: old URLs no longer work',[fe]).frontend,'breaking');
  fails(()=>inspect('fix(be)!: score','Backend-Impact: patch',[be]),/breaking/i);
  fails(()=>inspect('feat: change both','Backend-Impact: minor\nFrontend-Impact: minor\nBREAKING CHANGE: protocol changed',[be,fe]),/breaking/i);
  fails(()=>inspect('feat(be): score','Backend-Impact: breaking',[be]),/breaking/i);
});

test('packaging-only changes require explicit product patch; operational file without shipped effect requires both trailers', () => {
  fails(()=>inspect('fix: package image','Backend-Impact: none\nFrontend-Impact: none',[pack]),/Product-Impact/i);
  assert.equal(inspect('fix: package image','Backend-Impact: none\nFrontend-Impact: none\nProduct-Impact: patch',[pack]).product,'patch');
  fails(()=>inspect('docs: instructions','Product-Impact: patch',['docs/README.md']),/packaging/i);
  fails(()=>inspect('chore: update workflow','',['.github/workflows/a.yml']),/both impact trailers/i);
});

test('routine canonical version edits are denied; dependency edits may preserve root versions', () => {
  for (const p of ['release-manifest.json','src/VERSION.backend']) fails(()=>inspect('chore: edit versions','Backend-Impact: none\nFrontend-Impact: none',[p]),/version/i);
  fails(()=>inspect('chore(fe): dependencies','Backend-Impact: none\nFrontend-Impact: patch',['src/BrainTab.Categories.Web/package.json'],{headVersions:{...versions,frontend:'0.1.1'}}),/version/i);
  assert.equal(inspect('fix(fe): dependencies','','src/BrainTab.Categories.Web/package.json'.split()).frontend,'patch');
});

test('release exemption is disabled until separately verified source and non-circular policy mechanism exist', () => {
  const candidate={release:'0.1.1',backend:'0.1.1',frontend:'0.1.0'};
  const releasePull={...pull,title:'chore(release): prepare v0.1.1',user:{id:555,login:'release-bot[bot]',type:'Bot'},head:{...pull.head,ref:'chore/release-0.1.1'}};
  const policy={releaseCandidates:[{repositoryId:42,botId:555,botLogin:'release-bot[bot]',headSha:sha,baseSha:base,headRef:'chore/release-0.1.1',versions:candidate}]};
  const entries=['release-manifest.json','src/VERSION.backend','CHANGELOG.md'];
  fails(()=>inspect('', '',entries,{pull:releasePull,headVersions:candidate}),/release|version/i);
  fails(()=>inspect('', '',entries,{pull:releasePull,headVersions:candidate,policy}),/release|policy/i);
  for (const invalid of [{...releasePull,user:{...releasePull.user,id:556}},{...releasePull,head:{...releasePull.head,sha:'c'.repeat(40)}},{...releasePull,head:{...releasePull.head,repo:{id:43,full_name:'fork/project'}}}]) fails(()=>inspect('','',entries,{pull:invalid,headVersions:candidate,policy}),/release|version/i);
  fails(()=>inspect('','',[...entries,be],{pull:releasePull,headVersions:candidate,policy}),/release|path/i);
});

test('all canonical version fields are parsed strictly and synchronized', () => {
  const content = {'release-manifest.json':JSON.stringify(versions),'src/VERSION.backend':'0.1.0\n','src/BrainTab.Categories.Web/package.json':'{"version":"0.1.0"}','src/BrainTab.Categories.Web/package-lock.json':'{"version":"0.1.0","packages":{"":{"version":"0.1.0"}}}'};
  assert.deepEqual(parseVersions(content),versions);
  fails(()=>parseVersions({...content,'src/BrainTab.Categories.Web/package-lock.json':'{"version":"0.1.0","packages":{"":{"version":"0.1.1"}}}'}),/version/i);
  fails(()=>parseVersions({...content,'release-manifest.json':'{"release":"0.1.0","release":"0.1.0","backend":"0.1.0","frontend":"0.1.0"}'}),/duplicate/i);
});

test('rerun metadata validation after title/body edit; changed head/base or metadata race fails closed', async () => {
  const event={action:'edited',pull_request:{...pull,title:'fix(be): previous title'}};
  const current={...pull,title:'feat(be): edited title'};
  const api = { readPull:async()=>current, readFiles:async()=>[file(be)], readVersions:async()=>versions };
  assert.equal((await validatePullRequest({event,api,policy:{releaseCandidates:[]}})).backend,'minor');
  for(const latest of [{...current,title:'untrusted title'},{...current,head:{...pull.head,sha:'c'.repeat(40)}}]) await assert.rejects(validatePullRequest({event,api:{...api,readPull:async()=>latest},policy:{releaseCandidates:[]}}));
  let calls=0;
  await assert.rejects(validatePullRequest({event,api:{...api,readPull:async()=>++calls===1?current:{...current,body:'changed while checking'}},policy:{releaseCandidates:[]}}),/changed|race/i);
});


const repository = pull.base.repo.full_name;
const policy = {releaseCandidates:[]};
const source = {
  name:'Version impact on PR head', path:'.github/workflows/version-check-head.yml',
  event:'pull_request', status:'completed', conclusion:'success', repository:pull.base.repo,
  head_repository:pull.head.repo, head_sha:sha, head_branch:pull.head.ref, pull_requests:[pull],
};

function audit(run = {}, matches = [pull], current = pull, context = {}) {
  return validatePullRequest({
    event:{action:'completed',repository:pull.base.repo,workflow_run:{...source,...run}},
    repository, baseSha:base, policy,
    api:{
      readOpenPulls:async()=>matches, readPull:async()=>current,
      readFiles:async()=>[file(be)], readVersions:async()=>versions,
    },
    ...context,
  });
}

test('workflow_run audits the current PR independently of the upstream verdict and stale title', async () => {
  const edited={...pull,title:'feat(be): introduce an option'};
  assert.equal((await audit({conclusion:'failure'},[pull],edited)).backend,'minor');
  await assert.rejects(audit({},[pull],{...pull,title:'invalid'}),/Conventional/);
  await assert.rejects(audit({},[pull],{...pull,state:'closed'}),/metadata/);
  await assert.rejects(audit({},[pull],{...pull,head:{...pull.head,ref:'renamed'}}),/changed/);
});

test('an empty fork association resolves through a single verified open PR targeting main', async () => {
  const head={...pull.head,repo:{id:44,full_name:'fork/project'}};
  const fork={...pull,head};
  const run={pull_requests:[],head_repository:head.repo};
  assert.equal((await audit(run,[fork],fork)).backend,'patch');
  for (const matches of [[],[pull],[fork,fork],[{...fork,base:{...fork.base,ref:'feature'}}]]) {
    await assert.rejects(audit(run,matches,fork),/association/);
  }

  const api=githubReader(repository,'fake',async (url,options)=>{
    const request=new URL(url);
    assert.equal(request.pathname,'/repos/owner/project/pulls');
    assert.deepEqual(Object.fromEntries(request.searchParams),{base:'main',state:'open',head:'fork:fix/a&base=x',per_page:'2'});
    assert.equal(options.redirect,'error');
    return Response.json([fork]);
  });
  assert.deepEqual(await api.readOpenPulls('fork/project','fix/a&base=x'),[fork]);
});

test('audit rejects an unexpected workflow, repository, revision, branch or ambiguous PR link', async () => {
  for (const change of [
    {event:'push'}, {path:'.github/workflows/untrusted.yml'}, {name:'other'},
    {status:'in_progress'}, {repository:{...source.repository,id:88}},
    {head_repository:null}, {head_sha:base}, {head_branch:'other'},
    {pull_requests:[pull,pull]}, {pull_requests:[{...pull,number:4}]},
    {pull_requests:[{...pull,head:{...pull.head,sha:base}}]},
    {pull_requests:[{...pull,base:{...pull.base,sha}}]},
  ]) await assert.rejects(audit(change),/workflow|association/);
  await assert.rejects(audit({},[pull],pull,{repository:'other/project'}),/workflow/);
  await assert.rejects(audit({},[pull],pull,{baseSha:sha}),/association/);
});

test('default-branch audit follows the PR-head workflow with no untrusted checkout, artifacts or cache', () => {
  const gate=readFileSync(new URL('../.github/workflows/version-check.yml',import.meta.url),'utf8');
  assert.match(gate,/workflow_run:\s+workflows: \[Version impact on PR head\]\s+types: \[completed\]/);
  assert.doesNotMatch(gate,/pull_request_target|download-artifact|actions\/cache|github\.event\./);
  assert.match(gate,/package-manager-cache: false/);
  assert.match(gate,/contents: read/);
  assert.match(gate,/pull-requests: read/);
  assert.match(gate,/ref: \$\{\{ github\.sha \}\}/);
  assert.match(gate,/persist-credentials: false/);
  assert.doesNotMatch(gate,/write|secrets\.|github.event.pull_request.(title|body|head.sha)/);
  assert.match(gate,/node scripts\/pr-version-impact.mjs/);
  const head=readFileSync(new URL('../.github/workflows/version-check-head.yml',import.meta.url),'utf8');
  assert.match(head,/^name: Version impact on PR head$/m);
  assert.match(head,/pull_request:/);
  assert.match(head,/types: \[opened, edited, reopened, synchronize\]/);
  assert.match(head,/ref: \$\{\{ github.event.pull_request.base.sha \}\}/);
  assert.match(head,/contents: read/); assert.match(head,/pull-requests: read/);
  assert.doesNotMatch(head,/secrets\.|github.event.pull_request.(title|body|head.sha)/);
  assert.match(head,/Version impact bootstrap: NOT ENFORCED/);
  const ci=readFileSync(new URL('../.github/workflows/version-impact-tests.yml',import.meta.url),'utf8');
  assert.match(ci,/pull_request:/);
  assert.match(ci,/node scripts\/version.mjs check/);
  assert.match(ci,/tests\/version.test.mjs tests\/pr-version-impact.test.mjs/);
});

test('current PR metadata is fetched on edit, closed PR and incomplete file list are rejected', async () => {
  const event={action:'edited',pull_request:pull};
  for(const current of [{...pull,state:'closed'},{...pull,changed_files:2}]) {
    const api={readPull:async()=>current,readFiles:async()=>[file(be)],readVersions:async()=>versions};
    await assert.rejects(validatePullRequest({event,api,policy:{releaseCandidates:[]}}),/PR|changed-file/i);
  }
});

test('GitHub reader requests exact paginated data, never forwards auth through redirects, and rejects path traversal', async () => {
  const calls=[];
  const api=githubReader('owner/project','fake-read-only-token',async(url,options)=>{
    calls.push(url);
    assert.equal(new URL(url).origin,'https://api.github.com');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer fake-read-only-token');
    const page=new URL(url).searchParams.get('page');
    if(page==='1')return Response.json(Array.from({length:100},(_,i)=>file('docs/'+i+'.md')));
    if(page==='2')return Response.json([file('docs/100.md')]);
    return Response.json(pull);
  });
  assert.equal((await api.readFiles(1)).length,101);
  assert.equal(calls.length,2);
  assert.throws(()=>githubReader('owner/..','fake',async()=>{throw new Error('unexpected fetch')}),/repository/i);
  await assert.rejects(api.readVersions('owner/..',sha),/repository/i);
});
test('ordinary FE fixture directories remain conservatively runtime unless inside known test-only paths',()=>{
  assert.equal(inspect('fix(fe): change default demo fixture','',['src/BrainTab.Categories.Web/src/fixtures/settings.ts']).frontend,'patch');
  assert.equal(inspect('test(fe): test fixture','',['src/BrainTab.Categories.Web/e2e/fixtures/settings.ts']).frontend,'none');
});
test('metadata body trailer examples in fenced blocks are not valid author declarations',()=>{
  fails(()=>inspect('fix: adjust shared','```\nBackend-Impact: patch\nFrontend-Impact: patch\n```',[shared]),/both impact trailers/i);
  assert.equal(inspect('fix(be): literal $(echo harmless) is data','',[be]).backend,'patch');
});

test('reader obtains canonical files from verified Git tree and rejects symlinks, missing trees, and bad blob lengths', async () => {
  const h=n=>n.toString(16).padStart(40,'0');
  const blobs={'release-manifest.json':JSON.stringify(versions),'VERSION.backend':'0.1.0\n','package.json':'{"version":"0.1.0"}','package-lock.json':'{"version":"0.1.0","packages":{"":{"version":"0.1.0"}}}'};
  const asBlob=(path,number)=>({path,sha:h(number),size:Buffer.byteLength(blobs[path]),type:'blob',mode:'100644'});
  const asTree=(path,number)=>({path,sha:h(number),type:'tree',mode:'040000'});
  const map={
    [h(1)]:[asBlob('release-manifest.json',4),asTree('src',2)],
    [h(2)]:[asBlob('VERSION.backend',5),asTree('BrainTab.Categories.Web',3)],
    [h(3)]:[asBlob('package.json',6),asBlob('package-lock.json',7)],
  };
  let fault='';
  const names=['release-manifest.json','VERSION.backend','package.json','package-lock.json'];
  const api=githubReader('owner/project','fake',async(url,options)=>{
    assert.equal(options.redirect,'error'); assert.match(url,/^https:\/\/api\.github\.com\/repos\/fork\/project\/git\//);
    const [kind,id]=new URL(url).pathname.split('/').slice(-2);
    if(kind==='commits')return Response.json({sha:fault==='commit'?'c'.repeat(40):sha,tree:{sha:h(1)}});
    if(kind==='trees') {
      const tree=map[id].map(entry=>fault==='symlink'&&entry.path==='package.json'?{...entry,mode:'120000'}:entry);
      return Response.json({sha:id,truncated:fault==='truncated',tree});
    }
    const name=names[Number.parseInt(id,16)-4];
    return Response.json({sha:id,encoding:'base64',content:Buffer.from(blobs[name]+(fault==='blob'?'x':'')).toString('base64')});
  });
  assert.deepEqual(await api.readVersions('fork/project',sha),versions);
  for(fault of ['commit','symlink','truncated','blob'])await assert.rejects(api.readVersions('fork/project',sha),/commit|version|tree|blob|file/i);
});

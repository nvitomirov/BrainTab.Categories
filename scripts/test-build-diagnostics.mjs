import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {verifyEmbeddedIdentity} from './build-diagnostics.mjs';
import {eventually} from './smoke-render.mjs';
import {isReady} from './deploy-render.mjs';

const revision=process.env.DEPLOY_REVISION;
assert.match(revision??'',/^[a-f0-9]{40}$/);
const manifest=JSON.parse(readFileSync(new URL('../release-manifest.json',import.meta.url)));
const expected={revision,releaseVersion:manifest.release,backendVersion:manifest.backend,frontendVersion:manifest.frontend,buildKind:'candidate'};
const staleRoot=process.env.BUILD_DIAGNOSTICS_STALE_ROOT;
assert.ok(staleRoot,'Separate stale candidate bundle required');
const staleInfo=JSON.parse(readFileSync(join(staleRoot,'build-info.json'),'utf8'));
assert.notEqual(staleInfo.revision,revision);
const staleJs=readdirSync(join(staleRoot,'assets')).filter(name=>name.endsWith('.js')).map(name=>readFileSync(join(staleRoot,'assets',name),'utf8')).join('\n');
assert.equal(verifyEmbeddedIdentity(staleJs,staleInfo),true);
assert.throws(()=>verifyEmbeddedIdentity(staleJs,expected),/mismatch/);
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:120_000});
const prefix='categories-build-'+crypto.randomUUID().slice(0,12), postgres=prefix+'-db', api=prefix+'-api';
const image='categories-build-diagnostics:test', password=crypto.randomUUID();
const connection='Host=postgres;Database=postgres;Username=postgres';
const env=['-e','BRAINTAB_POSTGRESQL='+connection,'-e','BRAINTAB_POSTGRES_PASSWORD='+password];
let browser;
function readTuple(value) {
  for(const key of ['revision','releaseVersion','backendVersion','frontendVersion']) assert.equal(value[key],expected[key],key+' mismatch');
}
async function verify(origin) {
  for(const [path,status] of [['/api/health','ok'],['/api/health/startup','started'],['/api/health/ready','ready']]){
    const response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(10000)});
    assert.equal(response.status,200);assert.match(response.headers.get('cache-control')??'',/no-store/);
    const body=await response.json();assert.equal(body.status,status);readTuple(body);
    if(path==='/api/health')assert.equal(body.mock,false);
  }
  const json=await fetch(origin+'/build-info.json',{redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(json.status,200);assert.deepEqual(await json.json(),expected);
  const page=await fetch(origin+'/',{redirect:'error',signal:AbortSignal.timeout(10000)});
  const html=await page.text();
  const paths=[...html.matchAll(/<script\b[^>]*\bsrc="(\/assets\/[A-Za-z0-9_.-]+\.js)"/g)].map(m=>m[1]);
  assert.ok(paths.length>0,'Missing actual rendered JS entry');
  const js=await Promise.all(paths.map(async path=>{const response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(10000)});assert.equal(response.status,200);return response.text();}));
  verifyEmbeddedIdentity(js.join('\n'),expected);
  const logs=docker('logs',api);
  assert.ok(!logs.includes(password),'Synthetic DB credential must not be in structured logs');
  const events=logs.split('\n').flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
  const startup=events.filter(e=>e.eventName==='HostStarted');
  assert.ok(startup.length>0,'Expected structured startup event');
  for(const event of startup) {
    assert.equal(event.serviceVersion,expected.backendVersion+'.0');assert.equal(event.releaseVersion,expected.releaseVersion);assert.equal(event.revision,revision);
  }
  const context=await browser.newContext({locale:'en-US'});
  try {
    const p=await context.newPage();
    await p.addInitScript(()=>localStorage.setItem('braintab.categories.language','en'));
    await p.goto(origin,{waitUntil:'domcontentloaded'});
    await p.getByRole('button',{name:'Close',exact:true}).click({timeout:15_000});
    await p.getByText('About this build',{exact:true}).click();
    await p.getByText('Product '+expected.releaseVersion+' · Frontend '+expected.frontendVersion,{exact:true}).waitFor();
    await p.getByText('Revision build',{exact:true}).waitFor();
    await p.getByText(revision,{exact:true}).waitFor();
  }finally{await context.close();}
}
try {
  docker('network','create',prefix);
  docker('run','-d','--name',postgres,'--network',prefix,'--network-alias','postgres','-e','POSTGRES_PASSWORD='+password,'postgres:17-alpine');
  await eventually(()=>{try{docker('exec',postgres,'pg_isready','-h','127.0.0.1','-U','postgres');return true;}catch{return false;}});
  docker('run','--rm','--network',prefix,...env,image,'migrate');
  docker('run','-d','--name',api,'--network',prefix,'--memory','512m','--cpus','1','-p','127.0.0.1::8080',...env,image);
  const {chromium}=createRequire(new URL('../src/BrainTab.Categories.Web/package.json',import.meta.url))('@playwright/test');
  browser=await chromium.launch();
  let origin='http://'+docker('port',api,'8080/tcp').trim();
  await eventually(()=>isReady(origin,revision));
  await verify(origin);
  docker('restart',api);
  origin='http://'+docker('port',api,'8080/tcp').trim();
  await eventually(()=>isReady(origin,revision));
  await verify(origin);
  console.log(JSON.stringify({revision,versions:manifest,archiveBuild:true,memoryBytes:512*1024*1024,healthTupleBeforeAfter:true,actualJsBeforeAfter:true,browserAboutBeforeAfter:true,structuredLogIdentity:true,staleBundleRejected:true}));
} finally {
  if(browser)await browser.close();
  for(const name of [api,postgres]){try{docker('rm','-f',name);}catch{ /* only own containers */ }}
  try{docker('network','rm',prefix);}catch{ /* only own network */ }
}

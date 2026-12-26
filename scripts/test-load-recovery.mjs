import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { eventually } from './smoke-render.mjs';
import { isReady } from './deploy-render.mjs';
import { parseConfiguration, runLoad } from './load-recovery.mjs';

const revision = process.env.DEPLOY_REVISION;
assert.match(revision || '', /^[0-9a-f]{40}$/);
const image = 'categories-load:test';
const prefix = 'categories-load-' + crypto.randomUUID().slice(0,12);
const db = prefix + '-db', api = prefix + '-api';
const password = crypto.randomUUID(), connection = 'Host=postgres;Database=postgres;Username=postgres;Maximum Pool Size=30';
const docker = (...args) => execFileSync('docker', args, {encoding:'utf8', timeout:120_000});
try {
  docker('network','create',prefix);
  docker('run','-d','--name',db,'--network',prefix,'--network-alias','postgres','-e','POSTGRES_PASSWORD='+password,'postgres:17-alpine');
  await eventually(()=>{
    try { docker('exec',db,'pg_isready','-h','127.0.0.1','-U','postgres'); return true; } catch { return false; }
  });
  const env=['-e','BRAINTAB_POSTGRESQL='+connection,'-e','BRAINTAB_POSTGRES_PASSWORD='+password];
  docker('run','--rm','--network',prefix,...env,image,'migrate');
  docker('run','-d','--name',api,'--network',prefix,'--memory','512m','--cpus','1',
    '-p','127.0.0.1::8080',...env,image);
  const origin='http://'+docker('port',api,'8080/tcp').trim();
  await eventually(()=>isReady(origin,revision));
  const cfg=parseConfiguration({...process.env,LOAD_ORIGIN:origin,LOAD_DISPOSABLE:'yes'});
  cfg.apiMemoryLimitBytes=512*1024*1024;
  cfg.apiCpuLimit=1;
  cfg.database='postgres:17-alpine; disposable';
  const report=await runLoad(cfg,revision,{restart:async()=>{
    docker('restart',api);
    await eventually(()=>isReady(origin,revision));
  }});
  writeFileSync('load-report.json',JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
  assert.ok(report.complete,'One or more load/recovery invariants failed or measurement incomplete');
} finally {
  for (const name of [api,db]) {
    try { docker('rm','-f',name); } catch { }
  }
  try { docker('network','rm',prefix); } catch { }
}

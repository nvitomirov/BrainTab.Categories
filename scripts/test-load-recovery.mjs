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
  const sql=text=>docker('exec',db,'psql','-U','postgres','-v','ON_ERROR_STOP=1','-Atc',text).trim();
  const report=await runLoad(cfg,revision,{
    holdPending: async()=>{
      // This trigger exists only in the disposable database. Hold the next submit event regardless of dispatcher polling speed.
      sql("CREATE FUNCTION isolated_hold_submit() RETURNS trigger AS $ BEGIN IF NEW.event_type = 'AnswersSubmitted' THEN NEW.next_attempt_at = now() + interval '10 minutes'; END IF; RETURN NEW; END; $ LANGUAGE plpgsql; CREATE TRIGGER isolated_hold_submit BEFORE INSERT ON outbox_messages FOR EACH ROW EXECUTE FUNCTION isolated_hold_submit();");
    },
    restart:async pending=>{
      assert.match(pending.roomId,/^[0-9a-f-]{36}$/i);
      assert.match(pending.roundId,/^[0-9a-f-]{36}$/i);
      const ids=sql("SELECT id FROM outbox_messages WHERE processed_at IS NULL AND invalid_at IS NULL AND event_type='AnswersSubmitted' AND next_attempt_at > now() AND payload->>'roomId'='"+pending.roomId+"' AND payload->>'roundId'='"+pending.roundId+"'");
      assert.match(ids,/^[0-9a-f-]{36}$/i,'Exactly one held pending event required');
      const started=performance.now();
      docker('kill',api);
      sql("DROP TRIGGER isolated_hold_submit ON outbox_messages; DROP FUNCTION isolated_hold_submit(); UPDATE outbox_messages SET next_attempt_at=NULL WHERE id='"+ids+"'");
      docker('start',api);
      await eventually(()=>isReady(origin,revision));
      const readinessMs=performance.now()-started;
      await eventually(()=>sql("SELECT (processed_at IS NOT NULL AND invalid_at IS NULL)::int FROM outbox_messages WHERE id='"+ids+"'")==='1');
      return {pendingCount:1,processed:true,readinessMs,deliveryMs:performance.now()-started};
    }
  });
  writeFileSync('load-report.json',JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
  assert.ok(report.complete,'One or more load/recovery invariants failed or measurement incomplete');
} finally {
  for (const name of [api,db]) {
    try { docker('rm','-f',name); } catch { }
  }
  try { docker('network','rm',prefix); } catch { }
}

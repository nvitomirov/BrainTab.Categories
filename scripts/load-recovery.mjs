import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import {createEventReceiptDiagnostics,createPhaseDiagnostics} from './load-latency-diagnostics.mjs';

const integer = (value, fallback, min, max) => {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error('Invalid load configuration');
  return number;
};
export function parseConfiguration(env) {
  if (env.LOAD_DISPOSABLE !== 'yes') throw new Error('Explicit disposable environment acknowledgement required');
  const origin = new URL(env.LOAD_ORIGIN || 'http://127.0.0.1:8080');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('Load must use loopback');
  if (origin.protocol !== 'http:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw new Error('Expected an HTTP loopback origin');
  const rooms = integer(env.LOAD_ROOMS, 2, 2, 100);
  const durationMs = integer(env.LOAD_DURATION_MS, 30_000, 30_000, 1_800_000);
  const spikeRooms = integer(env.LOAD_SPIKE_ROOMS, 0, 0, 100);
  const spikeDurationMs = integer(env.LOAD_SPIKE_DURATION_MS, 30_000, 30_000, 300_000);
  if (spikeRooms && (spikeRooms < rooms * 2 || spikeRooms > rooms * 3 || spikeDurationMs * 2 >= durationMs)) throw new Error('Spike requires 2–3x rooms and duration shorter than half the steady window');
  return { origin: origin.origin, rooms, playersPerRoom: 4, spikeRooms, spikeDurationMs,
    durationMs,
    rampMs: integer(env.LOAD_RAMP_MS, 1000, 0, 600_000),
    reconnectFraction: .075, scope: 'disposable-loopback-node-http-signalr' };
}
const counters = () => ({ expected: 0, attempted: 0, succeeded: 0, timedOut: 0, missing: 0, intentionalRejected: 0 });
export function createScenario(name) {
  return { name, commands: counters(), recoveries: counters(), commandLatencyMs: [],
    eventLatencyMs: [], transitionLatencyMs: [], lobbyLatencyMs: [], recoveryLatencyMs: [],
    missingLatency: { command: 0, event: 0, transition: 0, lobby: 0, recovery: 0 },
    errors: [], integrityViolations: [], complete: false };
}
export async function recordAttempt(scenario, kind, action, intentionalRejected = false) {
  const group = scenario[kind], start = performance.now();
  if (intentionalRejected) {
    const result = await action();
    group.intentionalRejected++;
    return result;
  }
  group.expected++; group.attempted++;
  try {
    const result = await action();
    group.succeeded++;
    scenario[kind === 'commands' ? 'commandLatencyMs' : 'recoveryLatencyMs'].push(performance.now() - start);
    return result;
  } catch (error) {
    if (['TimeoutError', 'AbortError'].includes(error.name)) group.timedOut++;
    scenario.missingLatency[kind === 'commands' ? 'command' : 'recovery']++;
    scenario.errors.push({ kind, reason: error.name === 'TimeoutError' ? 'timeout' : 'failed', ...(Number.isInteger(error.status)?{status:error.status,operation:error.operation}: {}) });
    throw error;
  }
}
export function summarizeLatency(samples) {
  const sorted = [...samples].sort((a,b) => a-b);
  const at = q => sorted.length ? sorted[Math.ceil(q * sorted.length)-1] : null;
  return { count: sorted.length, p50: at(.5), p95: at(.95), p99: at(.99) };
}
export function chooseReconnects(size, fraction) {
  if (!Number.isSafeInteger(size) || size < 1 || fraction < .05 || fraction > .10) throw new Error('Invalid reconnect cohort');
  const n = Math.max(1, Math.round(size * fraction));
  return new Set(Array.from({length:n}, (_,i) => Math.floor(i*size/n)));
}
export function hasExpectedMembership(snapshot, actors) {
  const expected=new Set(actors.map(a=>a.memberId));
  const seen=new Set(snapshot.members.map(member=>member.playerId));
  return expected.size===actors.length && seen.size===actors.length && snapshot.members.length===actors.length && [...expected].every(id=>seen.has(id));
}
export function commandFailure(method,path,status) {
  const operation=path.endsWith('/votes')?'vote':path.includes('/answers/')?'save':path.endsWith('/submit')?'submit':path.endsWith('/continue')?'continue':path.endsWith('/start')?'start':path.endsWith('/join')?'join':path==='/api/rooms'?'create':path==='/api/profile'?'profile':method==='GET'?'read':'other';
  return Object.assign(new Error('Unexpected HTTP status '+status+' during '+operation),{status,operation});
}
export function roundPacingDelay(start,end) {return Math.max(0,15000-(end-start));}
const command = () => ({ commandId: crypto.randomUUID() });
async function poll(fn, ms = 45_000) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new DOMException('Timed out waiting for state', 'TimeoutError');
}
function invariant(s, condition, label) {
  if (!condition) {
    s.integrityViolations.push(label);
    throw new Error(label);
  }
}
export async function runLoad(configuration, revision, { restart, holdPending, guard, profiler, latencyDiagnostics=false } = {}) {
  parseConfiguration({ LOAD_ORIGIN: configuration.origin, LOAD_DISPOSABLE: 'yes', LOAD_ROOMS: String(configuration.rooms), LOAD_DURATION_MS: String(configuration.durationMs), LOAD_RAMP_MS: String(configuration.rampMs), LOAD_SPIKE_ROOMS: String(configuration.spikeRooms || 0), LOAD_SPIKE_DURATION_MS: String(configuration.spikeDurationMs || 30000) });
  const s = createScenario('baseline');
  const receiptDiagnostics=latencyDiagnostics?createEventReceiptDiagnostics(summarizeLatency):null;
  const phaseDiagnostics=latencyDiagnostics?createPhaseDiagnostics():null;
  const runStarted = performance.now();
  const report = { schemaVersion: 1, revision, configuration: { ...configuration,
    logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(), minimumRoundCycleMs: 15000 },
    scenarios: [s], complete: false, observed: { maxConcurrentRooms: 0, completedRounds: 0, lobbySetupMs: [], restart: 'not-run', deadlineTransitions: 0, pendingOutbox: 'not-tested' },
    limitations: ['Node HTTP response and SignalR receipt measurements are not browser presentation times',
      'Pending-Outbox crash evidence is available only through the isolated Docker wrapper',
      'Worker/DB resource metrics require a separately configured local monitoring stack'] };
  // Validate the exact local application before creating any profiles.
  const ready = await fetch(configuration.origin + '/api/health/ready', { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  const health = await ready.json();
  if (!ready.ok || health.status !== 'ready' || health.revision !== revision) throw new Error('Unexpected local revision/readiness');
  const { HubConnectionBuilder, HubConnectionState, LogLevel } = createRequire(
    new URL('../src/BrainTab.Categories.Web/package.json', import.meta.url))('@microsoft/signalr');
  const rooms = [];
  let profilePhase='ramp', startedRooms=0, activeRooms=0;
  profiler?.observe(()=>({phase:profilePhase,activeRooms:profilePhase==='ramp'?startedRooms:activeRooms,
    commandsAttempted:s.commands.attempted,completedRounds:report.observed.completedRounds}));
  let guardReason=null;
  function checkGuard(){
    if(!guard)return;
    guardReason=guardReason??guard.reason()??(s.errors.length?'scenario-error':s.integrityViolations.length?'integrity-error':null);
    if(guardReason)throw new Error('Guarded isolated test aborted');
  }
  let plannedCommands = 0, plannedRecoveries = 0;
  async function settleAll(promises) {
    const outcomes=await Promise.allSettled(promises);
    if(outcomes.some(o=>o.status==='rejected')) throw new Error('Parallel actions failed');
    return outcomes.map(o=>o.value);
  }
  const totalRooms = configuration.spikeRooms || configuration.rooms;
  const cohort = chooseReconnects(totalRooms * 4, configuration.reconnectFraction);
  report.observed.reconnectCohortSize = cohort.size;
  report.observed.reconnectCohortFraction = cohort.size / (totalRooms * 4);
  async function call(path, actor, method = 'GET', body, count = method !== 'GET', cleaning = false) {
    if(!cleaning)checkGuard();
    const action = async () => {
      const headers = { 'Content-Type': 'application/json' };
      if (actor.cookie) headers.Cookie = actor.cookie;
      headers['X-Game-Tab'] = actor.tab;
      const response = await fetch(new URL(path, configuration.origin), { method, headers, redirect: 'error',
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw commandFailure(method,path,response.status);
      const data = await response.json();
      if (path === '/api/profile' && method === 'POST') {
        actor.cookie = response.headers.getSetCookie().find(v=>v.startsWith('__Host-braintab-session='))?.split(';')[0];
        assert.ok(actor.cookie);
        actor.id = data.playerId;
      }
      return data;
    };
    return count ? recordAttempt(s, 'commands', action) : action();
  }
  async function connect(room, actor) {
    checkGuard();
    actor.hub = new HubConnectionBuilder().withUrl(configuration.origin + '/hubs/game',
      { headers: { Cookie: actor.cookie } }).configureLogging(LogLevel.None).build();
    for (const event of ['GameStarted', 'RoundStarted', 'ResultsReady', 'RoundReviewStarted', 'AnswersSubmitted']) {
      actor.hub.on(event, payload => {
        if (String(payload.roomId).toLowerCase() !== String(room.id).toLowerCase()) {
          s.integrityViolations.push('cross-room-event');
          return;
        }
        actor.events.push({ event, roundId: String(payload.roundId).toLowerCase(), time: performance.now() });
      });
    }
    await actor.hub.start();
    assert.equal((await actor.hub.invoke('TakeOver', room.code, actor.tab)).subscribed, true);
    actor.heartbeat = setInterval(() => {
      if (actor.hub.state === HubConnectionState.Connected) void actor.hub.invoke('Heartbeat').catch(() => {});
    }, 10_000);
  }
  async function waitEvent(room, event, roundId, from, measure = true, phase = profilePhase) {
    await settleAll(room.actors.map(async actor => {
      try {
        const receipt = await poll(() => { checkGuard(); return actor.events.find(e => e.event === event &&
          e.roundId === String(roundId).toLowerCase() && e.time >= from); });
        if (measure) s.eventLatencyMs.push(receipt.time - from);
        receiptDiagnostics?.record(event, phase, receipt.time - from, measure);
      } catch (error) { s.missingLatency.event++; receiptDiagnostics?.record(event,phase,null,measure);throw error; }
    }));
  }
  async function recover(room, actor, stop = true) {
    checkGuard();
    await recordAttempt(s, 'recoveries', async () => {
      if (stop) await actor.hub.stop();
      if (actor.hub.state !== HubConnectionState.Disconnected) await actor.hub.stop();
      await actor.hub.start();
      assert.equal((await actor.hub.invoke('Resume', room.code, actor.tab)).subscribed, true);
      const snapshot = await call(room.path, actor);
      invariant(s, snapshot.currentPlayerId === actor.memberId && snapshot.roomId === room.id, 'wrong-personalized-recovery');
    });
  }
  async function setup(index) {
    checkGuard();
    const room = { actors: Array.from({length:4}, (_, player) => ({tab:crypto.randomUUID(), events:[], index: index*4+player})) };
    rooms.push(room);
    await settleAll(room.actors.map(actor=>call('/api/profile',actor,'POST',{ nickname:'Load '+String(actor.index).padStart(4,'0'),avatar:'fox' })));
    const [host,...guests] = room.actors;
    const started = performance.now();
    const created = await call('/api/rooms',host,'POST',{...command(),configuration:{playerCapacity:4,roundDurationSeconds:30,columns:[{id:'city',name:'City'}]}});
    host.memberId=created.snapshot.currentPlayerId;
    room.code=created.snapshot.roomCode; room.id=created.snapshot.roomId; room.path='/api/rooms/'+room.code;
    await connect(room,host);
    for (const guest of guests) {
      guest.memberId=(await call(room.path+'/join',guest,'POST',command())).snapshot.currentPlayerId;
      await connect(room,guest);
    }
    const lobby=await call(room.path,host);
    invariant(s,hasExpectedMembership(lobby,room.actors),'incorrect-membership');
    // This measures creation/join/read setup, not browser lobby rendering.
    report.observed.lobbySetupMs.push(performance.now()-started);
    s.missingLatency.lobby++;
    return room;
  }
  async function startGame(room) {
    const phase=profilePhase,sent=performance.now();
    room.snapshot=(await call(room.path+'/start',room.actors[0],'POST',command())).snapshot;
    await waitEvent(room,'GameStarted',room.snapshot.round.roundId,sent,true,phase);
    startedRooms++;
  }
  async function playRound(room, deadline, first) {
    checkGuard();
    const phase=profilePhase,cycleStarted=performance.now();
    const round=room.snapshot.round, path=room.path+'/rounds/'+round.roundId;
    plannedCommands += deadline ? 36 : 44;
    await settleAll(room.actors.map(async (actor,i)=>{
      const answer=round.letter+'load'+i;
      const save={...command(), answer};
      await call(path+'/answers/city',actor,'PUT',save);
      if (first && cohort.has(actor.index)) await recover(room,actor);
      const view=await call(room.path,actor);
      invariant(s,view.round.myAnswers?.length===1 && view.round.myAnswers[0].answer===answer,'lost-or-nonprivate-answer');
      await call(path+'/answers/city',actor,'PUT',save);
    }));
    // Let one round reach the deadline to measure transition lag, rather than label an early submit as a deadline sample.
    let reviewStart=performance.now();
    if (!deadline) {
      for (const actor of room.actors) {
        reviewStart=performance.now();
        const body=command();
        const reply=await call(path+'/submit',actor,'POST',body);
        assert.deepEqual(await call(path+'/submit',actor,'POST',body),reply);
      }
    }
    await waitEvent(room,'RoundReviewStarted',round.roundId,reviewStart,!deadline,phase);
    if (deadline) {
      const observed=Date.now()-Date.parse(round.endsAt);
      if (observed < 0) s.missingLatency.transition++;
      else { s.transitionLatencyMs.push(observed); report.observed.deadlineTransitions++; }
    }
    let from=performance.now();
    for(const actor of room.actors) {
      const view=await call(room.path,actor);
      invariant(s,view.phase==='reviewing','unexpected-review-phase');
      for(const answer of view.round.review.answers.filter(a=>a.canVote)) {
        const body={...command(),columnId:'city',accepted:true};
        const votePath=path+'/reviews/'+answer.answerId+'/votes';
        from=performance.now();
        const reply=await call(votePath,actor,'POST',body);
        assert.deepEqual(await call(votePath,actor,'POST',body),reply);
      }
    }
    await waitEvent(room,'ResultsReady',round.roundId,from,true,phase);
    const results=await call(path+'/results',room.actors[0]);
    invariant(s,results.players.length===4 && new Set(results.players.map(p=>p.playerId)).size===4 &&
      results.players.every(p=>room.actors.some(a=>a.memberId===p.playerId) && p.total===10 && p.cells.length===1 && p.cells[0].points===10),
      'incorrect-or-duplicate-scores');
    report.observed.completedRounds++;
    await sleep(roundPacingDelay(cycleStarted,performance.now()));
    let nextFrom=performance.now();
    for(const actor of room.actors) { nextFrom=performance.now(); await call(path+'/continue',actor,'POST',command()); }
    room.snapshot=await poll(async()=>{
      const view=await call(room.path,room.actors[0]);
      return view.phase==='answering' && view.round.number===round.number+1 ? view:null;
    });
    await waitEvent(room,'RoundStarted',room.snapshot.round.roundId,nextFrom,true,phase);
  }
  async function cleanup(room) {
    if (room.cleaned) return;
    room.cleaned=true;
    for (const actor of room.actors) clearInterval(actor.heartbeat);
    await Promise.allSettled(room.actors.map(a=>a.hub?.stop()));
    if(room.code) {
      await call(room.path+'/finish',room.actors[0],'POST',command(),false,true).catch(()=>{});
      await Promise.allSettled(room.actors.map(a=>call(room.path+'/leave',a,'POST',command(),false,true)));
    }
  }
  let failureStage='baseline';
  try {
    phaseDiagnostics?.change('ramp');
    // Prepare every baseline lobby before the steady window begins. Track when all active rooms begin and when the first exits.
    plannedCommands=totalRooms*9;
    plannedRecoveries=cohort.size+(restart ? configuration.rooms*4 : 0);
    const baseline=await settleAll(Array.from({length:configuration.rooms},(_,i)=>(async()=>{
      await sleep(Math.round(i*configuration.rampMs/configuration.rooms)); return setup(i);
    })()));
    await settleAll(baseline.map(startGame));
    const steadyStart=performance.now(), endsAt=steadyStart+configuration.durationMs;
    activeRooms=configuration.rooms;
    let firstBaselineExit=null, firstSpikeExit=null, spikeSteadyStart=null;
    profilePhase='steady';
    phaseDiagnostics?.change('steady');
    profiler?.steady();
    report.observed.maxConcurrentRooms=activeRooms;
    const runRoom=async(room,index,phaseEnd,spike=false)=>{
      try { await playRound(room,index===0,true); while(performance.now()<phaseEnd) await playRound(room,false,false); }
      finally {activeRooms--; if(spike) { firstSpikeExit ??= performance.now(); await cleanup(room); } else firstBaselineExit ??= performance.now(); }
    };
    const runs=baseline.map((room,i)=>runRoom(room,i,endsAt));
    if(configuration.spikeRooms) runs.push((async()=>{
      await sleep(Math.floor(configuration.durationMs/3));
      const extra=await settleAll(Array.from({length:totalRooms-configuration.rooms},(_,i)=>setup(i+configuration.rooms)));
      await settleAll(extra.map(startGame));
      activeRooms+=extra.length;
      report.observed.maxConcurrentRooms=Math.max(report.observed.maxConcurrentRooms,activeRooms);
      spikeSteadyStart=performance.now();
      const phaseEnd=spikeSteadyStart+configuration.spikeDurationMs;
      await settleAll(extra.map((room,i)=>runRoom(room,i+configuration.rooms,phaseEnd,true)));
    })());
    const outcomes=await Promise.allSettled(runs);
    profilePhase='recovery';
    phaseDiagnostics?.change('recovery');
    report.observed.steadyTargetRooms=configuration.rooms;
    report.observed.steadyDurationMs=Math.max(0,(firstBaselineExit??steadyStart)-steadyStart);
    if(configuration.spikeRooms) report.observed.spikeOverlapDurationMs=spikeSteadyStart===null?0:Math.max(0,Math.min(firstSpikeExit??spikeSteadyStart,firstBaselineExit??spikeSteadyStart)-spikeSteadyStart);
    if(outcomes.some(o=>o.status==='rejected')) s.errors.push({kind:'scenario',reason:'one-or-more-rooms-failed'});
    checkGuard();
    if (restart && outcomes.every(o=>o.status==='fulfilled')) {
      const before=rooms.filter(room=>!room.cleaned).map(room=>({room,snapshot:room.snapshot}));
      let pending;
      if(holdPending) {
        failureStage='pending-gate-enable';
        await holdPending();
        const room=before[0].room, actor=room.actors[0], round=room.snapshot.round;
        plannedCommands+=2;
        failureStage='pending-submit';
        const answer=round.letter+'pending';
        const submit=command();
        await call(room.path+'/rounds/'+round.roundId+'/answers/city',actor,'PUT',{...command(),answer});
        await call(room.path+'/rounds/'+round.roundId+'/submit',actor,'POST',submit);
        pending={roomId:room.id,roundId:round.roundId,answer,actor,room};
      }
      const restartStart=performance.now();
      failureStage='restart';
      const evidence=await restart(pending);
      report.observed.restartDurationMs=evidence?.readinessMs ?? performance.now()-restartStart;
      report.observed.restart=pending?'abrupt-api-restart-with-held-outbox':'api-restart-after-round';
      if(pending) {
        invariant(s,evidence?.pendingCount===1 && evidence?.processed===true,'pending-outbox-not-proven');
        report.observed.pendingOutbox='one-held-message-processed-after-abrupt-restart';
        report.observed.pendingOutboxDeliveryMs=evidence.deliveryMs;
      }
      failureStage='recover-after-restart';
      for (const {room,snapshot} of before) {
        await settleAll(room.actors.map(a=>recover(room,a)));
        const view=await call(room.path,room.actors[0]);
        invariant(s,view.round.roundId===snapshot.round.roundId,'round-changed-after-restart');
        if(pending?.room===room) invariant(s,view.round.myAnswers?.some(a=>a.answer===pending.answer) && view.round.submittedAt,'lost-submission-after-pending-restart');
      }
    }
    checkGuard();
    s.complete=outcomes.every(o=>o.status==='fulfilled') && s.integrityViolations.length===0 && report.observed.steadyDurationMs>=configuration.durationMs && (!configuration.spikeRooms || (report.observed.maxConcurrentRooms>=configuration.spikeRooms && report.observed.spikeOverlapDurationMs>=configuration.spikeDurationMs));
  } catch(error) { s.errors.push(scenarioFailure(error?.stage ?? failureStage,error)); }
  finally {
    profilePhase='finalizing';
    phaseDiagnostics?.finish();
    if(guard){
      guardReason=guardReason??guard.reason()??(s.errors.length?'scenario-error':s.integrityViolations.length?'integrity-error':null);
      if(guardReason){s.complete=false;report.guardReason=guardReason;}
    }
    for (const room of rooms) await cleanup(room);
    for(const [kind,planned,latency] of [['commands',plannedCommands,'command'],['recoveries',plannedRecoveries,'recovery']]) {
      const counts=s[kind]; counts.missing=Math.max(0,planned-counts.attempted); counts.expected=counts.attempted+counts.missing; s.missingLatency[latency]+=counts.missing;
      if(counts.missing) s.complete=false;
    }
    report.observed.elapsedMs=performance.now()-runStarted;
    report.observed.commandsPerSecond=s.commands.attempted/(report.observed.elapsedMs/1000);
    report.complete=s.complete;
    s.latencySummary=Object.fromEntries(['command','event','transition','lobby','recovery'].map(k=>[k,summarizeLatency(s[k+'LatencyMs'])]));
    if(receiptDiagnostics)report.latencyDiagnostics={schemaVersion:1,receipts:receiptDiagnostics.summary(s.eventLatencyMs.length,s.missingLatency.event),nodeEventLoop:phaseDiagnostics.summary()};
  }
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const c=parseConfiguration(process.env);
  if (!/^[0-9a-f]{40}$/.test(process.env.DEPLOY_REVISION || '')) throw new Error('DEPLOY_REVISION required');
  const report=await runLoad(c,process.env.DEPLOY_REVISION);
  const output=JSON.stringify(report,null,2);
  if(process.env.LOAD_REPORT) writeFileSync(process.env.LOAD_REPORT,output+'\n');
  console.log(output);
  if(!report.complete) process.exitCode=1;
}

export const pendingGateSql = "CREATE TABLE isolated_submit_gate(enabled boolean NOT NULL); INSERT INTO isolated_submit_gate VALUES (false); CREATE FUNCTION isolated_hold_submit() RETURNS trigger AS $hold$ BEGIN IF NEW.event_type = 'AnswersSubmitted' AND EXISTS (SELECT 1 FROM isolated_submit_gate WHERE enabled) THEN NEW.next_attempt_at = now() + interval '10 minutes'; END IF; RETURN NEW; END; $hold$ LANGUAGE plpgsql; CREATE TRIGGER isolated_hold_submit BEFORE INSERT ON outbox_messages FOR EACH ROW EXECUTE FUNCTION isolated_hold_submit();";
export const pendingGateEnableSql = "UPDATE isolated_submit_gate SET enabled=true";
export const pendingGateReleaseSql = "UPDATE isolated_submit_gate SET enabled=false";
export function loopbackBinding(port) {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Invalid loopback port');
  return '127.0.0.1:'+port+':8080';
}
export function scenarioFailure(stage,error) {
  const allowed=new Set(['baseline','pending-gate-enable','pending-submit','restart','pending-select','restart-kill','pending-release','restart-start','restart-port','restart-readiness','pending-delivery','recover-after-restart']);
  return {kind:'scenario',reason:'recovery-or-load-failed',stage:allowed.has(stage)?stage:'unknown',
    ...(/^[0-9A-Z]{5}$/.test(error?.sqlState??'')?{sqlState:error.sqlState}:{}),
    ...(Number.isInteger(error?.exitCode)?{exitCode:error.exitCode}:{})};
}

export function parseDockerSample(value) {
  const cpu=String(value.CPUPerc??'').match(/^([0-9]+(?:\.[0-9]+)?)%$/);
  const mem=String(value.MemUsage??'').match(/^([0-9]+(?:\.[0-9]+)?)\s*(B|kB|KB|MB|GB|KiB|MiB|GiB)\s*\/\s*([0-9]+(?:\.[0-9]+)?)\s*(B|kB|KB|MB|GB|KiB|MiB|GiB)$/);
  if(!cpu||!mem) throw new Error('Docker resource sample unavailable');
  const units={B:1,kB:1000,KB:1000,MB:1000**2,GB:1000**3,KiB:1024,MiB:1024**2,GiB:1024**3};
  const sample={cpuPercent:Number(cpu[1]),memoryBytes:Math.round(Number(mem[1])*units[mem[2]]),memoryLimitBytes:Math.round(Number(mem[3])*units[mem[4]])};
  if(Object.values(sample).some(n=>!Number.isFinite(n)||n<0)) throw new Error('Docker resource sample invalid');
  return sample;
}
export function parseDatabaseSample(value) {
  const match=String(value).trim().match(/^(\d+)\|(\d+)$/);
  if(!match) throw new Error('Database resource sample unavailable');
  const connections=Number(match[1]),lockWaiters=Number(match[2]);
  if(!Number.isSafeInteger(connections)||!Number.isSafeInteger(lockWaiters)||lockWaiters>connections) throw new Error('Database resource sample invalid');
  return {connections,lockWaiters};
}

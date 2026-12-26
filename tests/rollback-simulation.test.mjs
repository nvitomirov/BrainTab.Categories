import test from 'node:test';
import assert from 'node:assert/strict';
import * as simulation from '../scripts/rollback-simulation.mjs';
const { simulateRollback, deploymentLockKey, createSimulatedDeploymentLease } = simulation;

const active = { revision: 'a'.repeat(40), releaseVersion: '0.2.0', backendVersion: '0.2.0', frontendVersion: '0.2.0' };
const previous = { revision: 'b'.repeat(40), releaseVersion: '0.1.0', backendVersion: '0.1.0', frontendVersion: '0.1.0' };
const migrations = ['20261218000000_First', '20261221100341_Second', '20261221133312_Third'];
const knownGood = { verified: true, published: true, immutable: true, mainReachable: true,
  priorTestedRelease: true, priorTestedRevision: previous.revision, evidenceReference: 'synthetic-prior-release-review' };
const request = {
  simulation: true, sourceRef: 'refs/heads/main', environment: 'categories-test',
  expectedActive: { ...active, appliedMigrations: migrations },
  target: { ...previous, tag: 'v0.1.0' },
  evidence: migrations.slice(1).map(migrationId => ({
    migrationId, targetRevision: previous.revision, activeRevision: active.revision,
    compatible: true, verified: true, reference: 'synthetic-review-' + migrationId
  }))
};
function fixture(overrides = {}) {
  const calls = [];
  let tick = 0;
  const readiness = [{ status: 'unavailable', revision: active.revision }, { status: 'ready', ...previous }];
  const adapter = {
    now: () => tick,
    sleep: async () => { tick += 100; },
    acquire: async key => { calls.push(['lock', key]); return async () => calls.push(['release']); },
    readActive: async () => { calls.push(['active']); return structuredClone(request.expectedActive); },
    resolveTag: async tag => { calls.push(['tag', tag]); return { ...previous, tag, migrations: migrations.slice(0, 1), ...knownGood }; },
    triggerSimulated: async sha => { calls.push(['hook', sha]); return { accepted: true }; },
    readReadiness: async () => { calls.push(['ready']); return readiness.shift() ?? { status: 'ready', ...previous }; },
    verifySyntheticGame: async sha => { calls.push(['game', sha]); return { revision: sha, roomCreated: true,
      previousTabReconnected: true, noReload: true, scored: true, nextRound: true }; },
    ...overrides
  };
  return { adapter, calls };
}
test('complete previous pair simulation uses one shared lock then readiness and game checks', async () => {
  const { adapter, calls } = fixture();
  const outcome = await simulateRollback(request, adapter);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.durationMs, 100);
  assert.equal(outcome.observedRevision, previous.revision);
  assert.deepEqual(calls, [['lock', deploymentLockKey], ['active'], ['tag','v0.1.0'],
    ['hook', previous.revision], ['ready'], ['ready'], ['game', previous.revision], ['release']]);
  assert.equal(deploymentLockKey, 'categories-test-deployment');
});
test('rejects non-main, non-simulation, non-stable or wrong pair before hook', async () => {
  for (const patch of [{ simulation: false }, { sourceRef: 'refs/heads/feature' }, { environment: 'production' },
    { target: { ...request.target, tag: 'v0.1.0-rc1' } }, { target: { ...request.target, backendVersion: 'not-version' } }]) {
    const { adapter, calls } = fixture();
    const outcome = await simulateRollback({ ...request, ...patch }, adapter);
    assert.equal(outcome.status, 'blocked');
    assert.equal(calls.some(c => c[0] === 'hook'), false);
  }
  const { adapter, calls } = fixture({ resolveTag: async () => ({ ...previous, tag: 'v0.1.0', frontendVersion: '0.1.1',
    migrations: migrations.slice(0,1), ...knownGood }) });
  assert.equal((await simulateRollback(request, adapter)).reason, 'target-pair-unverified');
  assert.equal(calls.some(c => c[0] === 'hook'), false);
  assert.deepEqual(calls.at(-1), ['release']);
});
test('fails closed on contention, active revision mismatch or unverified newer migration', async () => {
  const locked = fixture({ acquire: async () => null });
  assert.equal((await simulateRollback(request, locked.adapter)).reason, 'lock-unavailable');
  assert.deepEqual(locked.calls, []);
  const changed = fixture({ readActive: async () => ({ ...request.expectedActive, revision: 'c'.repeat(40) }) });
  assert.equal((await simulateRollback(request, changed.adapter)).reason, 'active-pair-mismatch');
  assert.equal(changed.calls.some(c => c[0] === 'hook'), false);
  for (const evidence of [[], [request.evidence[0]], [{ ...request.evidence[0], compatible: false }, request.evidence[1]],
    [{ ...request.evidence[0], activeRevision: 'c'.repeat(40) }, request.evidence[1]]]) {
    const { adapter, calls } = fixture();
    assert.equal((await simulateRollback({ ...request, evidence }, adapter)).reason, 'migration-evidence-incomplete');
    assert.equal(calls.some(c => c[0] === 'hook'), false);
    assert.deepEqual(calls.at(-1), ['release']);
  }
  const diverged = fixture({ resolveTag: async () => ({ ...previous, tag: 'v0.1.0', ...knownGood,
    migrations: ['20261218000000_Other'] }) });
  assert.equal((await simulateRollback(request, diverged.adapter)).reason, 'migration-history-mismatch');
});
test('one ambiguous hook call reconciles only by read and never retries', async () => {
  let hooks = 0, reads = 0;
  const { adapter, calls } = fixture({
    triggerSimulated: async () => { hooks++; throw new Error('synthetic provider error'); },
    readReadiness: async () => { reads++; return { status: 'ready', ...previous }; }
  });
  const result = await simulateRollback(request, adapter);
  assert.equal(result.reason, 'hook-outcome-uncertain');
  assert.equal(result.observedRevision, previous.revision);
  assert.equal(hooks, 1);
  assert.equal(reads, 1);
  assert.equal(calls.some(c => c[0] === 'game'), false);
  assert.deepEqual(calls.at(-1), ['release']);
});
test('foreign revision or mismatched ready tuple stops, never performs a second rollback', async () => {
  for (const response of [{ status: 'ready', ...previous, revision: 'c'.repeat(40) },
    { status: 'ready', ...previous, frontendVersion: '0.2.0' }]) {
    const { adapter, calls } = fixture({ readReadiness: async () => response });
    const result = await simulateRollback(request, adapter);
    assert.notEqual(result.status, 'completed');
    assert.equal(calls.filter(c => c[0] === 'hook').length, 1);
    assert.equal(calls.some(c => c[0] === 'game'), false);
    assert.deepEqual(calls.at(-1), ['release']);
  }
});
test('bounded readiness timeout and incomplete game proof stop under lock', async () => {
  const waiting = fixture({ readReadiness: async () => ({ status: 'unavailable', revision: active.revision }) });
  const result = await simulateRollback(request, waiting.adapter, { pollLimit: 2 });
  assert.equal(result.reason, 'readiness-timeout');
  assert.equal(waiting.calls.filter(c => c[0] === 'hook').length, 1);
  assert.deepEqual(waiting.calls.at(-1), ['release']);
  const failed = fixture({ verifySyntheticGame: async () => ({ revision: previous.revision, roomCreated: true }) });
  assert.equal((await simulateRollback(request, failed.adapter)).reason, 'game-proof-incomplete');
  assert.deepEqual(failed.calls.at(-1), ['release']);
});
test('release failure is not falsely completed and adapter errors are sanitized', async () => {
  const failed = fixture({ acquire: async () => async () => { throw new Error('private details'); } });
  const result = await simulateRollback(request, failed.adapter);
  assert.equal(result.reason, 'lock-release-failed');
  assert.equal(result.status, 'blocked');
  assert.equal(JSON.stringify(result).includes('private details'), false);
});

test('a single lease is shared with simulated competing deployment and stale owner cannot release newer lease', async () => {
  const lease = createSimulatedDeploymentLease();
  const deployRelease = await lease.acquire(deploymentLockKey);
  const competing = fixture({ acquire: lease.acquire });
  assert.equal((await simulateRollback(request, competing.adapter)).reason, 'lock-unavailable');
  assert.equal(competing.calls.some(c => c[0] === 'hook'), false);
  await deployRelease();
  const newerRelease = await lease.acquire(deploymentLockKey);
  await deployRelease();
  assert.equal(await lease.acquire(deploymentLockKey), null);
  await newerRelease();
  assert.equal((await simulateRollback(request, competing.adapter)).status, 'completed');
  assert.equal(competing.calls.filter(c => c[0] === 'hook').length, 1);
});
test('target must be an immutable published known-good ancestor with prior test evidence and lower release version', async () => {
  for (const patch of [{ published: false }, { immutable: false }, { mainReachable: false },
    { priorTestedRelease: false }, { priorTestedRevision: active.revision }, { evidenceReference: '' }]) {
    const { adapter, calls } = fixture({ resolveTag: async tag => ({ ...previous, tag, migrations: migrations.slice(0,1), ...knownGood, ...patch }) });
    assert.equal((await simulateRollback(request, adapter)).reason, 'target-pair-unverified');
    assert.equal(calls.some(c => c[0] === 'hook'), false);
  }
  for (const releaseVersion of ['0.2.0','0.10.0']) {
    const target = { ...request.target, releaseVersion, tag: 'v' + releaseVersion };
    const { adapter, calls } = fixture({ resolveTag: async tag => ({ ...target, tag, migrations: migrations.slice(0,1), ...knownGood }) });
    assert.equal((await simulateRollback({ ...request, target }, adapter)).reason, 'invalid-invocation');
    assert.equal(calls.some(c => c[0] === 'hook'), false);
  }
});

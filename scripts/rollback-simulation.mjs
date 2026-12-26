// Pure rollback orchestration model. No network, CLI, credential, database or provider adapter.
export const deploymentLockKey = 'categories-test-deployment';
const sha = v => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const stable = v => typeof v === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v);
const tuple = v => !!v && sha(v.revision) && stable(v.releaseVersion) &&
  stable(v.backendVersion) && stable(v.frontendVersion);
const isEarlierRelease = (a, b) => {
  const left = a.split('.').map(BigInt), right = b.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] < right[i];
  }
  return false;
};
const knownGood = target => target.verified === true && target.published === true &&
  target.immutable === true && target.mainReachable === true && target.priorTestedRelease === true &&
  target.priorTestedRevision === target.revision &&
  typeof target.evidenceReference === 'string' && target.evidenceReference.trim().length > 0;

// A single in-memory lease fixture shared by both simulated actors. No cross-process guarantee.
export function createSimulatedDeploymentLease() {
  let owner;
  return {
    acquire: async key => {
      if (key !== deploymentLockKey || owner !== undefined) return null;
      const token = Symbol('lease');
      owner = token;
      return async () => { if (owner === token) owner = undefined; };
    }
  };
}
const sameTuple = (a, b) => tuple(a) && tuple(b) &&
  ['revision','releaseVersion','backendVersion','frontendVersion'].every(key => a[key] === b[key]);
const ordered = list => Array.isArray(list) && list.length > 0 && list.every((v, i) =>
  typeof v === 'string' && /^\d{14}_[A-Za-z0-9]+$/.test(v) && (i === 0 || list[i - 1] < v));
const sameList = (a, b) => ordered(a) && ordered(b) && a.length === b.length && a.every((v, i) => v === b[i]);

export async function simulateRollback(request, adapter, { pollLimit = 30 } = {}) {
  let release, attempted = false, observedRevision = null;
  let outcome = { status: 'blocked', reason: 'invalid-invocation' };
  const safeNow = () => { try { const t = adapter?.now?.(); return Number.isFinite(t) ? t : null; } catch { return null; } };
  const start = safeNow();
  async function execute() {
    if (request?.simulation !== true || request.sourceRef !== 'refs/heads/main' ||
        request.environment !== 'categories-test' || !tuple(request.expectedActive) ||
        !ordered(request.expectedActive.appliedMigrations) || !tuple(request.target) ||
        request.target.tag !== 'v' + request.target.releaseVersion ||
        request.target.revision === request.expectedActive.revision ||
        !isEarlierRelease(request.target.releaseVersion, request.expectedActive.releaseVersion) ||
        !Number.isInteger(pollLimit) || pollLimit < 1 || pollLimit > 60 || start === null ||
        ['acquire', 'readActive', 'resolveTag', 'triggerSimulated', 'readReadiness', 'verifySyntheticGame', 'sleep'].some(k => typeof adapter[k] !== 'function'))
      return 'invalid-invocation';
    release = await adapter.acquire(deploymentLockKey);
    if (typeof release !== 'function') return 'lock-unavailable';
    const current = await adapter.readActive();
    if (sha(current?.revision)) observedRevision = current.revision;
    if (!sameTuple(current, request.expectedActive) ||
        !sameList(current.appliedMigrations, request.expectedActive.appliedMigrations))
      return 'active-pair-mismatch';
    const target = await adapter.resolveTag(request.target.tag);
    if (!sameTuple(target, request.target) || target.tag !== request.target.tag || !knownGood(target))
      return 'target-pair-unverified';
    if (!ordered(target.migrations) || target.migrations.length > current.appliedMigrations.length ||
        !target.migrations.every((id, i) => id === current.appliedMigrations[i]))
      return 'migration-history-mismatch';
    const newer = current.appliedMigrations.slice(target.migrations.length);
    const evidence = request.evidence;
    if (!Array.isArray(evidence) || evidence.length !== newer.length || !newer.every((migrationId, i) => {
      const item = evidence[i];
      return item?.migrationId === migrationId && item.targetRevision === target.revision &&
        item.activeRevision === current.revision && item.compatible === true && item.verified === true &&
        typeof item.reference === 'string' && item.reference.length > 0;
    })) return 'migration-evidence-incomplete';

    attempted = true;
    let hook;
    try { hook = await adapter.triggerSimulated(target.revision); }
    catch { hook = null; }
    if (hook?.accepted !== true) {
      // Unknown result: observe exactly once, never retry the simulated hook.
      try {
        const read = await adapter.readReadiness();
        if (sha(read?.revision)) observedRevision = read.revision;
      } catch { /* Status remains unknown; no retry. */ }
      return 'hook-outcome-uncertain';
    }
    for (let i = 0; i < pollLimit; i++) {
      const read = await adapter.readReadiness();
      if (sha(read?.revision)) {
        observedRevision = read.revision;
        if (read.revision !== current.revision && read.revision !== target.revision)
          return 'unexpected-revision';
      }
      if (read?.status === 'ready' && read.revision === target.revision) {
        if (!sameTuple(read, target)) return 'target-readiness-pair-mismatch';
        const proof = await adapter.verifySyntheticGame(target.revision);
        if (proof?.revision !== target.revision ||
            ['roomCreated','previousTabReconnected','noReload','scored','nextRound'].some(k => proof[k] !== true))
          return 'game-proof-incomplete';
        return 'verified';
      }
      if (i + 1 < pollLimit) await adapter.sleep();
    }
    return 'readiness-timeout';
  }
  try {
    const reason = await execute();
    outcome = { status: reason === 'verified' ? 'completed' : 'blocked', reason };
  } catch {
    outcome = { status: 'blocked', reason: 'adapter-failure' };
  } finally {
    if (typeof release === 'function') {
      try { await release(); }
      catch { outcome = { status: 'blocked', reason: 'lock-release-failed' }; }
    }
  }
  const stop = safeNow();
  return { ...outcome, attempted, observedRevision, durationMs: start !== null && stop !== null && stop >= start ? stop - start : null };
}

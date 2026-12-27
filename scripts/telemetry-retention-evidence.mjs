import { createHash } from 'node:crypto';
export function retentionCohorts(now) {
  if (!Number.isFinite(now)) throw new Error('Invalid reference clock');
  return [26, 24, 22].map((age, i) => ({ name: ['expired', 'boundary', 'retained'][i],
    timeMs: now - age * 3600000 }));
}
export function classifyRetention(before, after) {
  if (before.length !== 3 || after.length !== 3) throw new Error('Expected exactly three cohorts');
  let expired = 0, retained = 0, unverified = 0;
  for (let i = 0; i < 3; i++) {
    if (before[i] !== true || (after[i] !== false && after[i] !== true)) unverified++;
    else if (after[i] === false) expired++;
    else retained++;
  }
  return { verified: !unverified && after[0] === false && after[1] === false && after[2] === true,
    expired, retained, unverified };
}
// A previously existing or differently timed block cannot prove this distinct probe persisted.
export function hasDistinctTimedBlock(metadata, knownPaths, timeMs) {
  return metadata.some(meta => {
    const start = Date.parse(meta.startTime ?? meta.start_time);
    const end = Date.parse(meta.endTime ?? meta.end_time);
    return typeof meta.path === 'string' && !knownPaths.has(meta.path) &&
      Number.isFinite(start) && Number.isFinite(end) &&
      Math.abs(start - timeMs) <= 300000 && Math.abs(end - timeMs) <= 300000;
  });
}

// Loki v3.5.7 schema v13 uses tenant/fingerprint/base64(from:through:checksum).
// Only this disposable synthetic tenant and exact probe timestamps are supported.
// Do not expose storage paths or labels in CI output.
const digest = value => createHash('sha256').update(value).digest('hex');
const hex = /^(?:0|[1-9a-f][0-9a-f]*)$/;
export function inventoryLokiFiles(paths, cohorts) {
  const result = { valid: true, unknown: 0, malformed: 0,
    cohorts: cohorts.map(c => ({ name: c.name, identities: [] })),
    indexes: Object.fromEntries(['remote', 'active', 'cache'].map(k => [k, { count: 0, identities: [] }])) };
  if (!Array.isArray(paths) || paths.length > 4096 || cohorts.length !== 3 ||
      new Set(cohorts.map(c => c.timeMs)).size !== 3) return { ...result, valid: false };
  const seen = new Set();
  for (const path of paths) {
    if (typeof path !== 'string' || !path.startsWith('/loki/') || path.length > 1024 || seen.has(path)) {
      result.valid = false; result.malformed++; continue;
    }
    seen.add(path);
    const category = path.startsWith('/loki/chunks/index/') || /^\/loki\/chunks\/index_[^/]+\//.test(path) ? 'remote' :
      path.startsWith('/loki/tsdb-shipper-active/') ? 'active' :
      path.startsWith('/loki/tsdb-shipper-cache/') ? 'cache' : null;
    if (category) {
      const items = result.indexes[category];
      items.count++; items.identities.push(digest(path)); continue;
    }
    const parts = path.split('/');
    if (parts[2] !== 'chunks' || parts[3] !== 'fake') { result.unknown++; continue; }
    const [, , , , fingerprint, encoded] = parts;
    const decoded = typeof encoded === 'string' ? Buffer.from(encoded, 'base64') : Buffer.alloc(0);
    const tail = decoded.toString('utf8').split(':');
    if (parts.length !== 6 || !hex.test(fingerprint ?? '') || !encoded ||
        decoded.toString('base64') !== encoded || tail.length !== 3 || !tail.every(s => hex.test(s))) {
      result.valid = false; result.malformed++; continue;
    }
    const from = Number.parseInt(tail[0], 16), through = Number.parseInt(tail[1], 16);
    const index = cohorts.findIndex(c => c.timeMs === from && c.timeMs === through);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(through) || index < 0) {
      result.valid = false; result.malformed++; continue;
    }
    result.cohorts[index].identities.push(digest(path));
  }
  for (const item of [...result.cohorts, ...Object.values(result.indexes)]) item.identities.sort();
  return result;
}
export function classifyLokiStorage(before, after) {
  const baseline = before?.valid === true && before.cohorts.length === 3 &&
    before.cohorts.every(c => c.identities.length === 1);
  const comparable = baseline && after?.valid === true && after.cohorts.length === 3 &&
    before.cohorts.every((c, i) => c.name === after.cohorts[i].name);
  const oldAbsent = comparable && after.cohorts.slice(0, 2).every(c => c.identities.length === 0);
  const retainedSame = comparable && after.cohorts[2].identities.length === 1 &&
    after.cohorts[2].identities[0] === before.cohorts[2].identities[0];
  return { verified: Boolean(oldAbsent && retainedSame), baseline: Boolean(baseline),
    comparable: Boolean(comparable), oldAbsent: Boolean(oldAbsent), retainedSame: Boolean(retainedSame) };
}

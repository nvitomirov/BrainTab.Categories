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

// Disposable copy only. In Loki v3.5.7 the embedded TTL defaults to 1h
// independently of default_validity; set both explicitly below delete delay.
export function prepareLokiRetentionConfig(base, enforce) {
  if (typeof base !== 'string' || typeof enforce !== 'boolean' ||
      !/^  retention_period: 24h$/m.test(base) ||
      [...base.matchAll(/^  retention_enabled: true$/gm)].length !== 1 ||
      /^(storage_config|ingester|chunk_store_config):/m.test(base)) {
    throw new Error('Unexpected Loki rehearsal base configuration');
  }
  return base.replace(/^  retention_enabled: true$/m,
    '  retention_enabled: ' + enforce + '\n  compaction_interval: 10s\n  retention_delete_delay: 90s')
    // Local uploaded-index retention = cache validity + 3 * resync interval.
    + '\nstorage_config:\n  index_cache_validity: 5s\n  tsdb_shipper:\n    resync_interval: 5s\n'
    + '\ningester:\n  chunk_idle_period: 2s\n  flush_check_period: 1s\n  chunk_retain_period: 0s\n'
    + '\nchunk_store_config:\n  chunk_cache_config:\n    default_validity: 30s\n    embedded_cache:\n      enabled: true\n      ttl: 30s\n';
}

const effectiveFields = {
  'limits_config.retention_period': ['retentionSeconds', 'duration'],
  'compactor.retention_enabled': ['retentionEnabled', 'bool'],
  'compactor.retention_delete_delay': ['retentionDeleteDelaySeconds', 'duration'],
  'chunk_store_config.chunk_cache_config.default_validity': ['chunkDefaultValiditySeconds', 'duration'],
  'chunk_store_config.chunk_cache_config.embedded_cache.ttl': ['chunkEmbeddedTtlSeconds', 'duration'],
  'chunk_store_config.chunk_cache_config.embedded_cache.enabled': ['chunkEmbeddedEnabled', 'bool'],
  'query_range.cache_results': ['resultCacheEnabled', 'bool']
};
function durationSeconds(value) {
  if (!/^(?:\d+[dhms])+$/.test(value)) return null;
  const units = { d: 86400, h: 3600, m: 60, s: 1 };
  const parts = [...value.matchAll(/(\d+)([dhms])/g)];
  if (new Set(parts.map(p => p[2])).size !== parts.length) return null;
  const seconds = parts.reduce((sum, p) => sum + Number(p[1]) * units[p[2]], 0);
  return Number.isSafeInteger(seconds) ? seconds : null;
}
// Loki's /config endpoint emits its effective Go YAML. Read just the
// allowlisted plain scalar paths, never emit the complete config or secrets.
export function lokiEffectiveCacheConfig(yaml) {
  const result = Object.fromEntries(Object.values(effectiveFields).map(([key]) => [key, null]));
  if (typeof yaml !== 'string' || yaml.length > 1_000_000) return result;
  const stack = [], seen = new Set();
  for (const line of yaml.split('\n')) {
    const m = /^( *)([a-z_][a-z0-9_]*):(?:[ \t]*(.*))?$/.exec(line);
    if (!m) continue;
    const indent = m[1].length;
    while (stack.length && stack.at(-1).indent >= indent) stack.pop();
    const path = [...stack.map(v => v.key), m[2]].join('.');
    const raw = (m[3] ?? '').trim();
    stack.push({ indent, key: m[2] });
    if (!Object.hasOwn(effectiveFields, path)) continue;
    const [key, type] = effectiveFields[path];
    if (seen.has(path)) { result[key] = null; continue; }
    seen.add(path);
    const value = raw.replace(/^(['"])(.*)\1$/, '$2');
    result[key] = type === 'duration' ? durationSeconds(value) :
      value === 'true' ? true : value === 'false' ? false : null;
  }
  return result;
}

export function lokiQueryCacheStats(stats) {
  const count = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
  return Object.fromEntries(['chunk', 'index', 'result'].map(kind => [kind,
    Object.fromEntries(['entriesFound', 'entriesRequested', 'entriesStored'].map(key =>
      [key, count(stats?.cache?.[kind]?.[key])]))]));
}

export function classifyLokiQueryPaths(before, after) {
  const classify = key => classifyRetention(
    [0, 1, 2].map(i => before?.[i]?.[key]?.present),
    [0, 1, 2].map(i => after?.[i]?.[key]?.present));
  const broad = classify('broad'), historical = classify('historical');
  return { verified: broad.verified && historical.verified, broad, historical };
}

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

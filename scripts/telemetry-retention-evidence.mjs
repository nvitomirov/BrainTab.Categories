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
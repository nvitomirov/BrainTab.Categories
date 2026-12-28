export function probeValue(phase) {
  if (phase === 'outage') return 17;
  if (phase === 'recovery') return 23;
  throw new Error('Unknown monitoring rehearsal phase');
}
export function hasProbeValue(data, expected) {
  return data?.data?.result?.some(row => Number(row.value?.[1]) === expected) ?? false;
}
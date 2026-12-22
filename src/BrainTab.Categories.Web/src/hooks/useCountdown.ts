import { useEffect, useState } from 'react';
import { secondsUntil } from '../shared/serverClock';

export function useCountdown(phaseEndsAt: number | null, clockOffsetMs: number) {
  const computeRemaining = () => {
    if (!phaseEndsAt) return 0;
    return secondsUntil(phaseEndsAt, clockOffsetMs);
  };

  // Recalculate synchronously when a new column replaces an expired deadline.
  const secondsLeft = computeRemaining();
  const [, setTick] = useState(0);
  useEffect(() => {
    setTick(computeRemaining());
    if (!phaseEndsAt) return;
    const interval = setInterval(() => setTick(computeRemaining()), 250);
    return () => clearInterval(interval);
  }, [phaseEndsAt, clockOffsetMs]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return { secondsLeft, formatted };
}

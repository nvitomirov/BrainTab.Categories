import { useEffect, useState } from 'react';

export function useCountdown(phaseEndsAt: number | null, clockOffsetMs: number) {
  const computeRemaining = () => {
    if (!phaseEndsAt) return 0;
    const adjustedNow = Date.now() + clockOffsetMs;
    return Math.max(0, Math.ceil((phaseEndsAt - adjustedNow) / 1000));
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

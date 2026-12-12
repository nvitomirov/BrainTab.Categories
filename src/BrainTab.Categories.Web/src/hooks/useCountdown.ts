import { useEffect, useState } from 'react';

export function useCountdown(phaseEndsAt: number | null, clockOffsetMs: number) {
  const computeRemaining = () => {
    if (!phaseEndsAt) return 0;
    const adjustedNow = Date.now() + clockOffsetMs;
    return Math.max(0, Math.ceil((phaseEndsAt - adjustedNow) / 1000));
  };

  const [secondsLeft, setSecondsLeft] = useState<number>(computeRemaining);

  useEffect(() => {
    setSecondsLeft(computeRemaining());
    if (!phaseEndsAt) return;
    const interval = setInterval(() => {
      setSecondsLeft(computeRemaining());
    }, 250);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseEndsAt, clockOffsetMs]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return { secondsLeft, formatted };
}

import { useEffect, useState } from 'react';

const format = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** "0:42" since `startedAt`, ticking while `isRunning` and frozen after */
export const useElapsed = (startedAt: number | null, isRunning: boolean): string | null => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) {
      setNow(Date.now());
      return undefined;
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  return startedAt === null ? null : format(now - startedAt);
};

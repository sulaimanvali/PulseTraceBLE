import {useCallback, useEffect, useRef, useState} from 'react';

export function useWakeLock() {
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const [isWakeLocked, setIsWakeLocked] = useState(false);
  const [isSupported] = useState(() => typeof navigator !== 'undefined' && 'wakeLock' in navigator);

  const requestWakeLock = useCallback(async () => {
    if (!isSupported || !navigator.wakeLock) return false;
    try {
      if (sentinelRef.current && !sentinelRef.current.released) {
        setIsWakeLocked(true);
        return true;
      }
      const sentinel = await navigator.wakeLock.request('screen');
      sentinelRef.current = sentinel;
      setIsWakeLocked(true);
      sentinel.addEventListener('release', () => {
        setIsWakeLocked(false);
      });
      return true;
    } catch {
      setIsWakeLocked(false);
      return false;
    }
  }, [isSupported]);

  const releaseWakeLock = useCallback(async () => {
    if (sentinelRef.current && !sentinelRef.current.released) {
      try {
        await sentinelRef.current.release();
      } catch {
        // Ignore release errors
      }
    }
    sentinelRef.current = null;
    setIsWakeLocked(false);
  }, []);

  useEffect(() => {
    return () => {
      if (sentinelRef.current && !sentinelRef.current.released) {
        sentinelRef.current.release().catch(() => {});
      }
    };
  }, []);

  return {
    isSupported,
    isWakeLocked,
    requestWakeLock,
    releaseWakeLock,
  };
}

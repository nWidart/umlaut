import { useCallback, useEffect, useRef, useState } from 'react';

/** A short message shown for a few seconds (rendered by the caller as `.toast`). */
export function useToast(): [string | null, (message: string) => void] {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((message: string) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);
  return [toast, show];
}

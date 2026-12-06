import { useCallback, useEffect, useRef, useState } from 'react';

/** What a toast offers to do about what it says. */
export interface ToastAction {
  label: string;
  run(): void;
}

export interface Toast {
  message: string;
  action?: ToastAction;
}

/** A short message shown for a few seconds (rendered by the caller as `.toast`), longer when it
 *  offers an action, which also closes it. */
export function useToast(): [Toast | null, (message: string, action?: ToastAction) => void] {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = useCallback((message: string, action?: ToastAction) => {
    const close = () => {
      clearTimeout(timer.current);
      setToast(null);
    };
    setToast({ message, action: action && { label: action.label, run: () => { close(); action.run(); } } });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(close, action ? 8000 : 4000);
  }, []);
  return [toast, show];
}

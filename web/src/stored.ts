import { useCallback, useState } from 'react';

/** A per-viewer object, read through `parse` (which checks each field of what was stored, if
 *  anything), kept across visits when the browser allows it. `update` merges a change in. */
export function useStoredObject<T extends object>(key: string, parse: (stored: Partial<Record<keyof T, unknown>>) => T): [T, (change: Partial<T>) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return parse(JSON.parse(localStorage.getItem(key) ?? '{}') ?? {});
    } catch {
      return parse({});
    }
  });
  const update = useCallback((change: Partial<T>) => setValue((v) => {
    const next = { ...v, ...change };
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* not kept */ }
    return next;
  }), [key]);
  return [value, update];
}

/** A per-viewer setting, one of `allowed`, kept across visits when the browser allows it. */
export function useStored<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const v = localStorage.getItem(key);
      return allowed.includes(v as T) ? (v as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback((v: T) => {
    setValue(v);
    try { localStorage.setItem(key, v); } catch { /* not kept */ }
  }, [key]);
  return [value, set];
}

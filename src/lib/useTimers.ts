import { useCallback, useEffect, useRef } from "react";

/**
 * Schedule one-shot timers that die with the component.
 *
 * A bare setTimeout that touches document/window (scroll, focus)
 * outlives unmount: in the browser it scrolls a page the person
 * already left, and under test it can fire after the environment
 * is torn down, surfacing as an unhandled
 * "ReferenceError: document is not defined" that fails CI even
 * though every test passed. Route such timers through here.
 */
export function useTimers() {
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    },
    [],
  );
  return useCallback((fn: () => void, delay = 0) => {
    const t = setTimeout(() => {
      timers.current = timers.current.filter((x) => x !== t);
      fn();
    }, delay);
    timers.current.push(t);
    return t;
  }, []);
}

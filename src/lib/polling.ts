import { serverDownRetryAt } from "./api/circuit";

/** Visibility-aware polling (G-12, Q-01): background tabs on low-end
 *  phones must not keep fetching, and returning to a tab must show
 *  current state without a manual reload.
 *
 *  TanStack Query already pauses interval refetches while the window
 *  is unfocused/hidden (refetchIntervalInBackground defaults false,
 *  driven by its focus manager) and resumes the timer on return.
 *  Returning `false` from the interval function while hidden — the
 *  old shape here — instead DISARMS the timer: nothing re-arms it on
 *  visibility return when refetchOnWindowFocus is off, so a tab left
 *  open across closing time could stay stale forever. So this helper
 *  always arms the interval and lets TanStack's background pause do
 *  the visibility work; callers that must refresh the moment the
 *  customer returns also set refetchOnWindowFocus: true. */

/** NET-01: while the server-down circuit is open, automatic polling
 *  stretches to just past the cooldown instead of firing into a dead
 *  backend at full cadence. Returning a longer delay (never false)
 *  keeps the timer armed, so polling resumes by itself when the
 *  cooldown ends — the same reason visibleRefetchInterval never
 *  returns false for hidden tabs. */
export function circuitPollDelay(
  ms: number,
  retryAt: number = serverDownRetryAt(),
  now: number = Date.now(),
): number {
  return retryAt > now ? Math.max(ms, retryAt - now + 250) : ms;
}

export function visibleRefetchInterval(ms: number): () => number {
  return () => circuitPollDelay(ms);
}

/** Q-01: delay before the next manual poll (order-status loop).
 *  Base cadence while healthy; repeated failures back off
 *  exponentially to a 2-minute cap so a dead connection on mobile
 *  data is not hammered, with ±10% jitter so many phones that lost
 *  signal together do not retry in lockstep. `random` is injectable
 *  for tests. */
export function pollDelayMs(
  failureCount: number,
  baseMs = 30_000,
  random: () => number = Math.random,
): number {
  const failures = Math.max(0, Math.floor(failureCount));
  const backedOff = Math.min(baseMs * 2 ** failures, 120_000);
  return Math.round(backedOff * (0.9 + 0.2 * random()));
}

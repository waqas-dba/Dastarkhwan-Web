/**
 * Server-down circuit breaker state (owner console 2026-12-19, WS-11
 * NET-01). Kept in its own module so polling / storefront first-paint
 * code can read circuit state without importing the whole API client
 * (and its session machinery). client.ts feeds it outcomes and
 * re-exports the public surface for existing callers.
 */

// ---------------------------------------------------------------------------
// Server-down circuit breaker (owner console 2026-12-19): with the
// backend stopped, every boot/guard/login-mount probe, proactive
// refresh timer, visibility refresh and 401-retry fired another
// POST /auth/refresh into ERR_CONNECTION_REFUSED — a retry storm in
// the console and no plain explanation on screen. After a few
// consecutive NETWORK failures (H4: fetch itself rejecting —
// refused, DNS, timeout — or a proxy/gateway 502/503/504 with no
// real API code, which parseProblem maps to a network.* problem;
// a bare 500, a malformed 200, or any other HTTP answer proves a
// server answered and never counts) automatic refresh/probe
// traffic pauses, query
// retries stop (providers.tsx) and polling stretches past the
// cooldown (lib/polling.ts) for an escalating
// cooldown (30s → 60s → 120s cap). User-initiated requests are
// never blocked: a login tap always attempts, and any HTTP answer
// closes the circuit at once. The UI subscribes to show a plain
// server-down banner instead of a skeleton.
// ---------------------------------------------------------------------------
export const NETWORK_FAILURE_LIMIT = 3;
export const SERVER_DOWN_COOLDOWNS_MS = [30_000, 60_000, 120_000] as const;
let consecutiveNetworkFailures = 0;
let serverDownUntil = 0;
let serverDownLevel = 0;
const serverDownListeners = new Set<() => void>();

function notifyServerDown(): void {
  for (const fn of serverDownListeners) fn();
}

export function isServerDown(now: number = Date.now()): boolean {
  return now < serverDownUntil;
}

export function serverDownRetryAt(): number {
  return serverDownUntil;
}

export function subscribeServerDown(fn: () => void): () => void {
  serverDownListeners.add(fn);
  return () => serverDownListeners.delete(fn);
}

/** Manual "Try again now": close the circuit so the next automatic
 *  refresh/probe (or the caller's own request) attempts at once. */
export function resetServerDownCircuit(): void {
  consecutiveNetworkFailures = 0;
  serverDownLevel = 0;
  if (serverDownUntil !== 0) {
    serverDownUntil = 0;
    notifyServerDown();
  }
}

export function noteNetworkFailure(): void {
  consecutiveNetworkFailures += 1;
  if (consecutiveNetworkFailures < NETWORK_FAILURE_LIMIT) return;
  consecutiveNetworkFailures = 0;
  const cooldown =
    SERVER_DOWN_COOLDOWNS_MS[Math.min(serverDownLevel, SERVER_DOWN_COOLDOWNS_MS.length - 1)] ??
    120_000;
  serverDownLevel += 1;
  serverDownUntil = Date.now() + cooldown;
  notifyServerDown();
}

export function noteServerReachable(): void {
  if (consecutiveNetworkFailures === 0 && serverDownUntil === 0 && serverDownLevel === 0) return;
  consecutiveNetworkFailures = 0;
  serverDownLevel = 0;
  if (serverDownUntil !== 0) {
    serverDownUntil = 0;
    notifyServerDown();
  }
}


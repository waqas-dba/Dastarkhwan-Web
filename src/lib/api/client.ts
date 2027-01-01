import { env } from "../env";
import { APP_RELEASE } from "../buildInfo";
import { ApiProblem, networkFailureProblem, parseProblem } from "./problem";
import {
  beginLogout,
  endPlatformSession,
  endTenantSession,
  endTenantSessionOnPublicPath,
  finishLogout,
  getPlatformToken,
  getSessionGeneration,
  getTenantSession,
  hasPendingLogout,
  invalidateSessionGeneration,
  isLoggingOut,
  isPublicPath,
  mergeSessionUser,
  onSessionStartedObserved,
  setPendingLogout,
  setPlatformMustChangePassword,
  setPlatformToken,
  setTenantSession,
  wasSessionExplicitlyEnded,
  type SessionKind,
  type SessionUser,
} from "../auth/session";
import { getSelectedBranchId, notifyBranchForbidden } from "../branch/branchState";
import {
  isServerDown,
  noteNetworkFailure,
  noteServerReachable,
} from "./circuit";

export {
  isServerDown,
  resetServerDownCircuit,
  serverDownRetryAt,
  subscribeServerDown,
  NETWORK_FAILURE_LIMIT,
  SERVER_DOWN_COOLDOWNS_MS,
} from "./circuit";

export type AuthKind = "none" | "tenant" | "platform";

/** X-App-Release on EVERY API call (VER-04 follow-up): the bundle's
 *  build-identity release id, so server logs name the client release
 *  and a configured minimum release can refuse writes from a too-old
 *  tab with 409 client_too_old. Set here, never by callers — a caller
 *  header of the same name is overwritten in apiRequest/apiDownload. */
export const APP_RELEASE_HEADER = { "X-App-Release": APP_RELEASE } as const;

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  auth?: AuthKind;
  /** Skip the 401 → refresh → retry dance (used by the refresh call itself). */
  noRefreshRetry?: boolean;
  /** Per-request timeout override in ms; null disables the timeout.
   *  Defaults: REQUEST_TIMEOUT_MS, longer for FormData uploads. A caller
   *  supplied `signal` (NET-02: TanStack Query's per-query signal) is
   *  COMBINED with the timeout — either one aborts the fetch, so wiring
   *  cancellation never silently drops the bounded wait. */
  timeoutMs?: number | null;
  /** Q-17 (L12-04): opt in ONLY where a successful null is a real
   *  answer ("no shop boundary saved yet"). Everywhere else an empty
   *  or JSON-null success body is a plain retryable error, never
   *  undefined query data or a white screen. */
  allowNull?: boolean;
  /** Opt in ONLY where the endpoint genuinely answers plain text.
   *  Default "json": a non-JSON success body (SPA HTML fallback, a
   *  proxy error page served as 200) is a plain retryable server
   *  error, never handed to callers as data — as data it silently
   *  read as empty lists/navigation. Audited 2026-12-18: no current
   *  caller answers plain text (the MFA enrollment token is a bare
   *  JSON string; file downloads go through apiDownload). */
  responseType?: "json" | "text";
}

/** Refresh outcome, distinguished because callers must react differently:
 *  - "ok": a fresh access token was adopted (or a newer session already
 *    replaced the one being refreshed — retry with the current token).
 *  - "rejected": the server definitively refused the cookie (401/403).
 *    The session has been ended locally; sign-in is required.
 *  - "transient": network failure, 429, 5xx, a repeated 409 concurrent
 *    rotation, or a malformed success body. Says nothing about the
 *    cookie — the session and its hint are kept and a later call (or a
 *    backoff retry) may succeed. NEVER clears the session. */
export type RefreshOutcome = "ok" | "rejected" | "transient";

const REFRESH_PATHS: Record<SessionKind, string> = {
  tenant: "/identity/auth/refresh",
  platform: "/platform/auth/refresh",
};
const LOGOUT_PATHS: Record<SessionKind, string> = {
  tenant: "/identity/auth/logout",
  platform: "/platform/auth/logout",
};
/** Brief wait before the single 409-concurrent retry: the winning tab's
 *  rotation has landed by then and our cookie jar holds the new cookie. */
const CONCURRENT_RETRY_DELAY_MS = 250;
/** Bounded wait for cookie-auth fetches (REV-B-02): a hung refresh /
 *  logout / pending-logout retry must settle as transient within
 *  10s, never hold boot, a guard, or local sign-out hostage. */
export const AUTH_FETCH_TIMEOUT_MS = 10_000;
function authTimeoutSignal(): AbortSignal {
  return AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS);
}

/** Bounded wait for ordinary API calls (redesign 2026-12-14, inventory
 *  defect: no timeout meant a hung connection = infinite skeleton,
 *  compounded by query retries). 30s is generous for a slow mobile
 *  connection yet finite; file uploads and downloads get longer because
 *  they legitimately move more bytes. A timeout surfaces as its own
 *  honest error kind (network.timeout) — never dressed up as "no
 *  internet" and never as a server refusal. */
export const REQUEST_TIMEOUT_MS = 30_000;
export const UPLOAD_TIMEOUT_MS = 120_000;
export const DOWNLOAD_TIMEOUT_MS = 120_000;

export function timeoutProblem(): ApiProblem {
  return new ApiProblem(
    0,
    "network.timeout",
    "Server took too long. Check your connection and try again.",
  );
}

/** True when a fetch rejection is our own timeout abort (AbortSignal
 *  .timeout rejects with a TimeoutError DOMException), as opposed to a
 *  network failure or a caller-initiated abort. */
function isTimeoutAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "TimeoutError";
}

/** NET-02: a caller-initiated abort (unmount / route / branch switch /
 *  superseded search via TanStack's signal) is silent — never a
 *  network failure, never a circuit-breaker count. */
function isCallerAbort(err: unknown, callerSignal?: AbortSignal | null): boolean {
  if (isTimeoutAbort(err)) return false;
  if (callerSignal?.aborted) return true;
  return err instanceof DOMException && err.name === "AbortError";
}

/** Combine the caller's signal with the timeout signal (either aborts). */
function requestSignal(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number | null,
): AbortSignal | undefined {
  const timeout = timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs);
  if (!callerSignal) return timeout;
  if (!timeout) return callerSignal;
  return typeof AbortSignal.any === "function"
    ? AbortSignal.any([callerSignal, timeout])
    : callerSignal;
}

/** Proxy/gateway-down answers (502/503/504, no real API code)
 *  parse to a network.* problem (see parseProblem): the fetch
 *  RESOLVED, but the API never answered. Those — and fetch
 *  rejections — are the ONLY circuit counts (H4): a bare 500 or a
 *  malformed 200 is a server error, proof something answered. */
function isNetworkProblem(problem: ApiProblem): boolean {
  return problem.code.startsWith("network.");
}

const refreshInFlight: Partial<Record<SessionKind, Promise<RefreshOutcome>>> = {};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Serialize refresh (and logout) across tabs with the Web Locks API
 *  where available (AUTH-FE-04): two tabs rotating the same refresh
 *  cookie at once is exactly what produces concurrent-rotation
 *  conflicts. Falls back to running directly where unsupported
 *  (older browsers, jsdom) — the 409 retry below covers that case. */
export async function withSessionLock<T>(kind: SessionKind, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks && typeof locks.request === "function") {
    return locks.request(`dk-session-${kind}`, fn);
  }
  return fn();
}

interface RefreshPayload {
  accessToken?: string;
  /** Platform refresh/login may flag a one-time password instead of
   *  issuing a usable session (REV-C-06). */
  mustChangePassword?: boolean;
  accessTokenExpiresAt?: string;
  /** Platform login/refresh shape names the expiry `expiresAt`. */
  expiresAt?: string;
  user?: SessionUser | null;
  // FA-SEC-08: cookie-only refresh — no refreshToken field exists in
  // the login/refresh JSON body (HttpOnly cookie only), so none is typed.
}

function endSession(kind: SessionKind): void {
  if (kind === "tenant") endTenantSession();
  else endPlatformSession();
}

/** Definitive refresh refusal (D-03): on a public customer/marketing
 *  page this clears token + hint only — never the customer's
 *  cart/table scratch, and no session-end broadcast to other tabs.
 *  Explicit logout (logoutSession) always ends fully via endSession. */
function expireSession(kind: SessionKind): void {
  if (kind === "tenant" && isPublicPath(window.location.pathname))
    endTenantSessionOnPublicPath();
  else endSession(kind);
}

function hasCurrentSession(kind: SessionKind): boolean {
  return kind === "tenant" ? !!getTenantSession()?.accessToken : !!getPlatformToken();
}

/** One refresh attempt against the cookie endpoint. The generation
 *  captured by the caller guards adoption (AUTH-FE-07). */
async function refreshAttempt(
  kind: SessionKind,
  generation: number,
): Promise<RefreshOutcome | "concurrent"> {
  let res: Response;
  try {
    res = await fetch(`${env.apiBaseUrl}${REFRESH_PATHS[kind]}`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest", ...APP_RELEASE_HEADER },
      credentials: "include", // sends the HttpOnly refresh cookie
      signal: authTimeoutSignal(),
    });
  } catch {
    noteNetworkFailure();
    return "transient";
  }
  if (res.ok) noteServerReachable();
  if (!res.ok) {
    // Concurrent rotation (AUTH-BE-01): another tab/request rotated the
    // cookie first. The family is alive — never clear the session; the
    // caller waits briefly and retries once with the current cookie.
    const problem = await parseProblem(res);
    if (isNetworkProblem(problem)) noteNetworkFailure();
    else noteServerReachable();
    const code = problem.code;
    // A plain 401 refresh refusal (cookie absent/expired/revoked) is
    // a designed answer, never console noise (P2-1): anonymous
    // surfaces no longer probe at all, and a stale hint's one probe
    // ends the session + clears the hint below, so warning here only
    // frightens. Non-401 refusals (403 CSRF, 429, 5xx, must-change)
    // are real anomalies and still warn — no token material logged.
    if (res.status !== 401)
      console.warn(`[auth] ${kind} refresh refused: HTTP ${res.status} ${code || "(no code)"}`);
    if (res.status === 409 && code.includes("auth.refresh_concurrent")) {
      return "concurrent";
    }
    if (code.includes("auth.must_change_password")) {
      // One-time password (REV-C-06): no usable session until it is
      // changed via the tenant flow. End locally and flag it so the
      // platform shell/login route there — never a stranded shell.
      if (kind === "platform") setPlatformMustChangePassword(true);
      if (getSessionGeneration(kind) === generation) expireSession(kind);
      return "rejected";
    }
    // Only a definitive auth refusal (401/403: cookie absent, expired,
    // revoked, CSRF check failed) ends the session. A 429 or a server
    // error says nothing about the cookie — keep session and hint.
    if (res.status === 401 || res.status === 403) {
      if (getSessionGeneration(kind) === generation) expireSession(kind);
      return "rejected";
    }
    return "transient";
  }
  let data: RefreshPayload;
  try {
    data = (await res.json()) as RefreshPayload;
  } catch {
    return "transient";
  }
  if (data.mustChangePassword) {
    if (kind === "platform") setPlatformMustChangePassword(true);
    if (getSessionGeneration(kind) === generation) expireSession(kind);
    return "rejected";
  }
  if (!data.accessToken) return "transient";
  const expiresAt = data.accessTokenExpiresAt ?? data.expiresAt;

  if (kind === "platform") {
    if (getSessionGeneration(kind) !== generation || isLoggingOut(kind) || hasPendingLogout(kind)) {
      // Logout (or a fresh login) happened while refreshing: never
      // resurrect/overwrite. A live current token means retry is fine.
      return hasCurrentSession(kind) ? "ok" : "rejected";
    }
    setPlatformToken(data.accessToken, { accessTokenExpiresAt: expiresAt });
    return "ok";
  }

  // Tenant: adopt only with a real user — never fabricate a blank
  // identity. Refresh normally carries the user; if it does not, the
  // previous user is kept (mustChangePassword preserved), and at boot
  // (no previous user) the user is read from /identity/auth/me with
  // the fresh token instead of guessing.
  const previous = getTenantSession();
  let user = mergeSessionUser(data.user, previous?.user);
  if (!user) {
    user = await fetchMeWithToken(data.accessToken);
    if (!user) return "transient";
  }
  if (getSessionGeneration(kind) !== generation || isLoggingOut(kind) || hasPendingLogout(kind)) {
    return hasCurrentSession(kind) ? "ok" : "rejected";
  }
  setTenantSession({
    accessToken: data.accessToken,
    accessTokenExpiresAt: expiresAt,
    user,
  });
  return "ok";
}

async function fetchMeWithToken(accessToken: string): Promise<SessionUser | null> {
  try {
    const res = await fetch(`${env.apiBaseUrl}/identity/auth/me`, {
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        ...APP_RELEASE_HEADER,
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: "include",
      signal: authTimeoutSignal(),
    });
    if (!res.ok) return null;
    const user = (await res.json()) as SessionUser;
    return user && typeof user.id === "string" && user.id ? user : null;
  } catch {
    return null;
  }
}

/** Silent refresh for either session: the HttpOnly refresh cookie is
 *  the only credential — the request carries NO body token. The server
 *  rotates the cookie on success. Single-flight per kind (concurrent
 *  401s share one refresh) and serialized across tabs via Web Locks.
 *  A 409 auth.refresh_concurrent waits briefly and retries once with
 *  the current cookie; it never clears the session. */
export function refreshSession(kind: SessionKind): Promise<RefreshOutcome> {
  // Circuit open (backend unreachable): automatic refresh pauses —
  // no fetch, no console storm — until the cooldown ends or a
  // user-initiated request proves the server is back.
  if (isServerDown()) return Promise.resolve("transient");
  const existing = refreshInFlight[kind];
  if (existing) return existing;
  // Logging-out barrier / pending-logout marker (REV-B-03): a refresh
  // starting now would spend the still-live cookie and resurrect the
  // signed-out session — and clear a marker it did not create. The
  // pending logout is retried by probeSession instead; a fresh
  // credential sign-in is the only way back in.
  if (isLoggingOut(kind) || hasPendingLogout(kind)) return Promise.resolve("rejected");
  const generation = getSessionGeneration(kind);
  const holder: { run?: Promise<RefreshOutcome> } = {};
  const run: Promise<RefreshOutcome> = (async (): Promise<RefreshOutcome> => {
    try {
      return await withSessionLock(kind, async () => {
        const first = await refreshAttempt(kind, generation);
        if (first !== "concurrent") return first;
        await sleep(CONCURRENT_RETRY_DELAY_MS);
        // Generation may have moved during the wait (logout): do not
        // spend the cookie again for a session that has ended.
        if (getSessionGeneration(kind) !== generation) {
          return hasCurrentSession(kind) ? "ok" : "rejected";
        }
        const second = await refreshAttempt(kind, generation);
        // A second concurrent answer is still not a refusal: keep the
        // session and let the caller's backoff retry later.
        return second === "concurrent" ? "transient" : second;
      });
    } catch {
      return "transient";
    } finally {
      if (refreshInFlight[kind] === holder.run) delete refreshInFlight[kind];
    }
  })();
  holder.run = run;
  refreshInFlight[kind] = run;
  return run;
}

/** Tenant silent refresh (boolean convenience over refreshSession). */
export async function refreshTenantSession(): Promise<boolean> {
  return (await refreshSession("tenant")) === "ok";
}

/** Platform silent refresh (boolean convenience over refreshSession). */
export async function refreshPlatformSession(): Promise<boolean> {
  return (await refreshSession("platform")) === "ok";
}

// ---------------------------------------------------------------------------
// Boot / login-mount / guard-miss probe (AUTH-FE-03): when the hint is
// absent but a cookie may still exist, probe ONCE per page load (the
// refresh itself is single-flight, so concurrent probes share it).
// Transient failure retries with backoff before the caller treats the
// visitor as signed out; a definitive answer is remembered for the
// load. A pending (unconfirmed) logout is retried INSTEAD of
// refreshing, so a reload can never resurrect a signed-out session.
// Callers gate WHERE this runs (P2-1): anonymous surfaces (tenant
// login/register/etc, platform login, public pages) probe ONLY with
// a signed-in hint or a pending-logout marker — no hint means zero
// auth calls. Deliberate session destinations (guards for /app and
// /platform workspace, change-password, the Google-return landing
// whose cookie was just set) probe hint-or-not, so a valid cookie
// with a cleared hint still restores there.
// ---------------------------------------------------------------------------
const probeDefinitive: Record<SessionKind, boolean> = { tenant: false, platform: false };
// REV-B-07: a session starting (this tab's credential sign-in, or
// another tab's seen via broadcast/hint appearance) invalidates a
// definitive probe answer from before it — the cookie changed.
onSessionStartedObserved((kind) => {
  probeDefinitive[kind] = false;
});
const PROBE_BACKOFF_MS = [500, 1500];

async function retryPendingLogout(kind: SessionKind): Promise<RefreshOutcome> {
  const generation = getSessionGeneration(kind);
  beginLogout(kind);
  // Returns "rejected" when the server confirms the logout (or refuses
  // the cookie — either way there is no live session to resurrect),
  // "transient" when it still cannot be confirmed.
  try {
    const res = await withSessionLock(kind, () =>
      fetch(`${env.apiBaseUrl}${LOGOUT_PATHS[kind]}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          ...APP_RELEASE_HEADER,
        },
        body: "{}",
        credentials: "include",
        signal: authTimeoutSignal(),
      }),
    );
    if (res.ok || res.status === 401 || res.status === 403) {
      // Only clear the marker if no credential sign-in superseded
      // this logout meanwhile (it owns the cookie/marker now).
      if (getSessionGeneration(kind) === generation) setPendingLogout(kind, false);
      return "rejected";
    }
    return "transient";
  } catch {
    return "transient";
  } finally {
    finishLogout(kind);
  }
}

export async function probeSession(
  kind: SessionKind,
  opts: { backoff?: boolean } = {},
): Promise<RefreshOutcome> {
  if (hasCurrentSession(kind)) return "ok";
  if (isServerDown()) return "transient";
  if (!hasPendingLogout(kind) && (probeDefinitive[kind] || wasSessionExplicitlyEnded(kind)))
    return "rejected";
  const attempts = opts.backoff === false ? 1 : PROBE_BACKOFF_MS.length + 1;
  let outcome: RefreshOutcome = "transient";
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(PROBE_BACKOFF_MS[attempt - 1] ?? 1500);
    outcome = hasPendingLogout(kind)
      ? await retryPendingLogout(kind)
      : await refreshSession(kind);
    if (outcome !== "transient") break;
    if (hasCurrentSession(kind)) return "ok";
  }
  if (outcome !== "transient") probeDefinitive[kind] = true;
  return outcome;
}

export function probeTenantSession(opts?: { backoff?: boolean }): Promise<RefreshOutcome> {
  return probeSession("tenant", opts);
}

export function probePlatformSession(opts?: { backoff?: boolean }): Promise<RefreshOutcome> {
  return probeSession("platform", opts);
}

/** Sign out one session (AUTH-FE-07). The generation is invalidated
 *  FIRST so an in-flight refresh cannot adopt afterwards, and the
 *  pending-logout marker is set before the server call so closing the
 *  tab mid-logout still retries the logout (never a refresh) on the
 *  next load. The server call is serialized with refresh via the
 *  session lock — a rotating refresh finishes first, then logout
 *  clears the newest cookie. Transient failure (network/429/5xx) is
 *  retried once; 401/403 means the server holds no live session and
 *  counts as confirmed. Local sign-out always happens (token, hint,
 *  scratch data, other tabs notified). Returns whether the SERVER
 *  confirmed — false must be surfaced to the person, and the marker
 *  stays set so a reload retries the logout instead of resurrecting
 *  the session through the still-live cookie. Local sign-out happens
 *  immediately, before the (10s-bounded) server call settles. */
export async function logoutSession(kind: SessionKind): Promise<boolean> {
  beginLogout(kind);
  invalidateSessionGeneration(kind);
  setPendingLogout(kind, true);
  const token = kind === "tenant" ? getTenantSession()?.accessToken : getPlatformToken();
  // Local sign-out FIRST (REV-B-02): token, hint, scratch data and
  // other tabs end now — a hung server call (bounded at 10s per
  // attempt) must not hold the person in a signed-in shell. The
  // pending marker, set above, preserves the retry semantics if the
  // server never confirms.
  endSession(kind);
  // Generation AFTER the local end: a credential sign-in during the
  // server call bumps it again and takes over marker/cookie ownership.
  const generation = getSessionGeneration(kind);
  const attempt = async (): Promise<"confirmed" | "transient"> => {
    // O-01: check the generation BEFORE sending — above all on
    // attempt 2, after the retry sleep. A credential sign-in (this
    // tab, or another tab seen via remote session-start, which now
    // bumps the generation) during the wait owns the cookie now;
    // sending this logout would revoke the NEW session. Superseded
    // is not server-confirmed, so it reports transient/false and
    // leaves marker ownership to the new epoch.
    if (getSessionGeneration(kind) !== generation) return "transient";
    try {
      const res = await fetch(`${env.apiBaseUrl}${LOGOUT_PATHS[kind]}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          ...APP_RELEASE_HEADER,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: "{}",
        credentials: "include",
        signal: authTimeoutSignal(),
      });
      return res.ok || res.status === 401 || res.status === 403 ? "confirmed" : "transient";
    } catch {
      return "transient";
    }
  };
  let result: "confirmed" | "transient" = "transient";
  try {
    result = await withSessionLock(kind, async () => {
      const first = await attempt();
      if (first === "confirmed") return first;
      await sleep(500);
      return attempt();
    });
  } catch {
    result = "transient";
  } finally {
    finishLogout(kind);
  }
  // A credential sign-in during the server call owns the marker and
  // cookie now; this logout must not clear its marker.
  if (result === "confirmed" && getSessionGeneration(kind) === generation)
    setPendingLogout(kind, false);
  return result === "confirmed";
}

// ---------------------------------------------------------------------------
// API requests
// ---------------------------------------------------------------------------

/** Credential endpoints must never trigger refresh-retry: a 401 there is
 *  the answer (bad password/code), and replaying it would double-count
 *  the attempt and re-spend captcha/one-time codes. /me and
 *  change-password are NOT in this set — a 401 there is an expired
 *  access token and refresh-retry is exactly right. */
function isCredentialPath(path: string): boolean {
  const clean = path.split("?")[0] ?? path;
  return (
    clean === "/identity/auth/login" ||
    clean === "/identity/auth/register" ||
    clean === "/identity/auth/refresh" ||
    clean === "/identity/auth/logout" ||
    clean === "/identity/auth/forgot-password" ||
    clean === "/identity/auth/reset-password" ||
    clean === "/identity/auth/verify-email" ||
    clean === "/identity/auth/resend-verification" ||
    clean === "/identity/auth/activate-employee" ||
    // Google credential endpoints (complete/link/status): a 401 is the
    // answer — replaying would re-spend the one-time pending record or
    // double-count the password proof.
    clean.startsWith("/identity/auth/google/") ||
    clean === "/platform/auth/login" ||
    clean === "/platform/auth/refresh" ||
    clean === "/platform/auth/logout" ||
    clean.startsWith("/platform/auth/mfa/")
  );
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await apiRequestWithHeaders<T>(path, options)).data;
}

/** Same auth/refresh/problem path as apiRequest, plus response headers —
 *  for additive signals that ride headers instead of the body (D-04
 *  delivery-board truncation). */
export async function apiRequestWithHeaders<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T; headers: Headers }> {
  const { body, auth = "tenant", noRefreshRetry, timeoutMs, allowNull, responseType, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  // Custom header on every call: the CSRF guard the cookie session flow
  // requires — cookie-based refresh/logout demand this exact header, and a
  // cross-site form cannot set it.
  finalHeaders.set("X-Requested-With", "XMLHttpRequest");
  finalHeaders.set("X-App-Release", APP_RELEASE);
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    finalHeaders.set("Content-Type", "application/json");
    payload = JSON.stringify(body);
  }
  if (auth === "tenant") {
    const s = getTenantSession();
    if (s?.accessToken) finalHeaders.set("Authorization", `Bearer ${s.accessToken}`);
    // Branch context: the server validates the branch against the caller's
    // assignments on every call — this header only says which branch the
    // person is working in. Recovery endpoints (my access / my branches /
    // my businesses) and branch-scoped access endpoints (branch in the path)
    // must not carry a possibly-stale selection, or a revoked branch would
    // block the very calls that repair the selection.
    const branchId = getSelectedBranchId();
    if (branchId && !finalHeaders.has("X-Branch-Id") && !isBranchHeaderExempt(path)) {
      finalHeaders.set("X-Branch-Id", branchId);
    }
  } else if (auth === "platform") {
    const t = getPlatformToken();
    if (t) finalHeaders.set("Authorization", `Bearer ${t}`);
  }

  const effectiveTimeout =
    timeoutMs === null
      ? null
      : (timeoutMs ?? (body instanceof FormData ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS));
  let res: Response;
  try {
    res = await fetch(`${env.apiBaseUrl}${path}`, {
      ...rest,
      method: rest.method ?? (body !== undefined ? "POST" : "GET"),
      headers: finalHeaders,
      body: payload,
      credentials: "include",
      signal: requestSignal(rest.signal, effectiveTimeout),
    });
  } catch (err) {
    // NET-02: caller abort is silent — rethrow untouched so TanStack
    // treats it as cancellation, and never count it toward the circuit.
    if (isCallerAbort(err, rest.signal)) throw err;
    noteNetworkFailure();
    throw isTimeoutAbort(err) ? timeoutProblem() : networkFailureProblem();
  }

  if (
    res.status === 401 &&
    (auth === "tenant" || auth === "platform") &&
    !noRefreshRetry &&
    !isCredentialPath(path)
  ) {
    // One refresh, one retry — for the platform session exactly as for
    // the tenant session (AUTH-FE-01). On definitive refusal the
    // refresh has already ended the session, so the guard redirects
    // with its expired note + returnTo; on transient failure the
    // original 401 surfaces and the session is kept.
    const refreshed = await refreshSession(auth);
    if (refreshed === "ok") return apiRequestWithHeaders<T>(path, { ...options, noRefreshRetry: true });
  }
  if (!res.ok) {
    // A refusal while working in a branch may mean that branch access was
    // taken away: let the branch provider refresh access and drop a stale
    // selection instead of leaving the person stuck on a dead branch.
    if (res.status === 403 && auth === "tenant" && getSelectedBranchId() && !isBranchHeaderExempt(path))
      notifyBranchForbidden();
    const problem = await parseProblem(res);
    // H4: proxy 502/503/504 counts toward the circuit; any other
    // HTTP answer (incl. a bare 500 server error) proves a server
    // answered and closes it.
    if (isNetworkProblem(problem)) noteNetworkFailure();
    else noteServerReachable();
    throw problem;
  }
  if (res.status === 204) {
    noteServerReachable();
    return { data: undefined as T, headers: res.headers };
  }
  const text = await res.text();
  // Q-17 (L12-04): an empty or JSON-null success is ambiguous — the
  // boundary-editor bug class. Unless the caller opted in with
  // allowNull (a real "nothing saved yet" answer), surface a plain
  // retryable error instead of handing undefined/null to the UI.
  // H4: an empty/invalid 200 is a SERVER error (something answered
  // badly), not a network failure — it never counts toward the
  // server-down circuit.
  const emptySuccess = () =>
    new ApiProblem(
      500,
      "server.empty_response",
      "The shop did not answer properly. Please try again.",
    );
  if (!text.trim()) {
    if (allowNull) {
      noteServerReachable();
      return { data: null as T, headers: res.headers };
    }
    noteServerReachable();
    throw emptySuccess();
  }
  if (responseType === "text") {
    noteServerReachable();
    return { data: text as T, headers: res.headers };
  }
  try {
    const data = JSON.parse(text) as T;
    if (data === null && !allowNull) throw emptySuccess();
    noteServerReachable();
    return { data, headers: res.headers };
  } catch (err) {
    noteServerReachable();
    if (err instanceof ApiProblem) throw err;
    throw new ApiProblem(
      500,
      "server.invalid_response",
      "The shop did not answer properly. Please try again.",
    );
  }
}

/** Download a file (e.g. menu CSV export, orders export, QR PNG)
 *  through the same auth path as apiRequest (AUTH-FE-06): bearer token,
 *  X-Requested-With: XMLHttpRequest, X-Branch-Id where applicable, one
 *  401 -> refresh -> retry for tenant AND platform, and the server's
 *  problem detail on failure instead of a bare status. Raw fetch
 *  downloads must not bypass this — they would skip the refresh and
 *  send the wrong CSRF header value. */
export async function apiDownload(
  path: string,
  auth: AuthKind = "tenant",
  options: {
    method?: string;
    headers?: HeadersInit;
    timeoutMs?: number | null;
    signal?: AbortSignal;
  } = {},
): Promise<Blob> {
  const attempt = async (): Promise<Response> => {
    const headers = new Headers(options.headers);
    headers.set("X-Requested-With", "XMLHttpRequest");
    headers.set("X-App-Release", APP_RELEASE);
    if (auth === "tenant") {
      const s = getTenantSession();
      if (s?.accessToken) headers.set("Authorization", `Bearer ${s.accessToken}`);
      const branchId = getSelectedBranchId();
      if (branchId && !headers.has("X-Branch-Id") && !isBranchHeaderExempt(path)) {
        headers.set("X-Branch-Id", branchId);
      }
    } else if (auth === "platform") {
      const t = getPlatformToken();
      if (t) headers.set("Authorization", `Bearer ${t}`);
    }
    try {
      return await fetch(`${env.apiBaseUrl}${path}`, {
        method: options.method ?? "GET",
        headers,
        credentials: "include",
        signal: requestSignal(
          options.signal,
          options.timeoutMs === null ? null : (options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS),
        ),
      });
    } catch (err) {
      if (isCallerAbort(err, options.signal)) throw err;
      noteNetworkFailure();
      throw isTimeoutAbort(err) ? timeoutProblem() : networkFailureProblem();
    }
  };
  let res = await attempt();
  if (
    res.status === 401 &&
    (auth === "tenant" || auth === "platform") &&
    !isCredentialPath(path) &&
    (await refreshSession(auth)) === "ok"
  ) {
    res = await attempt();
  }
  if (!res.ok) {
    const problem = await parseProblem(res);
    if (isNetworkProblem(problem)) noteNetworkFailure();
    else noteServerReachable();
    throw problem;
  }
  noteServerReachable();
  return res.blob();
}

/** Upload with real sending progress (media uploads on slow uplinks):
 *  fetch cannot report upload progress, so this one path uses XHR —
 *  but through the SAME auth contract as apiRequest: bearer token,
 *  X-Requested-With, X-App-Release, X-Branch-Id, credentials, the
 *  upload timeout bound, problem parsing, circuit notes, and exactly
 *  one 401 -> refresh -> retry. `makeBody` is a factory because the
 *  retry must send a fresh FormData, never a consumed one. Progress
 *  is 0..1 of bytes sent (null when the browser cannot measure it);
 *  reaching 1 means sent, not saved — the response still decides. */
export async function apiUploadWithProgress<T>(
  path: string,
  makeBody: () => FormData,
  onProgress?: (fraction: number | null) => void,
  options: { auth?: AuthKind; timeoutMs?: number | null } = {},
): Promise<T> {
  const auth = options.auth ?? "tenant";
  const attempt = (): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${env.apiBaseUrl}${path}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");
      xhr.setRequestHeader("X-App-Release", APP_RELEASE);
      if (auth === "tenant") {
        const s = getTenantSession();
        if (s?.accessToken) xhr.setRequestHeader("Authorization", `Bearer ${s.accessToken}`);
        const branchId = getSelectedBranchId();
        if (branchId && !isBranchHeaderExempt(path))
          xhr.setRequestHeader("X-Branch-Id", branchId);
      } else if (auth === "platform") {
        const t = getPlatformToken();
        if (t) xhr.setRequestHeader("Authorization", `Bearer ${t}`);
      }
      xhr.timeout = options.timeoutMs === null ? 0 : (options.timeoutMs ?? UPLOAD_TIMEOUT_MS);
      xhr.upload.onprogress = (e) => {
        onProgress?.(e.lengthComputable && e.total > 0 ? e.loaded / e.total : null);
      };
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText ?? "" });
      xhr.ontimeout = () => {
        noteNetworkFailure();
        reject(timeoutProblem());
      };
      xhr.onerror = () => {
        noteNetworkFailure();
        reject(networkFailureProblem());
      };
      xhr.onabort = () => {
        noteNetworkFailure();
        reject(networkFailureProblem());
      };
      xhr.send(makeBody());
    });

  let res = await attempt();
  if (
    res.status === 401 &&
    (auth === "tenant" || auth === "platform") &&
    !isCredentialPath(path) &&
    (await refreshSession(auth)) === "ok"
  ) {
    onProgress?.(0);
    res = await attempt();
  }
  if (res.status < 200 || res.status >= 300) {
    if (res.status < 100 || res.status > 599) {
      noteNetworkFailure();
      throw networkFailureProblem();
    }
    if (res.status === 403 && auth === "tenant" && getSelectedBranchId() && !isBranchHeaderExempt(path))
      notifyBranchForbidden();
    const problem = await parseProblem(
      new Response(res.text || null, { status: res.status }),
    );
    if (isNetworkProblem(problem)) noteNetworkFailure();
    else noteServerReachable();
    throw problem;
  }
  noteServerReachable();
  if (!res.text.trim())
    throw new ApiProblem(500, "server.empty_response", "The shop did not answer properly. Please try again.");
  try {
    const data = JSON.parse(res.text) as T;
    if (data === null)
      throw new ApiProblem(500, "server.empty_response", "The shop did not answer properly. Please try again.");
    return data;
  } catch (err) {
    if (err instanceof ApiProblem) throw err;
    throw new ApiProblem(500, "server.invalid_response", "The shop did not answer properly. Please try again.");
  }
}

/** Paths that must never carry X-Branch-Id (see above). */
function isBranchHeaderExempt(path: string): boolean {
  const clean = path.split("?")[0] ?? path;
  return (
    clean === "/access/me" ||
    clean === "/access/my-branches" ||
    clean.startsWith("/access/branches/") ||
    clean === "/tenants/me" ||
    clean.startsWith("/identity/")
  );
}

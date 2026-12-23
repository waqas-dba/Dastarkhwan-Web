import { clearPersistedBranches } from "../branch/branchState";
/**
 * Session storage rules (planning package §17.1, Option A — landed):
 * - Access tokens (tenant AND platform): MEMORY ONLY. Never localStorage,
 *   never sessionStorage, never a URL.
 * - Refresh tokens: HttpOnly cookies set by the server at login — tenant
 *   `dk_refresh` (Path=/identity/auth) and `dk_platform_refresh`
 *   (Path=/platform/auth, persistent or session-only per the checkbox). The client never sees them, never stores them
 *   and never sends them in a body — `POST /identity/auth/refresh`,
 *   `POST /platform/auth/refresh` and both logouts rely on the cookie
 *   alone (credentials: include) and are CSRF-guarded by the
 *   X-Requested-With: XMLHttpRequest header. A page reload silently
 *   refreshes through the cookie; "remember me" only chooses whether
 *   that cookie is persistent (survives a browser restart) or
 *   session-only (dropped when the browser closes) — for BOTH logins,
 *   including platform MFA confirm, which is what issues the token
 *   after enrollment.
 * - The only web-storage traces are non-sensitive hints ("this browser
 *   signed in before", so anonymous public pages never probe auth) and a
 *   pending-logout marker (a server logout that could not be confirmed,
 *   retried instead of refreshing so a reload cannot resurrect it).
 *   Neither carries a token or any identity.
 */
export interface SessionUser {
  id: string;
  email: string;
  mobile?: string | null;
  displayName?: string | null;
  emailConfirmed?: boolean;
  /** Admin-set one-time password: until it is changed the server admits
   *  only change-password / me / platform-logout. The UI routes to
   *  /change-password and nothing else. */
  mustChangePassword?: boolean;
  /** False for a Google-only account that never set a password
   *  (UserDto.hasPassword). Absent on older payloads — treat only
   *  an explicit false as "no password". */
  hasPassword?: boolean;
}

export type SessionKind = "tenant" | "platform";

interface TenantSession {
  accessToken: string;
  accessTokenExpiresAt?: string;
  user: SessionUser;
}

interface PlatformSession {
  accessToken: string;
  accessTokenExpiresAt?: string;
}

let tenantSession: TenantSession | null = null;
let platformSession: PlatformSession | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---------------------------------------------------------------------------
// Session generation (AUTH-FE-07): every identity epoch change — sign-in,
// sign-out, definitive expiry, password change, deletion — bumps the
// generation. A refresh captures the generation when it starts and may
// only adopt its result if the generation is unchanged, so a refresh
// that was in flight across a logout can never resurrect the session,
// and one that started before a fresh login cannot overwrite it.
// ---------------------------------------------------------------------------
const generations: Record<SessionKind, number> = { tenant: 0, platform: 0 };
/** Set when a session ended deliberately/definitively in THIS page load:
 *  login-mount and guard probes must not immediately re-probe the cookie
 *  (that is how a failed server logout would silently resurrect).
 *  Cleared when a new session is adopted. */
const explicitlyEnded: Record<SessionKind, boolean> = { tenant: false, platform: false };

export function getSessionGeneration(kind: SessionKind): number {
  return generations[kind];
}

export function invalidateSessionGeneration(kind: SessionKind): void {
  generations[kind] += 1;
}

export function wasSessionExplicitlyEnded(kind: SessionKind): boolean {
  return explicitlyEnded[kind];
}

// ---------------------------------------------------------------------------
// Logging-out barrier (REV-B-03): from the moment sign-out starts until
// the server call settles, no refresh may adopt — with or without Web
// Locks. A refresh that STARTS during logout captures the post-logout
// generation, so the generation guard alone cannot stop it adopting
// the still-live cookie; the barrier (plus the pending-logout marker,
// which outlives a failed server logout) closes that hole.
// ---------------------------------------------------------------------------
const loggingOut: Record<SessionKind, boolean> = { tenant: false, platform: false };

export function beginLogout(kind: SessionKind): void {
  loggingOut[kind] = true;
}
export function finishLogout(kind: SessionKind): void {
  loggingOut[kind] = false;
}
export function isLoggingOut(kind: SessionKind): boolean {
  return loggingOut[kind];
}

// Platform must-change-password (REV-C-01/C-06): the server refuses a
// platform session (login / MFA confirm / refresh answering
// auth.must_change_password, or a success payload flagging it) until
// the one-time password is changed through the TENANT change-password
// flow. Remembered in memory so the platform shell/login route there
// instead of stranding the person in a shell of refused calls.
let platformMustChangePassword = false;
export function getPlatformMustChangePassword(): boolean {
  return platformMustChangePassword;
}
export function setPlatformMustChangePassword(value: boolean): void {
  if (platformMustChangePassword === value) return;
  platformMustChangePassword = value;
  emit();
}

// ---------------------------------------------------------------------------
// Hints + pending-logout markers (no token, no identity).
// Remembered sign-in: hint in localStorage (survives restart, like the
// persistent cookie). Session-only sign-in: hint in sessionStorage
// (dropped with the browser session, like the session cookie) so a
// restart does not even probe for a cookie that no longer exists —
// and where a probe does run (guard paths), the cookie alone decides.
// ---------------------------------------------------------------------------
const HINT_KEYS: Record<SessionKind, string> = {
  tenant: "dk_signed_in",
  platform: "dk_platform_signed_in",
};
const PENDING_LOGOUT_KEYS: Record<SessionKind, string> = {
  tenant: "dk_logout_pending",
  platform: "dk_platform_logout_pending",
};
/** Dedicated session-ended fallback keys (REV-B-04): written ONLY when
 *  a session ends, with a fresh nonce so every end fires a storage
 *  event in other tabs. The hint key must not double as this signal —
 *  a session-only sign-in legitimately removes the persistent hint,
 *  and other tabs must not read that as a sign-out. */
const SESSION_ENDED_KEYS: Record<SessionKind, string> = {
  tenant: "dk_session_ended",
  platform: "dk_platform_session_ended",
};

function storageGet(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}
function storageSet(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    /* storage unavailable (private mode): boot refresh simply won't run */
  }
}
function storageRemove(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

function hasHint(kind: SessionKind): boolean {
  if (typeof localStorage === "undefined") return false;
  return (
    storageGet(localStorage, HINT_KEYS[kind]) === "1" ||
    (typeof sessionStorage !== "undefined" && storageGet(sessionStorage, HINT_KEYS[kind]) === "1")
  );
}

/** Non-sensitive hint that a tenant refresh cookie may exist, so public
 *  pages for anonymous visitors never call /identity/auth/refresh (and
 *  log a 401). Carries no token or identity. */
export function hasSessionHint(): boolean {
  return hasHint("tenant");
}

/** Platform equivalent of hasSessionHint. */
export function hasPlatformSessionHint(): boolean {
  return hasHint("platform");
}

function writeHint(kind: SessionKind, rememberMe: boolean | undefined): void {
  if (typeof localStorage === "undefined") return;
  const key = HINT_KEYS[kind];
  if (rememberMe === true) {
    storageSet(localStorage, key, "1");
    if (typeof sessionStorage !== "undefined") storageRemove(sessionStorage, key);
  } else if (rememberMe === false) {
    storageRemove(localStorage, key);
    if (typeof sessionStorage !== "undefined") storageSet(sessionStorage, key, "1");
  }
  // No remember-me choice known (refresh/switch adoption, REV-B-05):
  // write NOTHING. An existing hint stays exactly where the sign-in
  // choice put it (a refresh must never promote session-only to
  // persistent), and where no hint exists none is invented — a
  // persistent hint for a session-only cookie would probe a dead
  // cookie after every restart and misstate the person's choice.
}

function clearHint(kind: SessionKind): void {
  if (typeof localStorage !== "undefined") storageRemove(localStorage, HINT_KEYS[kind]);
  if (typeof sessionStorage !== "undefined") storageRemove(sessionStorage, HINT_KEYS[kind]);
}

/** A server logout that could not be confirmed (network/5xx after
 *  retries). While set, boot/guard/login probes retry the LOGOUT
 *  instead of refreshing, so a reload cannot silently resurrect a
 *  session the person signed out of. Cleared by a confirmed logout or
 *  a fresh sign-in. */
export function hasPendingLogout(kind: SessionKind): boolean {
  return typeof localStorage !== "undefined" && storageGet(localStorage, PENDING_LOGOUT_KEYS[kind]) === "1";
}

export function setPendingLogout(kind: SessionKind, pending: boolean): void {
  if (typeof localStorage === "undefined") return;
  if (pending) storageSet(localStorage, PENDING_LOGOUT_KEYS[kind], "1");
  else storageRemove(localStorage, PENDING_LOGOUT_KEYS[kind]);
}

// ---------------------------------------------------------------------------
// Cross-tab session-ended propagation (AUTH-FE-04). Logout / definitive
// expiry in one tab signs the others out locally and drops their hints,
// so no tab keeps working (or resurrects on reload) after sign-out.
// BroadcastChannel where available; a storage-event fallback on the
// persistent hint otherwise. Both are best-effort and never throw.
// ---------------------------------------------------------------------------
interface SessionEndedMessage {
  type: "dk-session-ended" | "dk-session-started";
  kind: SessionKind;
}

/** Observers of a session starting (this tab's credential sign-in, or
 *  another tab's, seen via broadcast / hint appearance). The API
 *  client registers here to reset its once-per-load probe gate
 *  (REV-B-07) without a session->client import cycle. */
const sessionStartedListeners = new Set<(kind: SessionKind) => void>();
export function onSessionStartedObserved(listener: (kind: SessionKind) => void): () => void {
  sessionStartedListeners.add(listener);
  return () => sessionStartedListeners.delete(listener);
}
function notifySessionStarted(kind: SessionKind): void {
  sessionStartedListeners.forEach((l) => l(kind));
}

/** Another tab signed in: this tab's deliberate-end / probe gates for
 *  that kind no longer describe the browser's cookie, so reset them.
 *  No token is adopted here — the cookie probe decides. */
function applyRemoteSessionStart(kind: SessionKind): void {
  // O-01: another tab's credential sign-in is a new identity epoch
  // for the shared cookie, exactly like a local one. Bump the
  // generation so an in-flight refresh from the previous epoch
  // cannot adopt over it and a pending logout retry (attempt 2)
  // cannot spend / revoke the new session's cookie.
  invalidateSessionGeneration(kind);
  explicitlyEnded[kind] = false;
  notifySessionStarted(kind);
  emit();
}

let channel: BroadcastChannel | null = null;
let channelTried = false;
let storageFallbackRegistered = false;

/** Storage-event fallback (REV-B-04): registered independently of,
 *  and before, any BroadcastChannel attempt — where BroadcastChannel
 *  is undefined (older browsers / some webviews) the fallback is the
 *  ONLY cross-tab signal, so it must not sit behind the channel's
 *  early return. Also runs alongside BroadcastChannel where present
 *  (applyRemote* dedupes): the dedicated ended key (nonce, session
 *  end only) ends the matching session here; a persistent hint
 *  APPEARING means another tab signed in remembered, so probe gates
 *  reset. Hint REMOVAL is deliberately ignored (REV-B-04). */
function registerStorageFallback(): void {
  if (storageFallbackRegistered) return;
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  storageFallbackRegistered = true;
  window.addEventListener("storage", (event: StorageEvent) => {
    if (!event.key) return;
    (Object.keys(SESSION_ENDED_KEYS) as SessionKind[]).forEach((kind) => {
      if (event.key === SESSION_ENDED_KEYS[kind] && event.newValue !== null)
        applyRemoteSessionEnd(kind);
      else if (event.key === HINT_KEYS[kind] && event.newValue === "1" && event.oldValue !== "1")
        applyRemoteSessionStart(kind);
    });
  });
}

function getChannel(): BroadcastChannel | null {
  registerStorageFallback();
  if (channelTried) return channel;
  channelTried = true;
  try {
    if (typeof BroadcastChannel === "undefined") return null;
    channel = new BroadcastChannel("dk-session");
    // Node/jsdom channels would otherwise hold the test process open.
    (channel as { unref?: () => void }).unref?.();
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as Partial<SessionEndedMessage> | null;
      if (data?.kind !== "tenant" && data?.kind !== "platform") return;
      if (data.type === "dk-session-ended") applyRemoteSessionEnd(data.kind);
      else if (data.type === "dk-session-started") applyRemoteSessionStart(data.kind);
    };
  } catch {
    channel = null;
  }
  return channel;
}

function applyRemoteSessionEnd(kind: SessionKind): void {
  // BroadcastChannel + storage fallback can both deliver one end:
  // the second delivery (no session, already ended) is a no-op so it
  // cannot bump the generation under a session started since.
  const hasSession = kind === "tenant" ? !!tenantSession : !!platformSession;
  if (!hasSession && explicitlyEnded[kind]) return;
  // No rebroadcast: the originating tab already told everyone.
  endSessionLocally(kind, false);
}

export function broadcastSessionStarted(kind: SessionKind): void {
  try {
    getChannel()?.postMessage({ type: "dk-session-started", kind } satisfies SessionEndedMessage);
  } catch {
    /* cross-tab propagation is best-effort */
  }
}

export function broadcastSessionEnded(kind: SessionKind): void {
  try {
    getChannel()?.postMessage({ type: "dk-session-ended", kind } satisfies SessionEndedMessage);
  } catch {
    /* cross-tab propagation is best-effort */
  }
}

// Register the listener eagerly so a tab that never signs in/out itself
// still hears another tab's sign-out.
getChannel();

// ---------------------------------------------------------------------------
// Tenant session
// ---------------------------------------------------------------------------
export function getTenantSession(): TenantSession | null {
  return tenantSession;
}

export function setTenantSession(
  session: TenantSession | null,
  opts: { rememberMe?: boolean; credentialSignIn?: boolean } = {},
): void {
  if (session && opts.credentialSignIn) {
    // REV-B-01: a credential sign-in is a new identity epoch. Bump
    // BEFORE adopting so a refresh gated from before the sign-in
    // (previous user, still-live cookie) can never overwrite user B.
    // Refresh/switch adoption does not bump — same identity epoch.
    invalidateSessionGeneration("tenant");
  }
  tenantSession = session;
  if (session) {
    explicitlyEnded.tenant = false;
    // Only a credential sign-in clears a pending-logout marker
    // (REV-B-03): refresh/switch adoption must not clear a marker it
    // did not create — that marker is what stops resurrection.
    if (opts.credentialSignIn) {
      setPendingLogout("tenant", false);
      // N-01: a tenant credential sign-in whose user does NOT have to
      // change password proves the one-time password is gone (or was
      // another person's stale flag) — clear the platform must-change
      // flag so returning to the platform login cannot loop back to
      // /login?mustChange=1 forever. A must-change sign-in keeps it.
      if (!session.user.mustChangePassword) platformMustChangePassword = false;
      notifySessionStarted("tenant");
      broadcastSessionStarted("tenant");
    }
    writeHint("tenant", opts.rememberMe);
  } else {
    clearHint("tenant");
  }
  emit();
}

/** Merge a refresh/login user payload over the previous user. A payload
 *  that omits mustChangePassword must not silently drop a known
 *  one-time-password state for the same person (AUTH-FE-09). */
export function mergeSessionUser(
  incoming: SessionUser | null | undefined,
  previous: SessionUser | null | undefined,
): SessionUser | null {
  if (!incoming) return previous ?? null;
  if (
    incoming.mustChangePassword === undefined &&
    previous &&
    previous.id === incoming.id &&
    previous.mustChangePassword !== undefined
  ) {
    return { ...incoming, mustChangePassword: previous.mustChangePassword };
  }
  return incoming;
}

function decodeJwtClaims(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** The tenant_id claim carried by the in-memory access token, or null when
 *  the session is not scoped to a business yet. Sign-in and silent refresh
 *  issue UNSCOPED tokens by design; the workspace bootstrap (TenantShell)
 *  reads this only to decide whether it must switch into the user's
 *  business. UX bookkeeping only — the server re-checks membership and
 *  permissions on every call, never this value. */
export function getSessionTenantId(): string | null {
  const token = tenantSession?.accessToken;
  if (!token) return null;
  const claims = decodeJwtClaims(token);
  return typeof claims?.tenant_id === "string" && claims.tenant_id ? claims.tenant_id : null;
}

// ---------------------------------------------------------------------------
// Platform session
// ---------------------------------------------------------------------------
export function getPlatformToken(): string | null {
  return platformSession?.accessToken ?? null;
}

export function getPlatformSession(): PlatformSession | null {
  return platformSession;
}

export function setPlatformToken(
  token: string | null,
  opts: { accessTokenExpiresAt?: string; rememberMe?: boolean; credentialSignIn?: boolean } = {},
): void {
  if (token && opts.credentialSignIn) invalidateSessionGeneration("platform");
  platformSession = token
    ? { accessToken: token, accessTokenExpiresAt: opts.accessTokenExpiresAt }
    : null;
  if (token) {
    explicitlyEnded.platform = false;
    if (opts.credentialSignIn) {
      setPendingLogout("platform", false);
      platformMustChangePassword = false;
      notifySessionStarted("platform");
      broadcastSessionStarted("platform");
    }
    writeHint("platform", opts.rememberMe);
  } else {
    clearHint("platform");
  }
  emit();
}

// ---------------------------------------------------------------------------
// Ending a session locally (sign-out, definitive expiry, password
// change, account deletion, another tab's sign-out): bump the
// generation so in-flight refreshes cannot adopt, drop token + hint +
// tenant scratch state, and tell the other tabs.
// ---------------------------------------------------------------------------
function endSessionLocally(
  kind: SessionKind,
  broadcast: boolean,
  clearScratch = true,
): void {
  invalidateSessionGeneration(kind);
  explicitlyEnded[kind] = true;
  if (kind === "tenant") {
    tenantSession = null;
    clearHint("tenant");
    // D-03: a definitive expiry noticed on a public customer page
    // clears only the token + hint. The cart/table/branch scratch in
    // this tab belongs to the customer journey in progress, not to
    // the expired owner session, and other tabs are not signed out
    // by a public page (no broadcast either — see caller).
    if (clearScratch) clearClientSessionData("tenant");
  } else {
    platformSession = null;
    clearHint("platform");
    clearClientSessionData("platform");
  }
  emit();
  if (broadcast) {
    broadcastSessionEnded(kind);
    // Dedicated fallback key, nonce value, written only here — on
    // session end (REV-B-04). No token, no identity.
    if (typeof localStorage !== "undefined") {
      storageSet(
        localStorage,
        SESSION_ENDED_KEYS[kind],
        `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
    }
  }
}

export function endTenantSession(): void {
  endSessionLocally("tenant", true);
}

/** Definitive tenant expiry on a public path (D-03): drop token +
 *  hint only — customer cart/table scratch stays, and no session-end
 *  is broadcast to other tabs. Explicit sign-out never uses this. */
export function endTenantSessionOnPublicPath(): void {
  endSessionLocally("tenant", false, false);
}

export function endPlatformSession(): void {
  endSessionLocally("platform", true);
}

// ---------------------------------------------------------------------------
// Path gating + safe returnTo
// ---------------------------------------------------------------------------

/** Paths that need a signed-in tenant session. On these, boot tries the
 *  cookie refresh even when the hint is missing (hint cleared, new
 *  browser profile with the cookie restored, storage partitioned) —
 *  the owner must not be asked for credentials again while the
 *  persistent refresh cookie is still valid. Public pages never probe. */
export function pathNeedsSession(pathname: string): boolean {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname === "/change-password"
  );
}

/** Platform equivalent: boot silent-refresh is gated to /platform*
 *  paths, so anonymous public pages never probe the platform cookie.
 *  The platform LOGIN is an anonymous surface (P2-1): there the probe
 *  additionally requires the signed-in hint (see isPlatformLoginPath),
 *  while platform workspace paths probe hint-or-not like /app. */
export function pathNeedsPlatformSession(pathname: string): boolean {
  return pathname === "/platform" || pathname.startsWith("/platform/");
}

/** The anonymous platform sign-in surface. Silent restore here is
 *  hint-gated (P2-1): no hint, no refresh call, no 401 console noise. */
export function isPlatformLoginPath(pathname: string): boolean {
  return pathname === "/platform/login" || pathname.startsWith("/platform/login/");
}

const PUBLIC_MARKETING_PATHS = new Set([
  "/",
  "/home",
  "/features",
  "/how-it-works",
  "/pricing",
  "/faq",
  "/contact",
  "/privacy",
  "/terms",
  "/design-system",
]);

/** Anonymous customer/marketing surfaces (D-01/D-03): the storefront
 *  (/s/*), table QR (/t, /t/*) and marketing pages. A signed-in hint
 *  alone never probes tenant auth here — the visitor is a customer,
 *  and an expired owner cookie must not fire a refresh (or clear
 *  the customer's cart) from these pages. The one exception is a
 *  pending-logout retry, which callers gate in separately. Auth,
 *  session and platform paths are not public. */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_MARKETING_PATHS.has(pathname) || /^\/[st](\/|$)/.test(pathname);
}

/** Exact-prefix-boundary check: "/app" matches "/app", "/app/orders",
 *  "/app?x" — never "/apple" or "/app-evil" (AUTH-FE-09). */
function matchesPathRoot(value: string, root: string): boolean {
  return (
    value === root ||
    value.startsWith(`${root}/`) ||
    value.startsWith(`${root}?`) ||
    value.startsWith(`${root}#`)
  );
}

/** Dot segments (raw or encoded, incl. double-encoded and %2f-joined)
 *  can walk a same-app-looking path out of its root once the router /
 *  server normalizes it: /app/../platform, /app/%2e%2e/platform.
 *  Reject any returnTo whose path contains one (REV-B-06). */
function hasDotSegment(value: string): boolean {
  const path = value.split(/[?#]/)[0] ?? value;
  for (const rawSegment of path.split("/")) {
    let segment = rawSegment;
    for (let round = 0; round < 3; round++) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        return true; // malformed encoding: never a legitimate destination
      }
      if (decoded === segment) break;
      segment = decoded;
    }
    if (segment.includes("\\")) return true;
    for (const part of segment.split("/")) {
      if (part === "." || part === "..") return true;
    }
  }
  return false;
}

function safeReturnTo(value: string | null | undefined, roots: string[], fallback: string): string {
  if (!value || value.includes("\\") || value.startsWith("//") || hasDotSegment(value))
    return fallback;
  return roots.some((root) => matchesPathRoot(value, root)) ? value : fallback;
}

/** Post-login destination for the tenant login: workspace, onboarding
 *  or the forced password change only — never an open redirect. */
export function safeTenantReturnTo(value: string | null | undefined): string {
  return safeReturnTo(value, ["/app", "/onboarding", "/change-password"], "/app");
}

/** Post-login destination for the platform login: platform screens
 *  only, and never back to the login screen itself. */
export function safePlatformReturnTo(value: string | null | undefined): string {
  if (value && matchesPathRoot(value, "/platform/login")) return "/platform";
  return safeReturnTo(value, ["/platform"], "/platform");
}

// ---------------------------------------------------------------------------
// Proactive refresh timing (AUTH-FE-05)
// ---------------------------------------------------------------------------

/** Access-token expiry in epoch ms: the server-sent expires-at when
 *  present and parseable, else the JWT `exp` claim, else null. */
export function sessionExpiryMs(kind: SessionKind): number | null {
  const session = kind === "tenant" ? tenantSession : platformSession;
  if (!session) return null;
  if (session.accessTokenExpiresAt) {
    const at = new Date(session.accessTokenExpiresAt).getTime();
    if (Number.isFinite(at)) return at;
  }
  const exp = decodeJwtClaims(session.accessToken)?.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
}

/** Milliseconds until the access token expires (negative when past),
 *  or null when expiry is unknown. */
export function msUntilExpiry(kind: SessionKind = "tenant", now = Date.now()): number | null {
  const at = sessionExpiryMs(kind);
  return at == null ? null : at - now;
}

const PROACTIVE_FLOOR_MS = 15_000;
const PROACTIVE_LEAD_MS = 60_000;
const MAX_TIMER_MS = 2_147_000_000;

/** Milliseconds until the access token should be proactively refreshed
 *  (60s before expiry), or null when expiry is unknown. Floored at
 *  15s so a token already inside its lead window (or a server clock
 *  skew) can never spin a refresh hot-loop; the 401 → refresh → retry
 *  path covers the gap if expiry beats the timer. */
export function msUntilProactiveRefresh(
  kind: SessionKind = "tenant",
  now = Date.now(),
): number | null {
  const at = sessionExpiryMs(kind);
  if (at == null) return null;
  return Math.min(MAX_TIMER_MS, Math.max(PROACTIVE_FLOOR_MS, at - PROACTIVE_LEAD_MS - now));
}

/** Sign-out hygiene beyond the query cache: drop the hint and any
 *  tenant-scoped scratch state. Theme preference (device, not identity)
 *  is kept. Tenant scratch (branch selections, carts) is only dropped
 *  for a tenant sign-out; a platform sign-out drops only its hint. */
export function clearClientSessionData(kind: SessionKind | "all" = "tenant"): void {
  if (kind === "tenant" || kind === "all") {
    // Branch selections are per tenant+user; none may survive sign-out
    // on a shared device (also drops the legacy unkeyed kitchen key).
    clearPersistedBranches();
    clearHint("tenant");
    try {
      const drop: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && (k.startsWith("catalog-import") || k.startsWith("dk.table") || k.startsWith("dk.cart"))) drop.push(k);
      }
      drop.forEach((k) => sessionStorage.removeItem(k));
    } catch { /* storage unavailable */ }
  }
  if (kind === "platform" || kind === "all") {
    clearHint("platform");
  }
}

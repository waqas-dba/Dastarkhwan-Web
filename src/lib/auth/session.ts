import { clearPersistedBranches } from "../branch/branchState";
/**
 * Session storage rules (planning package §17.1, Option A — landed):
 * - Access token: MEMORY ONLY. Never localStorage, never sessionStorage, never a URL.
 * - Refresh token: an HttpOnly cookie (`dk_refresh`, Path=/identity/auth) set by the
 *   server at login. The client never sees it, never stores it and never sends it in
 *   a body — `POST /identity/auth/refresh` and logout rely on the cookie alone
 *   (credentials: include) and are CSRF-guarded by the X-Requested-With header.
 *   A page reload silently refreshes through the cookie.
 * - Platform session: access token memory only (10 minutes); when the
 *   sign-in asked to be remembered, an HttpOnly `dk_platform_refresh`
 *   cookie (Path=/platform/auth, persistent or session-only per the
 *   checkbox) renews it via POST /platform/auth/refresh. The client
 *   never sees or stores that refresh token either.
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
}

interface TenantSession {
  accessToken: string;
  accessTokenExpiresAt?: string;
  user: SessionUser;
}

let tenantSession: TenantSession | null = null;
let platformToken: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTenantSession(): TenantSession | null {
  return tenantSession;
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
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const claims = JSON.parse(
      atob(payload.replace(/-/g, "+").replace(/_/g, "/")),
    ) as { tenant_id?: unknown };
    return typeof claims.tenant_id === "string" && claims.tenant_id ? claims.tenant_id : null;
  } catch {
    return null;
  }
}

const SESSION_HINT_KEY = "dk_signed_in";

/** Non-sensitive hint that a refresh cookie may exist, so public pages for
 *  anonymous visitors never call /identity/auth/refresh (and log a 401).
 *  Carries no token or identity — just "this browser signed in before". */
export function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(SESSION_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTenantSession(session: TenantSession | null): void {
  tenantSession = session;
  try {
    if (session) localStorage.setItem(SESSION_HINT_KEY, "1");
    else localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // Storage unavailable (private mode): boot refresh simply won't run.
  }
  emit();
}

export function getPlatformToken(): string | null {
  return platformToken;
}

export function setPlatformToken(token: string | null): void {
  platformToken = token;
  emit();
}

/** Paths that need a signed-in session. On these, boot tries the cookie
 *  refresh even when the hint is missing (hint cleared, new browser
 *  profile with the cookie restored, storage partitioned) — the owner
 *  must not be asked for credentials again while the persistent
 *  refresh cookie is still valid. Public pages never probe auth. */
export function pathNeedsSession(pathname: string): boolean {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/onboarding" ||
    pathname.startsWith("/onboarding/") ||
    pathname === "/change-password"
  );
}

/** Milliseconds until the access token should be proactively refreshed
 *  (60s before expiry), or null when expiry is unknown. */
export function msUntilProactiveRefresh(now = Date.now()): number | null {
  const exp = tenantSession?.accessTokenExpiresAt;
  if (!exp) return null;
  const at = new Date(exp).getTime();
  if (!Number.isFinite(at)) return null;
  return Math.max(0, at - 60_000 - now);
}

/** Sign-out hygiene beyond the query cache: drop the hint and any
 *  tenant-scoped scratch state. Theme preference (device, not identity)
 *  is kept. */
export function clearClientSessionData(): void {
  // Branch selections are per tenant+user; none may survive sign-out on a
  // shared device (also drops the legacy unkeyed kitchen branch key).
  clearPersistedBranches();
  try {
    localStorage.removeItem(SESSION_HINT_KEY);
  } catch { /* storage unavailable */ }
  try {
    const drop: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && (k.startsWith("catalog-import") || k.startsWith("dk.table") || k.startsWith("dk.cart"))) drop.push(k);
    }
    drop.forEach((k) => sessionStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}

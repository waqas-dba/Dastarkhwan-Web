/**
 * Session storage rules (planning package §17.1, Option A — landed):
 * - Access token: MEMORY ONLY. Never localStorage, never sessionStorage, never a URL.
 * - Refresh token: an HttpOnly cookie (`dk_refresh`, Path=/identity/auth) set by the
 *   server at login. The client never sees it, never stores it and never sends it in
 *   a body — `POST /identity/auth/refresh` and logout rely on the cookie alone
 *   (credentials: include) and are CSRF-guarded by the X-Requested-With header.
 *   A page reload silently refreshes through the cookie.
 * - Platform session: memory only (10-minute PlatformBearer tokens, no "remember me").
 */
export interface SessionUser {
  id: string;
  email: string;
  mobile?: string | null;
  displayName?: string | null;
  emailConfirmed?: boolean;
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

export function setTenantSession(session: TenantSession | null): void {
  tenantSession = session;
  emit();
}

export function getPlatformToken(): string | null {
  return platformToken;
}

export function setPlatformToken(token: string | null): void {
  platformToken = token;
  emit();
}

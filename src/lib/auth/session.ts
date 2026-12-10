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

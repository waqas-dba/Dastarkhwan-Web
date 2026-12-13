import { env } from "../env";
import { networkFailureProblem, parseProblem } from "./problem";
import {
  getPlatformToken,
  getTenantSession,
  setPlatformToken,
  setTenantSession,
} from "../auth/session";
import { getSelectedBranchId, notifyBranchForbidden } from "../branch/branchState";

export type AuthKind = "none" | "tenant" | "platform";

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  auth?: AuthKind;
  /** Skip the 401 → refresh → retry dance (used by the refresh call itself). */
  noRefreshRetry?: boolean;
}

let refreshInFlight: Promise<boolean> | null = null;

/** Silent refresh: the HttpOnly `dk_refresh` cookie is the only credential —
 *  the request carries NO body token. The server rotates the cookie on success.
 *  Cookie-based refresh requires the X-Requested-With header (CSRF guard).
 *  Single-flight — concurrent 401s share one refresh. Returns false when the
 *  cookie is absent/expired and the refresh was rejected (session expired). */
export function refreshTenantSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${env.apiBaseUrl}/identity/auth/refresh`, {
          method: "POST",
          headers: { "X-Requested-With": "XMLHttpRequest" },
          credentials: "include", // sends the dk_refresh cookie
        });
        if (!res.ok) {
          // Only an auth refusal (401/403: cookie absent, expired, revoked,
          // CSRF check failed) ends the session. A 429 or a server error
          // says nothing about the cookie — it may still be valid, so keep
          // the session and its hint and let a later call retry.
          if (res.status === 401 || res.status === 403) setTenantSession(null);
          return false;
        }
        const data = (await res.json()) as {
          accessToken: string;
          accessTokenExpiresAt?: string;
          user: never;
          // A-01: cookie-only refresh. A legacy body token, if a server
          // still sends one, is deliberately never read or stored.
          refreshToken?: unknown;
        };
        const previous = getTenantSession();
        setTenantSession({
          accessToken: data.accessToken,
          accessTokenExpiresAt: data.accessTokenExpiresAt,
          user: data.user ?? previous?.user ?? { id: "", email: "" },
        });
        return true;
      } catch {
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

let platformRefreshInFlight: Promise<boolean> | null = null;

/** Platform silent refresh (T5 remember-me): the HttpOnly
 *  `dk_platform_refresh` cookie (Path=/platform/auth) is the only
 *  credential — NO body token, CSRF header required, server rotates the
 *  cookie preserving the family's persistent/session mode. Single-flight.
 *  An auth refusal (401/403) clears the in-memory platform token; a 429
 *  or server error says nothing about the cookie, so the token stands. */
export function refreshPlatformSession(): Promise<boolean> {
  if (!platformRefreshInFlight) {
    platformRefreshInFlight = (async () => {
      try {
        const res = await fetch(`${env.apiBaseUrl}/platform/auth/refresh`, {
          method: "POST",
          headers: { "X-Requested-With": "XMLHttpRequest" },
          credentials: "include", // sends the dk_platform_refresh cookie
        });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) setPlatformToken(null);
          return false;
        }
        const data = (await res.json()) as {
          accessToken?: string | null;
          // A-01: cookie-only refresh — a body refresh token, if a
          // server ever sent one, is deliberately never read or stored.
          refreshToken?: unknown;
        };
        if (!data.accessToken) return false;
        setPlatformToken(data.accessToken);
        return true;
      } catch {
        return false;
      } finally {
        platformRefreshInFlight = null;
      }
    })();
  }
  return platformRefreshInFlight;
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
  const { body, auth = "tenant", noRefreshRetry, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  // Custom header on every call: the CSRF guard the cookie session flow
  // requires — cookie-based refresh/logout demand this exact header, and a
  // cross-site form cannot set it.
  finalHeaders.set("X-Requested-With", "XMLHttpRequest");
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

  let res: Response;
  try {
    res = await fetch(`${env.apiBaseUrl}${path}`, {
      ...rest,
      method: rest.method ?? (body !== undefined ? "POST" : "GET"),
      headers: finalHeaders,
      body: payload,
      credentials: "include",
    });
  } catch {
    throw networkFailureProblem();
  }

  if (res.status === 401 && auth === "tenant" && !noRefreshRetry) {
    const refreshed = await refreshTenantSession();
    if (refreshed) return apiRequestWithHeaders<T>(path, { ...options, noRefreshRetry: true });
  }
  // Platform access tokens live 10 minutes; a remembered session renews
  // through its cookie instead of bouncing staff to sign-in mid-work.
  // Auth endpoints themselves never retry (login/MFA/logout/refresh).
  if (
    res.status === 401 &&
    auth === "platform" &&
    !noRefreshRetry &&
    !path.startsWith("/platform/auth/")
  ) {
    const refreshed = await refreshPlatformSession();
    if (refreshed) return apiRequestWithHeaders<T>(path, { ...options, noRefreshRetry: true });
  }
  if (!res.ok) {
    // A refusal while working in a branch may mean that branch access was
    // taken away: let the branch provider refresh access and drop a stale
    // selection instead of leaving the person stuck on a dead branch.
    if (res.status === 403 && auth === "tenant" && getSelectedBranchId() && !isBranchHeaderExempt(path))
      notifyBranchForbidden();
    throw await parseProblem(res);
  }
  if (res.status === 204) return { data: undefined as T, headers: res.headers };
  const text = await res.text();
  if (!text) return { data: undefined as T, headers: res.headers };
  try {
    return { data: JSON.parse(text) as T, headers: res.headers };
  } catch {
    return { data: text as T, headers: res.headers };
  }
}

/** Download a file (e.g. menu CSV export) through the same auth path as
 *  apiRequest: bearer token, one 401 -> refresh -> retry, and the server's
 *  problem detail on failure instead of a bare status. */
export async function apiDownload(path: string, auth: AuthKind = "tenant"): Promise<Blob> {
  const attempt = async (): Promise<Response> => {
    const headers = new Headers({ "X-Requested-With": "XMLHttpRequest" });
    if (auth === "tenant") {
      const s = getTenantSession();
      if (s?.accessToken) headers.set("Authorization", `Bearer ${s.accessToken}`);
    } else if (auth === "platform") {
      const t = getPlatformToken();
      if (t) headers.set("Authorization", `Bearer ${t}`);
    }
    try {
      return await fetch(`${env.apiBaseUrl}${path}`, { headers, credentials: "include" });
    } catch {
      throw networkFailureProblem();
    }
  };
  let res = await attempt();
  if (res.status === 401 && auth === "tenant" && (await refreshTenantSession())) {
    res = await attempt();
  } else if (res.status === 401 && auth === "platform" && (await refreshPlatformSession())) {
    res = await attempt();
  }
  if (!res.ok) throw await parseProblem(res);
  return res.blob();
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

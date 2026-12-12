import { env } from "../env";
import { networkFailureProblem, parseProblem } from "./problem";
import { getPlatformToken, getTenantSession, setTenantSession } from "../auth/session";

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

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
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
    if (refreshed) return apiRequest<T>(path, { ...options, noRefreshRetry: true });
  }
  if (!res.ok) throw await parseProblem(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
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
  }
  if (!res.ok) throw await parseProblem(res);
  return res.blob();
}

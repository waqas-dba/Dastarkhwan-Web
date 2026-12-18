import { useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { probePlatformSession, probeTenantSession, refreshSession } from "@/lib/api/client";
import {
  getPlatformToken,
  getSessionTenantId,
  getTenantSession,
  hasPendingLogout,
  hasSessionHint,
  msUntilExpiry,
  msUntilProactiveRefresh,
  pathNeedsPlatformSession,
  pathNeedsSession,
  sessionExpiryMs,
  subscribeSession,
  type SessionKind,
} from "@/lib/auth/session";
import { ThemeProvider } from "@/lib/theme/theme";
import { ApiProblem } from "@/lib/api/problem";

/** Query policy (package §16.5): queries retry twice; MUTATIONS NEVER
 *  auto-retry — order/payment submits are protected by idempotency keys and an
 *  explicit user retry, not by silent replays. */
function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // MVP-21 (L8-16): a refusal the server already decided
        // (400/401/403/404/409/422) will not change by asking again —
        // retry only transient failures, at most twice.
        retry: (failureCount, error) =>
          failureCount < 2
          && !(error instanceof ApiProblem
            && [400, 401, 403, 404, 409, 422].includes(error.status)),
        staleTime: 5_000, refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  });
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(makeClient);
  const [booted, setBooted] = useState(false);
  // Owner report 2026-12-15: stuck on the boot logo with no explanation
  // (backend paused in the debugger; the session probe waits bounded
  // retries). After a few seconds the loading screen says so plainly
  // instead of sitting silent.
  const [bootSlow, setBootSlow] = useState(false);
  useEffect(() => {
    if (booted) return;
    const timer = window.setTimeout(() => setBootSlow(true), 4_000);
    return () => window.clearTimeout(timer);
  }, [booted]);

  // G-01: cached server state must never outlive the identity it was
  // fetched for (shared shop phones). Clear the whole cache whenever the
  // tenant session ends, the signed-in user changes, the tenant scope
  // changes (business switch / bootstrap / refresh un-scoping and the
  // re-scope that follows), or the platform session ends. A same-scope
  // token rotation (proactive refresh) is NOT an identity change and
  // keeps the cache. Explicit sign-out handlers also clear; this
  // subscription is the safety net for session expiry (refresh
  // 401/403), cross-tab sign-out, and every other path that ends a
  // session.
  const identityRef = useRef<{ userId: string | null; tenantId: string | null; platform: boolean }>({
    userId: getTenantSession()?.user.id ?? null,
    tenantId: getSessionTenantId(),
    platform: !!getPlatformToken(),
  });
  useEffect(
    () =>
      subscribeSession(() => {
        const prev = identityRef.current;
        const next = {
          userId: getTenantSession()?.user.id ?? null,
          tenantId: getSessionTenantId(),
          platform: !!getPlatformToken(),
        };
        identityRef.current = next;
        const tenantIdentityChanged =
          prev.userId !== next.userId ||
          (prev.userId !== null && prev.tenantId !== next.tenantId);
        const platformIdentityChanged = prev.platform && !next.platform;
        if (tenantIdentityChanged || platformIdentityChanged) {
          // Signed-in identity/scope change (login as another user,
          // bootstrap re-scope, business switch): cached data must go
          // AND active queries must refetch under the new identity.
          // queryClient.clear() alone strands mounted observers with
          // no data and no refetch (REV-E-01: access/me never
          // re-answered, gated screens hung / showed the wrong
          // state). Session END (next user null / platform end) is a
          // plain clear — refetching unauthenticated would probe.
          if (next.userId !== null && tenantIdentityChanged) resetAllCachedData(client);
          else clearAllCachedData(client);
        }
      }),
    [client],
  );

  useEffect(() => {
    // Silent refresh attempt on load: the HttpOnly refresh cookie (if
    // the user is still signed in) is exchanged for a fresh in-memory
    // access token before rendering guards. No token is ever read
    // from storage. Gating (AUTH-FE-01/03):
    // - Tenant: probe when a hint says a cookie may exist, or on a
    //   path that needs a session (hint may be missing while the
    //   persistent cookie is still valid). Anonymous public pages —
    //   no hint, public path — never fire an auth request.
    // - Platform: probe ONLY on /platform* paths, hint or not, so a
    //   remembered platform login survives reload/restart while
    //   public pages never probe the platform cookie.
    // - A pending unconfirmed logout is retried instead of refreshing
    //   (inside probeSession), wherever the probe is gated in.
    // Transient boot failure (network/5xx/429) retries with backoff
    // inside the probe before the visitor is treated as signed out.
    const pathname = window.location.pathname;
    const probes: Promise<unknown>[] = [];
    // Pending-logout retry must also run on public paths: the marker
    // means a cookie may still be live after sign-out, and leaving it
    // for the next /app visit would resurrect there. It is not an
    // anonymous probe — it only exists after a real sign-out.
    if (
      !getTenantSession() &&
      (hasSessionHint() || hasPendingLogout("tenant") || pathNeedsSession(pathname))
    ) {
      probes.push(probeTenantSession());
    }
    // Platform pending-logout retry runs on ANY path (REV-B-07),
    // exactly like the tenant one above: the marker means a platform
    // cookie may still be live after sign-out, and waiting for the
    // next /platform visit would resurrect there. Ordinary platform
    // probing stays gated to /platform* paths.
    if (
      !getPlatformToken() &&
      (pathNeedsPlatformSession(pathname) || hasPendingLogout("platform"))
    ) {
      probes.push(probePlatformSession());
    }
    if (probes.length === 0) {
      setBooted(true);
      return;
    }
    let cancelled = false;
    void Promise.allSettled(probes).then(() => {
      if (!cancelled) setBooted(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Login persistence: refresh proactively before each access token
  // expires (tenant AND platform) and whenever the tab becomes
  // visible again inside the lead window, so a returning owner/admin
  // is never bounced to a login form mid-work. A transient proactive
  // failure re-arms with backoff (15s → 30s → 60s cap) instead of
  // giving up until the next 401 (AUTH-FE-05); the timer itself is
  // floored at 15s in msUntilProactiveRefresh.
  useEffect(() => {
    const timers: Partial<Record<SessionKind, number>> = {};
    const failures: Record<SessionKind, number> = { tenant: 0, platform: 0 };
    const armedExpiry: Partial<Record<SessionKind, number | null>> = {};
    let disposed = false;

    const schedule = (kind: SessionKind, ms: number) => {
      window.clearTimeout(timers[kind]);
      timers[kind] = window.setTimeout(() => {
        void refreshSession(kind).then((outcome) => {
          if (disposed) return;
          if (outcome === "transient") {
            failures[kind] += 1;
            const backoff = Math.min(60_000, 15_000 * 2 ** (failures[kind] - 1));
            schedule(kind, backoff);
          }
          // "ok" emits a session change, which re-arms via subscribe.
          // "rejected" ends the session; the guard redirects.
        });
      }, ms);
    };
    const arm = (kind: SessionKind) => {
      const expiry = sessionExpiryMs(kind);
      if (armedExpiry[kind] !== expiry) {
        armedExpiry[kind] = expiry;
        failures[kind] = 0;
      }
      const ms = msUntilProactiveRefresh(kind);
      if (ms == null) {
        window.clearTimeout(timers[kind]);
        return;
      }
      schedule(kind, ms);
    };
    const armAll = () => {
      arm("tenant");
      arm("platform");
    };
    armAll();
    const unsub = subscribeSession(armAll);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      (["tenant", "platform"] as SessionKind[]).forEach((kind) => {
        const until = msUntilExpiry(kind);
        if (until != null && until <= 60_000) void refreshSession(kind);
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearTimeout(timers.tenant);
      window.clearTimeout(timers.platform);
      unsub();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!booted) {
    return (
      <ThemeProvider>
        <div className="flex min-h-screen flex-col items-center justify-center gap-2 px-4 text-center" role="status" aria-label="Loading">
          <p className="text-base font-semibold text-brand">Dastarkhwan</p>
          {bootSlow ? (
            <p className="max-w-sm text-sm font-medium text-muted">
              This is taking longer than usual — the server is not answering yet. Please wait a
              moment, or check the server is running, then refresh.
            </p>
          ) : null}
        </div>
      </ThemeProvider>
    );
  }
  return (
    <ThemeProvider>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </ThemeProvider>
  );
}

/** Switching tenant or signing out must clear ALL cached server state so no
 *  data can bleed across tenants (package §20.3). */
export function clearAllCachedData(client: QueryClient): void {
  client.clear();
}

/** Identity/scope change while staying signed in: drop every cached
 *  value and refetch the active queries under the new identity
 *  (resetQueries, unlike clear, re-runs mounted observers). */
export function resetAllCachedData(client: QueryClient): void {
  void client.resetQueries();
}

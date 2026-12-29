import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import {
  isServerDown,
  probePlatformSession,
  probeTenantSession,
  refreshSession,
  resetServerDownCircuit,
  serverDownRetryAt,
  subscribeServerDown,
} from "@/lib/api/client";
import {
  getPlatformToken,
  getSessionTenantId,
  getTenantSession,
  hasPendingLogout,
  hasPlatformSessionHint,
  hasSessionHint,
  isPlatformLoginPath,
  isPublicPath,
  msUntilExpiry,
  msUntilProactiveRefresh,
  pathNeedsPlatformSession,
  pathNeedsSession,
  sessionExpiryMs,
  subscribeSession,
  type SessionKind,
} from "@/lib/auth/session";
import { ThemeProvider } from "@/lib/theme/theme";
import { LanguageProvider } from "@/lib/i18n/language";
import { ApiProblem } from "@/lib/api/problem";
const VersionRefreshBanner = lazy(() =>
  import("./versionBanner").then((m) => ({ default: m.VersionRefreshBanner })),
);

/** Query policy (package §16.5): queries retry twice; MUTATIONS NEVER
 *  auto-retry — order/payment submits are protected by idempotency keys and an
 *  explicit user retry, not by silent replays. */
export function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Never pause offline (owner stuck-skeleton report
        // 2026-12-18): React Query's default networkMode "online"
        // parks a query in fetchStatus "paused" with isLoading true
        // for as long as the browser reports offline — an indefinite
        // skeleton with no error and no retry. "always" attempts the
        // request, so it settles as success or as the client's plain
        // network error (bounded by the request timeout) and every
        // screen reaches its success/empty/error+retry state.
        networkMode: "always",
        // MVP-21 (L8-16): a refusal the server already decided
        // (400/401/403/404/409/422) will not change by asking again —
        // retry only transient failures, at most twice. NET-01: while
        // the server-down circuit is open automatic retries stop
        // entirely (polling stretches past the cooldown in
        // lib/polling.ts); a user-initiated request still attempts and
        // any real HTTP answer closes the circuit.
        retry: (failureCount, error) =>
          !isServerDown()
          && failureCount < 2
          && !(error instanceof ApiProblem
            && [400, 401, 403, 404, 409, 422].includes(error.status)),
        staleTime: 5_000, refetchOnWindowFocus: false,
      },
      // Same offline rule for submits: a paused mutation is a button
      // stuck on "Please wait…" forever; attempting it surfaces the
      // network error and the person's explicit retry instead.
      mutations: { retry: 0, networkMode: "always" },
    },
  });
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(makeClient);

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
    // access token IN THE BACKGROUND (H1). The router renders at
    // once — public, storefront and auth routes never wait on this
    // probe (a hung/down server previously held the whole app,
    // customers included, on a boot logo for ~32s of bounded probe
    // retries). Only the guards that require a session
    // (RequireTenant / PlatformShell) wait for the probe outcome,
    // and they run their own single-flight probe on a guard miss;
    // auth pages render their form and navigate away reactively
    // when the session lands. No token is ever read
    // from storage. Gating (AUTH-FE-01/03):
    // - Tenant: probe on a path that needs a session (hint may be
    //   missing while the persistent cookie is still valid), or when
    //   a hint says a cookie may exist on a NON-public, non-platform
    //   path (auth pages). Public customer/marketing pages never fire
    //   an auth request, hint or not (D-03): the probe runs on first
    //   arrival at a session/auth path instead. Anonymous auth pages
    //   with no hint fire ZERO auth calls (P2-1).
    // - Platform: probe ONLY on /platform* paths. Workspace paths
    //   probe hint-or-not (like /app); the platform LOGIN is an
    //   anonymous surface and probes only with the platform hint
    //   (P2-1), so a remembered login still survives reload/restart
    //   while an anonymous visit stays silent.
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
      (hasPendingLogout("tenant") ||
        pathNeedsSession(pathname) ||
        (hasSessionHint() &&
          !isPublicPath(pathname) &&
          !pathNeedsPlatformSession(pathname)))
    ) {
      probes.push(probeTenantSession());
    }
    // Platform pending-logout retry runs on ANY path (REV-B-07),
    // exactly like the tenant one above: the marker means a platform
    // cookie may still be live after sign-out, and waiting for the
    // next /platform visit would resurrect there. Ordinary platform
    // probing stays gated to /platform* paths, and on the login
    // surface additionally to the signed-in hint (P2-1).
    if (
      !getPlatformToken() &&
      (hasPendingLogout("platform") ||
        (pathNeedsPlatformSession(pathname) &&
          (!isPlatformLoginPath(pathname) || hasPlatformSessionHint())))
    ) {
      probes.push(probePlatformSession());
    }
    // Fire and forget: outcomes land through the session store
    // (success) or the guards' own probe (rejected/transient).
    void Promise.allSettled(probes);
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

  return (
    <LanguageProvider>
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <ServerDownBanner />
        <Suspense fallback={null}>
          <VersionRefreshBanner />
        </Suspense>
        {children}
      </QueryClientProvider>
    </ThemeProvider>
    </LanguageProvider>
  );
}

/** Plain server-down state (owner console 2026-12-19): when the
 *  circuit breaker opens (backend unreachable, automatic refresh
 *  paused), say so at the top of every screen instead of leaving a
 *  skeleton or a silent login form. "Try again now" closes the
 *  circuit, re-probes once and refetches the active errored
 *  queries; any HTTP answer clears the banner. It is the SINGLE
 *  retry CTA while it shows — page-level plain-error states
 *  (shared ErrorState, storefront error cards) suppress their own
 *  "Try again" via useServerDown and keep only the plain error
 *  message, so one outage never shows two retry buttons. */
function ServerDownBanner() {
  const queryClient = useQueryClient();
  const [down, setDown] = useState(isServerDown());
  useEffect(() => {
    const update = () => setDown(isServerDown());
    update();
    const unsub = subscribeServerDown(update);
    // Re-check at cooldown end so the banner lifts by itself.
    const timer = window.setInterval(update, 5_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);
  if (!down) return null;
  const retryInSeconds = Math.max(1, Math.ceil((serverDownRetryAt() - Date.now()) / 1000));
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-danger px-4 py-2 text-center text-sm font-medium text-on-danger"
    >
      <span>
        We cannot reach the server right now. Please try again in a moment. Automatic retries
        are paused for about {retryInSeconds} seconds.
      </span>
      <button
        type="button"
        className="min-h-touch rounded-control bg-surface px-3 font-semibold text-danger"
        onClick={() => {
          resetServerDownCircuit();
          setDown(false);
          // NET-04 + D-01: re-probe only the session this page could
          // hold, gated exactly like the boot probe — a platform
          // refresh must never fire from a public/tenant page (and
          // vice versa), and an anonymous customer on a public page
          // must never fire a tenant refresh either. A pending-
          // logout retry is the one exception, owed on any path.
          const pathname = window.location.pathname;
          if (
            hasPendingLogout("platform") ||
            (pathNeedsPlatformSession(pathname) &&
              (!isPlatformLoginPath(pathname) || hasPlatformSessionHint()))
          )
            void probePlatformSession({ backoff: false });
          if (
            hasPendingLogout("tenant") ||
            pathNeedsSession(pathname) ||
            (hasSessionHint() &&
              !isPublicPath(pathname) &&
              !pathNeedsPlatformSession(pathname))
          )
            void probeTenantSession({ backoff: false });
          // The page behind the banner is retried too, not just
          // the session: local "Try again" buttons are suppressed
          // while this banner shows, so this click must refetch
          // what they would have. Active errored queries only —
          // mutations are never replayed.
          void queryClient.refetchQueries({
            type: "active",
            predicate: (query) => query.state.status === "error",
          });
        }}
      >
        Try again now
      </button>
    </div>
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

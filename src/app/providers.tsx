import { useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { refreshTenantSession } from "@/lib/api/client";
import {
  getPlatformToken,
  getSessionTenantId,
  getTenantSession,
  hasSessionHint,
  msUntilProactiveRefresh,
  pathNeedsSession,
  subscribeSession,
} from "@/lib/auth/session";
import { ThemeProvider } from "@/lib/theme/theme";

/** Query policy (package §16.5): queries retry twice; MUTATIONS NEVER
 *  auto-retry — order/payment submits are protected by idempotency keys and an
 *  explicit user retry, not by silent replays. */
function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 2, staleTime: 5_000, refetchOnWindowFocus: false },
      mutations: { retry: 0 },
    },
  });
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(makeClient);
  const [booted, setBooted] = useState(false);

  // G-01: cached server state must never outlive the identity it was
  // fetched for (shared shop phones). Clear the whole cache whenever the
  // tenant session ends, the signed-in user changes, the tenant scope
  // changes (business switch / bootstrap), or the platform token ends or
  // changes. Explicit sign-out handlers also clear; this subscription is
  // the safety net for session expiry (refresh 401/403) and every other
  // path that nulls the session.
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
        if (tenantIdentityChanged || platformIdentityChanged) clearAllCachedData(client);
      }),
    [client],
  );

  useEffect(() => {
    // Silent refresh attempt on load: the HttpOnly dk_refresh cookie (if the
    // user is still signed in) is exchanged for a fresh in-memory access
    // token before rendering guards. No token is ever read from storage.
    // Anonymous visitors (no session hint) skip the call entirely — public
    // pages must not fire an auth request that is bound to 401.
    if (!getTenantSession() && (hasSessionHint() || pathNeedsSession(window.location.pathname))) {
      void refreshTenantSession().finally(() => setBooted(true));
    } else {
      setBooted(true);
    }
  }, []);

  // Login persistence: refresh proactively before the access token
  // expires and whenever the tab becomes visible again past that point,
  // so a returning owner is never bounced to the login form mid-work.
  useEffect(() => {
    let timer: number | undefined;
    const arm = () => {
      window.clearTimeout(timer);
      const ms = msUntilProactiveRefresh();
      if (ms != null) timer = window.setTimeout(() => void refreshTenantSession(), ms);
    };
    arm();
    const unsub = subscribeSession(arm);
    const onVisible = () => {
      if (document.visibilityState === "visible" && getTenantSession()) {
        const ms = msUntilProactiveRefresh();
        if (ms != null && ms <= 0) void refreshTenantSession();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      unsub();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!booted) {
    return (
      <ThemeProvider>
        <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Loading">
          <p className="text-lg font-semibold text-brand">Dastarkhwan</p>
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

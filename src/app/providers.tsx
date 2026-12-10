import { useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { refreshTenantSession } from "@/lib/api/client";
import { getTenantSession, hasSessionHint } from "@/lib/auth/session";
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

  useEffect(() => {
    // Silent refresh attempt on load: the HttpOnly dk_refresh cookie (if the
    // user is still signed in) is exchanged for a fresh in-memory access
    // token before rendering guards. No token is ever read from storage.
    // Anonymous visitors (no session hint) skip the call entirely — public
    // pages must not fire an auth request that is bound to 401.
    if (!getTenantSession() && hasSessionHint()) {
      void refreshTenantSession().finally(() => setBooted(true));
    } else {
      setBooted(true);
    }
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

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  BookOpen,
  Building2,
  CreditCard,
  FileText,
  Gauge,
  Globe,
  KeyRound,
  LogOut,
  ScrollText,
  ShieldAlert,
  Sparkles,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import {
  getPlatformMustChangePassword,
  getPlatformToken,
  subscribeSession,
} from "@/lib/auth/session";
import { probePlatformSession } from "@/lib/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { clearAllCachedData } from "@/app/providers";
import { cn } from "@/lib/utils";
import { platformLogout } from "./api";
import {
  firstAllowedPath,
  platformRouteAllowed,
  usePlatformAccess,
  visiblePlatformNav,
} from "./platformAccess";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";

const ICONS: Record<string, LucideIcon> = {
  "/platform": Gauge,
  "/platform/payments": CreditCard,
  "/platform/dues": Wallet,
  "/platform/tenants": Building2,
  "/platform/subscriptions": FileText,
  "/platform/domains": Globe,
  "/platform/plans": BookOpen,
  "/platform/features": Sparkles,
  "/platform/instructions": ScrollText,
  "/platform/members": KeyRound,
  "/platform/users": Users,
  "/platform/audit": ScrollText,
  "/platform/operations": Activity,
  "/platform/erasure": ShieldAlert,
};

function navCls({ isActive }: { isActive: boolean }): string {
  return cn(
    "platform-nav-link flex shrink-0 items-center gap-2 rounded-xl px-3 min-h-touchlg text-sm font-medium",
    isActive ? "is-active" : "",
  );
}

function navClsDark({ isActive }: { isActive: boolean }): string {
  return cn(
    "platform-mobile-link flex shrink-0 items-center gap-2 rounded-lg px-3 min-h-touchlg text-sm font-medium",
    isActive ? "is-active" : "",
  );
}

/**
 * Platform staff shell. Guard: no in-memory platform token → one silent
 * cookie refresh (T5 remember-me: reload / browser restart must not ask
 * for credentials while dk_platform_refresh is valid), then login.
 * Permission-true (owner directive 2026-12-10): nav is grouped by admin
 * job (Today / Businesses / Setup / Control / Danger) and shows only the
 * screens the signed-in member's backend permissions open; a direct URL
 * outside their scope gets a plain explanation, not a broken screen.
 * Desktop: sidebar. Mobile: top bar + horizontally scrolling nav.
 */
export default function PlatformShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  const queryClient = useQueryClient();
  const access = usePlatformAccess();
  // Reactive guard (G-02): token expiry mid-work returns to platform
  // sign-in with the destination preserved, instead of a shell of errors.
  const platformToken = useSyncExternalStore(subscribeSession, getPlatformToken);
  const mustChangePassword = useSyncExternalStore(
    subscribeSession,
    getPlatformMustChangePassword,
  );
  const hadToken = useRef(!!platformToken);
  if (platformToken) hadToken.current = true;
  // Guard-miss probe (AUTH-FE-01/03): in-app arrival here without a
  // token may still hold a valid platform refresh cookie (boot probe
  // only runs on load). Once-per-load/single-flight in the client,
  // suppressed after a deliberate/definitive end so mid-work expiry
  // redirects at once with its expired note.
  const [probeDone, setProbeDone] = useState(!!platformToken);
  useEffect(() => {
    if (platformToken) {
      setProbeDone(true);
      return;
    }
    let cancelled = false;
    void probePlatformSession().finally(() => {
      if (!cancelled) setProbeDone(true);
    });
    return () => {
      cancelled = true;
    };
  }, [platformToken]);

  if (!platformToken && !probeDone) {
    return (
      <div className="platform-shell min-h-screen bg-page p-4" aria-busy="true">
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  // One-time password (REV-C-06): no platform shell until it is
  // changed through the tenant flow.
  if (!platformToken && mustChangePassword) {
    return <Navigate to="/login?mustChange=1" replace />;
  }
  if (!platformToken) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    const expired = hadToken.current ? "&expired=1" : "";
    return <Navigate to={`/platform/login?returnTo=${returnTo}${expired}`} replace />;
  }

  async function signOut() {
    setSigningOut(true);
    // Local sign-out always happens inside platformLogout (token,
    // hint, other tabs); the boolean says whether the server
    // confirmed, and an unconfirmed logout is surfaced on the login
    // screen while the pending marker retries it.
    const confirmed = await platformLogout().catch(() => false);
    // G-01: platform cached data must not survive sign-out.
    clearAllCachedData(queryClient);
    navigate(confirmed ? "/platform/login" : "/platform/login?logoutFailed=1", { replace: true });
  }

  const groups = access.isSuccess ? visiblePlatformNav(access.can) : [];
  const flat = groups.flatMap((g) => g.items);
  const allowed = access.isSuccess && platformRouteAllowed(location.pathname, access.can);

  return (
    <div className="platform-shell min-h-screen bg-page lg:flex">
      <a href="#platform-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:font-semibold focus:text-accent-foreground">Skip to platform workspace</a>
      <aside className="platform-sidebar hidden h-screen w-64 shrink-0 flex-col lg:sticky lg:top-0 lg:flex" aria-label="Platform administration">
        <Link to="/platform" className="platform-brand flex items-center gap-3 px-5 py-5">
          <span className="platform-mark"><ShieldAlert className="h-5 w-5" aria-hidden /></span>
          <span><span className="block text-base font-bold leading-tight">Dastarkhwan</span><span className="block text-[11px] font-semibold uppercase tracking-[0.14em]">Platform</span></span>
        </Link>
        <div className="platform-rail-note mx-4 mb-4 flex items-center gap-2 rounded-xl px-3 py-2.5">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
          <span><strong className="block text-xs">Staff workspace</strong><span className="block text-[11px]">Privileged actions are logged</span></span>
        </div>
        <nav className="platform-rail-nav flex-1 space-y-5 overflow-y-auto px-3 pb-4" aria-label="Platform sections">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-[0.16em]">{group.label}</p>
              <div className="flex flex-col gap-1">
                {group.items.map((item) => {
                  const Icon = ICONS[item.to] ?? Gauge;
                  return <NavLink key={item.to} to={item.to} end={item.end} className={navCls}><Icon className="h-4 w-4" aria-hidden />{item.label}</NavLink>;
                })}
              </div>
            </div>
          ))}
        </nav>
        <div className="platform-rail-footer px-5 py-4 text-xs">
          <Link to="/platform/login?setup=1" className="mb-2 flex min-h-touchlg items-center font-semibold underline">
            Set up my authenticator
          </Link>
          Dastarkhwan · Internal administration
        </div>
      </aside>

      <div className="platform-main min-w-0 flex-1">
        <header className="platform-topbar sticky top-0 z-30">
          <div className="mx-auto flex min-h-[68px] max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
            <div className="min-w-0">
              <p className="hidden text-[10px] font-bold uppercase tracking-[0.17em] sm:block">Dastarkhwan / Platform</p>
              <p className="truncate text-sm font-semibold">Internal administration</p>
            </div>
            <div className="flex items-center gap-2">
              {access.roles.length > 0 ? <span className="platform-role-pill hidden sm:inline-flex">{access.roles.join(" · ")}</span> : null}
              <ThemeToggle />
              <Button variant="outline" className="platform-signout min-h-touchlg" aria-label="Sign out" onClick={signOut} disabled={signingOut}>
                <LogOut className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">{signingOut ? "Signing out…" : "Sign out"}</span>
              </Button>
            </div>
          </div>
          <nav className="platform-mobile-nav flex gap-1 overflow-x-auto px-3 pb-3 lg:hidden" aria-label="Platform sections">
            {flat.map((item) => {
              const Icon = ICONS[item.to] ?? Gauge;
              return <NavLink key={item.to} to={item.to} end={item.end} className={navClsDark}><Icon className="h-4 w-4" aria-hidden />{item.label}</NavLink>;
            })}
          </nav>
        </header>

        <main id="platform-main" tabIndex={-1} className="platform-content mx-auto min-w-0 max-w-7xl flex-1 px-4 py-6 outline-none sm:px-6 lg:py-8">
          {access.isLoading ? (
            <div className="space-y-3" role="status" aria-label="Loading your access">
              <Skeleton className="h-10 w-64" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : access.isError ? (
            <div className="rounded-xl border border-line bg-surface p-6 text-center">
              <p className="text-base font-medium text-ink">We could not load your platform access.</p>
              <p className="mt-1 text-sm text-muted">
                Nothing is shown until we know what your role may open. Check your connection and try again.
              </p>
              <Button className="mt-4 min-h-touchlg" onClick={() => void access.refetch()}>
                Try again
              </Button>
            </div>
          ) : !access.data?.isMember ? (
            <div className="rounded-xl border border-line bg-surface p-6 text-center">
              <p className="text-base font-medium text-ink">This account is not a platform member.</p>
              <p className="mt-1 text-sm text-muted">
                Ask a platform administrator to add you under Members &amp; roles, then sign in again.
              </p>
            </div>
          ) : !allowed ? (
            <div className="rounded-xl border border-line bg-surface p-6 text-center">
              <p className="text-base font-medium text-ink">This screen is not part of your role.</p>
              <p className="mt-1 text-sm text-muted">
                Your role ({access.roles.join(", ") || "no role yet"}) does not include it. If you need it,
                ask a platform administrator to change your role.
              </p>
              <Button className="mt-4 min-h-touchlg" onClick={() => navigate(firstAllowedPath(access.can))}>
                Go to my work
              </Button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>
    </div>
  );
}

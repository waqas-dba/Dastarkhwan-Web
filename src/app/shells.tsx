import { visibleRefetchInterval } from "@/lib/polling";
import { OrderAlertToasts, useOrderAlerts } from "@/lib/orderAlerts";
import { PERM } from "@/lib/permissions";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, LogOut, Menu, Plus, Store as StoreIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { getSessionTenantId } from "@/lib/auth/session";
import { probeTenantSession } from "@/lib/api/client";
import { useMyTenants, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { logout, switchTenant } from "@/features/auth/api";
import { ordersApi } from "@/features/orders/api";
import { clearAllCachedData, resetAllCachedData } from "./providers";
import { SkeletonPage } from "@/components/ui/misc";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { isMobileBarTabActive, mobileBarTabs, mobileMoreNav, requirementMet, routeRequirement, visibleNav } from "./nav";
import { BranchProvider, BranchSelector, branchStatusLabel, useBranch } from "@/lib/branch/BranchContext";
import { isClosedBranchStatus } from "@/lib/branch/branchState";
import { AccessDeniedState, ErrorState, problemMessage } from "@/components/shared";
import { Select } from "@/components/ui/input";
import { useModalBehaviour } from "@/components/ui/dialog";
import { PlanGateBanner } from "@/features/subscription/PlanGateBanner";

/** Skip link + focus-main on route change (G-15): keyboard/screen-reader
 *  users land on the new page's content, not back at the nav. */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-brand focus:px-4 focus:py-2 focus:font-semibold focus:text-on-brand"
    >
      Skip to main content
    </a>
  );
}

export function useFocusMainOnRouteChange(): void {
  const location = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [location.pathname]);
}

/** Marketing/public shell — header and footer. */
export function PublicShell() {
  useFocusMainOnRouteChange();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);
  const links = [
    { to: "/features", label: "Features" },
    { to: "/how-it-works", label: "How it works" },
    { to: "/pricing", label: "Prices" },
    { to: "/faq", label: "Questions" },
    { to: "/contact", label: "Contact" },
  ];
  return (
    <div className="marketing-shell flex min-h-screen flex-col bg-warm">
      <SkipLink />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-2 px-4">
          {/* Brand never truncates: it is shrink-0 and the theme toggle
              moves into the mobile menu below sm, where brand + toggle +
              CTA + hamburger cannot all fit at 360px ("Dasta…" before). */}
          <Link to="/" className="flex min-h-touch shrink-0 items-center gap-1.5 whitespace-nowrap text-base font-bold text-brand-deep sm:gap-2 sm:text-lg">
            <StoreIcon className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" aria-hidden /> Dastarkhwan
          </Link>
          <nav className="hidden items-center gap-1 text-sm md:flex" aria-label="Main">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-touch sm:min-h-[38px] items-center rounded-control px-3 font-medium hover:bg-brand-soft hover:text-brand-deep",
                    isActive && "bg-brand-soft font-bold text-brand-deep",
                  )
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <ThemeToggle className="hidden px-2 text-xs sm:inline-flex sm:px-3 sm:text-sm" />
            <Link to="/login" className="hidden min-h-touch sm:min-h-[38px] items-center rounded-control px-3 font-semibold text-brand sm:inline-flex">
              Sign in
            </Link>
            <Link to="/register" className="inline-flex min-h-touch sm:min-h-[38px] items-center whitespace-nowrap rounded-control bg-brand px-2.5 text-sm font-semibold text-on-brand sm:px-4 sm:text-base">
              Get started
            </Link>
            <button
              type="button"
              className="flex min-h-touch sm:min-h-[38px] min-w-touch items-center justify-center rounded-control text-brand-deep md:hidden"
              aria-expanded={menuOpen}
              aria-controls="public-mobile-nav"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? <X className="h-6 w-6" aria-hidden /> : <Menu className="h-6 w-6" aria-hidden />}
            </button>
          </div>
        </div>
        {menuOpen ? (
          <nav id="public-mobile-nav" aria-label="Main" className="border-t border-line px-4 py-2 md:hidden">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-touch sm:min-h-[38px] items-center rounded-control px-2 text-base font-semibold text-ink hover:bg-brand-soft"
              >
                {l.label}
              </Link>
            ))}
            <Link
              to="/login"
              onClick={() => setMenuOpen(false)}
              className="flex min-h-touch sm:min-h-[38px] items-center rounded-control px-2 text-base font-semibold text-brand sm:hidden"
            >
              Sign in
            </Link>
            {/* Below sm the header has no room for the toggle beside the
                brand, so it lives here with its plain Dark/Light label. */}
            <div className="flex min-h-touch sm:min-h-[38px] items-center px-0 py-1 sm:hidden">
              <ThemeToggle className="text-base" />
            </div>
          </nav>
        ) : null}
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-4 outline-none sm:px-6 md:py-6">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 text-sm text-muted">
          <span className="flex items-center gap-2 font-semibold text-ink">
            <StoreIcon className="h-5 w-5 text-brand" aria-hidden /> Dastarkhwan
          </span>
          <nav className="flex flex-wrap gap-x-2" aria-label="Footer">
            {[...links, { to: "/privacy", label: "Privacy" }, { to: "/terms", label: "Terms" }].map((l) => (
              <Link key={l.to} to={l.to} className="flex min-h-touch items-center rounded-control px-2 hover:text-brand-deep">
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}

/** Auth shell — sign-in / sign-up / recovery pages get the same framed,
 *  centered card as the platform login (brand block + card, max-w-md).
 *  Before this existed the five auth routes rendered bare: inputs stretched
 *  the full viewport width on desktop and sat flush against the screen
 *  edges on mobile (owner-reported, Auth Forms Review 2026-12-10 F1/F2). */
export function AuthShell() {
  return (
    <div className="auth-shell flex min-h-screen items-center justify-center bg-warm px-4 py-6">
      <div className="w-full max-w-md">
        <div className="mb-2 flex items-center justify-between">
          <Link to="/" className="flex min-h-touch sm:min-h-[38px] items-center rounded-control px-2 font-semibold text-brand">
            ← Back to home
          </Link>
          <ThemeToggle />
        </div>
        <div className="mb-4 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-card bg-brand text-on-brand">
            <StoreIcon className="h-6 w-6" aria-hidden />
          </span>
          <span className="text-xl font-bold text-brand-deep">Dastarkhwan</span>
        </div>
        <div className="rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5">
          <Outlet />
        </div>
      </div>
    </div>
  );
}

/** Customer shell — the restaurant pages own their branded header and menu.
 *  The storefront always stays light, whatever appearance the guest picked
 *  for the app; the published restaurant palette is isolated to `.sf-root`. */
export function StorefrontShell() {
  return (
    <div className="storefront-shell min-h-screen bg-warm text-ink">
      <Outlet />
    </div>
  );
}

/** Tenant guard: no session → /login, but only after one cookie probe
 *  on a guard miss (AUTH-FE-03): arriving here by in-app navigation
 *  from a public page skips the boot probe, and a still-valid refresh
 *  cookie (hint missing) must not bounce the owner to a credential
 *  ask. The probe is once-per-load/single-flight inside the client
 *  and is suppressed after a deliberate/definitive session end, so a
 *  mid-work expiry still redirects at once. */
export function RequireTenant({ children }: { children: React.ReactNode }) {
  // Reactive (G-02): subscribe to the session store so a mid-work session
  // expiry (refresh 401/403 nulls the session) leaves the broken workspace
  // at once, with a plain "session ended" note and a returnTo back to the
  // same screen after sign-in. A deep link while signed out keeps its
  // destination the same way, without the misleading "ended" note.
  const { isSignedIn, user } = useTenantSession();
  const location = useLocation();
  const hadSession = useRef(isSignedIn);
  const [probeDone, setProbeDone] = useState(isSignedIn);
  useEffect(() => {
    if (isSignedIn) {
      setProbeDone(true);
      return;
    }
    let cancelled = false;
    void probeTenantSession().finally(() => {
      if (!cancelled) setProbeDone(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);
  // One-time admin-set password: the server admits only
  // change-password/me until it is changed, so every workspace route
  // goes to the change-password screen first — plainly, not as a
  // string of refused calls.
  if (isSignedIn && user?.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }
  if (isSignedIn) hadSession.current = true;
  if (!isSignedIn && !probeDone) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Loading">
        <p className="text-base font-semibold text-brand">Dastarkhwan</p>
      </div>
    );
  }
  if (!isSignedIn) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    const expired = hadSession.current ? "&expired=1" : "";
    return <Navigate to={`/login?returnTo=${returnTo}${expired}`} replace />;
  }
  return <>{children}</>;
}


/** Permission-aware tenant shell: the navigation renders only what
 *  GET /access/me allows (whole-business ∪ selected branch). */
export function TenantShell() {
  return (
    <BranchProvider>
      <TenantShellInner />
    </BranchProvider>
  );
}

function TenantShellInner() {
  useFocusMainOnRouteChange();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, canTenant, isLoading, access, isError: accessError, error: accessErr, refetch: refetchAccess } = usePermissions();
  const branchCtx = useBranch();
  const location = useLocation();

  // Session bootstrap: sign-in and silent refresh issue UNSCOPED tokens (no
  // tenant claim) by design, and every workspace API needs a tenant scope —
  // without this step a returning owner lands on a dashboard that can only
  // say "no shop yet" and a navigation with no permissions, even though they
  // have a business. Enter the default (else first) business automatically;
  // the Settings "Switch business" action remains for changing it later.
  const { isSignedIn, accessToken, user } = useTenantSession();
  const myTenants = useMyTenants();
  const switchAttemptedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isSignedIn || getSessionTenantId()) return;
    const tenants = myTenants.data;
    if (!tenants || tenants.length === 0) return;
    const target = tenants.find((x) => x.isDefault) ?? tenants[0];
    if (!target?.tenantId) return;
    // Re-key the attempt guard by the CURRENT token (AUTH-FE-02): a
    // silent refresh un-scopes the token, and the guard that only
    // remembered the tenant id blocked re-scoping forever — the
    // workspace stayed unscoped until reload/re-login. A fresh
    // unscoped token is a fresh attempt; the same token never loops.
    const attemptKey = `${user?.id ?? ""}:${target.tenantId}:${accessToken ?? ""}`;
    if (switchAttemptedFor.current === attemptKey) return;
    switchAttemptedFor.current = attemptKey;
    void switchTenant(target.tenantId)
      .then(() => resetAllCachedData(queryClient))
      .catch(() => {
        if (switchAttemptedFor.current === attemptKey) switchAttemptedFor.current = null;
      });
  }, [isSignedIn, accessToken, user?.id, myTenants.data, queryClient]);
  const unread = useQuery({
    queryKey: ["orders", "notifications", "unread"],
    queryFn: ordersApi.unreadCount,
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  // Incremental order polling (~5s, cursor) + toast/beep for new orders.
  // Branch/permission scoping is server-side; targeted cache updates only.
  const orderAlerts = useOrderAlerts(can(PERM.ordersView) && !!access);
  const visible = visibleNav(can, canTenant);
  // Phone navigation: Home / Orders / New order (centre) / Menu in the bottom bar
  // plus a labelled "More" button that opens a sheet with everything else
  // the person may open (permission-true, same rules as the sidebar).
  const barItems = mobileBarTabs(can, canTenant);
  const moreItems = mobileMoreNav(can, canTenant);
  const currentBusiness =
    myTenants.data?.find((t) => t.tenantId === getSessionTenantId()) ??
    myTenants.data?.find((t) => t.isDefault) ??
    myTenants.data?.[0];
  const switchBusiness = async (tenantId: string) => {
    if (!tenantId || tenantId === currentBusiness?.tenantId) return;
    await switchTenant(tenantId);
    resetAllCachedData(queryClient);
    navigate("/app", { replace: true });
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const moreSheetRef = useRef<HTMLElement>(null);
  useEffect(() => setMenuOpen(false), [location.pathname]);
  // §16 standard behaviour: scroll-lock, focus trap, Escape, focus back.
  useModalBehaviour(menuOpen, () => setMenuOpen(false), moreSheetRef);
  // Direct-URL guard: an unassigned screen shows a plain refusal, never a
  // broken screen or raw server error. Only enforced once /access/me has
  // answered — pre-setup owners (no tenant yet) are not locked out.
  const requirement = routeRequirement(location.pathname);
  const refused = !!access && !!requirement && !requirementMet(can, canTenant, requirement);
  // D-10 + REV-E-01: a gated direct URL waits for /access/me instead
  // of mounting the page and firing queries that can only refuse.
  // "Access not answered yet" is loading even when the query is
  // disabled (pre-scope bootstrap) or was cache-cleared by the
  // re-scope — isLoading alone is false in both, which mounted the
  // page (manager saw "no store yet", never the refusal). Only a
  // signed-in person with NO business at all is exempt (pre-setup).
  // O-02: /access/me only runs once /tenants/me has answered (the
  // permissions query is keyed/enabled by the current tenant), so a
  // myTenants failure with no data leaves access forever unanswered
  // and accessError forever false — guardLoading hung on the
  // skeleton. A blocking myTenants error is a guard error with its
  // own retry, exactly like an access error. (Cached tenants data
  // does not block: access can still answer from it.)
  const myTenantsBlockingError = myTenants.isError && !myTenants.data;
  const guardLoading =
    !!requirement &&
    !access &&
    !accessError &&
    !myTenantsBlockingError &&
    !(myTenants.data && myTenants.data.length === 0);
  const guardError = !!requirement && !access && (accessError || myTenantsBlockingError);
  const retryGuard = async () => {
    if (myTenantsBlockingError) await myTenants.refetch();
    else await refetchAccess();
  };
  // No branch and no whole-business job: say so plainly instead of empty
  // screens. Settings stays reachable so the person can sign out.
  const noBranchAccess =
    !!access &&
    !branchCtx.isLoading &&
    !branchCtx.branchesUnavailable &&
    branchCtx.branches.length === 0 &&
    !branchCtx.hasTenantWideAccess &&
    !location.pathname.startsWith("/app/settings");
  // R-04: every branch this person works at is Closed — no operational
  // context exists (backend reports no permissions), so say so plainly
  // instead of rendering screens that can only refuse. Settings stays
  // reachable; whole-business users keep working across the business.
  const closedOnlyAccess =
    !!access &&
    !branchCtx.isLoading &&
    !branchCtx.branchesUnavailable &&
    branchCtx.branches.length > 0 &&
    branchCtx.branches.every((b) => isClosedBranchStatus(b.status)) &&
    !branchCtx.hasTenantWideAccess &&
    !location.pathname.startsWith("/app/settings");
  const selectedStatus = branchCtx.selectedBranch
    ? branchStatusLabel(branchCtx.selectedBranch.status)
    : "";
  const unreadCount = unread.data ?? 0;

  const signOut = async () => {
    const confirmed = await logout();
    // G-01: no cached orders/customers/billing may survive sign-out on a
    // shared device (the providers subscription is the safety net).
    clearAllCachedData(queryClient);
    // An unconfirmed server logout is surfaced on the login screen;
    // the pending-logout marker retries it instead of resurrecting.
    navigate(confirmed ? "/login" : "/login?logoutFailed=1", { replace: true });
  };

  return (
    <div className="workspace-shell flex min-h-screen bg-warm">
      <SkipLink />
      <aside className="workspace-sidebar sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-e border-line bg-surface md:flex" aria-label="Main menu">
        <div className="flex items-center gap-2.5 px-4 pb-1 pt-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-card bg-brand text-on-brand">
            <StoreIcon className="h-5 w-5" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-base font-bold leading-tight text-brand-deep">Dastarkhwan</span>
            <span className="block text-[11px] font-medium tracking-wide text-muted">RESTAURANT WORKSPACE</span>
          </span>
        </div>
        {currentBusiness?.tenantName ? (
          <p className="truncate px-4 pb-1 text-sm font-semibold text-ink">{currentBusiness.tenantName}</p>
        ) : null}
        {(myTenants.data?.length ?? 0) > 1 ? (
          <div className="px-2 py-1">
            <label htmlFor="business-select" className="sr-only">Business</label>
            <Select
              id="business-select"
              aria-label="Business"
              value={currentBusiness?.tenantId ?? ""}
              onChange={(e) => void switchBusiness(e.target.value)}
              className="w-full"
            >
              {(myTenants.data ?? []).map((t) => (
                <option key={t.tenantId} value={t.tenantId}>{t.tenantName ?? "Business"}</option>
              ))}
            </Select>
          </div>
        ) : null}
        <BranchSelector />
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2">
          {isLoading ? (
            <p className="px-3 py-2 text-sm text-muted">Loading…</p>
          ) : (
            visible.map((item, idx) => (
              <Fragment key={item.to}>
              {item.group && visible[idx - 1]?.group !== item.group ? (
                <p className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-muted">{item.group}</p>
              ) : null}
              <NavLink
                to={item.to}
                end={item.to === "/app" || item.to === "/app/store"}
                className={({ isActive }) =>
                  cn(
                    "workspace-nav-link flex min-h-touch sm:min-h-[38px] items-center gap-2.5 rounded-control px-3 text-sm",
                    isActive ? "is-active bg-brand-soft font-semibold text-brand-deep" : "hover:bg-brand-soft/60",
                  )
                }
              >
                <item.icon className="h-5 w-5" aria-hidden />
                {item.label}
                {(item.to === "/app/orders" || item.to === "/app/notifications") && unreadCount > 0 ? (
                  <span className="ms-auto rounded-full bg-danger px-2 text-xs font-bold text-on-danger">{unreadCount}</span>
                ) : null}
              </NavLink>
              </Fragment>
            ))
          )}
        </nav>
        <ThemeToggle onDarkBar className="m-2 justify-start px-3" />
        <button
          type="button"
          onClick={() => void signOut()}
          className="m-2 flex min-h-touch sm:min-h-[38px] items-center gap-2.5 rounded-control px-3 text-start hover:bg-brand-soft/60"
        >
          <LogOut className="h-5 w-5" aria-hidden /> {"Sign out"}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="workspace-topbar sticky top-0 z-30 hidden border-b border-line bg-surface md:block">
          <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-6">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{currentBusiness?.tenantName ?? "Your restaurant"}</p>
              <p className="text-xs text-muted">Your day, made easier</p>
            </div>
            <div className="flex items-center gap-2">
              {can(PERM.ordersCreate) ? (
                <Link to="/app/orders/new" className="inline-flex min-h-touch sm:min-h-[38px] items-center gap-2 rounded-control bg-brand px-4 font-semibold text-on-brand shadow-card transition hover:bg-brand-deep">
                  <Plus className="h-4 w-4" aria-hidden /> New order
                </Link>
              ) : null}
              {can(PERM.ordersView) ? (
                <Link to="/app/notifications" className="relative inline-flex min-h-touch sm:min-h-[38px] items-center gap-2 rounded-control px-3 font-semibold text-ink hover:bg-brand-soft">
                  <Bell className="h-5 w-5" aria-hidden /> Alerts
                  {unreadCount > 0 ? <span className="rounded-full bg-danger px-1.5 text-xs font-bold text-on-danger">{unreadCount}</span> : null}
                </Link>
              ) : null}
            </div>
          </div>
        </header>
        <header className="sticky top-0 z-30 border-b border-line bg-surface md:hidden">
          <div className="flex h-14 items-center justify-between px-4">
            <span className="flex min-w-0 items-center gap-2 font-bold text-brand-deep">
              <StoreIcon className="h-5 w-5 shrink-0" aria-hidden />
              <span className="truncate">{currentBusiness?.tenantName ?? "Dastarkhwan"}</span>
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <ThemeToggle />
              {can(PERM.ordersView) ? (
                <Link to="/app/notifications" className="relative inline-flex min-h-touch sm:min-h-[38px] items-center gap-1.5 rounded-control px-2 font-semibold">
                  <Bell className="h-6 w-6" aria-hidden /> Alerts
                  {unreadCount > 0 ? (
                    <span className="rounded-full bg-danger px-1.5 text-xs font-bold text-on-danger">{unreadCount}</span>
                  ) : null}
                </Link>
              ) : null}
            </div>
          </div>
          {branchCtx.branches.length > 0 ? (
            <div className="flex items-center gap-2 border-t border-line px-4 py-1.5">
              <BranchSelector compact />
            </div>
          ) : null}
        </header>
        <main id="main" tabIndex={-1} className="workspace-main mx-auto w-full max-w-7xl flex-1 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] pt-3 outline-none sm:px-6 md:pb-6 md:pt-4">
          {guardLoading ? (
            <SkeletonPage />
          ) : guardError ? (
            <ErrorState
              message={problemMessage(myTenantsBlockingError ? myTenants.error : accessErr)}
              onRetry={() => void retryGuard()}
            />
          ) : refused ? (
            <>
              <AccessDeniedState />
              <p className="text-center">
                <Link to="/app" className="font-semibold text-brand">Go to Home</Link>
              </p>
            </>
          ) : noBranchAccess ? (
            <AccessDeniedState
              title="No branch yet"
              body="You are not assigned to any branch in this business yet, so there is no work to show. Ask the owner to add you to a branch on the Manage employees page."
            />
          ) : closedOnlyAccess ? (
            <AccessDeniedState
              title={branchCtx.branches.length === 1 ? "This branch is closed" : "Your branches are closed"}
              body="There is no work to show here while the branch is closed. Ask the owner if you should be working at another branch."
            />
          ) : (
            <>
              {branchCtx.selectedBranch && selectedStatus && selectedStatus !== "Open" ? (
                <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
                  {branchCtx.selectedBranch.name} is {selectedStatus.toLowerCase()}
                  {selectedStatus === "Paused" ? " — work here is paused until the owner opens it again." : "."}
                </p>
              ) : null}
              <PlanGateBanner />
              <Outlet />
              <OrderAlertToasts
                toasts={orderAlerts.toasts}
                dismiss={orderAlerts.dismiss}
                soundMode={orderAlerts.soundMode}
                setSound={orderAlerts.setSound}
                onOpen={(orderId) => navigate(`/app/orders/${orderId}`)}
              />
            </>
          )}
        </main>

        {/* Phone "More" sheet: everything the person may open that is not in
            the bottom bar (Plan & bills for the owner, My shop, Manage employees,
            Settings…) plus Sign out. It sits below the bottom bar (z-40 vs
            z-50) so the More button stays tappable to close it. */}
        {menuOpen ? (
          <div className="fixed inset-0 z-40 flex flex-col justify-end md:hidden">
            <button
              type="button"
              aria-label="Close menu"
              tabIndex={-1}
              onClick={() => setMenuOpen(false)}
              className="flex-1 cursor-default bg-ink/40"
            />
            <nav
              ref={moreSheetRef}
              id="tenant-mobile-nav"
              role="dialog"
              aria-modal="true"
              aria-label="More"
              tabIndex={-1}
              className="max-h-[75vh] overflow-y-auto rounded-t-sheet border-t border-line bg-surface px-2 pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] pt-3 shadow-pop"
            >
              {isLoading ? (
                <p className="px-3 py-2 text-sm text-muted">Loading…</p>
              ) : (
                <>
                  {moreItems.map((item, idx) => (
                    <Fragment key={item.to}>
                      {item.group && moreItems[idx - 1]?.group !== item.group ? (
                        <p className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-muted">{item.group}</p>
                      ) : null}
                      <NavLink
                        to={item.to}
                        end={item.to === "/app" || item.to === "/app/store"}
                        onClick={() => setMenuOpen(false)}
                        className={({ isActive }) =>
                          cn(
                            "flex min-h-touch items-center gap-2.5 rounded-control px-3 text-sm",
                            isActive ? "bg-brand-soft font-semibold text-brand-deep" : "hover:bg-brand-soft/60",
                          )
                        }
                      >
                        <item.icon className="h-5 w-5 shrink-0" aria-hidden />
                        {item.label}
                        {(item.to === "/app/orders" || item.to === "/app/notifications") && unreadCount > 0 ? (
                          <span className="ms-auto rounded-full bg-danger px-2 text-xs font-bold text-on-danger">{unreadCount}</span>
                        ) : null}
                      </NavLink>
                    </Fragment>
                  ))}
                  <button
                    type="button"
                    onClick={() => void signOut()}
                    className="mt-2 flex min-h-touch w-full items-center gap-2.5 rounded-control border-t border-line px-3 text-start text-sm hover:bg-brand-soft/60"
                  >
                    <LogOut className="h-5 w-5 shrink-0" aria-hidden /> Sign out
                  </button>
                </>
              )}
            </nav>
          </div>
        ) : null}

        <nav
          className="workspace-mobile-bar fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface pb-[env(safe-area-inset-bottom,0px)] md:hidden"
          aria-label="Quick menu"
        >
          <div className="grid" style={{ gridTemplateColumns: `repeat(${barItems.length + 1}, 1fr)` }}>
            {barItems.map((item) => {
              const isActive = isMobileBarTabActive(barItems, item, location.pathname);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/app"}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex min-h-touchxl flex-col items-center justify-center gap-0.5 py-1 text-sm",
                    item.prominent
                      ? "font-bold text-white"
                      : isActive
                        ? "font-semibold text-brand-deep"
                        : "text-muted",
                  )}
                >
                  <span
                    className={cn(
                      "relative flex items-center justify-center",
                      item.prominent
                        ? "-mt-6 h-14 w-14 rounded-full border-4 border-brand-fixed bg-accent text-accent-foreground shadow-bar"
                        : "h-7 w-12 rounded-control",
                      item.prominent && isActive && "ring-4 ring-white/80",
                      !item.prominent && isActive && "bg-brand-soft",
                    )}
                  >
                    <item.icon className={item.prominent ? "h-7 w-7" : "h-5 w-5"} aria-hidden />
                    {(item.to === "/app/orders" || item.to === "/app/notifications") && unreadCount > 0 ? (
                      <span className="absolute -end-0.5 -top-1 rounded-control bg-danger px-1.5 text-[10px] font-bold leading-4 text-on-danger">
                        {unreadCount}
                      </span>
                    ) : null}
                  </span>
                  <span className={item.prominent && isActive ? "underline underline-offset-4" : undefined}>
                    {item.label}
                  </span>
                </NavLink>
              );
            })}
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="tenant-mobile-nav"
              onClick={() => setMenuOpen((open) => !open)}
              className={cn(
                "flex min-h-touchxl flex-col items-center justify-center gap-0.5 py-1 text-sm",
                menuOpen ? "font-semibold text-brand-deep" : "text-muted",
              )}
            >
              <span
                className={cn(
                  "flex h-7 w-12 items-center justify-center rounded-control",
                  menuOpen && "bg-brand-soft",
                )}
              >
                {menuOpen ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
              </span>
              <span>More</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
}

export function LoadingFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8">
      <SkeletonPage />
    </div>
  );
}

/** Router error element: a failed lazy chunk after a new deploy gets a
 *  friendly "new version, reload" state instead of a blank screen. */
export function RouteErrorPage() {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="mb-2 text-xl font-semibold">Something went wrong</h1>
      <p className="mb-5 text-muted">
        A new version of Dastarkhwan may have just been released. Reloading the page usually fixes this.
      </p>
      <button
        type="button"
        className="min-h-touch rounded-control bg-brand px-5 font-semibold text-on-brand"
        onClick={() => window.location.reload()}
      >
        Reload the page
      </button>
    </div>
  );
}

export function NotFoundPage({ home = "/" }: { home?: string }) {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="mb-2 text-xl font-semibold">Page not found</h1>
      <p className="mb-5 text-muted">This page does not exist, or it may have moved.</p>
      <Link to={home} className="font-semibold text-brand">
        Go back home
      </Link>
    </div>
  );
}

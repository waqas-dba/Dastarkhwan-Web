import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useRouteError } from "react-router-dom";
import { Menu, Store as StoreIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { probeTenantSession } from "@/lib/api/client";
import { resetServerDownCircuit } from "@/lib/api/circuit";
import { useTenantSession } from "@/lib/auth/useSession";
import { wasSessionExplicitlyEnded } from "@/lib/auth/session";
import { SkeletonPage, SlowLoadingNote } from "@/components/ui/misc";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { SkipLink, useFocusMainOnRouteChange } from "./shell/shared";
import { CrashFallback } from "./ErrorBoundary";
import { reportClientError } from "@/lib/errorReporting";

/** E-15: TenantShell is deliberately NOT re-exported here. This
 *  module is in the entry chunk every customer downloads; a static
 *  re-export pulled the whole tenant shell (nav, order alerts,
 *  branch context, subscription banner) into first load. The router
 *  lazy-loads it for /app only. */
export { SkipLink, useFocusMainOnRouteChange } from "./shell/shared";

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
          <nav className="hidden items-center gap-1 text-sm lg:flex" aria-label="Main">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-touch lg:min-h-control items-center rounded-control px-3 font-medium hover:bg-brand-soft hover:text-brand-deep",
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
            <Link to="/login" className="hidden min-h-touch lg:min-h-control items-center rounded-control px-3 font-semibold text-brand sm:inline-flex">
              Sign in
            </Link>
            <Link to="/register" className="inline-flex min-h-touch lg:min-h-control items-center whitespace-nowrap rounded-control bg-brand px-2.5 text-sm font-semibold text-on-brand sm:px-4 sm:text-base">
              Get started
            </Link>
            <button
              type="button"
              className="flex min-h-touch lg:min-h-control min-w-touch items-center justify-center rounded-control text-brand-deep lg:hidden"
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
          <nav id="public-mobile-nav" aria-label="Main" className="border-t border-line px-4 py-2 lg:hidden">
            {links.map((l) => (
              <Link
                key={l.to}
                to={l.to}
                onClick={() => setMenuOpen(false)}
                className="flex min-h-touch lg:min-h-control items-center rounded-control px-2 text-base font-semibold text-ink hover:bg-brand-soft"
              >
                {l.label}
              </Link>
            ))}
            <Link
              to="/login"
              onClick={() => setMenuOpen(false)}
              className="flex min-h-touch lg:min-h-control items-center rounded-control px-2 text-base font-semibold text-brand sm:hidden"
            >
              Sign in
            </Link>
            {/* Below sm the header has no room for the toggle beside the
                brand, so it lives here with its plain Dark/Light label. */}
            <div className="flex min-h-touch lg:min-h-control items-center px-0 py-1 sm:hidden">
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
      {/* One main landmark for the whole auth card (axe landmark-one-main). */}
      <main id="main" tabIndex={-1} className="w-full max-w-md outline-none">
        <div className="mb-2 flex items-center justify-between">
          <Link to="/" className="flex min-h-touch lg:min-h-control items-center rounded-control px-2 font-semibold text-brand">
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
      </main>
    </div>
  );
}

/** Customer shell — the restaurant pages own their branded header and menu.
 *  The storefront always stays light, whatever appearance the guest picked
 *  for the app; the published restaurant palette is isolated to `.sf-root`. */
export function StorefrontShell() {
  return (
    <div className="storefront-shell min-h-screen bg-warm text-ink">
      {/* Q-12h (L9-12): first tab stop jumps past header + tabs. */}
      <SkipLink targetId="main-content" className="sf-skip-link" />
      <Outlet />
    </div>
  );
}

/** Plain server-down state for a session guard (H2): the probe
 *  could not reach the server, so we do NOT know whether the person
 *  is signed in — bouncing them to a credential form would be a
 *  lie (and, with the server down, a dead end). Say so plainly and
 *  offer a retry; only a definitive rejection redirects to login. */
export function SessionServerDown({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-2 px-4 text-center">
      <p className="text-base font-semibold text-brand">Dastarkhwan</p>
      <p className="max-w-sm text-sm font-medium text-muted" role="alert">
        We cannot reach the server right now, so we cannot check your sign-in. Please try again
        in a moment.
      </p>
      <button
        type="button"
        className="mt-2 min-h-touch rounded-control bg-brand px-4 font-semibold text-on-brand"
        onClick={onRetry}
      >
        Try again
      </button>
    </div>
  );
}

/** Tenant guard: no session → /login, but only after one cookie probe
 *  on a guard miss (AUTH-FE-03): arriving here by in-app navigation
 *  from a public page skips the boot probe, and a still-valid refresh
 *  cookie (hint missing) must not bounce the owner to a credential
 *  ask. The probe is once-per-load/single-flight inside the client
 *  and is suppressed after a deliberate/definitive session end, so a
 *  mid-work expiry still redirects at once. H2: a TRANSIENT probe
 *  outcome (server unreachable / 5xx / 429) never redirects — the
 *  plain server-down state with a retry shows instead; redirect is
 *  reserved for a definitive rejection. */
export function RequireTenant({ children }: { children: React.ReactNode }) {
  // Reactive (G-02): subscribe to the session store so a mid-work session
  // expiry (refresh 401/403 nulls the session) leaves the broken workspace
  // at once, with a plain "session ended" note and a returnTo back to the
  // same screen after sign-in. A deep link while signed out keeps its
  // destination the same way, without the misleading "ended" note.
  const { isSignedIn, user } = useTenantSession();
  const location = useLocation();
  const hadSession = useRef(isSignedIn);
  const [probeOutcome, setProbeOutcome] = useState<"pending" | "rejected" | "transient">(
    isSignedIn ? "rejected" : "pending",
  );
  const [probeAttempt, setProbeAttempt] = useState(0);
  // A deliberate session end in this tab (Google disconnect, password
  // change, account deletion) navigates to /login itself with its own
  // plain-words note. The guard's expired redirect must not win that
  // race and clobber the note, so it waits one tick: the actor's
  // navigation unmounts the guard, and only an end with no actor
  // navigation (another tab's sign-out, definitive expiry) falls
  // through to the redirect below.
  const explicitlyEnded = !isSignedIn && wasSessionExplicitlyEnded("tenant");
  const [endedRedirectReady, setEndedRedirectReady] = useState(false);
  useEffect(() => {
    if (!explicitlyEnded) {
      setEndedRedirectReady(false);
      return;
    }
    const timer = setTimeout(() => setEndedRedirectReady(true), 0);
    return () => clearTimeout(timer);
  }, [explicitlyEnded]);
  useEffect(() => {
    if (isSignedIn) return;
    let cancelled = false;
    // A retry from the server-down state goes back to loading; a
    // mid-work expiry keeps its definitive outcome (immediate
    // redirect, no loading flash) until the probe says otherwise.
    setProbeOutcome((prev) => (prev === "transient" ? "pending" : prev));
    void probeTenantSession().then((outcome) => {
      if (cancelled || outcome === "ok") return;
      setProbeOutcome(outcome);
    });
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, probeAttempt]);
  // One-time admin-set password: the server admits only
  // change-password/me until it is changed, so every workspace route
  // goes to the change-password screen first — plainly, not as a
  // string of refused calls.
  if (isSignedIn && user?.mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }
  if (isSignedIn) hadSession.current = true;
  if (!isSignedIn && (probeOutcome === "pending" || (explicitlyEnded && !endedRedirectReady))) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center" role="status" aria-label="Loading">
        <p className="text-base font-semibold text-brand">Dastarkhwan</p>
        <SlowLoadingNote />
      </div>
    );
  }
  if (!isSignedIn && probeOutcome === "transient") {
    return (
      <SessionServerDown
        onRetry={() => {
          // A user tap is never circuit-blocked: close the circuit
          // so the re-probe actually attempts.
          resetServerDownCircuit();
          setProbeAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (!isSignedIn) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    const expired = hadSession.current ? "&expired=1" : "";
    return <Navigate to={`/login?returnTo=${returnTo}${expired}`} replace />;
  }
  return <>{children}</>;
}

export function LoadingFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8">
      <SkeletonPage />
    </div>
  );
}

/** Router error element (FA-FE-02, shared by every top-level route):
 *  errors the router itself catches (failed lazy chunk, loader/render
 *  throw outside a route boundary). Reports through the telemetry
 *  hook (OPS-03) and shows the shared crash state, whose copy
 *  distinguishes a stale-chunk "new version" failure from a page
 *  crash — neither is blamed on the server or the connection. */
export function RouteErrorPage() {
  const error = useRouteError();
  useEffect(() => {
    reportClientError("route", error);
  }, [error]);
  return <CrashFallback error={error} />;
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

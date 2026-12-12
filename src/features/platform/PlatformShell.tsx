import { useRef, useState, useSyncExternalStore } from "react";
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
import { getPlatformToken, setPlatformToken, subscribeSession } from "@/lib/auth/session";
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
    "flex shrink-0 items-center gap-2 rounded-lg px-3 min-h-touch flex items-center text-sm font-medium",
    isActive ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft",
  );
}

function navClsDark({ isActive }: { isActive: boolean }): string {
  return cn(
    "flex shrink-0 items-center gap-2 rounded-lg px-3 min-h-touch flex items-center text-sm font-medium",
    isActive ? "bg-accent text-accent-foreground" : "text-white hover:bg-white/10",
  );
}

/**
 * Platform staff shell. Guard: no in-memory platform token → login.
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
  const hadToken = useRef(!!platformToken);
  if (platformToken) hadToken.current = true;

  if (!platformToken) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    const expired = hadToken.current ? "&expired=1" : "";
    return <Navigate to={`/platform/login?returnTo=${returnTo}${expired}`} replace />;
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await platformLogout();
    } catch {
      /* token is cleared locally regardless — the session must not survive */
    } finally {
      setPlatformToken(null);
      // G-01: platform cached data must not survive sign-out.
      clearAllCachedData(queryClient);
      navigate("/platform/login", { replace: true });
    }
  }

  const groups = access.isSuccess ? visiblePlatformNav(access.can) : [];
  const flat = groups.flatMap((g) => g.items);
  const allowed = access.isSuccess && platformRouteAllowed(location.pathname, access.can);

  return (
    <div className="min-h-screen bg-page">
      <header className="bg-brand-fixed text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/platform" className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-accent" aria-hidden />
            <span className="text-base font-semibold">Dastarkhwan Platform — staff only</span>
          </Link>
          <div className="flex items-center gap-1">
            {access.roles.length > 0 ? (
              <span className="hidden text-sm text-white/80 sm:inline">{access.roles.join(" · ")}</span>
            ) : null}
            <ThemeToggle onDarkBar />
            <Button
              variant="ghost"
              size="sm"
              className="text-white hover:bg-white/10"
              onClick={signOut}
              disabled={signingOut}
            >
              <LogOut className="h-4 w-4" aria-hidden /> {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-4 pb-3 lg:hidden" aria-label="Platform">
          {flat.map((item) => {
            const Icon = ICONS[item.to] ?? Gauge;
            return (
              <NavLink key={item.to} to={item.to} end={item.end} className={navClsDark}>
                <Icon className="h-4 w-4" aria-hidden /> {item.label}
              </NavLink>
            );
          })}
        </nav>
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-4 py-5">
        <nav className="sticky top-5 hidden h-fit w-56 shrink-0 flex-col gap-4 lg:flex" aria-label="Platform">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                {group.label}
              </p>
              <div className="flex flex-col gap-1">
                {group.items.map((item) => {
                  const Icon = ICONS[item.to] ?? Gauge;
                  return (
                    <NavLink key={item.to} to={item.to} end={item.end} className={navCls}>
                      <Icon className="h-4 w-4" aria-hidden /> {item.label}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <main className="min-w-0 flex-1">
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
              <Button className="mt-4" size="sm" onClick={() => void access.refetch()}>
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
              <Button className="mt-4" size="sm" onClick={() => navigate(firstAllowedPath(access.can))}>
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

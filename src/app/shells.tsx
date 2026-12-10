import { useEffect, useRef } from "react";
import { Link, NavLink, Navigate, Outlet, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Bell,
  BookOpen,
  ClipboardList,
  CreditCard,
  Globe,
  Home,
  LayoutGrid,
  LogOut,
  Menu as MenuIcon,
  Palette,
  Plus,
  Settings as SettingsIcon,
  Store as StoreIcon,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getSessionTenantId, getTenantSession } from "@/lib/auth/session";
import { useMyTenants, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { logout, switchTenant } from "@/features/auth/api";
import { ordersApi } from "@/features/orders/api";
import { SkeletonPage } from "@/components/ui/misc";

/** Marketing/public shell — header, footer, language toggle. */
export function PublicShell() {
  return (
    <div className="flex min-h-screen flex-col bg-warm">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-brand-deep">
            <StoreIcon className="h-6 w-6" aria-hidden /> Dastarkhwan
          </Link>
          <nav className="hidden items-center gap-5 text-base md:flex" aria-label="Main">
            <Link to="/features" className="hover:text-brand">Features</Link>
            <Link to="/how-it-works" className="hover:text-brand">How it works</Link>
            <Link to="/pricing" className="hover:text-brand">Prices</Link>
            <Link to="/faq" className="hover:text-brand">Questions</Link>
            <Link to="/contact" className="hover:text-brand">Contact</Link>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/login" className="rounded-lg px-3 py-2 font-semibold text-brand">
              Sign in
            </Link>
            <Link to="/register" className="rounded-lg bg-brand px-4 py-2 font-semibold text-white">
              Start free
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm text-muted">
          <span>© Dastarkhwan — made for food businesses in Pakistan &amp; AJK.</span>
          <nav className="flex gap-4" aria-label="Footer">
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/contact">Contact</Link>
            <Link to="/platform/login">Staff sign in</Link>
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
    <div className="flex min-h-screen items-center justify-center bg-warm px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-5 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand text-white">
            <StoreIcon className="h-6 w-6" aria-hidden />
          </span>
          <span className="text-xl font-bold text-brand-deep">Dastarkhwan</span>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">
          <Outlet />
        </div>
      </div>
    </div>
  );
}

/** Storefront shell — the pages render their own shop header; this only
 *  provides the page frame so the storefront bundle stays self-contained. */
export function StorefrontShell() {
  return (
    <div className="min-h-screen bg-warm">
      <Outlet />
    </div>
  );
}

/** Tenant guard: no session → /login. While the silent refresh on load is
 *  still running the providers hold rendering, so a missing session here is
 *  final. */
export function RequireTenant({ children }: { children: React.ReactNode }) {
  if (!getTenantSession()) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

interface NavItem {
  to: string;
  labelKey: string;
  fallback: string;
  icon: LucideIcon;
  permission?: string | string[];
}

const NAV: NavItem[] = [
  { to: "/app", labelKey: "nav.dashboard", fallback: "Home", icon: Home },
  { to: "/app/orders", labelKey: "nav.orders", fallback: "Orders", icon: ClipboardList, permission: "orders.view" },
  { to: "/app/orders/new", labelKey: "nav.newOrder", fallback: "New order", icon: Plus, permission: ["orders.create", "sales.create"] },
  { to: "/app/kitchen", labelKey: "nav.kitchen", fallback: "Kitchen", icon: ClipboardList, permission: "kitchen.view" },
  { to: "/app/tables", labelKey: "nav.tables", fallback: "Tables", icon: LayoutGrid, permission: "tables.view" },
  { to: "/app/menu/products", labelKey: "nav.products", fallback: "Menu items", icon: BookOpen, permission: ["catalog.view", "products.view"] },
  { to: "/app/menu/builder", labelKey: "nav.menuBuilder", fallback: "Menu builder", icon: MenuIcon, permission: ["catalog.view", "products.view"] },
  { to: "/app/customers", labelKey: "nav.customers", fallback: "Customers", icon: Users, permission: "orders.view" },
  { to: "/app/reports", labelKey: "nav.reports", fallback: "Reports", icon: TrendingUp, permission: "orders.view" },
  { to: "/app/store", labelKey: "nav.store", fallback: "My shop", icon: StoreIcon, permission: "store.view" },
  { to: "/app/store/branches", labelKey: "nav.branches", fallback: "Branches", icon: LayoutGrid, permission: "store.view" },
  { to: "/app/store/storefront", labelKey: "nav.storefrontLook", fallback: "Shop look", icon: Palette, permission: "store.view" },
  { to: "/app/store/domains", labelKey: "nav.webAddress", fallback: "Web address", icon: Globe, permission: "store.view" },
  { to: "/app/team", labelKey: "nav.team", fallback: "Team", icon: Users, permission: ["tenants.members.read", "access.roles.read"] },
  { to: "/app/subscription", labelKey: "nav.subscription", fallback: "Plan & bills", icon: CreditCard, permission: "subscription.view" },
  { to: "/app/settings", labelKey: "nav.settings", fallback: "Settings", icon: SettingsIcon },
];

/** Permission-aware tenant shell: the navigation renders only what
 *  GET /access/me allows (owner sees everything). */
export function TenantShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can, isLoading } = usePermissions();

  // Session bootstrap: sign-in and silent refresh issue UNSCOPED tokens (no
  // tenant claim) by design, and every workspace API needs a tenant scope —
  // without this step a returning owner lands on a dashboard that can only
  // say "no shop yet" and a navigation with no permissions, even though they
  // have a business. Enter the default (else first) business automatically;
  // the Settings "Switch business" action remains for changing it later.
  const { isSignedIn } = useTenantSession();
  const myTenants = useMyTenants();
  const switchAttemptedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isSignedIn || getSessionTenantId()) return;
    const tenants = myTenants.data;
    if (!tenants || tenants.length === 0) return;
    const target = tenants.find((x) => x.isDefault) ?? tenants[0];
    if (!target?.tenantId || switchAttemptedFor.current === target.tenantId) return;
    switchAttemptedFor.current = target.tenantId;
    void switchTenant(target.tenantId)
      .then(() => queryClient.invalidateQueries())
      .catch(() => {
        switchAttemptedFor.current = null;
      });
  }, [isSignedIn, myTenants.data, queryClient]);
  const unread = useQuery({
    queryKey: ["orders", "notifications", "unread"],
    queryFn: ordersApi.unreadCount,
    enabled: can("orders.view"),
    refetchInterval: 30_000,
  });
  const visible = NAV.filter((item) => {
    if (!item.permission) return true;
    const perms = Array.isArray(item.permission) ? item.permission : [item.permission];
    return perms.some((p) => can(p));
  });
  const mobileItems = visible.filter((i) =>
    ["/app", "/app/orders", "/app/orders/new", "/app/menu/products", "/app/settings"].includes(i.to),
  );

  const signOut = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-warm">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-e border-line bg-surface md:flex" aria-label="Main menu">
        <div className="flex items-center gap-2 px-4 py-4 text-lg font-bold text-brand-deep">
          <StoreIcon className="h-6 w-6" aria-hidden /> Dastarkhwan
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2">
          {isLoading ? (
            <p className="px-3 py-2 text-sm text-muted">Loading…</p>
          ) : (
            visible.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/app"}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-touch items-center gap-2.5 rounded-lg px-3 text-base",
                    isActive ? "bg-brand-soft font-semibold text-brand-deep" : "hover:bg-brand-soft/60",
                  )
                }
              >
                <item.icon className="h-5 w-5" aria-hidden />
                {t(item.labelKey, item.fallback)}
                {item.to === "/app/orders" && (unread.data ?? 0) > 0 ? (
                  <span className="ms-auto rounded-full bg-danger px-2 text-xs font-bold text-white">{unread.data}</span>
                ) : null}
              </NavLink>
            ))
          )}
        </nav>
        <button
          type="button"
          onClick={() => void signOut()}
          className="m-2 flex min-h-touch items-center gap-2.5 rounded-lg px-3 text-start hover:bg-brand-soft/60"
        >
          <LogOut className="h-5 w-5" aria-hidden /> {t("nav.signOut", "Sign out")}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface px-4 md:hidden">
          <span className="flex items-center gap-2 font-bold text-brand-deep">
            <StoreIcon className="h-5 w-5" aria-hidden /> Dastarkhwan
          </span>
          <Link to="/app/notifications" className="relative rounded-lg p-2" aria-label="New order alerts">
            <Bell className="h-6 w-6" aria-hidden />
            {(unread.data ?? 0) > 0 ? (
              <span className="absolute -end-0.5 -top-0.5 rounded-full bg-danger px-1.5 text-xs font-bold text-white">{unread.data}</span>
            ) : null}
          </Link>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-24 pt-5 md:pb-8">
          <Outlet />
        </main>
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface md:hidden" aria-label="Quick menu">
          <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.max(mobileItems.length, 1)}, 1fr)` }}>
            {mobileItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/app"}
                className={({ isActive }) =>
                  cn("flex min-h-touchlg flex-col items-center justify-center gap-0.5 py-1 text-xs", isActive ? "font-semibold text-brand" : "text-muted")
                }
              >
                <item.icon className="h-5 w-5" aria-hidden />
                {t(item.labelKey, item.fallback)}
              </NavLink>
            ))}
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
      <h1 className="mb-2 text-2xl font-semibold">Something went wrong</h1>
      <p className="mb-5 text-muted">
        A new version of Dastarkhwan may have just been released. Reloading the page usually fixes this.
      </p>
      <button
        type="button"
        className="min-h-touch rounded-lg bg-brand px-5 font-semibold text-white"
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
      <h1 className="mb-2 text-2xl font-semibold">Page not found</h1>
      <p className="mb-5 text-muted">This page does not exist, or it may have moved.</p>
      <Link to={home} className="font-semibold text-brand">
        Go back home
      </Link>
    </div>
  );
}

import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { BellRing, ClipboardList, CreditCard, Plus, Store as StoreIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { ErrorState, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { useHasTenantScope, useMyTenants, usePermissions } from "@/lib/auth/useSession";
import { ApiProblem } from "@/lib/api/problem";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { ordersApi } from "./api";
import { zonedDayWindow } from "./model";

/** The dashboard answers "what needs attention?" first — new orders, orders
 *  waiting for an answer, whether the shop is open, whether the menu is live,
 *  and billing alerts — before any numbers. */
export default function DashboardPage() {
  const { can, access, canTenant } = usePermissions();
  const hasScope = useHasTenantScope();
  const myTenants = useMyTenants();
  // Brand-new user: signed in, no business yet, token unscoped. Tenant
  // queries must not fire (they only answer access.scope_required); the
  // setup card below is driven by the membership answer instead.
  const noTenantYet = myTenants.isSuccess && myTenants.data.length === 0;

  // Permission-true cards (owner directive 2026-12-10): shop/menu state is
  // for people who run the shop or menu; sales totals are for billing /
  // manager eyes, not every orders.view holder (waiter, kitchen). Queries
  // are gated the same way so unassigned roles never fire calls that 403.
  // Pre-setup (no access answer yet) the store probe still runs once a
  // tenant scope exists — its not-found answer drives the "finish setup"
  // card. Before any scope exists it must not run at all.
  const canSeeShopCard = canTenant(PERM.storeManage) || canTenant(PERM.catalogManage);
  const canSeeSales = can(PERM.ordersView) && (can(PERM.billingView) || can(PERM.tenantsMembersRead));
  const store = useQuery({
    queryKey: ["store"],
    queryFn: storeApi.getStore,
    enabled: hasScope && (!access || can(PERM.storeView)),
  });
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: canSeeShopCard && can(PERM.storeView),
  });
  // "Today" is the shop's day, not the UTC day (M14): branch timezone when
  // known, Asia/Karachi otherwise, converted to a UTC window for the API.
  const { fromUtc: from, toUtc: to } = zonedDayWindow(
    new Date(),
    branches.data?.items[0]?.timezone || "Asia/Karachi",
  );
  const menu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: canSeeShopCard && can(PERM.catalogView),
  });
  const unread = useQuery({
    queryKey: ["orders", "notifications", "unread"],
    queryFn: ordersApi.unreadCount,
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const newOrders = useQuery({
    queryKey: ["orders", "list", "dashboard-new"],
    queryFn: () => ordersApi.list({ status: "0", page: 1 }),
    enabled: can(PERM.ordersView),
    refetchInterval: visibleRefetchInterval(30_000),
  });
  // Active = Pending+Confirmed+Preparing+Ready, summed from each filtered
  // list's totalCount — never counted from one page (M13).
  const activeCounts = useQueries({
    queries: [0, 1, 2, 3].map((status) => ({
      queryKey: ["orders", "list", "dashboard-active", status],
      queryFn: () => ordersApi.list({ status: String(status), page: 1 }),
      enabled: can(PERM.ordersView),
      refetchInterval: visibleRefetchInterval(30_000),
    })),
  });
  const summary = useQuery({
    queryKey: ["orders", "reports", "summary", "today", from, to],
    queryFn: () => ordersApi.summary(from, to),
    enabled: canSeeSales,
  });
  const subAlerts = useQuery({
    queryKey: ["subscription", "alerts", "unread"],
    queryFn: subscriptionApi.alertsUnread,
    enabled: canTenant(PERM.subscriptionView),
  });
  const onboardingIncomplete = noTenantYet || store.isError || (store.data && !store.data.slug);
  // A brand-new user has no tenant yet, and a tenant who finished step 1 has
  // no store yet: GET /store answers access.scope_required / store.not_found
  // for those NORMAL pre-setup states. They must render as "not set up yet"
  // (the setup card above already offers Continue setup), never as a raw
  // server error on the dashboard.
  const storeNotSetUp =
    noTenantYet ||
    (store.isError &&
    store.error instanceof ApiProblem &&
    (store.error.code === "access.scope_required" || store.error.code === "store.not_found"));

  if ((store.isLoading || (!hasScope && myTenants.isLoading)) && !access) return <SkeletonPage />;

  const activeCount = activeCounts.reduce((sum, q) => sum + (q.data?.totalCount ?? 0), 0);
  const s = (summary.data ?? {}) as Record<string, unknown>;

  return (
    <div>
      <h1 className="mb-1 text-2xl font-semibold">Home</h1>
      <p className="mb-5 text-muted">Here is what needs your attention today.</p>

      {onboardingIncomplete ? (
        <div className="mb-5 rounded-xl border border-warning/50 bg-warning/10 p-5">
          <h2 className="mb-1 font-semibold">Finish setting up your restaurant</h2>
          <p className="mb-3 text-sm">A few steps are left before customers can order.</p>
          <Link to="/onboarding">
            <Button>Continue setup</Button>
          </Link>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {can(PERM.ordersView) ? (
          <Link to="/app/notifications" className="rounded-xl border border-line bg-surface p-5">
            <BellRing className="mb-2 h-7 w-7 text-brand" aria-hidden />
            <p className="text-3xl font-bold">{unread.data ?? 0}</p>
            <p className="text-muted">order alerts not seen yet</p>
          </Link>
        ) : null}
        {can(PERM.ordersView) ? (
          <Link to="/app/orders?status=0" className="rounded-xl border border-line bg-surface p-5">
            <ClipboardList className="mb-2 h-7 w-7 text-warning" aria-hidden />
            <p className="text-3xl font-bold">{newOrders.data?.totalCount ?? 0}</p>
            <p className="text-muted">orders waiting for your answer</p>
          </Link>
        ) : null}
        {can(PERM.ordersView) ? (
          <Link to="/app/orders" className="rounded-xl border border-line bg-surface p-5">
            <ClipboardList className="mb-2 h-7 w-7 text-info" aria-hidden />
            <p className="text-3xl font-bold">{activeCount}</p>
            <p className="text-muted">orders being worked on</p>
          </Link>
        ) : null}
        {canSeeShopCard || !access ? (
        <div className="rounded-xl border border-line bg-surface p-5">
          <StoreIcon className="mb-2 h-7 w-7 text-brand" aria-hidden />
          {storeNotSetUp ? (
            <>
              <p className="text-lg font-bold">No shop yet</p>
              <p className="text-muted">Finish setup to open your shop.</p>
            </>
          ) : store.isError ? (
            <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />
          ) : (
            <>
              <p className="text-lg font-bold">{store.data?.name ?? "…"}</p>
              <p className="text-muted">
                {(branches.data?.items ?? []).length} branch{(branches.data?.items ?? []).length === 1 ? "" : "es"} ·{" "}
                {menu.data ? (
                  menu.data.isPublished ? (
                    <Badge tone="success">Menu is live</Badge>
                  ) : (
                    <Badge tone="warning">Menu not live yet</Badge>
                  )
                ) : (
                  "Menu…"
                )}
              </p>
              {store.data ? (
                <a href={`/s/${store.data.slug}`} target="_blank" rel="noreferrer" className="mt-1 inline-block font-semibold text-brand">
                  See my shop as customers see it
                </a>
              ) : null}
            </>
          )}
        </div>
        ) : null}
        {canTenant(PERM.subscriptionView) ? (
          <Link to="/app/subscription" className="rounded-xl border border-line bg-surface p-5">
            <CreditCard className="mb-2 h-7 w-7 text-brand" aria-hidden />
            <p className="text-3xl font-bold">{subAlerts.data ?? 0}</p>
            <p className="text-muted">billing messages not read</p>
          </Link>
        ) : null}
        {canSeeSales && summary.data ? (
          <div className="rounded-xl border border-line bg-surface p-5">
            <p className="text-sm text-muted">Today so far</p>
            <p className="text-3xl font-bold">{pkr(Number(s.salesTotal ?? 0))}</p>
            <p className="text-muted">
              {String(s.totalOrders ?? 0)} orders · {pkr(Number(s.outstandingAmount ?? s.outstanding ?? 0))} still to collect
            </p>
          </div>
        ) : null}
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {can(PERM.ordersCreate) ? (
          <Link to="/app/orders/new">
            <Button size="lg">
              <Plus className="h-5 w-5" aria-hidden /> New order
            </Button>
          </Link>
        ) : null}
        {canTenant(PERM.catalogManage) ? (
          <Link to="/app/menu/products/new">
            <Button size="lg" variant="outline">
              <Plus className="h-5 w-5" aria-hidden /> Add a menu item
            </Button>
          </Link>
        ) : null}
        {can(PERM.kitchenView) ? (
          <Link to="/app/kitchen">
            <Button size="lg" variant="outline">Open kitchen screen</Button>
          </Link>
        ) : null}
      </div>
    </div>
  );
}

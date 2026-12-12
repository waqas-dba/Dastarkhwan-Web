import type { ReactNode } from "react";
import { visibleRefetchInterval } from "@/lib/polling";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { BellRing, CheckCircle2, ClipboardList, CreditCard, Plus, Store as StoreIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton, SkeletonPage } from "@/components/ui/misc";
import { ErrorState, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useHasTenantScope, useMyTenants, usePermissions } from "@/lib/auth/useSession";
import { ApiProblem } from "@/lib/api/problem";
import { storeApi } from "@/features/store-admin/api";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { ordersApi } from "./api";
import { zonedDayWindow } from "./model";

/** A count that is honest about its state: "…" while loading, "—" when the
 *  request failed. A failed or pending request must never read as "0". */
function shownCount(loading: boolean, failed: boolean, value: number | undefined): string {
  if (failed) return "—";
  if (loading || value === undefined) return "…";
  return String(value);
}

function StatCard({
  to,
  icon: Icon,
  iconClassName,
  value,
  label,
  note,
}: {
  to: string;
  icon: LucideIcon;
  iconClassName: string;
  value: string;
  label: string;
  note?: ReactNode;
}) {
  return (
    <Link to={to} className="rounded-xl border border-line bg-surface p-5 hover:border-brand">
      <Icon className={cn("mb-2 h-7 w-7", iconClassName)} aria-hidden />
      <p className="text-3xl font-bold">{value}</p>
      <p className="text-muted">{label}</p>
      {note ? <p className="mt-1 text-sm text-muted">{note}</p> : null}
    </Link>
  );
}

/** The dashboard answers "what needs attention?" first — a single banner for
 *  new orders waiting for an answer — then the orders being worked on,
 *  whether the shop is open, whether the menu is live, and billing alerts. */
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
  // Being worked on = Confirmed (1) + Preparing (2) + Ready (3), each taken
  // from its own filtered list's totalCount — never counted from one page
  // (M13). New orders (Pending, 0) are the banner above, so they are not
  // counted twice here.
  const activeCounts = useQueries({
    queries: [1, 2, 3].map((status) => ({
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

  const activeLoading = activeCounts.some((q) => q.isLoading);
  const activeFailed = activeCounts.some((q) => q.isError);
  const countAt = (index: number): number => activeCounts[index]?.data?.totalCount ?? 0;
  const accepted = countAt(0);
  const preparing = countAt(1);
  const ready = countAt(2);
  const activeCount = accepted + preparing + ready;
  const newCount = newOrders.data?.totalCount;
  const s = (summary.data ?? {}) as Record<string, unknown>;

  return (
    <div className="shift-dashboard">
      <header className="shift-dashboard-intro">
        <div><p className="section-kicker">Restaurant shift desk</p><h1 className="mb-1">Your shift</h1><p className="text-muted">See what is waiting, moving, and ready for handoff.</p></div>
        {can(PERM.ordersCreate) ? <Link to="/app/orders/new" className="shift-primary-action"><Plus aria-hidden /> New order</Link> : null}
      </header>

      {onboardingIncomplete ? (
        <div className="mb-5 rounded-xl border border-warning/50 bg-warning/10 p-5">
          <h2 className="mb-1 font-semibold">Finish setting up your restaurant</h2>
          <p className="mb-3 text-sm">A few steps are left before customers can order.</p>
          <Link to="/onboarding">
            <Button>Continue setup</Button>
          </Link>
        </div>
      ) : null}

      {can(PERM.ordersView) ? (
        newOrders.isError ? (
          <div className="mb-5">
            <ErrorState message={problemMessage(newOrders.error)} onRetry={() => void newOrders.refetch()} />
          </div>
        ) : newCount === undefined ? (
          <Skeleton className="mb-5 h-24 w-full" />
        ) : newCount > 0 ? (
          <section
            aria-label="New orders"
            className="shift-priority mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/50 bg-warning/10 p-5"
          >
            <div className="flex items-center gap-3">
              <BellRing className="h-8 w-8 shrink-0 text-warning" aria-hidden />
              <div>
                <p className="text-2xl font-bold">
                  {newCount} new order{newCount === 1 ? "" : "s"} waiting
                </p>
                <p className="text-sm">Open {newCount === 1 ? "it" : "them"} and tap Accept or Refuse.</p>
              </div>
            </div>
            <Link to="/app/orders?status=0">
              <Button size="lg">See new orders</Button>
            </Link>
          </section>
        ) : (
          <section
            aria-label="New orders"
            className="mb-5 flex items-center gap-3 rounded-xl border border-line bg-surface p-5"
          >
            <CheckCircle2 className="h-8 w-8 shrink-0 text-success" aria-hidden />
            <div>
              <p className="text-lg font-bold">No new orders right now</p>
              <p className="text-sm text-muted">This page checks for new orders every 30 seconds.</p>
            </div>
          </section>
        )
      ) : null}

      <div className="shift-dashboard-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {can(PERM.ordersView) ? (
          <StatCard
            to="/app/orders"
            icon={ClipboardList}
            iconClassName="text-info"
            value={shownCount(activeLoading, activeFailed, activeCount)}
            label="orders being worked on"
            note={
              activeLoading || activeFailed
                ? undefined
                : `Accepted ${accepted} · Being prepared ${preparing} · Ready ${ready}`
            }
          />
        ) : null}
        {can(PERM.ordersView) ? (
          <StatCard
            to="/app/notifications"
            icon={BellRing}
            iconClassName="text-brand"
            value={shownCount(unread.isLoading, unread.isError, unread.data)}
            label="order alerts not seen yet"
          />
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
          <StatCard
            to="/app/subscription"
            icon={CreditCard}
            iconClassName="text-brand"
            value={shownCount(subAlerts.isLoading, subAlerts.isError, subAlerts.data)}
            label="billing messages not read"
          />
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

      <div className="shift-quick-actions mt-6 flex flex-wrap gap-2">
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

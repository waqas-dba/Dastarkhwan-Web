import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useBlocker, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PERM } from "@/lib/permissions";
import { requirementMet } from "@/app/nav";
import { usePermissions } from "@/lib/auth/useSession";
import { qk } from "@/lib/api/queryKeys";
import { SkeletonPage } from "@/components/ui/misc";
import {
  AccessDeniedState,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  ScopeBanner,
  SectionCard,
  problemMessage,
} from "@/components/shared";
import { storeApi } from "./api";
import { BoundaryEditor } from "./BoundaryEditor";
import { BusinessSettings } from "./BusinessSettings";
import {
  STORE_TABS,
  storeTab,
  type StoreTabKey,
  type StoreTabPageProps,
} from "./storeTabs";
import { ShowMeHow } from "@/features/tutorials/Tutorials";

// Tab pages stay in their own files/chunks (snapshot pushes cannot
// delete files, and lazy tabs keep the workspace first paint light).
// Each is the same component its old route rendered, embedded.
const StoreOverviewPage = lazy(() => import("./StoreOverviewPage"));
const StorePage = lazy(() => import("./StorePage"));
const OnlineShopPage = lazy(() => import("./OnlineShopPage"));
const StorefrontThemePage = lazy(() => import("@/features/storefront-theme/StorefrontThemePage"));
const DomainsPage = lazy(() => import("@/features/domains/DomainsPage"));
const OrdersPaymentsPage = lazy(() => import("./OrdersPaymentsPage"));
const TablesQrPage = lazy(() => import("./TablesQrPage"));

/**
 * Store workspace (B2 Pattern A): one route, /app/store?tab=…, for what
 * used to be seven store routes plus the building boundary (was buried
 * in a branch) and the business identity (was buried in Advanced).
 * Branches keep their own routes.
 *
 * Unsaved edits: visited tabs stay mounted (hidden), so edits survive a
 * tab switch; switching away from a dirty tab warns first and keeps the
 * edits, and leaving the workspace with any dirty tab is blocked by the
 * usual leave dialog. Each tab keeps its own save boundary — there is
 * no fake "save everything".
 */
export default function StoreWorkspacePage() {
  const { can, canTenant } = usePermissions();
  const [params, setParams] = useSearchParams();
  const visibleTabs = STORE_TABS.filter((t) => requirementMet(can, canTenant, t.requirement));
  const requested = storeTab(params.get("tab"));
  const active: StoreTabKey | null =
    requested?.key ?? (visibleTabs[0]?.key ?? null);
  const activeVisible = !!active && visibleTabs.some((t) => t.key === active);

  const [visited, setVisited] = useState<StoreTabKey[]>(() => (active ? [active] : []));
  useEffect(() => {
    if (active && activeVisible)
      setVisited((v) => (v.includes(active) ? v : [...v, active]));
  }, [active, activeVisible]);

  const [dirtyTabs, setDirtyTabs] = useState<Partial<Record<StoreTabKey, boolean>>>({});
  const reportDirty = useCallback((tab: StoreTabKey, dirty: boolean) => {
    setDirtyTabs((prev) => (prev[tab] === dirty ? prev : { ...prev, [tab]: dirty }));
  }, []);
  const anyDirty = Object.values(dirtyTabs).some(Boolean);

  // Leaving the workspace with unsaved edits warns; moving between tabs
  // (same pathname, new ?tab=) never loses them, so it is not blocked.
  useEffect(() => {
    if (!anyDirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [anyDirty]);
  let blocker: ReturnType<typeof useBlocker> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks -- unconditional; throws only outside a data router (tests)
    blocker = useBlocker(
      ({ currentLocation, nextLocation }) =>
        anyDirty && nextLocation.pathname !== currentLocation.pathname,
    );
  } catch {
    blocker = null;
  }

  const [pendingTab, setPendingTab] = useState<StoreTabKey | null>(null);
  const tabRefs = useRef<Partial<Record<StoreTabKey, HTMLButtonElement | null>>>({});

  if (visibleTabs.length === 0) return <AccessDeniedState />;
  // Unknown ?tab= deep link: land on the first tab this person may open,
  // keeping other params (branchId) — never a dead end.
  if (params.get("tab") && !requested) {
    const next = new URLSearchParams(params);
    next.set("tab", visibleTabs[0]!.key);
    return <Navigate to={`/app/store?${next.toString()}`} replace />;
  }

  const goToTab = (key: StoreTabKey) => {
    const next = new URLSearchParams(params);
    next.set("tab", key);
    setParams(next);
  };
  const requestTab = (key: StoreTabKey) => {
    if (key === active) return;
    if (active && dirtyTabs[active]) setPendingTab(key);
    else goToTab(key);
  };
  const onTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = visibleTabs.length - 1;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = index === last ? 0 : index + 1;
    else if (e.key === "ArrowLeft") nextIndex = index === 0 ? last : index - 1;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = last;
    if (nextIndex === null) return;
    e.preventDefault();
    const tab = visibleTabs[nextIndex]!;
    tabRefs.current[tab.key]?.focus();
    requestTab(tab.key);
  };

  const renderTab = (key: StoreTabKey) => {
    const props: StoreTabPageProps = {
      embedded: true,
      onDirtyChange: (dirty) => reportDirty(key, dirty),
    };
    switch (key) {
      case "overview":
        return <StoreOverviewPage {...props} />;
      case "details":
        return <StorePage {...props} />;
      case "online":
        return <OnlineShopPage {...props} />;
      case "look":
        return <StorefrontThemePage {...props} />;
      case "domain":
        return <DomainsPage {...props} />;
      case "boundary":
        return <BoundaryTab {...props} />;
      case "orders-payments":
        return <OrdersPaymentsPage {...props} />;
      case "tables-qr":
        return <TablesQrPage {...props} />;
      case "business":
        return <BusinessTab {...props} />;
    }
  };

  const activeTab = STORE_TABS.find((t) => t.key === active);

  return (
    <div>
      <PageHeader
        title="Shop"
        subtitle="Your whole shop in one place — pick a tab. Each tab saves on its own."
      />
      <ShowMeHow section="store-settings" />
      <div
        role="tablist"
        aria-label="Shop settings"
        className="mb-4 flex gap-1 overflow-x-auto pb-1"
      >
        {visibleTabs.map((tab, index) => (
          <button
            key={tab.key}
            ref={(el) => {
              tabRefs.current[tab.key] = el;
            }}
            type="button"
            role="tab"
            id={`store-tab-${tab.key}`}
            aria-selected={tab.key === active}
            aria-controls={`store-panel-${tab.key}`}
            tabIndex={tab.key === active ? 0 : -1}
            onClick={() => requestTab(tab.key)}
            onKeyDown={(e) => onTabKeyDown(e, index)}
            className={`flex min-h-touch items-center whitespace-nowrap rounded-control px-3 font-medium sm:min-h-[38px] ${
              tab.key === active
                ? "bg-brand text-on-brand"
                : "border border-line bg-surface text-ink"
            }`}
          >
            {tab.label}
            {dirtyTabs[tab.key] ? (
              <span className="ms-1.5 text-xs font-semibold" aria-label="(unsaved changes)">
                • unsaved
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {activeTab?.wholeShop ? <ScopeBanner scope="shop" /> : null}

      {!activeVisible ? (
        <AccessDeniedState />
      ) : (
        visited
          .filter((key) => visibleTabs.some((t) => t.key === key))
          .map((key) => (
            <div
              key={key}
              role="tabpanel"
              id={`store-panel-${key}`}
              aria-labelledby={`store-tab-${key}`}
              hidden={key !== active}
            >
              <Suspense fallback={<SkeletonPage />}>{renderTab(key)}</Suspense>
            </div>
          ))
      )}

      <ConfirmDialog
        open={pendingTab !== null}
        title="You have unsaved changes here"
        body={`Your changes in ${activeTab?.label ?? "this tab"} are not saved yet. They will stay here while you look at another tab — come back to this tab to save them. Nothing is lost.`}
        confirmLabel="Switch tab — keep my changes"
        onClose={() => setPendingTab(null)}
        onConfirm={() => {
          const key = pendingTab;
          setPendingTab(null);
          if (key) goToTab(key);
        }}
      />
      {blocker && blocker.state === "blocked" ? (
        <ConfirmDialog
          open
          title="Leave without saving?"
          body="You have changes in Shop that are not saved yet. If you leave now, they will be lost."
          confirmLabel="Yes, leave"
          destructive
          onClose={() => blocker.reset?.()}
          onConfirm={() => blocker.proceed?.()}
        />
      ) : null}
    </div>
  );
}

/** Building boundary's home (UX-025): the store-owned boundary, edited
 *  here in Shop — the branch Address tab now only points here. The shop
 *  pin is the reference centre; branch pins do not move here. */
function BoundaryTab({ onDirtyChange }: StoreTabPageProps) {
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  if (store.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return (
      <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />
    );
  return (
    <SectionCard title="Building boundary">
      <BoundaryEditor
        canManage={canManage}
        branchLatitude={store.data.latitude ?? null}
        branchLongitude={store.data.longitude ?? null}
        onDirtyChange={onDirtyChange}
      />
    </SectionCard>
  );
}

/** Business identity's home (UX-011): the tenant/business name and
 *  status, out of the old Advanced fold, with downloads and activity. */
function BusinessTab({ onDirtyChange }: StoreTabPageProps) {
  return (
    <div>
      <p className="mb-4 text-sm text-muted">
        This is your business account with Dastarkhwan — customers don&apos;t see this. Customers
        see your shop name in Details &amp; pictures.
      </p>
      <BusinessSettings onDirtyChange={onDirtyChange} />
    </div>
  );
}

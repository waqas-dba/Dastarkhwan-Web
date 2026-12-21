import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Navigate, useBlocker, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PERM } from "@/lib/permissions";
import { requirementMet } from "@/app/nav";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { qk } from "@/lib/api/queryKeys";
import { SkeletonPage } from "@/components/ui/misc";
import {
  AccessDeniedState,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  SectionCard,
  problemMessage,
} from "@/components/shared";
import { Tabs } from "@/components/ui/tabs";
import { storeApi } from "./api";
import { BoundaryEditor } from "./BoundaryEditor";
import { BusinessSettings } from "./BusinessSettings";
import {
  groupedStoreTabs,
  STORE_TABS,
  TAX_SETTINGS_URL,
  storeTab,
  type StoreTabKey,
  type StoreTabPageProps,
} from "./storeTabs";

// Tab pages stay in their own files/chunks (snapshot pushes cannot
// delete files, and lazy tabs keep the workspace first paint light).
// Each is the same component its old route rendered, embedded.
const StoreOverviewPage = lazy(() => import("./StoreOverviewPage"));
const StorePage = lazy(() => import("./StorePage"));
const OnlineShopPage = lazy(() => import("./OnlineShopPage"));
const StorefrontThemePage = lazy(() => import("@/features/storefront-theme/StorefrontThemePage"));
const DomainsPage = lazy(() => import("@/features/domains/DomainsPage"));
const BranchesPage = lazy(() => import("./BranchesPage"));
const DeliverySettings = lazy(() =>
  import("@/features/delivery/DeliverySettings").then((m) => ({ default: m.DeliverySettings })),
);
const TablesQrPage = lazy(() => import("./TablesQrPage"));
const OrdersPaymentsPage = lazy(() => import("./OrdersPaymentsPage"));
const CustomerPoliciesPage = lazy(() => import("./CustomerPoliciesPage"));

const STOREFRONT_GROUP: StoreTabKey[] = ["online", "look", "domain", "policies"];
const TABLES_GROUP: StoreTabKey[] = ["tables-qr", "boundary"];

/**
 * Store setup workspace (2026-12-19 IA overhaul): each sidebar item opens
 * its own focused screen directly instead of crowding 10 unrelated tabs
 * into one horizontal strip. Only genuinely cohesive sub-screens share
 * inner tabs: Online storefront (Link & sharing · Look & colours · Custom
 * domain) and Tables & QR (Tables & QR · Building boundary).
 *
 * Unsaved edits: visited tabs stay mounted (hidden), so edits survive a
 * tab switch; switching away from a dirty tab warns first and keeps the
 * edits, and leaving the workspace with any dirty tab is blocked by the
 * usual leave dialog. Each tab keeps its own save boundary.
 */
export default function StoreWorkspacePage() {
  const { can, canTenant } = usePermissions();
  const branchCtx = useBranch();
  const [params, setParams] = useSearchParams();
  const visibleTabs = groupedStoreTabs(STORE_TABS.filter((t) => requirementMet(can, canTenant, t.requirement)));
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

  if (params.get("tab") === "orders-payments")
    return <Navigate to={TAX_SETTINGS_URL} replace />;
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
      case "policies":
        return <CustomerPoliciesPage {...props} />;
      case "boundary":
        return <BoundaryTab {...props} />;
      case "branches":
        return <BranchesPage />;
      case "delivery":
        return (
          <DeliverySettings
            embedded
            mode="all"
            initialBranchId={params.get("branchId") ?? undefined}
            onDirtyChange={props.onDirtyChange}
          />
        );
      case "tables-qr":
        return <TablesQrPage {...props} />;
      case "tax":
        return <OrdersPaymentsPage embedded mode="tax" onDirtyChange={props.onDirtyChange} />;
      case "business":
        return <BusinessTab {...props} />;
    }
  };

  const activeTab = STORE_TABS.find((t) => t.key === active);
  const editingBranchId = params.get("branchId") ?? branchCtx.selectedBranchId;
  const editingBranchName = editingBranchId
    ? branchCtx.branches.find((b) => b.branchId === editingBranchId)?.name
    : undefined;
  const scope =
    activeTab && !activeTab.wholeShop && editingBranchName && activeTab.key !== "branches"
      ? `Editing branch: ${editingBranchName}`
      : (activeTab?.scope ?? "Whole shop");

  // Focused sub-tabs ONLY for cohesive multi-view sections (never a 10-tab megastrip).
  const subTabKeys: StoreTabKey[] | null =
    active && STOREFRONT_GROUP.includes(active)
      ? STOREFRONT_GROUP
      : active && TABLES_GROUP.includes(active)
        ? TABLES_GROUP
        : null;
  const subTabs = subTabKeys
    ? visibleTabs.filter((t) => subTabKeys.includes(t.key))
    : [];
  const headerTitle =
    active && STOREFRONT_GROUP.includes(active)
      ? "Online storefront"
      : active && TABLES_GROUP.includes(active)
        ? "Tables & QR"
        : (activeTab?.label ?? "Shop overview");
  const headerSubtitle =
    active && STOREFRONT_GROUP.includes(active)
      ? "Your public shop link, look & colours, own web address, and privacy & terms."
      : active === "delivery"
        ? "Turn delivery on or off, set the flat fee, and manage delivery areas for each branch."
        : active === "tax"
          ? "Whole-shop tax, service charge, and large-discount approval limit."
          : active === "details"
            ? "Your shop's name, contacts, map pin, and pictures — customers see these online."
            : active === "business"
              ? "Your business account name, data downloads, and recent activity."
              : active && TABLES_GROUP.includes(active)
                ? "Set up table areas, tables, QR codes, and location checks."
                : active === "branches"
                  ? "Open a branch to edit its address, opening hours, payment ways, and team."
                  : active === "policies"
                    ? "Write and publish the Privacy Policy and Ordering Terms customers see for this shop."
                    : "See whether customers can order right now and finish anything missing.";

  return (
    <div>
      {active !== "branches" ? (
        <PageHeader
          title={headerTitle}
          subtitle={headerSubtitle}
          scope={scope}
        />
      ) : null}
      {subTabs.length > 1 ? (
        <Tabs
          idPrefix="store"
          label={`${headerTitle} sections`}
          variant="filled"
          className="mb-4"
          items={subTabs.map((tab) => ({
            value: tab.key,
            ariaLabel: dirtyTabs[tab.key] ? `${tab.label} (unsaved changes)` : tab.label,
            label: (
              <>
                {tab.label}
                {dirtyTabs[tab.key] ? (
                  <span className="ms-1.5 text-xs font-semibold">• unsaved</span>
                ) : null}
              </>
            ),
          }))}
          value={active ?? subTabs[0]!.key}
          onChange={requestTab}
        />
      ) : null}

      {!activeVisible ? (
        <AccessDeniedState />
      ) : (
        visited
          .filter((key) => visibleTabs.some((t) => t.key === key))
          .map((key) => (
            <div
              key={key}
              role={subTabs.length > 1 ? "tabpanel" : undefined}
              id={subTabs.length > 1 ? `store-panel-${key}` : undefined}
              aria-labelledby={subTabs.length > 1 ? `store-tab-${key}` : undefined}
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
        see your shop name in Profile.
      </p>
      <BusinessSettings onDirtyChange={onDirtyChange} />
    </div>
  );
}

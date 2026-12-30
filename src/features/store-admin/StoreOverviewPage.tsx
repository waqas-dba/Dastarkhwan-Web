import { useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
} from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  PageHeader,
  SectionCard,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { qk } from "@/lib/api/queryKeys";
import { enumName } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { catalogApi } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { planGateState } from "@/features/subscription/gate";
import { useNavVisibility } from "@/features/subscription/navVisibility";
import { navItemInOrdinaryNav } from "@/app/nav";
import { storeApi } from "./api";
import { BeforeYouOpen } from "./BeforeYouOpen";
import { checklistComplete, storeChecklist } from "./completeness";
import { shopPath } from "./shopAddress";
import { shopStatusWords } from "@/lib/shopStatus";
import type { StoreTabPageProps } from "./storeTabs";

const STORE_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;

/**
 * Store Overview (redesign P2): "Am I open, can customers order, what must
 * I fix?" — readiness first, then branch summary and shortcuts. No invented
 * KPIs: every fact comes from the store/branch/plan/menu reads.
 */
export default function StoreOverviewPage({ embedded = false }: StoreTabPageProps = {}) {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const navVisibility = useNavVisibility();
  // Quick links follow the same contextual rule as nav: known
  // not-included destinations are absent here too; unknown keeps them.
  const quickVisible = (entitlement?: string, grandfatheredBy?: "domains" | "deals") =>
    navItemInOrdinaryNav(
      { to: "", label: "", icon: undefined as never, home: "shop", entitlement, grandfatheredBy },
      navVisibility,
    );
  const { busy, guard } = useBusyGuard();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const mayReadPlan = canTenant(PERM.subscriptionView);
  const mayReadMenu = canTenant(PERM.catalogView);
  const plan = useQuery({
    queryKey: qk.subscriptionCurrent,
    queryFn: subscriptionApi.current,
    enabled: mayReadPlan,
    retry: false,
  });
  const defaultMenu = useQuery({
    queryKey: qk.defaultMenu,
    queryFn: catalogApi.getDefaultMenu,
    enabled: mayReadMenu,
    retry: false,
  });
  const menuDetail = useQuery({
    queryKey: qk.menu(defaultMenu.data?.id ?? ""),
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: mayReadMenu && !!defaultMenu.data?.id,
    retry: false,
  });
  // UX-010 open-now axis: hours of the branches that are switched on.
  const activeBranchIds = (branches.data?.items ?? [])
    .filter((b) => enumName(b.status, STORE_STATUS) === "Active")
    .map((b) => b.id);
  const branchHours = useQueries({
    queries: activeBranchIds.map((id) => ({
      queryKey: ["store", "hours", id],
      queryFn: () => storeApi.getHours(id),
      retry: false,
    })),
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"suspend" | "close" | null>(null);

  if (store.isLoading) return <SkeletonPage />;
  if (store.isError || !store.data)
    return <ErrorState message={problemMessage(store.error)} onRetry={() => void store.refetch()} />;

  const s = store.data;
  const statusName = enumName(s.status, STORE_STATUS);
  const shopLive = statusName === "Active" && s.isPublic;
  // A-03: loading/unreadable facts are "unknown" — never false-missing and
  // never silently ready (Start stays blocked until they are known).
  // Use the same entitlement rule as the shell banner and line below
  // (PastDue inside grace is still entitled).
  const planKnownActive =
    mayReadPlan && plan.isSuccess ? planGateState(plan.data) === "entitled" : null;
  const checklist = storeChecklist(s, branches.data?.items ?? [], {
    branchesKnown: branches.isSuccess,
    menuReady:
      defaultMenu.isSuccess && menuDetail.isSuccess
        ? !!defaultMenu.data?.isPublished && (menuDetail.data?.items.length ?? 0) > 0
        : defaultMenu.isError || menuDetail.isError
          ? "unknown"
          : defaultMenu.isSuccess && !defaultMenu.data
            ? false
            : "unknown",
    // M1: an unreadable plan is unknown and blocks Start, never omitted.
    planActive: planKnownActive === null ? "unknown" : planKnownActive,
  });
  const allReady = checklistComplete(checklist);
  const branchItems = branches.data?.items ?? [];
  const mainBranch = branchItems.find((b) => b.isMain);
  const openBranches = branchItems.filter((b) => enumName(b.status, STORE_STATUS) === "Active").length;
  // Q-11: backend verdicts, never device-clock recomputation.
  const hoursVerdicts = branchHours.map((q) =>
    q.isSuccess && q.data.status ? q.data.status.withinHours : null,
  );
  const statusPlanPaused = branchHours
    .map((q) => (q.isSuccess ? q.data.status?.planPaused : null))
    .find((v) => v !== null && v !== undefined);
  const withinHours =
    activeBranchIds.length === 0
      ? null
      : hoursVerdicts.some((v) => v === true)
        ? true
        : hoursVerdicts.every((v) => v === false)
          ? false
          : null;
  const statusWords = shopStatusWords({
    status: s.status,
    planPaused: statusPlanPaused ?? (planKnownActive === null ? undefined : !planKnownActive),
    withinHours,
    subject: "shop",
  });

  const run = (fn: () => Promise<unknown>, ok: string) =>
    guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        await fn();
        setMsg(ok);
        await queryClient.invalidateQueries({ queryKey: qk.store });
        await queryClient.invalidateQueries({ queryKey: qk.branches });
      } catch (e) {
        setErr(problemMessage(e));
      }
    });

  return (
    <div>
      <PageHeader
        embedded={embedded}
        scope={embedded ? undefined : "Whole shop"}
        title={s.name}
        subtitle={
          statusWords.key === "closed-forever"
            ? statusWords.helper
            : shopLive && (statusWords.key === "open-now" || statusWords.key === "open-hours-unknown")
              ? `Customers see your shop at /s/${s.slug}`
              : `${statusWords.helper}${s.isPublic && statusName === "Active" ? ` Customers see your shop at /s/${s.slug}.` : ""}`
        }
        action={
          shopLive ? (
            <a href={shopPath(s.slug)} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "outline" })}>
              <ExternalLink className="h-5 w-5" aria-hidden /> See my shop as customers see it
            </a>
          ) : undefined
        }
      />
      {msg ? (
        <div className="mb-4">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}

      <SectionCard title="Shop status" ariaLabel="Shop status">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={statusWords.tone}>{statusWords.label}</Badge>
          <span className="text-sm text-muted">
            {statusWords.helper}{" "}
            {s.isPublic ? "Customers can see the shop online (when it is open)." : "The shop is hidden from customers online."}
          </span>
        </div>
        {branches.isLoading ? (
          <p className="mt-3 text-sm text-muted" role="status">Loading branches…</p>
        ) : branches.isError ? (
          <div className="mt-3">
            <ErrorState message={problemMessage(branches.error)} onRetry={() => void branches.refetch()} />
          </div>
        ) : (
          <p className="mt-3 text-base text-ink">
            {branchItems.length === 0
              ? "No branches yet."
              : `${openBranches} of ${branches.data?.branchCount ?? branchItems.length} branch${
                  (branches.data?.branchCount ?? branchItems.length) === 1 ? "" : "es"
                } set to open${mainBranch ? ` · Main branch: ${mainBranch.name}` : ""}${
                  branches.data && !branches.data.isUnlimited && branches.data.branchLimit != null
                    ? ` · Plan allows ${branches.data.branchLimit}`
                    : ""
                }`}
          </p>
        )}
        {(() => {
          const done = checklist.filter((i) => i.done).length;
          const unknown = checklist.filter((i) => i.unknown).length;
          // Denominator is only what could be checked: unknown items
          // are named separately, never implied not-done.
          const checked = checklist.length - unknown;
          return (
            <div className="mt-3">
              <p className="text-sm font-semibold text-ink" role="status">
                {checked > 0
                  ? `Shop setup: ${done} of ${checked} checked done`
                  : "Shop setup: could not be checked yet"}
                {unknown > 0 && checked > 0 ? ` · ${unknown} could not be checked` : ""}
                {checked > 0 && done === checked && unknown === 0
                  ? " — everything needed is ready."
                  : ""}
              </p>
              <div
                role="progressbar"
                aria-label="Shop setup progress"
                aria-valuemin={0}
                aria-valuemax={Math.max(checked, 1)}
                aria-valuenow={done}
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-line"
              >
                <div
                  className="h-full rounded-full bg-brand"
                  style={{ width: checked > 0 ? `${Math.round((done / checked) * 100)}%` : "0%" }}
                />
              </div>
            </div>
          );
        })()}
        {branches.data?.isOverLimit ? (
          <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
            Your branches still work. Choose a bigger plan to add more.{" "}
            <Link className="font-semibold underline" to="/app/subscription">
              See plans
            </Link>
          </p>
        ) : null}
      </SectionCard>

      {statusName === "Draft" || statusName === "Suspended" ? (
        <BeforeYouOpen
          items={checklist}
          setupHref="/onboarding"
          setupLabel="Open setup wizard"
          onRetry={() => {
            void branches.refetch();
            if (mayReadPlan) void plan.refetch();
            if (mayReadMenu) {
              void defaultMenu.refetch();
              void menuDetail.refetch();
            }
          }}
        />
      ) : null}

      {canManage ? (
        <ShopTaskHub
          quickVisible={quickVisible}
          profileState={s.isPublic ? "Customers can see the shop online" : "Hidden from customers online"}
          branchesState={
            branches.isSuccess
              ? `${openBranches} of ${branches.data?.branchCount ?? branchItems.length} set to open`
              : branches.isError
                ? "Could not check"
                : undefined
          }
          shopLinkState={`/s/${s.slug}`}
          taxState={`Tax ${s.taxRatePercent}% · Service charge ${s.serviceChargeRatePercent}%`}
        />
      ) : null}

      {canManage && statusName === "Active" && !s.isPublic && quickVisible("store.digital_menu") ? (
        <SectionCard title="Your shop is hidden from customers" ariaLabel="Show shop online">
          <p className="mb-3 text-sm text-muted">
            Your shop is open, but customers cannot see it online yet.
          </p>
          <Link to="/app/store?tab=online" className={buttonClasses({ size: "compact" })}>
            Open Shop link & sharing
          </Link>
        </SectionCard>
      ) : null}

      {canManage && statusName !== "Closed" ? (
        <section className="rounded-card border border-danger/40 bg-surface p-4" aria-label="Open, pause or close">
          <h2 className="mb-2 text-base font-semibold">Open, pause or close</h2>
          <p className="mb-4 text-sm text-muted">
            Pausing hides the shop until you restart it. Closing is permanent.
          </p>
          <div className="flex flex-wrap gap-2">
            {statusName === "Draft" ? (
              <Button
                disabled={!allReady || busy}
                onClick={() => {
                  void run(() => storeApi.lifecycle("activate"), "Your shop is now open for customers.");
                }}
              >
                {busy ? "Please wait…" : "Start shop"}
              </Button>
            ) : null}
            {statusName === "Suspended" ? (
              <Button disabled={!allReady || busy} onClick={() => void run(() => storeApi.lifecycle("reactivate"), "Your shop is open again.")}>
                {busy ? "Please wait…" : "Re-open shop"}
              </Button>
            ) : null}
            {statusName === "Active" ? (
              <Button variant="outline" disabled={busy} onClick={() => setConfirm("suspend")}>
                Pause shop
              </Button>
            ) : null}
            <Button variant="destructive" disabled={busy} onClick={() => setConfirm("close")}>
              Close shop forever
            </Button>
          </div>
          {(statusName === "Draft" || statusName === "Suspended") && !allReady ? (
            <p className="mt-2 text-sm text-muted" role="status">
              {checklist.some((i) => !i.done && !i.unknown)
                ? "Finish the Needed steps in “Before you open” first."
                : "Some checks could not be read — tap Retry in “Before you open”. Start stays off until they can be checked."}
            </p>
          ) : null}
        </section>
      ) : null}

      <ConfirmDialog
        open={confirm === "suspend"}
        title="Pause your shop?"
        body="Customers will not see your shop or be able to order until you start it again."
        confirmLabel="Pause shop"
        busy={busy}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => storeApi.lifecycle("suspend"), "Your shop is paused by you.");
        }}
      />
      <ConfirmDialog
        open={confirm === "close"}
        title="Close your shop forever?"
        body="This cannot be undone. Your shop, menu and ordering will stop permanently."
        confirmLabel="Close forever"
        destructive
        typed="CLOSE"
        busy={busy}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => storeApi.lifecycle("close"), "Your shop is closed.");
        }}
      />
    </div>
  );
}

/** UX-SM-01 SM-02A task hub: every shop destination has a visible,
 *  labelled home here (the sidebar keeps only Shop overview +
 *  Branches). Rows the known plan does not include are absent;
 *  unknown verdicts keep rows. Tax & charges and Customer policies
 *  have no plan key and never show a not-in-plan state. State words
 *  come only from data this page already loaded. */
function ShopTaskHub({
  quickVisible,
  profileState,
  branchesState,
  shopLinkState,
  taxState,
}: {
  quickVisible: (entitlement?: string, grandfatheredBy?: "domains" | "deals") => boolean;
  profileState?: string;
  branchesState?: string;
  shopLinkState?: string;
  taxState?: string;
}) {
  const groups: {
    title: string;
    rows: { label: string; scope: string; to: string; state?: string; show: boolean }[];
  }[] = [
    {
      title: "Shop details",
      rows: [
        { label: "Shop profile", scope: "Whole shop", to: "/app/store?tab=details", state: profileState, show: true },
        { label: "Business account", scope: "Whole business", to: "/app/store?tab=business", show: true },
      ],
    },
    {
      title: "Branches",
      rows: [
        { label: "Branches", scope: "Each branch separately", to: "/app/store?tab=branches", state: branchesState, show: true },
      ],
    },
    {
      title: "Selling online",
      rows: [
        { label: "Shop link & sharing", scope: "Whole shop", to: "/app/store?tab=online", state: shopLinkState, show: quickVisible("store.digital_menu") },
        { label: "Look & colours", scope: "Whole shop", to: "/app/store?tab=look", show: quickVisible("storefront.customization") },
        { label: "Own web address", scope: "Whole shop", to: "/app/store?tab=domain", show: quickVisible("store.custom_domain", "domains") },
        { label: "Customer policies", scope: "Whole shop", to: "/app/store?tab=policies", state: "Privacy, terms and other customer policies", show: true },
      ],
    },
    {
      title: "Delivery, tables and money",
      rows: [
        { label: "Delivery settings", scope: "Per branch", to: "/app/store?tab=delivery", show: quickVisible("ordering.delivery") },
        { label: "Tables & QR codes", scope: "Per branch", to: "/app/store?tab=tables-qr", show: quickVisible("ordering.dine_in") },
        { label: "Building area", scope: "Whole shop", to: "/app/store?tab=boundary", state: "One area for every branch", show: quickVisible("ordering.dine_in") },
        { label: "Tax & charges", scope: "Whole shop", to: "/app/store?tab=tax", state: taxState, show: true },
      ],
    },
  ];
  return (
    <>
      {groups.map((group) => {
        const rows = group.rows.filter((r) => r.show);
        if (rows.length === 0) return null;
        return (
          <SectionCard key={group.title} title={group.title} ariaLabel={group.title}>
            <ul className="divide-y divide-line">
              {rows.map((row) => (
                <li key={row.label}>
                  <Link
                    to={row.to}
                    className="flex min-h-touch flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-start hover:bg-brand-soft/40 lg:min-h-control"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-semibold text-brand">{row.label}</span>
                      {row.state ? (
                        <span className="block text-label font-normal text-muted">{row.state}</span>
                      ) : null}
                    </span>
                    <span className="text-caption font-semibold text-muted">{row.scope}</span>
                    <span aria-hidden className="text-muted">›</span>
                  </Link>
                </li>
              ))}
            </ul>
          </SectionCard>
        );
      })}
    </>
  );
}

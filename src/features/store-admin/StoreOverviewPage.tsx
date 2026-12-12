import { useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bike,
  ExternalLink,
  LayoutGrid,
  Palette,
  QrCode,
  ReceiptText,
  Store as StoreIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  PageHeader,
  ScopeBanner,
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
import { storeApi } from "./api";
import { BeforeYouOpen } from "./BeforeYouOpen";
import { checklistComplete, storeChecklist } from "./completeness";
import { shopPath } from "./shopAddress";

const STORE_STATUS = ["Draft", "Active", "Suspended", "Closed"] as const;
const STATUS_WORDS: Record<string, string> = {
  Draft: "Not open yet",
  Active: "Open",
  Suspended: "Paused",
  Closed: "Closed forever",
};

/**
 * Store Overview (redesign P2): "Am I open, can customers order, what must
 * I fix?" — readiness first, then branch summary and shortcuts. No invented
 * KPIs: every fact comes from the store/branch/plan/menu reads.
 */
export default function StoreOverviewPage() {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const canManage = canTenant(PERM.storeManage);
  const { busy, guard } = useBusyGuard();
  const store = useQuery({ queryKey: qk.store, queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: qk.branches, queryFn: storeApi.listBranches });
  const mayReadPlan = canTenant(PERM.subscriptionView);
  const plan = useQuery({
    queryKey: qk.subscriptionCurrent,
    queryFn: subscriptionApi.current,
    enabled: mayReadPlan,
    retry: false,
  });
  const defaultMenu = useQuery({
    queryKey: qk.defaultMenu,
    queryFn: catalogApi.getDefaultMenu,
    retry: false,
  });
  const menuDetail = useQuery({
    queryKey: qk.menu(defaultMenu.data?.id ?? ""),
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data?.id,
    retry: false,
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
  const planStatus = plan.data?.status;
  // A-03: loading/unreadable facts are "unknown" — never false-missing and
  // never silently ready (Start stays blocked until they are known).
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
    planActive: !mayReadPlan
      ? "unknown"
      : plan.isSuccess
        ? planStatus === 1 || planStatus === 2 || planStatus === "Trialing" || planStatus === "Active"
        : "unknown",
  });
  const allReady = checklistComplete(checklist);
  const branchItems = branches.data?.items ?? [];
  const mainBranch = branchItems.find((b) => b.isMain);
  const openBranches = branchItems.filter((b) => enumName(b.status, STORE_STATUS) === "Active").length;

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

  const shortcuts = [
    { to: "/app/store/details", label: "Shop details", hint: "Name, pictures, phone and WhatsApp", icon: StoreIcon },
    { to: "/app/store/branches", label: "Branches", hint: "Address, opening time, ways to order", icon: LayoutGrid },
    { to: "/app/store/tables-qr", label: "Tables & QR", hint: "Table areas, tables and QR codes", icon: QrCode },
    { to: "/app/store/orders-payments", label: "Orders & payments", hint: "Tax, service charge and how customers pay", icon: ReceiptText },
    { to: "/app/delivery?tab=settings", label: "Delivery", hint: "Delivery on/off, fee and area per branch", icon: Bike },
    { to: "/app/store/online", label: "Your online shop", hint: "Shop look, web address and sharing", icon: Palette },
  ];

  return (
    <div>
      <PageHeader
        title={s.name}
        subtitle={
          shopLive
            ? `Customers see your shop at /s/${s.slug}`
            : statusName === "Closed"
              ? "This shop is closed."
              : statusName === "Suspended"
                ? "Your shop is paused — customers cannot see it or order."
                : `Your shop is not open to customers yet. When you start it, customers will see it at /s/${s.slug}`
        }
        action={
          shopLive ? (
            <a href={shopPath(s.slug)} target="_blank" rel="noreferrer">
              <Button variant="outline">
                <ExternalLink className="h-5 w-5" aria-hidden /> See my shop as customers see it
              </Button>
            </a>
          ) : undefined
        }
      />
      <ScopeBanner scope="shop" />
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
          <Badge tone={statusName === "Active" ? "success" : statusName === "Closed" ? "danger" : "warning"}>
            {STATUS_WORDS[statusName] ?? statusName}
          </Badge>
          <span className="text-sm text-muted">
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
                } open${mainBranch ? ` · Main branch: ${mainBranch.name}` : ""}${
                  branches.data && !branches.data.isUnlimited && branches.data.branchLimit != null
                    ? ` · Plan allows ${branches.data.branchLimit}`
                    : ""
                }`}
          </p>
        )}
        {branches.data?.isOverLimit ? (
          <p className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="alert">
            Your plan now allows fewer branches than you have. Your branches keep working — nothing was
            deleted — but you cannot add more until you upgrade.{" "}
            <Link className="font-semibold underline" to="/app/subscription">
              See plans
            </Link>
          </p>
        ) : null}
      </SectionCard>

      {statusName === "Draft" || statusName === "Suspended" ? <BeforeYouOpen items={checklist} /> : null}

      <SectionCard title="Manage your shop" ariaLabel="Manage your shop">
        <ul className="grid gap-2 sm:grid-cols-2">
          {shortcuts.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                className="flex min-h-touch items-start gap-3 rounded-xl border border-line p-4 hover:bg-brand-soft/60"
              >
                <item.icon className="mt-0.5 h-6 w-6 shrink-0 text-brand" aria-hidden />
                <span>
                  <span className="block font-semibold text-ink">{item.label}</span>
                  <span className="block text-sm text-muted">{item.hint}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </SectionCard>

      {canManage && statusName !== "Closed" ? (
        <section className="rounded-xl border border-danger/40 bg-surface p-5" aria-label="Open, pause or close">
          <h2 className="mb-2 text-lg font-semibold">Open, pause or close</h2>
          <p className="mb-4 text-sm text-muted">
            Pausing hides your shop from customers until you start it again. Closing the shop is final.
          </p>
          <div className="flex flex-wrap gap-2">
            {statusName === "Draft" ? (
              <Button
                disabled={!allReady || busy}
                onClick={() => {
                  if (s.businessType == null) {
                    setErr("Choose the kind of business in Shop details and save — your shop cannot open for orders without it.");
                    return;
                  }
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
            <p className="mt-2 text-sm text-muted">Finish the “Before you open” list above first — then this button opens.</p>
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
          void run(() => storeApi.lifecycle("suspend"), "Your shop is paused.");
        }}
      />
      <ConfirmDialog
        open={confirm === "close"}
        title="Close your shop forever?"
        body="This cannot be undone. Your shop, menu and ordering will stop permanently."
        confirmLabel="Close forever"
        destructive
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

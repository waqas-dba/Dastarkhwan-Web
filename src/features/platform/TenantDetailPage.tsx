import { useEffect, useState } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, SectionCard, Alert } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Building2, History, LayoutDashboard, ReceiptText, Wallet, type LucideIcon } from "lucide-react";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { FULFILLMENT_STATUS, ORDER_STATUS, ORDER_TYPE, PAYMENT_STATUS } from "@/lib/enums";
import { formatDate, formatDateTime } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { enumName } from "@/lib/utils";
import {
  deleteTenant, getTenant, getTenantInvoices, getTenantOrder, getTenantOrders,
  listAllPlatformDomains, listSubscriptionAuditPage, tenantLifecycle,
  type TenantLifecycleAction,
} from "./api";
import {
  SUBSCRIPTION_OPERATION_OPTIONS,
  subscriptionOperationLabel,
} from "./auditLabels";
import {
  domainStatusView, isPayableInvoice, shortId, subscriptionStatusName, tenantLifecycleActions,
} from "./contract";
import { P, usePlatformAccess } from "./platformAccess";
import { Feedback, errText, num, pick, str } from "./shared";
import TenantDetailBilling, {
  visibleSubscriptionSections, type Notify, type SubscriptionSection,
} from "./TenantDetailBilling";
import TenantCommissionCard from "./TenantCommissionCard";
import { listCommissionStatements } from "./commission";
import { useT } from "@/lib/messages/messages";
import { platformMessages, PLATFORM_HELP, type PlatformKey } from "@/lib/messages/platform";

/**
 * Platform tenant detail as a tabbed workspace (B4, UX-015): Overview /
 * Store & branches / Subscription / Orders (support) /
 * Activity & Audit, replacing the old 9-card scroll where feedback landed
 * off-screen. Rules that shape this page:
 *  - Per-tab lazy queries: only the tenant summary loads up front (header,
 *    badges, Overview). Orders, invoices/plans/features, domains and audit
 *    fetch when their tab is first opened, then stay mounted (hidden) so
 *    form state and in-tab feedback survive tab switches.
 *  - Feedback renders inside the tab that produced it.
 *  - Permission-true per tab and action: support-read sees the read views;
 *    lifecycle needs tenants.manage_status, delete tenants.delete,
 *    subscription money work platform.subscriptions.manage, and the
 *    Activity tab exists only with platform.subscriptions.audit. No tab
 *    fires a request its role cannot use. No impersonation anywhere.
 *  - The active tab lives in ?tab= so a tab can be deep-linked and the
 *    browser Back button walks tabs before leaving the page. Inside
 *    Subscription, the secondary section lives in ?section=
 *    (plan/billing/commission/features, e.g.
 *    ?tab=subscription&section=plan); old links without it land on
 *    Plan, and the store/subscription tab aliases keep working.
 *  - Back to the tenant list preserves list search/filter/page (UX-067):
 *    the list keeps its state in its own URL and passes that URL here in
 *    router state; a direct visit falls back to the plain list.
 */

type TabId = "overview" | "business" | "billing" | "orders" | "activity";

const TAB_LABEL_KEY: Record<TabId, PlatformKey> = {
  overview: "tab.overview",
  business: "tab.storeBranches",
  billing: "tab.subscription",
  orders: "tab.ordersSupport",
  activity: "tab.activityAudit",
};

const TAB_ICONS: Record<TabId, LucideIcon> = {
  overview: LayoutDashboard, business: Building2, billing: Wallet,
  orders: ReceiptText, activity: History,
};

const LIFECYCLE_LABEL: Record<string, string> = {
  activate: "Activate business",
  suspend: "Suspend business",
  archive: "Archive business",
  restore: "Restore business",
  delete: "Delete tenant",
};

/** Whitelist support details from the full order contract. Customer contact,
 * delivery address, free-text notes, payment references, and actor IDs stay
 * out of the platform screen; support can still see the order's work state. */
function SafeOrderSupportDetails({ data }: { data: Record<string, unknown> }) {
  const items = Array.isArray(data.items) ? data.items as Record<string, unknown>[] : [];
  const total = num(pick(data, "total"));
  const paid = num(pick(data, "amountPaid"));
  const currency = str(pick(data, "currency"));
  return (
    <div className="mt-3 rounded-card border border-line bg-page p-4">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Support view · customer details hidden</p>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-3"><dt className="text-muted">Order status</dt><dd className="font-medium">{enumName(pick(data, "status"), ORDER_STATUS) || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Payment status</dt><dd className="font-medium">{enumName(pick(data, "paymentStatus"), PAYMENT_STATUS) || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Order type</dt><dd className="font-medium">{enumName(pick(data, "orderType"), ORDER_TYPE) || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Fulfilment</dt><dd className="font-medium">{enumName(pick(data, "fulfillmentStatus"), FULFILLMENT_STATUS) || "—"}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Total</dt><dd className="font-medium">{money(total, currency === "—" ? undefined : currency)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Paid</dt><dd className="font-medium">{money(paid, currency === "—" ? undefined : currency)}</dd></div>
      </dl>
      <h3 className="mb-2 mt-4 text-sm font-semibold">Items in the order</h3>
      {items.length === 0 ? <p className="text-sm text-muted">No item details were returned.</p> : (
        <ul className="divide-y divide-line/70">
          {items.map((item, index) => (
            <li key={str(pick(item, "id")) === "—" ? index : str(pick(item, "id"))} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm">
              <span className="font-medium">{str(pick(item, "productName", "name"))}{pick(item, "variantName") ? ` · ${str(pick(item, "variantName"))}` : ""} <span className="font-normal text-muted">× {str(pick(item, "quantity"))}</span></span>
              <span>{money(num(pick(item, "lineTotal")), currency === "—" ? undefined : currency)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Delete-tenant confirmation to the erasure page's standard (UX-014;
 * ErasurePage identity echo + scope + typed + reason): the business is
 * echoed back by name and shop address, the deletion scope is listed
 * (verified against the backend purge: tenant/settings/members/access,
 * store+slug, catalog, orders/customers, delivery, COD payments go;
 * subscription billing records and the audit trail stay), the admin must
 * type the shop address (business name when there is no store) exactly,
 * and a reason is required before the delete button unlocks. Wording is
 * deliberately unlike Suspend/Archive: this is permanent, nothing is
 * restored afterwards. A failed delete keeps this dialog open with the
 * error inside it, where the admin is looking. It lives in the Overview
 * danger section, never beside routine actions (B4).
 *
 * The reason is sent with the DELETE and recorded in the platform audit
 * detail ("deleted; reason: …"), like suspend/archive reasons.
 */
function DeleteTenantDialog({
  open, tenantName, slug, busy, error, onClose, onConfirm,
}: {
  open: boolean;
  tenantName: string;
  slug: string | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  // Fresh gate every time the dialog opens — a typed echo from an earlier
  // open must never unlock a later one.
  useEffect(() => {
    if (open) { setTyped(""); setReason(""); }
  }, [open ]);
  const echo = slug ?? tenantName;
  const echoOk = typed.trim() === echo;
  const reasonOk = reason.trim().length > 0;
  return (
    <Dialog
      open={open}
      onClose={busy ? () => {} : onClose}
      title={`Delete "${tenantName}" permanently?`}
      size="sm"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" className="flex-1" disabled={busy} onClick={onClose}>
            Go back
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={!echoOk || !reasonOk || busy}
            onClick={() => onConfirm(reason.trim())}
          >
            {busy ? "Deleting…" : `Delete "${tenantName}" permanently`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm leading-snug text-ink">
        <p>
          You are about to permanently delete the archived business{" "}
          <strong>"{tenantName}"</strong>
          {slug ? <> (shop address <span className="font-mono text-xs">{slug}</span>)</> : null}.
          This is not suspending or archiving — afterwards there is nothing to restore.
        </p>
        <div>
          <p className="font-semibold">What will be removed:</p>
          <ul className="mt-1 list-disc space-y-1 ps-5">
            <li>The business account, its settings, staff memberships and access roles.</li>
            <li>
              The store and its branches
              {slug ? <> — the shop address <span className="font-mono text-xs">{slug}</span> is released and can be reused</> : null}.
            </li>
            <li>The menu, orders, customer details, delivery records and order payment records.</li>
            <li>
              Its subscription. Invoice and subscription payment records are kept for the
              books where they exist, and the platform audit record of this deletion stays.
            </li>
          </ul>
          <p className="mt-2 font-semibold">This cannot be undone.</p>
        </div>
        <Field
          label="Why is this business being deleted?"
          htmlFor="td-delete-reason"
          helper="Required. It is recorded in the platform audit trail with this deletion (500 characters at most)."
        >
          <Textarea
            id="td-delete-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Field
          label={slug ? `Type the shop address "${slug}" to confirm` : `Type the business name "${tenantName}" to confirm`}
          htmlFor="td-delete-echo"
          error={typed.trim() && !echoOk ? `That does not match "${echo}" — check it and type it exactly.` : undefined}
        >
          <Input
            id="td-delete-echo"
            value={typed}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
        {error ? (
          <p role="alert" className="rounded-control bg-danger/10 px-3 py-2 font-medium text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

export default function TenantDetailPage() {
  const t = useT(platformMessages);
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const { can } = usePlatformAccess();
  const canSubs = can(P.subscriptionsManage);
  const canCommission = can(P.commissionManage);
  const canSupport = can(P.supportRead);
  // BILL-09 P1.2: commission key without support read. The backend
  // tenant-detail endpoint is support.read-only, so this landing
  // never fires it (nor orders/domains/invoices): it renders the
  // commission card alone, whose endpoints authorize the commission
  // key. Branch names come from the commission branch directory
  // (BILL-11, either money key), not the support read. Support data
  // stays gated exactly as before.
  const commissionOnly = !canSupport && canCommission;
  const canLifecycle = can(P.tenantsManageStatus);
  const canDeleteTenant = can(P.tenantsDelete);
  const canAudit = can(P.subscriptionsAudit);

  const tabs: TabId[] = canAudit
    ? ["overview", "business", "billing", "orders", "activity"]
    : ["overview", "business", "billing", "orders"];
  const rawTab = searchParams.get("tab");
  const rawSection = searchParams.get("section");
  const validSection: SubscriptionSection | null =
    rawSection === "plan" || rawSection === "billing"
      || rawSection === "commission" || rawSection === "features"
      ? rawSection
      : null;
  // The shown section is permission-true: a section the role cannot
  // open falls back to Plan (the URL is normalized to match below).
  const openableSections = visibleSubscriptionSections(canSubs, canCommission);
  const section: SubscriptionSection =
    validSection && openableSections.includes(validSection) ? validSection : "plan";
  const requestedTab = (rawTab === "store" ? "business" : rawTab === "subscription" ? "billing" : rawTab) as TabId | null;
  const tab: TabId = requestedTab && tabs.includes(requestedTab)
    ? requestedTab
    : !rawTab && validSection
      ? "billing"
      : "overview";
  // Normalize the URL (replace, so Back does not revisit the bad
  // link) to the section actually shown: an unopenable or invalid
  // section never stays in the address bar claiming another screen,
  // and a section param outside Subscription is dropped. An invalid
  // section with no tab does not force Subscription open.
  useEffect(() => {
    const params = new URLSearchParams(searchParams);
    let changed = false;
    if (commissionOnly) {
      if (rawTab !== null && rawTab !== "billing" && rawTab !== "subscription") {
        params.set("tab", "billing");
        changed = true;
      }
      if (rawSection !== null && rawSection !== "commission") {
        params.set("section", "commission");
        changed = true;
      }
    } else if (tab === "billing") {
      if (rawSection !== section) {
        params.set("section", section);
        changed = true;
      }
    } else if (rawSection !== null) {
      params.delete("section");
      changed = true;
    }
    if (changed) setSearchParams(params, { replace: true });
  }, [commissionOnly, tab, section, rawTab, rawSection, searchParams, setSearchParams]);
  // Tabs stay mounted after first open so form state, loaded queries and
  // in-tab feedback survive switching; unvisited tabs fetch nothing.
  const [visited, setVisited] = useState<Set<TabId>>(() => new Set([tab]));
  useEffect(() => {
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
  }, [tab]);

  function selectTab(next: TabId, nextSection?: SubscriptionSection) {
    const params = new URLSearchParams(searchParams);
    if (next === "overview") params.delete("tab");
    else params.set("tab", next);
    if (next === "billing") params.set("section", nextSection ?? section);
    else params.delete("section");
    setSearchParams(params);
  }

  function selectSection(next: SubscriptionSection) {
    const params = new URLSearchParams(searchParams);
    params.set("tab", "billing");
    params.set("section", next);
    setSearchParams(params);
  }

  // Back preserves the tenant list's search/filter/page (UX-067): the
  // list keeps that state in its URL and hands it over in ?from= (a
  // search param, so it survives reload/share; router state from older
  // links still works). Only a tenants-list URL is ever honoured.
  const fromParam = searchParams.get("from");
  const fromState = (location.state as { from?: unknown } | null)?.from;
  const backCandidate = fromParam ?? (typeof fromState === "string" ? fromState : null);
  const backTo = backCandidate && /^\/platform\/tenants(\?|$)/.test(backCandidate)
    ? backCandidate
    : "/platform/tenants";

  // Feedback per tab, rendered inside that tab's panel.
  const [feedback, setFeedback] = useState<Partial<Record<TabId, { success?: string; error?: string }>>>({});
  const notifyFor = (t: TabId): Notify => (kind, message) =>
    setFeedback((prev) => ({ ...prev, [t]: { [kind]: message } }));
  const tabFeedback = (t: TabId) => (
    <Feedback success={feedback[t]?.success} error={feedback[t]?.error} />
  );

  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; destructive?: boolean; run: () => void } | null>(null);

  const detail = useQuery({ queryKey: ["platform", "tenant", id], queryFn: () => getTenant(id), enabled: !!id && !commissionOnly });
  // Shop name for the commission-only landing, from a commission read
  // the role may use (statement rows carry tenantName); no statement
  // yet = honest "this shop", never a guessed name.
  const commissionName = useQuery({
    queryKey: ["platform", "commission", "statements", "tenant-name", id],
    queryFn: () => listCommissionStatements({ tenantId: id, page: 1, pageSize: 1 }),
    enabled: !!id && commissionOnly,
  });
  const tenant = detail.data?.tenant;
  const subscription = detail.data?.subscription ?? null;
  const store = detail.data?.store ?? null;

  // Lazy per-tab queries — enabled only once their tab has been opened.
  const invoices = useQuery({
    queryKey: ["platform", "tenant", id, "invoices"],
    queryFn: () => getTenantInvoices(id),
    enabled: !!id && canSubs && !commissionOnly && tab === "billing" && section === "billing",
  });
  const [ordersPage, setOrdersPage] = useState(1);
  const orders = useQuery({
    queryKey: ["platform", "tenant", id, "orders", ordersPage],
    queryFn: () => getTenantOrders(id, ordersPage, 20),
    enabled: !!id && !commissionOnly && visited.has("orders"),
  });
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const orderDetail = useQuery({
    queryKey: ["platform", "tenant", id, "order", openOrderId],
    queryFn: () => getTenantOrder(id, openOrderId!),
    enabled: !!openOrderId && !commissionOnly && visited.has("orders"),
  });
  const domains = useQuery({
    queryKey: ["platform", "domains", id],
    queryFn: () => listAllPlatformDomains(id),
    enabled: !commissionOnly && visited.has("business"),
  });
  const tenantDomains = (domains.data?.items ?? []).filter((d) => d.tenantId === id);
  const [auditPage, setAuditPage] = useState(1);
  const [auditFilter, setAuditFilter] = useState("all");
  const audit = useQuery({
    queryKey: ["platform", "tenant", id, "audit", auditPage, auditFilter],
    queryFn: () =>
      auditFilter === "all"
        ? listSubscriptionAuditPage(auditPage, 50, id)
        : listSubscriptionAuditPage(auditPage, 50, id, auditFilter),
    enabled: !!id && canAudit && !commissionOnly && visited.has("activity"),
  });
  const auditRows = audit.data?.items ?? [];

  function invalidateTenant() {
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", id] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
    void qc.invalidateQueries({ queryKey: ["platform", "subscriptions"] });
  }

  // --- Tenant lifecycle (Overview, in context) ------------------------------
  const [lifecycleReason, setLifecycleReason] = useState("");
  const lifecycleMut = useMutation({
    mutationFn: (action: TenantLifecycleAction) => tenantLifecycle(id, action, lifecycleReason),
    onSuccess: (_d, action) => {
      setConfirm(null);
      setLifecycleReason("");
      notifyFor("overview")("success",
        action === "restore"
          ? "Business restored as Suspended. Activate it when it should trade again."
          : action === "suspend"
            ? `Business suspended: ${tenant?.name ?? "this business"} cannot trade or sign in until you activate it again. Their subscription was not changed.`
            : `Business ${{ activate: "activated", archive: "archived" }[action as "activate" | "archive"]}.`);
      invalidateTenant();
    },
    onError: (err) => { setConfirm(null); notifyFor("overview")("error", errText(err)); },
  });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteMut = useMutation({
    mutationFn: (reason: string) => deleteTenant(id, reason),
    onSuccess: () => { setDeleteOpen(false); navigate(backTo); },
    onError: (err) => setDeleteError(errText(err)),
  });

  // --- Attention items + tab badges (from already-loaded summary data) -----
  const subStatus = subscription ? subscriptionStatusName(subscription.status) : null;
  const payableCount = (invoices.data?.items ?? []).filter(isPayableInvoice).length;
  const attention: { text: string; tab: TabId; section?: SubscriptionSection }[] = [];
  if (tenant && tenant.status !== "Active") {
    attention.push({ text: `Business is ${tenant.status}${tenant.statusReason ? ` — ${tenant.statusReason}` : ""}.`, tab: "overview" });
  }
  if (!subscription) {
    attention.push({ text: "No subscription — assign a plan so the shop can trade on a paid plan.", tab: "billing", section: "plan" });
  } else if (subStatus === "PastDue") {
    attention.push({ text: `Subscription is past due${subscription.graceEndsAtUtc ? `; grace ends ${formatDate(subscription.graceEndsAtUtc)}` : ""}.`, tab: "billing" , section: "plan" });
  } else if (subStatus === "Suspended") {
    attention.push({ text: "Subscription is suspended — paid plan access is off until reactivated.", tab: "billing" , section: "plan" });
  } else if (subStatus === "Expired" || subStatus === "Cancelled") {
    attention.push({ text: `Subscription has ${subStatus.toLowerCase()} — assign a new plan${subStatus === "Expired" ? " or extend grace to revive it" : ""}.`, tab: "billing" , section: "plan" });
  } else if (subStatus === "Pending") {
    attention.push({ text: "Subscription is pending — first payment is still awaited.", tab: "billing" , section: "plan" });
  }
  if (payableCount > 0) {
    attention.push({ text: `${payableCount} invoice(s) still owed — cash can be recorded in Subscription → Billing.`, tab: "billing", section: "billing" });
  }
  if (!store) {
    attention.push({ text: "No store found for this business yet.", tab: "business" });
  } else {
    if (!store.isPublic) attention.push({ text: "Store is not public — customers cannot see the shop yet.", tab: "business" });
    if (store.branches.length === 0) attention.push({ text: "Store has no branches yet.", tab: "business" });
  }
  const pendingDomains = tenantDomains.filter((d) => domainStatusView(d.status).label.startsWith("Waiting"));
  if (pendingDomains.length > 0) {
    attention.push({ text: `${pendingDomains.length} custom domain(s) waiting for DNS proof.`, tab: "business" });
  }
  const badgeCount = (t: TabId) => attention.filter((a) => a.tab === t).length;
  // Payable invoices and pending domains are only known once their lazy
  // queries have SUCCEEDED — a visited tab whose query is still loading
  // or has errored has not checked anything. Overview must not declare
  // "nothing needs attention" as a complete verdict until both checks
  // have actually run; the qualifier names which state each check is in.
  const invoiceCheckPending = !canSubs || !invoices.isSuccess;
  const domainCheckPending = !domains.isSuccess;
  const attentionChecksPending = invoiceCheckPending || domainCheckPending;
  const attentionPendingNote = !attentionChecksPending
    ? null
    : !canSubs
      ? "Invoices still owed are not visible to your role, so this summary cannot rule out money waiting to be collected."
        + (domains.isError
          ? " Custom domains could not be loaded, so domains waiting for DNS proof could not be checked — open Store & branches and retry."
          : domainCheckPending
            ? " Custom domains waiting for DNS proof are checked when you open Store & branches."
            : "")
      : invoices.isError && domains.isError
        ? "Invoices and custom domains could not be loaded, so money still owed and domains waiting for DNS proof could not be checked — open Subscription → Billing and Store & branches and retry."
        : invoices.isError
          ? "Invoices could not be loaded, so money still owed could not be checked — open Subscription → Billing and retry."
            + (domainCheckPending
              ? " Custom domains waiting for DNS proof are checked when you open Store & branches."
              : "")
          : domains.isError
            ? "Custom domains could not be loaded, so domains waiting for DNS proof could not be checked — open Store & branches and retry."
              + (invoiceCheckPending
                ? " Invoices still owed are checked when you open Subscription → Billing."
                : "")
            : invoiceCheckPending && domainCheckPending
              ? "Invoices still owed and custom domains waiting for DNS proof are checked when you open Subscription → Billing and Store & branches — open those tabs for the full picture."
              : invoiceCheckPending
                ? "Invoices still owed are checked when you open Subscription → Billing — open that section for the full picture."
                : "Custom domains waiting for DNS proof are checked when you open Store & branches — open that tab for the full picture.";

  if (commissionOnly) {
    const shopName = commissionName.data?.items[0]?.tenantName ?? null;
    return (
      <div className="space-y-4">
        <Link to="/platform/money?view=commission" className="inline-flex min-h-touch items-center gap-1 text-sm font-medium text-brand underline lg:min-h-control">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Money → Commission
        </Link>
        <PageHeader
          scope={t("scope.oneBusinessCommission")}
          title={shopName ? t("title.commissionFor", { name: shopName }) : t("title.shopCommission")}
          help={PLATFORM_HELP.commissionOnly}
        />
        <Alert tone="info">
          Your role holds the commission permission, so commission for this shop is open to you
          here. Shop, store, order and plan details need the support permission
          (platform.support.read), which your role does not hold, so they are not shown.
          Branch names and branch-by-branch rates are open to you below. Nothing here is
          hidden by mistake.
        </Alert>
        {tabFeedback("billing")}
        {/* key: remount per shop so open dialogs, pages and the branch
            selection can never carry across a tenant switch. */}
        <TenantCommissionCard
          key={id}
          tenantId={id}
          tenantName={shopName ?? "this shop"}
          branches={[]}
          branchesUnavailable
          canSubs={canSubs}
          canCommission={canCommission}
          active
          notify={notifyFor("billing")}
        />
      </div>
    );
  }

  if (detail.isLoading) {
    return <div className="space-y-3"><Skeleton className="h-8 w-1/2" /><Skeleton className="h-32 w-full" /></div>;
  }
  if (detail.isError || !tenant) {
    return <ErrorState message="This tenant could not be loaded." onRetry={() => void detail.refetch()} />;
  }

  const lifecycleActions = tenantLifecycleActions(tenant.status);
  const routineActions = lifecycleActions.filter((a) => a !== "delete" && canLifecycle);
  const canShowDelete = lifecycleActions.includes("delete") && canDeleteTenant;

  const lifecycleConfirmBody = (action: TenantLifecycleAction): string => {
    switch (action) {
      case "suspend":
        return `This suspends the whole business: ${tenant.name}'s people cannot sign in or trade, and order and store operations stop until you activate the business again. ` +
          "This is stronger than “Suspend subscription” in Subscription, which only turns off paid plan access. The subscription itself is not changed.";
      case "activate":
        return `${tenant.name} becomes Active again: its people can sign in and trade, subject to their subscription.`;
      case "archive":
        return `${tenant.name} is archived and stops trading. An archived business can be restored (as Suspended) or, with the delete permission, permanently deleted.`;
      case "restore":
        return `${tenant.name} comes back as Suspended, not Active. Activate it afterwards if it should trade again.`;
    }
  };

  return (
    <div className="space-y-4">
      <Link to={backTo} className="inline-flex min-h-touch items-center gap-1 text-sm font-medium text-brand underline lg:min-h-control">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t("action.allTenants")}
      </Link>
      <PageHeader
        scope={t("scope.oneBusiness", { name: tenant.name })}
        title={tenant.name}
        help={PLATFORM_HELP.businessWorkspace}
        action={<Badge tone="brand">{tenant.status}</Badge>}
      />
      <Alert tone="info">
        {canSubs || canLifecycle || canDeleteTenant
          ? "Action cards appear only where your role holds the matching admin permission — every action is checked again by the server."
          : "You are viewing this business with platform support access only: everything here is read-only for your role. Subscription and lifecycle changes need the matching admin permissions."}
      </Alert>

      <Tabs
        idPrefix="td"
        label={t("tab.tenantDetail")}
        variant="app"
        items={tabs.map((tabId) => {
          const count = badgeCount(tabId);
          return {
            value: tabId,
            ariaLabel: count > 0 ? t("tab.itemsNeedAttention", { label: t(TAB_LABEL_KEY[tabId]), count }) : t(TAB_LABEL_KEY[tabId]),
            label: t(TAB_LABEL_KEY[tabId]),
            icon: TAB_ICONS[tabId],
            count: count > 0 ? count : undefined,
            countTone: "action" as const,
            countLabel: "needing attention",
          };
        })}
        value={tab}
        onChange={selectTab}
      />

      {/* Overview ---------------------------------------------------------- */}
      {visited.has("overview") ? (
        <div role="tabpanel" id="td-panel-overview" aria-labelledby="td-tab-overview" hidden={tab !== "overview"} className="space-y-4">
          {tabFeedback("overview")}
          <SectionCard title={t("card.atGlance")} help={PLATFORM_HELP.atGlance}>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.business")}</dt><dd className="min-w-0 break-words font-medium">{tenant.name}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.businessStatus")}</dt><dd className="min-w-0 break-words font-medium">{tenant.status}{tenant.statusReason ? ` — ${tenant.statusReason}` : ""}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.subscription")}</dt><dd className="min-w-0 break-words font-medium">{subscription ? `${subscription.planName} · ${subStatus}` : "None yet"}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.store")}</dt><dd className="min-w-0 break-words font-medium">{store ? `${store.slug} · ${store.isPublic ? "Public" : "Not public"} · ${store.branches.length} branch(es)` : "No store yet"}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.joined")}</dt><dd className="min-w-0 break-words font-medium">{formatDate(tenant.createdAt)}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.statusChanged")}</dt><dd className="min-w-0 break-words font-medium">{formatDateTime(tenant.statusChangedAt)}</dd></div>
            </dl>
          </SectionCard>

          <SectionCard title={t("card.needsAttention")} help={PLATFORM_HELP.needsAttention}>
            {attention.length === 0 && !attentionChecksPending ? (
              <p className="text-sm text-muted">Nothing needs attention: the business is active, subscribed and its store is public.</p>
            ) : attention.length === 0 ? (
              <p className="text-sm text-muted">
                Nothing in the summary needs attention: the business is active, subscribed and
                its store is public. {attentionPendingNote}
              </p>
            ) : (
              <>
              <ul className="space-y-2 text-sm">
                {attention.map((a) => (
                  <li key={a.text} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2 last:border-0 last:pb-0">
                    <span>{a.text}</span>
                    {a.tab !== "overview" ? (
                      <Button size="sm" variant="outline" onClick={() => selectTab(a.tab, a.section)}>
                        {t("action.openTab", { label: t(TAB_LABEL_KEY[a.tab]) })}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {attentionPendingNote ? (
                <p className="mt-2 text-sm text-muted">
                  {attentionPendingNote} More items may appear here once those checks have run.
                </p>
              ) : null}
              </>
            )}
          </SectionCard>

          {canLifecycle || canShowDelete ? (
            <SectionCard title={t("card.businessLifecycle")} help={PLATFORM_HELP.lifecycle}>
              {routineActions.length > 0 ? (
                <>
                  <Field label="Reason" htmlFor="td-lifecycle-reason" optional helper="Recorded for suspend and archive (500 characters at most).">
                    <Input id="td-lifecycle-reason" maxLength={500} value={lifecycleReason} onChange={(e) => setLifecycleReason(e.target.value)} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    {routineActions.map((action) => (
                      <Button key={action} size="sm"
                        variant={action === "suspend" || action === "archive" ? "destructive" : "outline"}
                        disabled={lifecycleMut.isPending}
                        onClick={() => setConfirm({
                          title: `${LIFECYCLE_LABEL[action]}?`,
                          body: lifecycleConfirmBody(action as TenantLifecycleAction),
                          label: LIFECYCLE_LABEL[action] ?? action,
                          destructive: action !== "activate" && action !== "restore",
                          run: () => lifecycleMut.mutate(action as TenantLifecycleAction),
                        })}>
                        {LIFECYCLE_LABEL[action]}
                      </Button>
                    ))}
                  </div>
                  <p className="mt-2 text-sm text-muted">
                    “Suspend business” stops the whole business trading. To turn off only the paid
                    plan, use “Suspend subscription” in Subscription instead.
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted">
                  {canLifecycle
                    ? `No routine lifecycle action is available from ${tenant.status}.`
                    : "Your role cannot change the business status."}
                </p>
              )}
            </SectionCard>
          ) : null}

          {canShowDelete ? (
            <section className="rounded-card border border-danger/40 bg-surface p-4" aria-label="Danger section">
              <h2 className="mb-1 text-base font-semibold text-danger">Danger section</h2>
              <p className="mb-3 text-sm text-muted">
                Permanently deleting this archived business removes its account, store, menu,
                orders and customer details. This cannot be undone and is not the same as
                suspending or archiving.
              </p>
              <Button size="sm" variant="destructive" disabled={deleteMut.isPending}
                onClick={() => { setDeleteError(null); setDeleteOpen(true); }}>
                Delete tenant
              </Button>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* Store & branches ---------------------------------------------------- */}
      {visited.has("business") ? (
        <div role="tabpanel" id="td-panel-business" aria-labelledby="td-tab-business" hidden={tab !== "business"} className="space-y-4">
          {tabFeedback("business")}
          <SectionCard title={t("card.businessDetails")}>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.name")}</dt><dd className="min-w-0 break-words font-medium">{tenant.name}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.status")}</dt><dd className="min-w-0 break-words font-medium">{tenant.status}{tenant.statusReason ? ` — ${tenant.statusReason}` : ""}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.tenantId")}</dt><dd className="break-all font-mono text-xs">{tenant.id}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.joined")}</dt><dd className="min-w-0 break-words font-medium">{formatDate(tenant.createdAt)}</dd></div>
              <div className="flex flex-col gap-0.5 border-b border-line/60 pb-1 sm:flex-row sm:justify-between sm:gap-3"><dt className="text-muted">{t("fact.statusChanged")}</dt><dd className="min-w-0 break-words font-medium">{formatDateTime(tenant.statusChangedAt)}</dd></div>
            </dl>
          </SectionCard>

          <SectionCard title={t("card.storeBranches")}>
            {store ? (
              <div className="space-y-2 text-sm">
                <p><span className="font-medium">{store.slug}</span> · {store.status} · {store.isPublic ? "Public" : "Not public"}</p>
                {store.branches.length > 0 ? (
                  <ul className="space-y-1">
                    {store.branches.map((b) => (
                      <li key={b.branchId} className="flex justify-between gap-3 border-b border-line/60 pb-1">
                        <span>{b.name} <span className="font-mono text-xs text-muted">{b.code}</span>{b.isMain ? " · main" : ""}</span>
                        <span className="text-muted">{b.status}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-muted">No branches yet.</p>}
              </div>
            ) : (
              <p className="text-sm text-muted">No store found for this tenant.</p>
            )}
          </SectionCard>

          <SectionCard title={t("card.customDomains")} help={PLATFORM_HELP.customDomains}>
            {domains.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : domains.isError ? (
              <ErrorState inCard message="Custom domains could not be loaded." onRetry={() => void domains.refetch()} />
            ) : tenantDomains.length === 0 ? (
              <p className="text-sm text-muted">
                No custom domain for this business. The shop uses its Dastarkhwan address
                {store ? <> (<span className="font-mono text-xs">{store.slug}</span>)</> : null}.
              </p>
            ) : (
              <ul className="space-y-1 text-sm">
                {tenantDomains.map((d) => {
                  const view = domainStatusView(d.status);
                  return (
                    <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-1">
                      <span className="font-medium">{d.host}{d.isPrimary ? " · main address" : ""}</span>
                      <Badge tone={view.tone}>{view.label}</Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>
        </div>
      ) : null}

      {/* Subscription ---------------------------------------------- */}
      {visited.has("billing") ? (
        <div role="tabpanel" id="td-panel-billing" aria-labelledby="td-tab-billing" hidden={tab !== "billing"} className="space-y-4">
          {tabFeedback("billing")}
          <TenantDetailBilling
            tenantId={id}
            tenantName={tenant.name}
            subscription={subscription}
            canSubs={canSubs}
            canCommission={canCommission}
            branches={(store?.branches ?? []).map((b) => ({ branchId: b.branchId, name: b.name }))}
            active={tab === "billing"}
            section={section}
            onSectionChange={selectSection}
            invoices={{
              items: invoices.data?.items ?? [],
              totalCount: invoices.data?.totalCount ?? 0,
              isLoading: invoices.isLoading,
              isError: invoices.isError,
              refetch: () => void invoices.refetch(),
            }}
            notify={notifyFor("billing")}
          />
        </div>
      ) : null}

      {/* Orders (support) ------------------------------------------------------ */}
      {visited.has("orders") ? (
        <div role="tabpanel" id="td-panel-orders" aria-labelledby="td-tab-orders" hidden={tab !== "orders"} className="space-y-4">
          {tabFeedback("orders")}
          <SectionCard title={t("card.ordersSupport")}>
            <p className="mb-3 text-sm text-muted">
              Read-only support view. Customer contact details, addresses and notes are hidden;
              there is no “view as this business” mode.
            </p>
            {orders.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : orders.isError ? (
              <ErrorState message="Orders could not be loaded." onRetry={() => void orders.refetch()} />
            ) : (orders.data?.items ?? []).length === 0 ? (
              <EmptyState kind="waiting" title="No orders yet" body="Orders from this business will appear here when customers order." />
            ) : (
              <>
                <TableShell>
                  <thead><tr className="border-b border-line">
                    <th className={thCls}>Order</th><th className={thCls}>Status</th>
                    <th className={thCls}>Total</th><th className={thCls}>Placed</th><th className={thCls}>Open</th>
                  </tr></thead>
                  <tbody>
                    {(orders.data?.items ?? []).map((o, i) => {
                      const oid = str(pick(o, "id"));
                      return (
                        <tr key={oid !== "—" ? oid : i} className="border-b border-line/60 last:border-0">
                          <td className={tdCls}>{str(pick(o, "orderNumber", "number", "id"))}</td>
                          <td className={tdCls}>{enumName(pick(o, "status"), ORDER_STATUS) || "—"}</td>
                          <td className={tdCls}>{money(num(pick(o, "total")), str(pick(o, "currency")) === "—" ? undefined : str(pick(o, "currency")))}</td>
                          <td className={tdCls}>{formatDateTime(str(pick(o, "placedAtUtc", "createdAtUtc", "createdAt")) === "—" ? undefined : String(pick(o, "placedAtUtc", "createdAtUtc", "createdAt")))}</td>
                          <td className={tdCls}>
                            {oid !== "—" ? (
                              <Button size="sm" variant="outline" onClick={() => setOpenOrderId(openOrderId === oid ? null : oid)}>
                                {openOrderId === oid ? "Close" : "View"}
                              </Button>
                            ) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TableShell>
                <div className="mt-3">
                  <Pager page={ordersPage} pageSize={20} totalCount={orders.data?.totalCount ?? 0} onPage={setOrdersPage} noun="orders" />
                </div>
                {openOrderId ? (
                  <div className="mt-3 rounded-control border border-line p-3">
                    {orderDetail.isLoading ? <Skeleton className="h-16 w-full" />
                      : orderDetail.isError ? <p className="text-sm text-muted">This order could not be loaded.</p>
                      : <SafeOrderSupportDetails data={orderDetail.data ?? {}} />}
                  </div>
                ) : null}
              </>
            )}
          </SectionCard>
        </div>
      ) : null}

      {/* Activity & Audit ------------------------------------------------------ */}
      {canAudit && visited.has("activity") ? (
        <div role="tabpanel" id="td-panel-activity" aria-labelledby="td-tab-activity" hidden={tab !== "activity"} className="space-y-4">
          {tabFeedback("activity")}
          <SectionCard title={t("card.subscriptionActivity")} help={PLATFORM_HELP.subscriptionActivity}>
            <Field label="Filter by action" htmlFor="td-audit-filter">
              <Select id="td-audit-filter" value={auditFilter} onChange={(e) => { setAuditFilter(e.target.value); setAuditPage(1); }}>
                <option value="all">All actions</option>
                {SUBSCRIPTION_OPERATION_OPTIONS.map(([code, label]) => (
                  <option key={code} value={code}>{label}</option>
                ))}
              </Select>
            </Field>
            {audit.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : audit.isError ? (
              <ErrorState message="Activity could not be loaded." onRetry={() => void audit.refetch()} />
            ) : auditRows.length === 0 ? (
              <EmptyState kind={auditFilter === "all" ? "waiting" : "filtered"} title="No activity recorded" body={auditFilter === "all" ? "Recorded actions for this business will appear here." : "No entries match this action — clear the filter to see all actions."} action={auditFilter === "all" ? undefined : <Button variant="outline" onClick={() => setAuditFilter("all")}>Show all actions</Button>} />
            ) : (
              <>
                <TableShell>
                  <thead><tr className="border-b border-line">
                    <th className={thCls}>When</th><th className={thCls}>Action</th>
                    <th className={thCls}>By</th><th className={thCls}>Reason</th>
                  </tr></thead>
                  <tbody>
                    {auditRows.map((a) => (
                      <tr key={a.id} className="border-b border-line/60 last:border-0">
                        <td className={tdCls}>{formatDateTime(a.occurredAtUtc)}</td>
                        <td className={`${tdCls} font-medium`} title={a.operation}>{subscriptionOperationLabel(a.operation)}</td>
                        <td className={tdCls}>
                          {a.actorName ? (
                            a.actorName
                          ) : (
                            <>Staff <span className="font-mono text-xs">{shortId(a.actorId)}</span></>
                          )}
                        </td>
                        <td className={tdCls}>{a.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
                <div className="mt-3">
                  <Pager page={auditPage} pageSize={50} totalCount={audit.data?.totalCount ?? 0} onPage={setAuditPage} noun="entries" />
                </div>
              </>
            )}
          </SectionCard>
        </div>
      ) : null}

      {canDeleteTenant ? (
        <DeleteTenantDialog
          open={deleteOpen}
          tenantName={tenant.name}
          slug={store?.slug ?? null}
          busy={deleteMut.isPending}
          error={deleteError}
          onClose={() => setDeleteOpen(false)}
          onConfirm={(reason) => { setDeleteError(null); deleteMut.mutate(reason); }}
        />
      ) : null}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        destructive={confirm?.destructive}
        busy={lifecycleMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}

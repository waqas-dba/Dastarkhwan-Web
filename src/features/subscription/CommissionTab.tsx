/**
 * Plan & bills → Commission tab (BILL-10, D-174). Lazy-loaded: this
 * chunk loads only when a subscription.view holder opens the tab —
 * branch managers never see the tab and never download it.
 *
 * Plain words, mobile first. Shadow renders exactly like never-on
 * (the backend reports it as not-live; nothing here names it).
 * Paused is said in full sentences, never a bare "Paused". Every
 * figure comes from the §9.2 tenant endpoints; nothing is invented,
 * and paying reuses the existing Pay-a-bill flow.
 */
import { useEffect, useState } from "react";
import {
  AlertTriangle, Banknote, Bike, Building2, CalendarDays, Check,
  CheckCircle2, ChevronLeft, ChevronRight, Clock, Coins, Download,
  FileText, Lock, MessageCircle, Percent, Receipt, Search,
  ShieldCheck, ShoppingBag, Undo2, UtensilsCrossed, Wallet, X,
  type LucideIcon,
} from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { EmptyState, ErrorState, SectionCard, problemMessage } from "@/components/shared";
import type { InvoiceDto, ManualPayment } from "./api";
import {
  branchRatesLine,
  channelLabel,
  commissionApi,
  orderTypeBucket,
  orderTypeLabel,
  pageWindow,
  rateChangeNotice,
  statementBadge,
  statementKindLabel,
  statementState,
  type CommissionAccrual,
  type CommissionStatement,
  type CommissionSummary,
} from "./commission";
import {
  exampleCommission,
  formatRatePercent,
  isCommissionPurpose,
  money,
  paymentMethodLabel,
  paymentStatusLabel,
  rateSourceLabel,
} from "./model";

/** Commission dates in Pakistan time (BILL-12 P2-4): a period/due
 *  instant at 19:00Z is already the next Karachi day, whatever the
 *  device timezone says. Local to this lazy chunk — the platform
 *  helper must not pull platform code into the tenant bundle, and
 *  shared lib/format stays untouched. */
function karachiDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PK", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Karachi",
  }).format(d);
}

export interface CommissionTabProps {
  /** subscription.payments.submit — pay buttons absent without it. */
  canPay: boolean;
  /** Annual plan: commission bills still come every 30 days. */
  isAnnual: boolean;
  payments: ManualPayment[];
  invoices: InvoiceDto[];
  /** Load state of the payments/invoices queries behind the
   *  settlement history: while loading or failed, the history must
   *  never assert "no payments yet" — empty is only said on a
   *  successful load. */
  settlementState: "loading" | "error" | "ready";
  onRetrySettlement: () => void;
  /** Jump to the existing Pay-a-bill tab, preselecting this bill. */
  onPayBill: (invoiceId: string | null) => void;
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1 ${strong ? "font-semibold" : ""}`}>
      <dt className="min-w-0">{label}</dt>
      <dd className="text-end">{children}</dd>
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={`Loading ${label}`} className="space-y-2 py-1">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
    </div>
  );
}

/** Icon + word card heading (one Lucide scheme everywhere). */
function CardTitle({ icon: Icon, children }: {
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
      <span className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-control bg-brand text-on-brand">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      {children}
    </h2>
  );
}

const TYPE_ICONS: Record<string, LucideIcon> = {
  Delivery: Bike,
  Pickup: ShoppingBag,
  DineIn: UtensilsCrossed,
  WhatsApp: MessageCircle,
  Other: Receipt,
};

/** Real server pagination: Showing x–y of N, Prev/Next, page
 *  window, per-page choice and go-to (go-to hidden on phones,
 *  where Prev/Next + window stay thumb-sized). */
function Pager({ page, pageSize, total, perPageOptions, onPage, onPageSize, label }: {
  page: number;
  pageSize: number;
  total: number;
  perPageOptions: number[];
  onPage: (page: number) => void;
  onPageSize: (pageSize: number) => void;
  label: string;
}) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const [goTo, setGoTo] = useState(String(page));
  useEffect(() => setGoTo(String(page)), [page]);
  if (total === 0) return null;
  const btn =
    "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-control border border-line bg-surface px-3 text-sm font-semibold disabled:opacity-40";
  return (
    <nav aria-label={label} className="mt-3 flex flex-wrap items-center gap-2">
      <span className="me-auto text-sm font-medium text-muted">
        Showing {from}–{to} of {total}
      </span>
      <button type="button" className={btn} disabled={page <= 1}
        aria-label="Previous page" onClick={() => onPage(page - 1)}>
        <ChevronLeft className="h-4 w-4" aria-hidden /> Prev
      </button>
      {pageWindow(page, last).map((entry, i) =>
        entry === "…" ? (
          <span key={`gap-${i}`} className="px-1 font-bold text-muted" aria-hidden>…</span>
        ) : (
          <button key={entry} type="button" aria-label={`Page ${entry}`}
            aria-current={entry === page ? "page" : undefined}
            className={`${btn} ${entry === page ? "border-brand bg-brand text-on-brand" : ""}`}
            onClick={() => onPage(entry)}>
            {entry}
          </button>
        ),
      )}
      <button type="button" className={btn} disabled={page >= last}
        aria-label="Next page" onClick={() => onPage(page + 1)}>
        Next <ChevronRight className="h-4 w-4" aria-hidden />
      </button>
      <label className="inline-flex items-center gap-2 text-sm font-medium text-muted">
        Per page
        <select aria-label="Rows per page" value={pageSize}
          className="min-h-[44px] rounded-control border border-line bg-surface px-2 text-ink"
          onChange={(e) => onPageSize(Number(e.target.value))}>
          {perPageOptions.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </label>
      <span className="hidden items-center gap-2 text-sm font-medium text-muted sm:inline-flex">
        Go to
        <input aria-label="Go to page" type="number" min={1} max={last}
          value={goTo} onChange={(e) => setGoTo(e.target.value)}
          className="min-h-[44px] w-16 rounded-control border border-line bg-surface px-2 text-ink" />
        <button type="button" className={btn}
          onClick={() => onPage(Math.min(last, Math.max(1, Number(goTo) || 1)))}>
          Go
        </button>
      </span>
    </nav>
  );
}

function FilterChip({ icon: Icon, label, count, active, onClick }: {
  icon: LucideIcon;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`inline-flex min-h-[44px] items-center gap-2 rounded-control border px-3 text-sm font-semibold ${
        active
          ? "border-brand bg-brand text-on-brand"
          : "border-line bg-surface text-ink"
      }`}>
      <Icon className="h-4 w-4" aria-hidden />
      {label}
      {count != null ? (
        <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${
          active ? "bg-white/25" : "bg-brand-soft text-brand-deep"
        }`}>
          {count}
        </span>
      ) : null}
    </button>
  );
}

function RateCard({ summary }: { summary: CommissionSummary }) {
  const rate = summary.effectiveRatePercent;
  const source = rateSourceLabel(summary.effectiveRateSource);
  if (rate == null) {
    return (
      <div>
        <p className="flex items-center gap-2 text-base font-semibold"><AlertTriangle className="h-5 w-5" aria-hidden />Your commission rate is not set yet</p>
        <p className="mt-1 text-sm text-muted">
          Dastarkhwan has not set a rate for your shop, so commission on new orders cannot be
          worked out yet — unless a special rate is set for a branch; that branch&apos;s orders
          are counted at the branch rate. Your orders keep working as normal. Orders already
          waiting for a rate stay waiting until Dastarkhwan fixes each one: Dastarkhwan must
          set a rate for those orders or waive them, one by one — a new rate for coming orders
          does not count the waiting ones by itself. If a waiting order is counted, you will
          see it here before any bill is made.
        </p>
      </div>
    );
  }
  if (rate === 0) {
    return (
      <div>
        <p className="flex items-center gap-2 text-base font-semibold"><CheckCircle2 className="h-5 w-5" aria-hidden />Your shop rate is 0%</p>
        <p className="mt-1 text-sm text-muted">
          You pay no commission on completed orders at this rate, unless a special rate is
          set for a branch; that branch&apos;s orders are counted at the branch rate. {source}
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className="flex items-center gap-2 text-base font-semibold">
        <Percent className="h-5 w-5" aria-hidden />
        Your rate: {formatRatePercent(rate)} of each completed order
      </p>
      <p className="mt-1 text-sm text-muted">
        On a Rs 1,000 order, commission is {money(exampleCommission(rate), summary.currency)}.
        It is worked out on the full order total your customer pays for. {source} A branch can
        have its own rate — each bill below shows the rate used for every branch.
      </p>
    </div>
  );
}

function SummaryCard({ summary, isAnnual, canPay, onPayBill }: {
  summary: CommissionSummary;
  isAnnual: boolean;
  canPay: boolean;
  onPayBill: (invoiceId: string | null) => void;
}) {
  const live = summary.enablementMode === "Live";
  const cur = summary.currency;
  // Leftover ("from before") framing is triggered only by
  // commission-specific money. A plan bill still to pay or extra
  // money paid is ordinary plan-side state — a shop commission was
  // never turned on for must get the honest not-on card, not a
  // leftover-commission story. When commission money does exist,
  // the plan-side split rows still show inside below.
  const hasCommissionMoney =
    summary.outstandingCommission > 0 ||
    summary.commissionCreditBalance > 0 ||
    summary.accruedUnbilled !== 0 ||
    summary.openExceptionCount > 0;

  if (!live && !hasCommissionMoney) {
    // None and ShadowHidden land here identically — same words, same
    // figures (none), no hint that a shadow mode exists.
    return (
      <SectionCard ariaLabel="Commission">
        <CardTitle icon={Percent}>Commission is not on for your shop</CardTitle>
        <p className="text-sm text-muted">
          You do not pay commission on your orders right now — only your plan price. If
          Dastarkhwan turns commission on for your shop, your rate and your commission bills
          will show here, in plain words, before you owe anything.
        </p>
      </SectionCard>
    );
  }

  const period = summary.currentPeriod;
  // Reconciling notes only for a real, displayed gap (more than half
  // a paisa; rounding dust is not a gap). The unbilled total is NOT
  // this period's accruals alone: it is every unstatemented accrual,
  // minus refund reversals, plus manual debits, minus manual credits,
  // all periods — so a same-period manual debit alone can push it
  // above this period's figure, and credits/reversals can pull it
  // below. Both notes therefore stay neutral about where the other
  // amounts came from. Above-gap additionally requires a positive
  // unbilled net (a reduction is never "more than this period");
  // below-gap requires a positive period figure to be below, and
  // covers unbilled at zero or negative (a reduction) alike.
  const hasUnbilledGapAbove =
    live &&
    period != null &&
    summary.accruedUnbilled > 0 &&
    summary.accruedUnbilled > period.accruedCommission + 0.005;
  const hasUnbilledGapBelow =
    live &&
    period != null &&
    period.accruedCommission > 0.005 &&
    summary.accruedUnbilled < period.accruedCommission - 0.005;
  // Leftover ("from before") sentence names only what actually
  // exists — exceptions-only or a negative reduction alone must not
  // be described as bills to pay / credit saved up.
  const leftoverParts = [
    summary.outstandingCommission > 0 ? "commission bills already made still need paying" : null,
    summary.commissionCreditBalance > 0 ? "commission credit saved up is still yours" : null,
    summary.accruedUnbilled > 0 ? "commission already worked out is shown below" : null,
    summary.accruedUnbilled < 0 ? "a reduction already worked out is shown below" : null,
    summary.openExceptionCount > 0 ? "orders waiting for a rate are shown below" : null,
  ].filter((part): part is string => part != null);
  const leftoverSentence =
    leftoverParts.length > 1
      ? `${leftoverParts.slice(0, -1).join(", ")}, and ${leftoverParts[leftoverParts.length - 1]}`
      : (leftoverParts[0] ?? "");
  const notAccepted = live && summary.consentRecorded === false;
  const rateMissing = live && summary.effectiveRatePercent == null;
  return (
    <SectionCard ariaLabel="Commission summary">
      <CardTitle icon={Percent}>Commission</CardTitle>
      {notAccepted ? (
        <p className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm" role="status">
          <ShieldCheck className="mt-0.5 h-5 w-5 flex-none" aria-hidden />
          <span>
            <strong>Commission terms not accepted yet — no charge.</strong>{" "}
            Commission starts only after you accept it in your plan terms
            below. Until then the amount here is only an example.
          </span>
        </p>
      ) : null}
      {live && period ? (
        <div className="mb-4 rounded-card bg-brand p-4 text-on-brand">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Percent className="h-4 w-4" aria-hidden />
            {notAccepted
              ? "Example amount — not charged"
              : "Commission so far"}
          </p>
          <p className="mt-1 text-3xl font-extrabold leading-tight">
            {rateMissing && summary.openExceptionCount > 0
              ? "Not known yet"
              : money(period.accruedCommission, cur)}
          </p>
          <p className="mt-1 text-sm">
            {rateMissing
              ? `${money(period.accruedCommission, cur)} worked out so far on ${money(period.eligibleOrderTotal, cur)} completed sales. ${summary.openExceptionCount} ${summary.openExceptionCount === 1 ? "order still needs" : "orders still need"} a rate set — not counted as Rs 0.`
              : summary.effectiveRatePercent === 0
                ? `0% × ${money(period.eligibleOrderTotal, cur)} completed sales = Rs 0 — no commission bill at this rate.`
                : `${money(period.eligibleOrderTotal, cur)} completed sales · ${formatRatePercent(summary.effectiveRatePercent ?? 0)} rate${notAccepted ? " — example only until you accept" : ""}`}
          </p>
          <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
            <div className="rounded-control bg-white/15 p-2">
              <p className="flex items-center gap-1 font-bold">
                <Coins className="h-4 w-4" aria-hidden />
                {money(period.eligibleOrderTotal, cur)}
              </p>
              <p>Completed sales</p>
            </div>
            <div className="rounded-control bg-white/15 p-2">
              <p className="flex items-center gap-1 font-bold">
                <Receipt className="h-4 w-4" aria-hidden />
                {period.orderCount}
              </p>
              <p>Completed orders</p>
            </div>
            <div className="rounded-control bg-white/15 p-2">
              <p className="flex items-center gap-1 font-bold">
                <Percent className="h-4 w-4" aria-hidden />
                {summary.effectiveRatePercent == null
                  ? "Not set"
                  : formatRatePercent(summary.effectiveRatePercent)}
              </p>
              <p>Your rate</p>
            </div>
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <CalendarDays className="h-4 w-4" aria-hidden />
            {karachiDate(period.periodStartUtc)} – {karachiDate(period.periodEndUtc)}
            {summary.nextStatementAtUtc
              ? ` · statement on ${karachiDate(summary.nextStatementAtUtc)}`
              : ""}
            <span className="ms-auto font-semibold">
              {notAccepted ? "No bill until you accept" : "Separate bill from your plan"}
            </span>
          </p>
        </div>
      ) : null}
      {summary.paused ? (
        <p className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm" role="status">
          <Clock className="mt-0.5 h-5 w-5 flex-none" aria-hidden />
          <span>Commission is paused by Dastarkhwan right now. Your figures below are safe — nothing
          is lost, and a bill that is already made can still be paid. Orders you complete while
          it is paused may be counted when it starts again.</span>
        </p>
      ) : null}
      {live ? (
        <RateCard summary={summary} />
      ) : (
        <p className="text-sm text-muted">
          Commission is not on for your shop right now. From before: {leftoverSentence}.
        </p>
      )}

      {live && !period ? (
        // Live enabled before the first subscription episode starts:
        // no period and no next bill date exist yet — say so plainly,
        // never as not-on, and invent no date. Money already worked
        // out still shows in the sections below.
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-sm text-muted">
            Commission starts when your plan starts. Your first commission period and your
            next bill date will show here once your plan period begins.
            {summary.accruedUnbilled !== 0
              ? " Any amount already worked out is shown below."
              : ""}
          </p>
        </div>
      ) : live && period ? (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4" aria-hidden />This period</h3>
          <p className="text-sm text-muted">
            {karachiDate(period.periodStartUtc)} – {karachiDate(period.periodEndUtc)}
            {summary.nextStatementAtUtc
              ? `. Your next commission bill will be made on ${karachiDate(summary.nextStatementAtUtc)}.`
              : ""}
            {isAnnual
              ? " Even on a yearly plan, commission bills come every 30 days — you do not wait for the end of the year."
              : ""}
          </p>
          <dl className="mt-1 text-base">
            <Row label={`Completed orders counted (${period.orderCount})`}>
              {money(period.eligibleOrderTotal, cur)}
            </Row>
            <Row label="Commission so far this period" strong>
              {money(period.accruedCommission, cur)}
            </Row>
          </dl>
        </div>
      ) : null}

      <div className="mt-4 border-t border-line pt-3">
        <dl className="text-base">
          {summary.accruedUnbilled > 0 ? (
            <Row label="Worked out, not on a bill yet">
              {money(summary.accruedUnbilled, cur)}
            </Row>
          ) : summary.accruedUnbilled < 0 ? (
            <Row label="Coming back to you as a reduction">
              {money(-summary.accruedUnbilled, cur)}
            </Row>
          ) : live ? (
            <Row label="Worked out, not on a bill yet">{money(0, cur)}</Row>
          ) : null}
          {(summary.trialAccruedUnbilled ?? 0) > 0 ? (
            <Row label="Of that, from your free trial (not on a bill yet)">
              {money(summary.trialAccruedUnbilled ?? 0, cur)}
            </Row>
          ) : null}
          {(summary.trialStatemented ?? 0) > 0 ? (
            <Row label="From your free trial, already on bills">
              {money(summary.trialStatemented ?? 0, cur)}
            </Row>
          ) : null}
          <Row label="Commission bills still to pay" strong={summary.outstandingCommission > 0}>
            {money(summary.outstandingCommission, cur)}
          </Row>
          <Row label="Plan bills still to pay" strong={summary.outstandingSubscription > 0}>
            {money(summary.outstandingSubscription, cur)}
          </Row>
        </dl>
        <p className="mt-1 text-sm text-muted">
          {summary.accruedUnbilled > 0
            ? "The worked-out amount will go on your next commission bill. "
            : summary.accruedUnbilled < 0
              ? "That reduction will make your next commission bill smaller. "
              : ""}
          {hasUnbilledGapAbove
            ? "That worked-out total also includes other amounts not yet on a bill, so it can be more than this period's commission. "
            : hasUnbilledGapBelow
              ? "Other amounts not yet on a bill are also counted in that total, so it can be less than this period's commission. "
              : ""}
          Commission bills and plan bills are always separate — paying one never pays the other.
          Cash you collect from customers on delivery (COD) is your money — it is not this
          commission, and collecting it does not pay a commission bill.
        </p>
        {(summary.outstandingCommission > 0 || summary.outstandingSubscription > 0) && canPay ? (
          <Button className="mt-2" onClick={() => onPayBill(null)}>
            <Wallet className="me-2 h-4 w-4" aria-hidden /> Pay a bill
          </Button>
        ) : summary.outstandingCommission > 0 || summary.outstandingSubscription > 0 ? (
          <p className="mt-2 text-sm text-muted">
            Ask the shop owner to pay these bills — your job does not include paying.
          </p>
        ) : null}
      </div>

      {summary.commissionCreditBalance > 0 || summary.overpaymentCreditBalance > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="flex items-center gap-2 font-semibold"><Wallet className="h-4 w-4" aria-hidden />Credit saved up</h3>
          <dl className="mt-1 text-base">
            {summary.commissionCreditBalance > 0 ? (
              <Row label="Commission credit">{money(summary.commissionCreditBalance, cur)}</Row>
            ) : null}
            {summary.overpaymentCreditBalance > 0 ? (
              <Row label="Extra money you paid">{money(summary.overpaymentCreditBalance, cur)}</Row>
            ) : null}
          </dl>
          <p className="mt-1 text-sm text-muted">
            {summary.commissionCreditBalance > 0
              ? "Commission credit will reduce your next commission bill. It cannot pay plan bills. "
              : ""}
            {summary.overpaymentCreditBalance > 0
              ? "Extra money you paid will reduce your next bill, plan or commission."
              : ""}
          </p>
        </div>
      ) : null}

      {summary.openExceptionCount > 0 ? (
        <p className="mt-4 rounded-control bg-warning/10 px-3 py-2 text-sm" role="status">
          {summary.openExceptionCount === 1
            ? "1 order is waiting for a rate."
            : `${summary.openExceptionCount} orders are waiting for a rate.`}{" "}
          Their commission is not worked out yet, so they are not in the figures above. This is
          for Dastarkhwan to fix — you do not need to do anything, and your orders keep working
          as normal.
        </p>
      ) : null}
    </SectionCard>
  );
}

function AccrualRow({ a, statementId }: {
  a: CommissionAccrual;
  statementId?: string | null;
}) {
  const bucket = orderTypeBucket(a);
  const Icon = TYPE_ICONS[bucket] ?? Receipt;
  return (
    <li className="py-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="flex min-w-0 items-center gap-2 break-words font-medium">
          <Icon className="h-4 w-4 flex-none" aria-hidden />
          <span>
            Order {a.orderNumber}
            <span className="font-normal text-muted">
              {" "}· {a.branchName ?? "Branch"} · {orderTypeLabel(bucket)}
              {a.channel === "WhatsApp" ? "" : ` · ${channelLabel(a.channel)}`} ·{" "}
              {karachiDate(a.completedAtUtc)}
            </span>
          </span>
        </span>
        <span className="font-semibold">{money(a.commissionAmount, "PKR")}</span>
      </div>
      <p className="ps-6 text-muted">
        Order total {money(a.orderTotal, "PKR")} · rate {formatRatePercent(a.ratePercent)}
        {a.rateSource === "RecoveryOverride"
          ? " · rate set by Dastarkhwan for this order"
          : ""}
        {a.isTrialAtCompletion ? " · during your free trial" : ""}
        {!statementId ? (a.statementId ? " · already on a bill" : " · not on a bill yet") : ""}
      </p>
    </li>
  );
}

/** Statement-detail proof list: real server pagination. */
function AccrualList({ statementId, branchId, branchName }: {
  statementId?: string | null;
  branchId?: string | null;
  branchName?: string | null;
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  useEffect(() => setPage(1), [statementId, branchId]);
  const query = useQuery({
    queryKey: ["subscription", "commission", "accruals-page",
      statementId ?? "", branchId ?? "", page, pageSize],
    queryFn: () => commissionApi.accrualsPage({
      page, pageSize, statementId, branchId,
    }),
    placeholderData: (prev) => prev,
  });
  if (query.isLoading) return <Loading label="orders" />;
  if (query.isError)
    return (
      <ErrorState
        message={`The orders could not be loaded. ${problemMessage(query.error)}`}
        onRetry={() => void query.refetch()}
      />
    );
  const data = query.data;
  if (!data || data.totalCount === 0)
    return (
      <p className="text-sm text-muted">
        No orders {branchName ? `from ${branchName} ` : ""}to show here yet.
      </p>
    );
  return (
    <>
      <ul className="divide-y divide-line">
        {data.items.map((a) => (
          <AccrualRow key={a.accrualId} a={a} statementId={statementId} />
        ))}
      </ul>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 rounded-control bg-brand-soft/50 px-3 py-2 text-sm">
        <span>Filtered: <strong>{data.totalCount} orders</strong></span>
        <span>sales <strong>{money(data.filteredOrderTotal, "PKR")}</strong></span>
        <span>commission <strong>{money(data.filteredCommission, "PKR")}</strong></span>
      </p>
      <Pager label="Orders pages" page={page} pageSize={pageSize}
        total={data.totalCount} perPageOptions={[10, 20, 50]}
        onPage={setPage}
        onPageSize={(n) => { setPageSize(n); setPage(1); }} />
    </>
  );
}

function karachiTodayStartUtc(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi", year: "numeric", month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
  // Pakistan is UTC+5 year-round.
  return new Date(
    Date.UTC(get("year"), get("month") - 1, get("day")) - 5 * 3_600_000,
  ).toISOString();
}

type OrdersTime = "cycle" | "7days" | "today" | "all";
type OrdersSort = "newest" | "commission-desc" | "total-desc";

/** Orders counted (prototype): search, type chips with server
 *  counts, branch dropdown, time, sort — every filter resets to
 *  page 1 and the subtotal/total come from the server. */
function OrdersCountedCard({ summary }: { summary: CommissionSummary }) {
  const period = summary.currentPeriod;
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [orderType, setOrderType] = useState<string | null>(null);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [time, setTime] = useState<OrdersTime>(period ? "cycle" : "all");
  const [sort, setSort] = useState<OrdersSort>("newest");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fromUtc =
    time === "cycle" ? period?.periodStartUtc ?? null
    : time === "today" ? karachiTodayStartUtc()
    : time === "7days"
      ? new Date(Date.now() - 7 * 86_400_000).toISOString()
      : null;
  const toUtc = time === "cycle" ? period?.periodEndUtc ?? null : null;

  const query = useQuery({
    queryKey: ["subscription", "commission", "orders-counted",
      search, orderType ?? "", branchId ?? "", time, sort, page, pageSize,
      period?.periodStartUtc ?? "", period?.periodEndUtc ?? ""],
    queryFn: () => commissionApi.accrualsPage({
      page, pageSize, search, orderType, branchId, fromUtc, toUtc, sort,
    }),
    placeholderData: (prev) => prev,
  });
  const data = query.data;
  const typeCount = (key: string) =>
    data?.orderTypeCounts.find((c) => c.key === key)?.count;
  const allTypesCount = data
    ? data.orderTypeCounts.reduce((n, c) => n + c.count, 0)
    : undefined;
  const filtersActive =
    searchInput !== "" || orderType != null || branchId != null ||
    sort !== "newest" || time !== (period ? "cycle" : "all");
  const clear = () => {
    setSearchInput(""); setSearch(""); setOrderType(null);
    setBranchId(null); setSort("newest");
    setTime(period ? "cycle" : "all"); setPage(1);
  };
  const selectClass =
    "min-h-[44px] max-w-full rounded-control border border-line bg-surface px-2 text-ink";

  return (
    <SectionCard ariaLabel="Orders counted">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <CardTitle icon={Receipt}>Orders counted</CardTitle>
        {filtersActive ? (
          <button type="button" onClick={clear}
            className="inline-flex min-h-[44px] items-center gap-1 px-2 text-sm font-bold text-danger">
            <X className="h-4 w-4" aria-hidden /> Clear filters
          </button>
        ) : null}
      </div>
      <label className="flex min-h-[44px] items-center gap-2 rounded-control border border-line bg-surface px-3 text-muted">
        <Search className="h-4 w-4 flex-none" aria-hidden />
        <input type="search" value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Find order number or type"
          aria-label="Find order"
          className="min-h-[42px] min-w-0 flex-1 bg-transparent text-ink outline-none" />
      </label>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Order type filter">
        <FilterChip icon={Receipt} label="All types" count={allTypesCount}
          active={orderType == null}
          onClick={() => { setOrderType(null); setPage(1); }} />
        {(["Delivery", "Pickup", "DineIn", "WhatsApp"] as const).map((t) => (
          <FilterChip key={t} icon={TYPE_ICONS[t]!} label={orderTypeLabel(t)}
            count={typeCount(t)} active={orderType === t}
            onClick={() => { setOrderType(t); setPage(1); }} />
        ))}
        {(typeCount("Other") ?? 0) > 0 ? (
          <FilterChip icon={Receipt} label="Other orders"
            count={typeCount("Other")} active={orderType === "Other"}
            onClick={() => { setOrderType("Other"); setPage(1); }} />
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-3">
        <label className="inline-flex items-center gap-2 text-sm font-medium text-muted">
          <Building2 className="h-4 w-4" aria-hidden /> Branch
          <select aria-label="Branch filter" className={selectClass}
            value={branchId ?? ""}
            onChange={(e) => { setBranchId(e.target.value || null); setPage(1); }}>
            <option value="">
              All branches{data ? ` (${data.branchCounts.reduce((n, c) => n + c.count, 0)})` : ""}
            </option>
            {(data?.branchCounts ?? []).map((c) => (
              <option key={c.branchId ?? c.key} value={c.branchId ?? ""}>
                {c.branchName ?? "Branch"} ({c.count})
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-muted">
          <CalendarDays className="h-4 w-4" aria-hidden /> Time
          <select aria-label="Time filter" className={selectClass} value={time}
            onChange={(e) => { setTime(e.target.value as OrdersTime); setPage(1); }}>
            {period ? (
              <option value="cycle">
                This period ({karachiDate(period.periodStartUtc)} – {karachiDate(period.periodEndUtc)})
              </option>
            ) : null}
            <option value="7days">Last 7 days</option>
            <option value="today">Today</option>
            <option value="all">All time</option>
          </select>
        </label>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-muted">
          <Coins className="h-4 w-4" aria-hidden /> Sort
          <select aria-label="Sort orders" className={selectClass} value={sort}
            onChange={(e) => { setSort(e.target.value as OrdersSort); setPage(1); }}>
            <option value="newest">Newest first</option>
            <option value="commission-desc">Highest commission</option>
            <option value="total-desc">Highest order total</option>
          </select>
        </label>
      </div>

      {query.isLoading ? (
        <Loading label="orders" />
      ) : query.isError ? (
        <ErrorState
          message={`The orders could not be loaded. ${problemMessage(query.error)}`}
          onRetry={() => void query.refetch()} />
      ) : !data || data.totalCount === 0 ? (
        <div className="py-4 text-center">
          <Receipt className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden />
          <p className="text-sm text-muted">
            {filtersActive
              ? "No orders match these filters."
              : "No completed orders counted yet in this period."}
          </p>
          {filtersActive ? (
            <Button variant="outline" className="mt-2" onClick={clear}>
              <X className="me-2 h-4 w-4" aria-hidden /> Clear filters
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {data.items.map((a) => (
              <AccrualRow key={a.accrualId} a={a} />
            ))}
          </ul>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 rounded-control bg-brand-soft/50 px-3 py-2 text-sm">
            <span>Filtered: <strong>{data.totalCount} orders</strong></span>
            <span>sales <strong>{money(data.filteredOrderTotal, summary.currency)}</strong></span>
            <span>
              commission{" "}
              <strong>{money(data.filteredCommission, summary.currency)}</strong>
              {summary.openExceptionCount > 0
                ? ` · ${summary.openExceptionCount} waiting for a rate, not counted as Rs 0`
                : ""}
            </span>
          </p>
          <Pager label="Orders counted pages" page={page} pageSize={pageSize}
            total={data.totalCount} perPageOptions={[10, 20, 50]}
            onPage={setPage}
            onPageSize={(n) => { setPageSize(n); setPage(1); }} />
        </>
      )}
    </SectionCard>
  );
}

/** By branch / by order type for the current period (server
 *  breakdowns footing to the hero). Absent when not Live. */
function BreakdownCards({ summary }: { summary: CommissionSummary }) {
  const branches = summary.branchBreakdown ?? [];
  const types = summary.orderTypeBreakdown ?? [];
  if (branches.length === 0 && types.length === 0) return null;
  const maxTypeSales = Math.max(1, ...types.map((t) => t.eligibleOrderTotal));
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {branches.length > 0 ? (
        <SectionCard ariaLabel="Commission by branch">
          <CardTitle icon={Building2}>By branch</CardTitle>
          <ul className="divide-y divide-line">
            {branches.map((b) => (
              <li key={b.branchId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                <span className="flex min-w-0 items-start gap-2">
                  <Building2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
                  <span>
                    <strong>{b.branchName ?? "Branch"}</strong>
                    <span className="block text-muted">
                      {b.orderCount} orders · {money(b.eligibleOrderTotal, summary.currency)} sales
                    </span>
                  </span>
                </span>
                <span className="text-end font-semibold">
                  {b.ratePercent != null ? `${formatRatePercent(b.ratePercent)} · ` : ""}
                  {money(b.commissionAmount, summary.currency)}
                </span>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
      {types.length > 0 ? (
        <SectionCard ariaLabel="Commission by order type">
          <CardTitle icon={Bike}>By order type</CardTitle>
          <ul className="divide-y divide-line">
            {types.map((t) => {
              const Icon = TYPE_ICONS[t.orderType] ?? Receipt;
              return (
                <li key={t.orderType} className="py-2 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="flex items-center gap-2 font-medium">
                      <Icon className="h-4 w-4" aria-hidden />
                      {orderTypeLabel(t.orderType)}
                      <span className="font-normal text-muted">
                        {t.orderCount} orders
                      </span>
                    </span>
                    <span className="font-semibold">
                      {money(t.eligibleOrderTotal, summary.currency)}
                      <span className="font-normal text-muted">
                        {" "}· {money(t.commissionAmount, summary.currency)} commission
                      </span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded bg-brand-soft" aria-hidden>
                    <div className="h-full rounded bg-brand"
                      style={{ width: `${Math.round((t.eligibleOrderTotal / maxTypeSales) * 100)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-sm text-muted">
            All completed orders count — delivery, pickup, dine-in and
            staff-entered.
          </p>
        </SectionCard>
      ) : null}
    </div>
  );
}

function HowCountedCard() {
  const steps: { icon: LucideIcon; title: string; body: string }[] = [
    { icon: CheckCircle2, title: "Completed orders only",
      body: "Cancelled and rejected orders never count." },
    { icon: Coins, title: "Whole final total",
      body: "After discount, including delivery and charges." },
    { icon: Undo2, title: "Refund after statement",
      body: "Comes back as credit on the next statement." },
    { icon: Wallet, title: "Separate bill",
      body: "Paid like your plan bill. Unpaid never stops ordering." },
  ];
  return (
    <SectionCard ariaLabel="How commission is counted">
      <CardTitle icon={Clock}>How commission is counted</CardTitle>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step) => (
          <div key={step.title} className="rounded-control border border-line p-3 text-sm">
            <step.icon className="h-5 w-5 text-brand" aria-hidden />
            <p className="mt-1 font-semibold">{step.title}</p>
            <p className="text-muted">{step.body}</p>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

function StatementDetail({ statement, canPay, onPayBill, onClose }: {
  statement: CommissionStatement;
  canPay: boolean;
  onPayBill: (invoiceId: string | null) => void;
  onClose: () => void;
}) {
  const detail = useQuery({
    queryKey: ["subscription", "commission", "statement", statement.id],
    queryFn: () => commissionApi.statement(statement.id),
  });
  const [branch, setBranch] = useState<{ id: string; name: string } | null>(null);
  const s = detail.data?.statement ?? statement;
  const state = statementState(s);
  const cur = s.currency;

  return (
    <SectionCard ariaLabel="Commission bill details" className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {statementKindLabel(s.kind)} · {karachiDate(s.periodStartUtc)} – {karachiDate(s.periodEndUtc)}
          {s.statementNumber ? <> · Statement {s.statementNumber}</> : null}
        </h3>
        <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
      </div>

      {state === "pending-issuance" ? (
        <p className="mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm" role="status">
          This bill is being prepared — it is not ready to pay yet. The amount worked out so far
          is {money(s.preCreditNet, cur)}, before any credit is taken off — credit you have
          saved may make the final bill smaller. When the bill is ready it will show here with
          its due date, and you pay it like any other bill.
        </p>
      ) : state === "nothing-to-pay" ? (
        <p className="mt-2 text-sm text-muted">
          {s.creditEarned > 0
            ? `Nothing to pay for this period. ${money(s.creditEarned, cur)} of commission credit was saved for you — it will reduce your next commission bill.`
            : "Nothing to pay for this period."}
        </p>
      ) : (
        <div className="mt-2 text-sm">
          <p>
            Bill <bdi className="font-semibold">{s.invoiceNumber ?? ""}</bdi>
            {s.dueAtUtc ? <> · pay by {karachiDate(s.dueAtUtc)}</> : null}
            {state === "to-pay" ? (
              <> · <strong>{money(s.outstanding, cur)} still to pay</strong></>
            ) : (
              <> · paid in full</>
            )}
          </p>
          {state === "to-pay" && canPay && s.invoiceId ? (
            <Button className="mt-2" onClick={() => onPayBill(s.invoiceId ?? null)}>
              <Wallet className="me-2 h-4 w-4" aria-hidden /> Pay this commission bill
            </Button>
          ) : state === "to-pay" && !canPay ? (
            <p className="mt-1 text-muted">Ask the shop owner to pay this bill — your job does not include paying.</p>
          ) : null}
        </div>
      )}

      <dl className="mt-3 border-t border-line pt-2 text-base">
        <Row label={`Commission on ${s.accrualCount} completed orders`}>{money(s.grossCommission, cur)}</Row>
        {(s.trialGrossCommission ?? 0) > 0 ? (
          <Row label="Of that, from your free trial">
            {money(s.trialGrossCommission ?? 0, cur)}
          </Row>
        ) : null}
        {s.reversalTotal > 0 ? (
          <Row label="Refunds given back">−{money(s.reversalTotal, cur)}</Row>
        ) : null}
        {s.manualAdjustmentNet !== 0 ? (
          <Row label="Corrections from Dastarkhwan">
            {s.manualAdjustmentNet < 0 ? "−" : "+"}
            {money(Math.abs(s.manualAdjustmentNet), cur)}
          </Row>
        ) : null}
        {s.commissionCreditApplied > 0 ? (
          <Row label="Commission credit used">−{money(s.commissionCreditApplied, cur)}</Row>
        ) : null}
        {s.overpaymentCreditApplied > 0 ? (
          <Row label="Extra money you paid, used here">−{money(s.overpaymentCreditApplied, cur)}</Row>
        ) : null}
        {state !== "pending-issuance" ? (
          <Row label="Bill amount" strong>{money(s.amountDueAtIssue, cur)}</Row>
        ) : null}
        {s.openExceptionCountAtIssue > 0 ? (
          <p className="py-1 text-sm text-muted">
            {s.openExceptionCountAtIssue === 1
              ? "1 order was still waiting for a rate when this bill was made, so it is not in this bill. If it is counted later, it will go on a later bill."
              : `${s.openExceptionCountAtIssue} orders were still waiting for a rate when this bill was made, so they are not in this bill. If they are counted later, they will go on a later bill.`}
          </p>
        ) : null}
      </dl>

      {detail.isLoading ? (
        <Loading label="bill details" />
      ) : detail.isError ? (
        <ErrorState
          message={`The branch details could not be loaded. ${problemMessage(detail.error)}`}
          onRetry={() => void detail.refetch()}
        />
      ) : (
        <>
          {(detail.data?.branchBands.length ?? 0) > 0 ? (
            <div className="mt-3 border-t border-line pt-3">
              <h4 className="flex items-center gap-2 font-semibold"><Building2 className="h-4 w-4" aria-hidden />By branch</h4>
              <ul className="divide-y divide-line">
                {detail.data!.branchBands.map((b, i) => (
                  <li key={`${b.branchId}-${b.ratePercent}-${i}`} className="py-2 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="min-w-0 break-words font-medium">{b.branchName ?? "Branch"}</span>
                      <span className="font-semibold">{money(b.commissionAmount, cur)}</span>
                    </div>
                    <p className="text-muted">
                      {b.orderCount} completed orders · {money(b.eligibleOrderTotal, cur)} of orders ·
                      rate {formatRatePercent(b.ratePercent)}
                      {rateSourceLabel(b.source) ? ` — ${rateSourceLabel(b.source)}` : ""}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-1"
                      aria-pressed={branch?.id === b.branchId}
                      onClick={() =>
                        setBranch(branch?.id === b.branchId ? null : { id: b.branchId, name: b.branchName ?? "Branch" })
                      }
                    >
                      {branch?.id === b.branchId ? "Hide orders" : `See orders from ${b.branchName ?? "this branch"}`}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {(detail.data?.adjustments.length ?? 0) > 0 ? (
            <div className="mt-3 border-t border-line pt-3">
              <h4 className="flex items-center gap-2 font-semibold"><Undo2 className="h-4 w-4" aria-hidden />Corrections and refunds</h4>
              <ul className="divide-y divide-line">
                {detail.data!.adjustments.map((a, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      {a.label}
                      <span className="block text-muted">{karachiDate(a.createdAtUtc)}</span>
                    </span>
                    <span className="font-semibold">
                      {a.signedAmount < 0 ? "−" : "+"}
                      {money(Math.abs(a.signedAmount), cur)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}

      <div className="mt-3 border-t border-line pt-3">
        <h4 className="mb-1 flex items-center gap-2 font-semibold">
          <Receipt className="h-4 w-4" aria-hidden />
          Orders on this bill{branch ? ` — ${branch.name}` : ""}
        </h4>
        <AccrualList statementId={s.id} branchId={branch?.id ?? null} branchName={branch?.name} />
      </div>
    </SectionCard>
  );
}

const STATEMENT_STATUS_CHIPS: {
  key: string | null; label: string; icon: LucideIcon;
}[] = [
  { key: null, label: "All statements", icon: FileText },
  { key: "to-pay", label: "To pay", icon: Wallet },
  { key: "settled", label: "Paid", icon: Check },
  { key: "pending-issuance", label: "Being prepared", icon: Clock },
  { key: "nothing-to-pay", label: "No bill", icon: CheckCircle2 },
  { key: "credit", label: "Credit", icon: Undo2 },
];

/** Download one statement as a plain-text file built from the
 *  server detail (no fake PDF, no invented figures). */
async function downloadStatement(statement: CommissionStatement) {
  const detail = await commissionApi.statement(statement.id);
  const s = detail.statement;
  const lines = [
    `Commission statement${s.statementNumber ? ` ${s.statementNumber}` : ""}`,
    `${statementKindLabel(s.kind)} · ${karachiDate(s.periodStartUtc)} – ${karachiDate(s.periodEndUtc)}`,
    s.invoiceNumber ? `Bill ${s.invoiceNumber}` : "No bill for this statement",
    "",
    `Commission on ${s.accrualCount} completed orders: ${money(s.grossCommission, s.currency)}`,
    ...(s.reversalTotal > 0
      ? [`Refunds given back: -${money(s.reversalTotal, s.currency)}`] : []),
    ...(s.manualAdjustmentNet !== 0
      ? [`Corrections from Dastarkhwan: ${s.manualAdjustmentNet < 0 ? "-" : "+"}${money(Math.abs(s.manualAdjustmentNet), s.currency)}`] : []),
    ...(s.commissionCreditApplied > 0
      ? [`Commission credit used: -${money(s.commissionCreditApplied, s.currency)}`] : []),
    ...(s.overpaymentCreditApplied > 0
      ? [`Extra money you paid, used here: -${money(s.overpaymentCreditApplied, s.currency)}`] : []),
    `Bill amount: ${money(s.amountDueAtIssue, s.currency)}`,
    ...(s.outstanding > 0
      ? [`Still to pay: ${money(s.outstanding, s.currency)}`] : []),
    "",
    "By branch:",
    ...detail.branchBands.map((b) =>
      `${b.branchName ?? "Branch"}: ${b.orderCount} orders, ${money(b.eligibleOrderTotal, s.currency)} of orders, rate ${formatRatePercent(b.ratePercent)}, commission ${money(b.commissionAmount, s.currency)}`),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `commission-statement-${s.statementNumber ?? s.id}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

function StatementsCard({ canPay, onPayBill }: Pick<CommissionTabProps, "canPay" | "onPayBill">) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [openId, setOpenId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const query = useQuery({
    queryKey: ["subscription", "commission", "statements-page",
      search, status ?? "", year ?? "", page, pageSize],
    queryFn: () => commissionApi.statementsPage({
      page, pageSize, search, status, year,
    }),
    placeholderData: (prev) => prev,
  });
  const data = query.data;
  const items = data?.items ?? [];
  const open = items.find((s) => s.id === openId) ?? null;
  const statusCount = (key: string | null) =>
    key == null
      ? data?.statusCounts
          .filter((c) => c.key !== "credit")
          .reduce((n, c) => n + c.count, 0)
      : data?.statusCounts.find((c) => c.key === key)?.count;
  const filtersActive = searchInput !== "" || status != null || year != null;
  const clear = () => {
    setSearchInput(""); setSearch(""); setStatus(null);
    setYear(null); setPage(1);
  };

  return (
    <SectionCard ariaLabel="Commission bills">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <CardTitle icon={FileText}>Past commission statements</CardTitle>
        {filtersActive ? (
          <button type="button" onClick={clear}
            className="inline-flex min-h-[44px] items-center gap-1 px-2 text-sm font-bold text-danger">
            <X className="h-4 w-4" aria-hidden /> Clear filters
          </button>
        ) : null}
      </div>
      <label className="flex min-h-[44px] items-center gap-2 rounded-control border border-line bg-surface px-3 text-muted">
        <Search className="h-4 w-4 flex-none" aria-hidden />
        <input type="search" value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Find month or reference, e.g. Dec 2026"
          aria-label="Find statement"
          className="min-h-[42px] min-w-0 flex-1 bg-transparent text-ink outline-none" />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Statement status filter">
        {STATEMENT_STATUS_CHIPS.map((chip) => (
          <FilterChip key={chip.label} icon={chip.icon} label={chip.label}
            count={statusCount(chip.key)} active={status === chip.key}
            onClick={() => { setStatus(chip.key); setPage(1); }} />
        ))}
        <label className="inline-flex items-center gap-2 text-sm font-medium text-muted">
          <CalendarDays className="h-4 w-4" aria-hidden /> Year
          <select aria-label="Year filter" value={year ?? ""}
            className="min-h-[44px] rounded-control border border-line bg-surface px-2 text-ink"
            onChange={(e) => {
              setYear(e.target.value ? Number(e.target.value) : null);
              setPage(1);
            }}>
            <option value="">All years</option>
            {(data?.yearCounts ?? []).map((c) => (
              <option key={c.key} value={c.key}>
                {c.key} ({c.count})
              </option>
            ))}
          </select>
        </label>
      </div>
      {downloadError ? (
        <p className="mt-2 text-sm text-danger" role="alert">{downloadError}</p>
      ) : null}
      {query.isLoading ? (
        <Loading label="commission bills" />
      ) : query.isError ? (
        <ErrorState
          message={`Your commission bills could not be loaded. ${problemMessage(query.error)}`}
          onRetry={() => void query.refetch()}
        />
      ) : !data || data.totalCount === 0 ? (
        filtersActive ? (
          <div className="py-4 text-center">
            <FileText className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden />
            <p className="text-sm text-muted">No statements match these filters.</p>
            <Button variant="outline" className="mt-2" onClick={clear}>
              <X className="me-2 h-4 w-4" aria-hidden /> Clear filters
            </Button>
          </div>
        ) : (
          <EmptyState
            kind="waiting" title="No commission bills yet"
            body="When a commission bill is made for your shop, it will show here with the orders it covers."
          />
        )
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.map((s) => {
              const state = statementState(s);
              return (
                <li key={s.id} className="py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-start gap-2 break-words">
                      <FileText className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
                      <span>
                        <span className="font-medium">{statementKindLabel(s.kind)}</span>{" "}
                        <span className="text-sm text-muted">
                          {karachiDate(s.periodStartUtc)} – {karachiDate(s.periodEndUtc)}
                          {s.statementNumber ? <> · Statement {s.statementNumber}</> : null}
                          {s.invoiceNumber ? <> · Bill {s.invoiceNumber}</> : null}
                          {state === "to-pay" && s.dueAtUtc ? <> · pay by {karachiDate(s.dueAtUtc)}</> : null}
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        {money(state === "pending-issuance" ? s.preCreditNet : s.amountDueAtIssue, s.currency)}
                      </span>
                      {state === "pending-issuance" ? (
                        <Badge tone="warning">Bill being prepared</Badge>
                      ) : state === "to-pay" ? (
                        <>
                          {statementBadge(s) === "overdue" ? (
                            <Badge tone="danger">Overdue</Badge>
                          ) : statementBadge(s) === "part-paid" ? (
                            <Badge tone="info">Part-paid</Badge>
                          ) : null}
                          <Badge tone="warning">{money(s.outstanding, s.currency)} to pay</Badge>
                        </>
                      ) : state === "settled" ? (
                        <Badge tone="success">Paid</Badge>
                      ) : (
                        <Badge tone="neutral">Nothing to pay</Badge>
                      )}
                    </span>
                  </div>
                  {state === "pending-issuance" ? (
                    <p className="mt-0.5 text-sm text-muted">
                      Not ready to pay yet — amount before any credit is taken off.
                    </p>
                  ) : null}
                  <span className="mt-1 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-expanded={openId === s.id}
                      onClick={() => setOpenId(openId === s.id ? null : s.id)}
                    >
                      <Receipt className="me-1 h-4 w-4" aria-hidden />
                      {openId === s.id ? "Hide details" : "See details and orders"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDownloadError(null);
                        void downloadStatement(s).catch(() =>
                          setDownloadError(
                            "That statement could not be downloaded — please try again."));
                      }}
                    >
                      <Download className="me-1 h-4 w-4" aria-hidden />
                      Download
                    </Button>
                  </span>
                  {openId === s.id && open ? (
                    <StatementDetail
                      statement={open}
                      canPay={canPay}
                      onPayBill={onPayBill}
                      onClose={() => setOpenId(null)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 rounded-control bg-brand-soft/50 px-3 py-2 text-sm">
            <span>Filtered: <strong>{data.totalCount} statements</strong></span>
            <span>
              net commission{" "}
              <strong>
                {data.filteredNetCommission < 0
                  ? `${money(-data.filteredNetCommission, "PKR")} credit`
                  : money(data.filteredNetCommission, "PKR")}
              </strong>
            </span>
          </p>
          <Pager label="Statements pages" page={page} pageSize={pageSize}
            total={data.totalCount} perPageOptions={[5, 10, 20]}
            onPage={setPage}
            onPageSize={(n) => { setPageSize(n); setPage(1); }} />
        </>
      )}
    </SectionCard>
  );
}

function SettlementHistory({
  payments,
  invoices,
  settlementState,
  onRetrySettlement,
}: Pick<CommissionTabProps, "payments" | "invoices" | "settlementState" | "onRetrySettlement">) {
  const commissionInvoiceIds = new Set(
    invoices.filter((i) => isCommissionPurpose(i.purpose)).map((i) => i.id),
  );
  const rows = payments.filter(
    (p) => isCommissionPurpose(p.purpose) || commissionInvoiceIds.has(p.invoiceId),
  );
  return (
    <SectionCard ariaLabel="Commission payments">
      <CardTitle icon={Banknote}>Commission payments</CardTitle>
      {settlementState === "loading" ? (
        <Loading label="commission payments" />
      ) : settlementState === "error" ? (
        <ErrorState
          message="Your commission payments could not be loaded. Nothing has changed — please try again."
          onRetry={onRetrySettlement}
        />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">
          No commission payments yet. When you pay a commission bill, it will show here — plan
          payments stay in the Payments tab.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((p) => (
            <li key={p.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{money(p.amount, p.currency)}</span> · Commission
                  bill payment · {paymentMethodLabel(p.method)} · {karachiDate(p.submittedAtUtc)}
                  <span className="block text-muted">
                    Ref <bdi className="break-all">{p.reference}</bdi>
                    {p.invoiceNumber ? <> · Bill {p.invoiceNumber}</> : null}
                  </span>
                </span>
                <Badge tone={paymentStatusLabel(p.status) === "Confirmed" ? "success" : "warning"}>
                  {paymentStatusLabel(p.status)}
                </Badge>
              </div>
              {paymentStatusLabel(p.status) === "Not accepted" && p.rejectionReason ? (
                <p className="mt-1 text-danger">
                  Why it was not accepted: {p.rejectionReason}. Please check and tell us again
                  from the Pay a bill tab.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** CT-03 acknowledgement card (fix cycle 1 P1-2): bound consent —
 *  shows when never acknowledged for the rate shown now, with a
 *  rate-change notice naming old vs new rate and every branch
 *  special rate. Exported so Plan & bills overview can render it
 *  while the Commission tab is absent dark (consent recovery must
 *  stay reachable); the tab renders it too. A failed read shows
 *  error + retry instead of vanishing. */
export function DisclosureCard() {
  const queryClient = useQueryClient();
  const disclosure = useQuery({
    queryKey: ["subscription", "commission", "disclosure"],
    queryFn: commissionApi.disclosure,
  });
  const record = useMutation({
    mutationFn: () => commissionApi.recordDisclosure("MerchantAcknowledgement"),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["subscription", "commission", "disclosure"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["subscription", "commission", "summary"],
      });
    },
  });
  if (disclosure.isLoading) return null;
  if (disclosure.isError || !disclosure.data)
    return (
      <SectionCard ariaLabel="Commission terms">
        <CardTitle icon={ShieldCheck}>How commission works for your shop</CardTitle>
        <ErrorState
          message={`Your commission terms could not be loaded. Nothing has changed — please try again. ${problemMessage(disclosure.error)}`}
          onRetry={() => void disclosure.refetch()}
        />
      </SectionCard>
    );
  const d = disclosure.data;
  if (d.consentRecorded) return null;
  const notice = rateChangeNotice(d);
  const branchLine = branchRatesLine(d.branchRates);
  // Fix cycle 2: a branch-only (or source-only) re-ask leaves the
  // shop rate unchanged — the heading must not claim it changed.
  const shopRateChanged =
    (d.consentRatePercent ?? null) !== (d.effectiveRatePercent ?? null);
  return (
    <SectionCard ariaLabel="Commission terms">
      <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
        <ShieldCheck className="h-5 w-5" aria-hidden />
        {notice
          ? shopRateChanged
            ? "Your commission rate has changed"
            : "Your commission terms have changed"
          : "How commission works for your shop"}
      </h2>
      {notice ? (
        <p className="mb-1 text-sm font-medium" role="alert">{notice}</p>
      ) : null}
      <p className="text-sm text-muted">{d.disclosureText}</p>
      {branchLine ? <p className="mt-1 text-sm text-muted">{branchLine}</p> : null}
      <Button
        className="mt-2"
        disabled={record.isPending}
        onClick={() => record.mutate()}
      >
        <Check className="me-2 h-4 w-4" aria-hidden />
        {record.isPending ? "Please wait…" : "I understand"}
      </Button>
      {record.isError ? (
        <p className="mt-1 text-sm text-danger" role="alert">
          That did not save — please try again. {problemMessage(record.error)}
        </p>
      ) : null}
    </SectionCard>
  );
}

export default function CommissionTab(props: CommissionTabProps) {
  const summary = useQuery({
    queryKey: ["subscription", "commission", "summary"],
    queryFn: commissionApi.summary,
  });
  const live = summary.data?.enablementMode === "Live";
  // Owner-only defence in depth: the tab is already gated on
  // subscription.view (managers/cashiers never reach it), but a
  // 403 here renders the lock with no amounts, never figures.
  const forbidden =
    summary.isError &&
    ((summary.error as { status?: number } | null)?.status === 403 ||
      (summary.error as { code?: string } | null)?.code ===
        "subscription.forbidden");

  if (forbidden) {
    return (
      <SectionCard ariaLabel="Commission">
        <div className="py-6 text-center">
          <span className="inline-flex h-14 w-14 items-center justify-center rounded-card bg-brand-soft text-brand-deep">
            <Lock className="h-7 w-7" aria-hidden />
          </span>
          <h2 className="mt-3 text-base font-semibold">
            Plan, bills and commission are owner-only
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">
            Money bills stay with the owner. Ask the owner if a bill needs
            paying.
          </p>
        </div>
      </SectionCard>
    );
  }

  return (
    <div className="space-y-3">
      {summary.isLoading ? (
        <SectionCard ariaLabel="Commission">
          <CardTitle icon={Percent}>Commission</CardTitle>
          <Loading label="commission" />
        </SectionCard>
      ) : summary.isError ? (
        <SectionCard ariaLabel="Commission">
          <CardTitle icon={Percent}>Commission</CardTitle>
          <ErrorState
            message={`Your commission figures could not be loaded. Nothing has changed — please try again. ${problemMessage(summary.error)}`}
            onRetry={() => void summary.refetch()}
          />
        </SectionCard>
      ) : summary.data ? (
        <SummaryCard
          summary={summary.data}
          isAnnual={props.isAnnual}
          canPay={props.canPay}
          onPayBill={props.onPayBill}
        />
      ) : null}

      {live && summary.data ? (
        <>
          <BreakdownCards summary={summary.data} />
          <OrdersCountedCard summary={summary.data} />
          <HowCountedCard />
        </>
      ) : null}

      {live || summary.data?.hasCommissionHistory ? <DisclosureCard /> : null}
      <StatementsCard canPay={props.canPay} onPayBill={props.onPayBill} />
      <SettlementHistory
        payments={props.payments}
        invoices={props.invoices}
        settlementState={props.settlementState}
        onRetrySettlement={props.onRetrySettlement}
      />
    </div>
  );
}

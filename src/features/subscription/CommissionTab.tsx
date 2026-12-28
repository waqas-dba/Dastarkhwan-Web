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
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { EmptyState, ErrorState, SectionCard, problemMessage } from "@/components/shared";
import type { InvoiceDto, ManualPayment } from "./api";
import {
  branchRatesLine,
  channelLabel,
  commissionApi,
  rateChangeNotice,
  statementBadge,
  statementKindLabel,
  statementState,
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

function RateCard({ summary }: { summary: CommissionSummary }) {
  const rate = summary.effectiveRatePercent;
  const source = rateSourceLabel(summary.effectiveRateSource);
  if (rate == null) {
    return (
      <div>
        <p className="text-base font-semibold">Your commission rate is not set yet</p>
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
        <p className="text-base font-semibold">Your shop rate is 0%</p>
        <p className="mt-1 text-sm text-muted">
          You pay no commission on completed orders at this rate, unless a special rate is
          set for a branch; that branch&apos;s orders are counted at the branch rate. {source}
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className="text-base font-semibold">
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
        <h2 className="mb-1 text-base font-semibold">Commission is not on for your shop</h2>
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
  return (
    <SectionCard ariaLabel="Commission summary">
      <h2 className="mb-2 text-base font-semibold">Commission</h2>
      {summary.paused ? (
        <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm" role="status">
          Commission is paused by Dastarkhwan right now. Your figures below are safe — nothing
          is lost, and a bill that is already made can still be paid. Orders you complete while
          it is paused may be counted when it starts again.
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
          <h3 className="font-semibold">This period</h3>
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
            Pay a bill
          </Button>
        ) : summary.outstandingCommission > 0 || summary.outstandingSubscription > 0 ? (
          <p className="mt-2 text-sm text-muted">
            Ask the shop owner to pay these bills — your job does not include paying.
          </p>
        ) : null}
      </div>

      {summary.commissionCreditBalance > 0 || summary.overpaymentCreditBalance > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="font-semibold">Credit saved up</h3>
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

function AccrualList({ statementId, branchId, branchName }: {
  statementId?: string | null;
  branchId?: string | null;
  branchName?: string | null;
}) {
  const query = useInfiniteQuery({
    queryKey: ["subscription", "commission", "accruals", statementId ?? "", branchId ?? ""],
    queryFn: ({ pageParam }) => commissionApi.accruals(pageParam, statementId, branchId),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? pages.length + 1 : undefined,
  });
  if (query.isLoading) return <Loading label="orders" />;
  if (query.isError)
    return (
      <ErrorState
        message={`The orders could not be loaded. ${problemMessage(query.error)}`}
        onRetry={() => void query.refetch()}
      />
    );
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const total = query.data?.pages[0]?.totalCount ?? 0;
  if (items.length === 0)
    return (
      <p className="text-sm text-muted">
        No orders {branchName ? `from ${branchName} ` : ""}to show here yet.
      </p>
    );
  return (
    <>
      <ul className="divide-y divide-line">
        {items.map((a) => (
          <li key={a.accrualId} className="py-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 break-words font-medium">
                Order {a.orderNumber}
                <span className="font-normal text-muted">
                  {" "}· {a.branchName ?? "Branch"} · {channelLabel(a.channel)} ·{" "}
                  {karachiDate(a.completedAtUtc)}
                </span>
              </span>
              <span className="font-semibold">{money(a.commissionAmount, "PKR")}</span>
            </div>
            <p className="text-muted">
              Order total {money(a.orderTotal, "PKR")} · rate {formatRatePercent(a.ratePercent)}
              {a.rateSource === "RecoveryOverride"
                ? " · rate set by Dastarkhwan for this order"
                : ""}
              {a.isTrialAtCompletion ? " · during your free trial" : ""}
              {!statementId ? (a.statementId ? " · already on a bill" : " · not on a bill yet") : ""}
            </p>
          </li>
        ))}
      </ul>
      {query.hasNextPage ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? "Please wait…" : "Show more orders"}
          </Button>
          <span className="text-sm text-muted">Showing {items.length} of {total}</span>
        </div>
      ) : null}
    </>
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
              Pay this commission bill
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
              <h4 className="font-semibold">By branch</h4>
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
              <h4 className="font-semibold">Corrections and refunds</h4>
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
        <h4 className="mb-1 font-semibold">
          Orders on this bill{branch ? ` — ${branch.name}` : ""}
        </h4>
        <AccrualList statementId={s.id} branchId={branch?.id ?? null} branchName={branch?.name} />
      </div>
    </SectionCard>
  );
}

function StatementsCard({ canPay, onPayBill }: Pick<CommissionTabProps, "canPay" | "onPayBill">) {
  const query = useInfiniteQuery({
    queryKey: ["subscription", "commission", "statements"],
    queryFn: ({ pageParam }) => commissionApi.statements(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.reduce((n, p) => n + p.items.length, 0) < last.totalCount ? pages.length + 1 : undefined,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const total = query.data?.pages[0]?.totalCount ?? 0;
  const open = items.find((s) => s.id === openId) ?? null;

  return (
    <SectionCard ariaLabel="Commission bills">
      <h2 className="mb-2 text-base font-semibold">Commission bills</h2>
      {query.isLoading ? (
        <Loading label="commission bills" />
      ) : query.isError ? (
        <ErrorState
          message={`Your commission bills could not be loaded. ${problemMessage(query.error)}`}
          onRetry={() => void query.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          kind="waiting" title="No commission bills yet"
          body="When a commission bill is made for your shop, it will show here with the orders it covers."
        />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.map((s) => {
              const state = statementState(s);
              return (
                <li key={s.id} className="py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{statementKindLabel(s.kind)}</span>{" "}
                      <span className="text-sm text-muted">
                        {karachiDate(s.periodStartUtc)} – {karachiDate(s.periodEndUtc)}
                        {s.statementNumber ? <> · Statement {s.statementNumber}</> : null}
                        {s.invoiceNumber ? <> · Bill {s.invoiceNumber}</> : null}
                        {state === "to-pay" && s.dueAtUtc ? <> · pay by {karachiDate(s.dueAtUtc)}</> : null}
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
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-1"
                    aria-expanded={openId === s.id}
                    onClick={() => setOpenId(openId === s.id ? null : s.id)}
                  >
                    {openId === s.id ? "Hide details" : "See details and orders"}
                  </Button>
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
          {query.hasNextPage ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                {query.isFetchingNextPage ? "Please wait…" : "Show more bills"}
              </Button>
              <span className="text-sm text-muted">Showing {items.length} of {total}</span>
            </div>
          ) : null}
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
      <h2 className="mb-2 text-base font-semibold">Commission payments</h2>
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
        <h2 className="mb-1 text-base font-semibold">How commission works for your shop</h2>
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
      <h2 className="mb-1 text-base font-semibold">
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
  const [showRecent, setShowRecent] = useState(false);
  const live = summary.data?.enablementMode === "Live";

  return (
    <div>
      {summary.isLoading ? (
        <SectionCard ariaLabel="Commission">
          <h2 className="mb-2 text-base font-semibold">Commission</h2>
          <Loading label="commission" />
        </SectionCard>
      ) : summary.isError ? (
        <SectionCard ariaLabel="Commission">
          <h2 className="mb-2 text-base font-semibold">Commission</h2>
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

      {live ? (
        <SectionCard ariaLabel="Recent orders with commission">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Recent orders with commission</h2>
            <Button size="sm" variant="outline" aria-expanded={showRecent} onClick={() => setShowRecent(!showRecent)}>
              {showRecent ? "Hide orders" : "See orders"}
            </Button>
          </div>
          <p className="mt-1 text-sm text-muted">
            Every completed order and the commission worked out on it, newest first.
          </p>
          {showRecent ? (
            <div className="mt-2">
              <AccrualList />
            </div>
          ) : null}
        </SectionCard>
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

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import CommissionTab from "./CommissionTab";
import { PlanCard } from "./PlanCard";
import { planCommissionLine, trialCommissionLine } from "./model";
import {
  planCommissionLine as pricingCommissionLine,
  trialCommissionLine as pricingTrialCommissionLine,
} from "@/features/marketing/pricing";
import {
  branchRatesLine,
  commissionTabVisible,
  pageWindow,
  rateChangeNotice,
  statementBadge,
  statementState,
  type CommissionStatement,
  type CommissionSummary,
} from "./commission";

/**
 * BILL-10 tenant commission UI — MOCK-API evidence only (fake
 * apiRequest below; no real backend). Contract shapes mirror
 * BILL-08 §9.2 tenant DTOs.
 */
const state = vi.hoisted(() => ({
  summary: null as Record<string, unknown> | null,
  summaryError: null as Error | null,
  statements: [] as Record<string, unknown>[],
  detail: null as Record<string, unknown> | null,
  accruals: [] as Record<string, unknown>[],
  disclosure: null as Record<string, unknown> | null,
  disclosurePosts: [] as string[],
  requests: [] as string[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: { kind?: string } }) => {
    state.requests.push(path);
    if (path === "/subscription/commission/summary") {
      if (state.summaryError) throw state.summaryError;
      return state.summary;
    }
    // Server simulation: filtering/pagination/subtotals/facets
    // happen here (the "server"), never in the component.
    if (path.startsWith("/subscription/commission/statements?")) {
      const q = new URLSearchParams(path.split("?")[1]);
      const page = Number(q.get("page") ?? 1);
      const pageSize = Number(q.get("pageSize") ?? 20);
      const search = (q.get("search") ?? "").toLowerCase();
      const status = q.get("status");
      const year = q.get("year");
      type Row = Record<string, unknown>;
      const stateOf = (r: Row) =>
        r.issuanceState === "PendingIssuance" ||
        (!r.invoiceId && (Number(r.amountDueAtIssue) > 0 || Number(r.preCreditNet) > 0))
          ? "pending-issuance"
          : !r.invoiceId
            ? "nothing-to-pay"
            : Number(r.outstanding) > 0
              ? "to-pay"
              : "settled";
      const searched = (state.statements as Row[]).filter((r) =>
        !search ||
        `${r.statementNumber ?? ""} ${r.invoiceNumber ?? ""} ${r.kind}`
          .toLowerCase().includes(search) ||
        // month+year phrase against period start (server rule)
        new Date(String(r.periodStartUtc))
          .toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })
          .toLowerCase() === search);
      const byYear = searched.filter((r) =>
        !year || new Date(String(r.periodStartUtc)).getUTCFullYear() === Number(year));
      const filtered = byYear.filter((r) =>
        !status ||
        (status === "credit"
          ? stateOf(r) === "nothing-to-pay" &&
            (Number(r.creditEarned ?? 0) > 0 || Number(r.preCreditNet) < 0)
          : stateOf(r) === status));
      const countBy = (rows: Row[], fn: (r: Row) => string) => {
        const map = new Map<string, number>();
        rows.forEach((r) => map.set(fn(r), (map.get(fn(r)) ?? 0) + 1));
        return [...map.entries()].map(([key, count]) => ({ key, count }));
      };
      return {
        items: filtered.slice((page - 1) * pageSize, page * pageSize),
        totalCount: filtered.length,
        page,
        pageSize,
        filteredNetCommission: filtered.reduce(
          (n, r) => n + Number(r.preCreditNet ?? 0), 0),
        statusCounts: ["to-pay", "settled", "pending-issuance", "nothing-to-pay", "credit"]
          .map((key) => ({
            key,
            count: byYear.filter((r) =>
              key === "credit"
                ? stateOf(r) === "nothing-to-pay" &&
                  (Number(r.creditEarned ?? 0) > 0 || Number(r.preCreditNet) < 0)
                : stateOf(r) === key).length,
          })),
        yearCounts: countBy(
          searched.filter((r) => !status || stateOf(r) === status),
          (r) => String(new Date(String(r.periodStartUtc)).getUTCFullYear())),
      };
    }
    if (path.startsWith("/subscription/commission/statements/")) return state.detail;
    if (path === "/subscription/commission/disclosure") {
      if (options?.method === "POST") {
        state.disclosurePosts.push(options.body?.kind ?? "");
        if (state.disclosure) state.disclosure = { ...state.disclosure, consentRecorded: true };
        return {};
      }
      return state.disclosure;
    }
    if (path.startsWith("/subscription/commission/accruals")) {
      const q = new URLSearchParams(path.split("?")[1] ?? "");
      const page = Number(q.get("page") ?? 1);
      const pageSize = Number(q.get("pageSize") ?? 20);
      type Row = Record<string, unknown>;
      const bucket = (r: Row) =>
        r.channel === "WhatsApp" ? "WhatsApp" : String(r.orderType ?? "Other");
      const base = (withType: boolean, withBranch: boolean) =>
        (state.accruals as Row[]).filter((r) => {
          if (q.get("statementId") && r.statementId !== q.get("statementId")) return false;
          if (withBranch && q.get("branchId") && r.branchId !== q.get("branchId")) return false;
          if (withType && q.get("orderType") && bucket(r) !== q.get("orderType")) return false;
          if (q.get("fromUtc") && String(r.completedAtUtc) < q.get("fromUtc")!) return false;
          if (q.get("toUtc") && String(r.completedAtUtc) >= q.get("toUtc")!) return false;
          const search = (q.get("search") ?? "").replace(/^#/, "").toLowerCase();
          if (search && !`${r.orderNumber} ${r.orderType ?? ""} ${r.channel}`
            .toLowerCase().includes(search)) return false;
          return true;
        });
      const filtered = [...base(true, true)];
      const sort = q.get("sort");
      filtered.sort((a, b) =>
        sort === "commission-desc"
          ? Number(b.commissionAmount) - Number(a.commissionAmount)
          : sort === "total-desc"
            ? Number(b.orderTotal) - Number(a.orderTotal)
            : String(b.completedAtUtc).localeCompare(String(a.completedAtUtc)));
      const typeBase = base(false, true);
      const branchBase = base(true, false);
      const branchMap = new Map<string, { count: number; branchName: unknown }>();
      branchBase.forEach((r) => {
        const entry = branchMap.get(String(r.branchId)) ??
          { count: 0, branchName: r.branchName ?? null };
        entry.count += 1;
        branchMap.set(String(r.branchId), entry);
      });
      return {
        items: filtered.slice((page - 1) * pageSize, page * pageSize),
        totalCount: filtered.length,
        page,
        pageSize,
        filteredOrderTotal: filtered.reduce((n, r) => n + Number(r.orderTotal), 0),
        filteredCommission: filtered.reduce((n, r) => n + Number(r.commissionAmount), 0),
        orderTypeCounts: ["Delivery", "Pickup", "DineIn", "WhatsApp", "Other"]
          .map((key) => ({ key, count: typeBase.filter((r) => bucket(r) === key).length })),
        branchCounts: [...branchMap.entries()].map(([branchId, v]) => ({
          key: branchId, branchId, branchName: v.branchName, count: v.count,
        })),
      };
    }
    throw new Error(`unexpected ${path}`);
  }),
}));

const iso = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

function summary(over: Record<string, unknown> = {}) {
  return {
    currency: "PKR",
    enablementMode: "Live",
    effectiveRatePercent: 3,
    effectiveRateSource: "Plan",
    currentPeriod: {
      periodStartUtc: iso(-10),
      periodEndUtc: iso(20),
      eligibleOrderTotal: 50000,
      orderCount: 42,
      accruedCommission: 1500,
    },
    accruedUnbilled: 1500,
    outstandingCommission: 900,
    outstandingSubscription: 2999,
    commissionCreditBalance: 200,
    overpaymentCreditBalance: 500,
    openExceptionCount: 0,
    nextStatementAtUtc: iso(20),
    paused: false,
    ...over,
  };
}

function statement(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "st1",
    kind: "Canonical",
    periodStartUtc: iso(-40),
    periodEndUtc: iso(-10),
    currency: "PKR",
    grossCommission: 1200,
    reversalTotal: 100,
    manualAdjustmentNet: -50,
    preCreditNet: 1050,
    commissionCreditApplied: 150,
    overpaymentCreditApplied: 0,
    creditEarned: 0,
    amountDueAtIssue: 900,
    accrualCount: 30,
    adjustmentCount: 2,
    openExceptionCountAtIssue: 0,
    issuedAtUtc: iso(-10),
    invoiceId: "inv-comm-1",
    invoiceNumber: "C-100",
    dueAtUtc: iso(5),
    invoiceTotal: 900,
    invoicePaid: 0,
    outstanding: 900,
    issuanceState: "Issued",
    ...over,
  };
}

function renderTab(props: Partial<React.ComponentProps<typeof CommissionTab>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CommissionTab
        canPay
        isAnnual={false}
        payments={[]}
        invoices={[]}
        settlementState="ready"
        onRetrySettlement={() => undefined}
        onPayBill={() => undefined}
        {...props}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.summary = summary();
  state.summaryError = null;
  state.statements = [];
  state.detail = null;
  state.accruals = [];
  state.disclosure = {
    effectiveRatePercent: 3,
    effectiveRateSource: "Plan",
    disclosureText: "Commission of 3% is counted on each completed order.",
    disclosureVersion: 1,
    consentRecorded: true,
    consentRecordedAtUtc: iso(-1),
    enablementMode: "Live",
    isTrialing: false,
  };
  state.disclosurePosts = [];
  state.requests = [];
});

describe("tenant commission summary (mock API)", () => {
  it("None and ShadowHidden render identically — shadow is never named or hinted", async () => {
    const notLive = {
      enablementMode: "None",
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      currentPeriod: null,
      accruedUnbilled: 0,
      outstandingCommission: 0,
      outstandingSubscription: 0,
      commissionCreditBalance: 0,
      overpaymentCreditBalance: 0,
      nextStatementAtUtc: null,
    };
    state.summary = summary(notLive);
    const first = renderTab();
    expect(await screen.findByText("Commission is not on for your shop")).toBeInTheDocument();
    const noneText = first.container.textContent;
    first.unmount();

    state.summary = summary({ ...notLive, enablementMode: "ShadowHidden" });
    const second = renderTab();
    expect(await screen.findByText("Commission is not on for your shop")).toBeInTheDocument();
    expect(second.container.textContent).toBe(noneText);
    expect(second.container.textContent).not.toMatch(/shadow/i);
  });

  it("live: rate + source + Rs 1,000 example, period, split outstanding, both credits distinguished", async () => {
    renderTab({ isAnnual: true });
    expect(await screen.findByText(/Your rate: 3% of each completed order/)).toBeInTheDocument();
    expect(screen.getByText(/On a Rs 1,000 order, commission is Rs 30/)).toBeInTheDocument();
    expect(screen.getByText(/This is the rate from your plan/)).toBeInTheDocument();
    expect(screen.getByText(/commission bills come every 30 days/)).toBeInTheDocument();
    expect(screen.getByText("Commission bills still to pay")).toBeInTheDocument();
    expect(screen.getByText("Plan bills still to pay")).toBeInTheDocument();
    expect(screen.getByText(/Commission credit will reduce your next commission bill\. It cannot pay plan bills/)).toBeInTheDocument();
    expect(screen.getByText(/Extra money you paid will reduce your next bill, plan or commission/)).toBeInTheDocument();
  });

  it("paused: full plain sentence, figures kept, never a bare Paused", async () => {
    state.summary = summary({ paused: true });
    renderTab();
    expect(
      await screen.findByText(/Commission is paused by Dastarkhwan right now\. Your figures below are safe/),
    ).toBeInTheDocument();
    expect(screen.getByText(/may be counted when it starts again/)).toBeInTheDocument();
    expect(screen.getByText(/Your rate: 3%/)).toBeInTheDocument();
  });

  it("explicit 0% is free, said plainly with its source and the branch hedge", async () => {
    state.summary = summary({ effectiveRatePercent: 0, effectiveRateSource: "Tenant" });
    renderTab();
    expect(await screen.findByText(/Your shop rate is 0%/)).toBeInTheDocument();
    // Tenant-level 0% is not absolute: a branch rate outranks it,
    // and the heading must not claim "No commission" outright.
    expect(screen.queryByText(/No commission — your rate is 0%/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/You pay no commission on completed orders at this rate, unless a special rate is set for a branch/),
    ).toBeInTheDocument();
    expect(screen.getByText(/special rate for your shop/)).toBeInTheDocument();
  });

  it("never-on with only plan-side money gets the not-on card, identical for None and ShadowHidden", async () => {
    // An unpaid plan renewal + extra money paid are plan-side state,
    // not leftover commission: no "from before" framing, no Rs 0
    // commission row, no commission Pay button.
    const planSideOnly = {
      enablementMode: "None",
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      currentPeriod: null,
      accruedUnbilled: 0,
      outstandingCommission: 0,
      outstandingSubscription: 2999,
      commissionCreditBalance: 0,
      overpaymentCreditBalance: 500,
      nextStatementAtUtc: null,
    };
    state.summary = summary(planSideOnly);
    const first = renderTab();
    expect(await screen.findByText("Commission is not on for your shop")).toBeInTheDocument();
    expect(screen.queryByText(/from before/)).not.toBeInTheDocument();
    expect(screen.queryByText("Commission bills still to pay")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay a bill" })).not.toBeInTheDocument();
    const noneText = first.container.textContent;
    first.unmount();

    state.summary = summary({ ...planSideOnly, enablementMode: "ShadowHidden" });
    const second = renderTab();
    expect(await screen.findByText("Commission is not on for your shop")).toBeInTheDocument();
    expect(second.container.textContent).toBe(noneText);
  });

  it("not-live with leftover commission money keeps the from-before framing and split rows", async () => {
    state.summary = summary({
      enablementMode: "None",
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      currentPeriod: null,
      accruedUnbilled: 0,
      outstandingCommission: 900,
      outstandingSubscription: 2999,
      commissionCreditBalance: 0,
      overpaymentCreditBalance: 0,
      nextStatementAtUtc: null,
    });
    renderTab();
    expect(
      await screen.findByText(/From before: commission bills already made still need paying\./),
    ).toBeInTheDocument();
    // No commission credit exists here, so none is claimed.
    expect(screen.queryByText(/credit saved up is still yours/)).not.toBeInTheDocument();
    expect(screen.getByText("Commission bills still to pay")).toBeInTheDocument();
    expect(screen.getByText("Plan bills still to pay")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay a bill" })).toBeInTheDocument();
  });

  it("not-live exceptions-only leftover names only the waiting orders", async () => {
    state.summary = summary({
      enablementMode: "None",
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      currentPeriod: null,
      accruedUnbilled: 0,
      outstandingCommission: 0,
      outstandingSubscription: 0,
      commissionCreditBalance: 0,
      overpaymentCreditBalance: 0,
      openExceptionCount: 2,
      nextStatementAtUtc: null,
    });
    renderTab();
    expect(
      await screen.findByText(/From before: orders waiting for a rate are shown below\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/still need paying/)).not.toBeInTheDocument();
    expect(screen.queryByText(/credit saved up is still yours/)).not.toBeInTheDocument();
    expect(screen.getByText(/2 orders are waiting for a rate/)).toBeInTheDocument();
  });

  it("not-live negative-reduction-only leftover names only the reduction", async () => {
    state.summary = summary({
      enablementMode: "None",
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      currentPeriod: null,
      accruedUnbilled: -250,
      outstandingCommission: 0,
      outstandingSubscription: 0,
      commissionCreditBalance: 0,
      overpaymentCreditBalance: 0,
      openExceptionCount: 0,
      nextStatementAtUtc: null,
    });
    renderTab();
    expect(
      await screen.findByText(/From before: a reduction already worked out is shown below\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/still need paying/)).not.toBeInTheDocument();
    expect(screen.queryByText(/credit saved up is still yours/)).not.toBeInTheDocument();
    expect(screen.getByText("Coming back to you as a reduction")).toBeInTheDocument();
  });

  it("summary without pay permission says ask the owner instead of a dead end", async () => {
    renderTab({ canPay: false });
    expect(
      await screen.findByText(/Ask the shop owner to pay these bills — your job does not include paying/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay a bill" })).not.toBeInTheDocument();
  });

  it("missing rate is honest (never a fake 0) and exceptions carry no blame", async () => {
    state.summary = summary({
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      openExceptionCount: 2,
    });
    renderTab();
    expect(await screen.findByText("Your commission rate is not set yet")).toBeInTheDocument();
    // Missing tenant rate is not absolute either: a branch rate can
    // still be counting that branch's orders.
    expect(
      screen.getByText(/unless a special rate is set for a branch; that branch's orders are counted at the branch rate/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/rate is 0%/)).not.toBeInTheDocument();
    // BILL-12 P2-5a: no promise that setting a rate counts the
    // waiting orders — Dastarkhwan must fix each one.
    expect(
      screen.getByText(/Orders already waiting for a rate stay waiting until Dastarkhwan fixes each one/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/does not count the waiting ones by itself/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/will be counted then/)).not.toBeInTheDocument();
    expect(screen.getByText(/2 orders are waiting for a rate/)).toBeInTheDocument();
    expect(screen.getByText(/you do not need to do anything/)).toBeInTheDocument();
  });

  it("period and next-bill dates render in Karachi time: 19:00Z is the next day (BILL-12 P2-4)", async () => {
    state.summary = summary({
      currentPeriod: {
        periodStartUtc: "2026-12-31T19:00:00Z",
        periodEndUtc: "2027-01-30T19:00:00Z",
        eligibleOrderTotal: 50000,
        orderCount: 42,
        accruedCommission: 1500,
      },
      nextStatementAtUtc: "2027-01-30T19:00:00Z",
    });
    renderTab();
    expect(
      await screen.findByText(/1 Jan 2027 – 31 Jan 2027\. Your next commission bill will be made on 31 Jan 2027\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/31 Dec 2026/)).not.toBeInTheDocument();
  });

  it("negative accrued unbilled reads as a reduction coming, not a debt", async () => {
    state.summary = summary({ accruedUnbilled: -250 });
    renderTab();
    expect(await screen.findByText("Coming back to you as a reduction")).toBeInTheDocument();
    expect(screen.getByText(/will make your next commission bill smaller/)).toBeInTheDocument();
  });

  it("live before the plan starts: starts-when-plan-starts copy, no period row or invented bill date, money still shown", async () => {
    // BE 68ac245: Live (not paused) with currentPeriod/nextStatement
    // null before the first episode; accruedUnbilled still carries
    // in-interval money.
    state.summary = summary({
      currentPeriod: null,
      nextStatementAtUtc: null,
      accruedUnbilled: 400,
    });
    renderTab();
    expect(
      await screen.findByText(
        /Commission starts when your plan starts\. Your first commission period and your next bill date will show here once your plan period begins\. Any amount already worked out is shown below\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Your rate: 3%/)).toBeInTheDocument();
    expect(screen.queryByText(/Commission is not on/)).not.toBeInTheDocument();
    expect(screen.queryByText("This period")).not.toBeInTheDocument();
    expect(screen.queryByText(/next commission bill will be made on/)).not.toBeInTheDocument();
    // Accrued / outstanding / credit sections render honestly.
    expect(screen.getByText("Worked out, not on a bill yet")).toBeInTheDocument();
    expect(screen.getByText("Rs 400")).toBeInTheDocument();
    expect(screen.getByText("Commission bills still to pay")).toBeInTheDocument();
    expect(screen.getByText("Credit saved up")).toBeInTheDocument();
    // No period figure is displayed, so no reconciling gap note.
    expect(screen.queryByText(/other amounts not yet on a bill/i)).not.toBeInTheDocument();
  });

  it("live + paused before the plan starts: paused sentence and starts copy both apply", async () => {
    state.summary = summary({
      paused: true,
      currentPeriod: null,
      nextStatementAtUtc: null,
      accruedUnbilled: 0,
      outstandingCommission: 0,
      outstandingSubscription: 0,
      commissionCreditBalance: 0,
      overpaymentCreditBalance: 0,
    });
    renderTab();
    expect(
      await screen.findByText(/Commission is paused by Dastarkhwan right now\. Your figures below are safe/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Commission starts when your plan starts\./)).toBeInTheDocument();
    expect(screen.queryByText(/Any amount already worked out/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Commission is not on/)).not.toBeInTheDocument();
    expect(screen.queryByText("This period")).not.toBeInTheDocument();
    expect(screen.queryByText(/next commission bill will be made on/)).not.toBeInTheDocument();
  });

  it("gap note: unbilled above this period's accrued is reconciled neutrally", async () => {
    // The excess need not be earlier amounts — a same-period manual
    // debit alone creates it — so the note must not attribute it.
    state.summary = summary({ accruedUnbilled: 1900 });
    renderTab();
    expect(await screen.findByText(/Commission so far this period/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /That worked-out total also includes other amounts not yet on a bill, so it can be more than this period's commission\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Earlier amounts/)).not.toBeInTheDocument();
  });

  it("reverse gap note: unbilled materially below this period's accrued", async () => {
    // Credits/reversals pull the unbilled net below the period's
    // accruals-only figure; same neutral wording, "less" direction.
    state.summary = summary({ accruedUnbilled: 1000 });
    renderTab();
    expect(await screen.findByText(/Commission so far this period/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Other amounts not yet on a bill are also counted in that total, so it can be less than this period's commission\./,
      ),
    ).toBeInTheDocument();
  });

  it("reverse gap note: negative unbilled net below a positive period figure", async () => {
    state.summary = summary({ accruedUnbilled: -250 });
    renderTab();
    expect(await screen.findByText("Coming back to you as a reduction")).toBeInTheDocument();
    expect(
      screen.getByText(/so it can be less than this period's commission\./),
    ).toBeInTheDocument();
  });

  it("no gap note when unbilled equals this period's accrued (or within dust)", async () => {
    state.summary = summary({ accruedUnbilled: 1500 });
    const first = renderTab();
    expect(await screen.findByText(/Commission so far this period/)).toBeInTheDocument();
    expect(screen.queryByText(/other amounts not yet on a bill/i)).not.toBeInTheDocument();
    first.unmount();
    state.summary = summary({ accruedUnbilled: 1499.999 });
    renderTab();
    expect(await screen.findByText(/Commission so far this period/)).toBeInTheDocument();
    expect(screen.queryByText(/other amounts not yet on a bill/i)).not.toBeInTheDocument();
  });

  it("no gap note for a negative unbilled net, even above this period's figure", async () => {
    // Defined conditions: above requires accruedUnbilled > 0, below
    // requires a positive period figure. (Period accrued is not
    // negative in practice; this pins both guards.)
    state.summary = summary({
      accruedUnbilled: -250,
      currentPeriod: {
        periodStartUtc: iso(-10),
        periodEndUtc: iso(20),
        eligibleOrderTotal: 0,
        orderCount: 0,
        accruedCommission: -500,
      },
    });
    renderTab();
    expect(await screen.findByText("Coming back to you as a reduction")).toBeInTheDocument();
    expect(screen.getByText(/will make your next commission bill smaller/)).toBeInTheDocument();
    // Neither direction: above needs a positive unbilled net, below
    // needs a positive period figure.
    expect(screen.queryByText(/other amounts not yet on a bill/i)).not.toBeInTheDocument();
  });

  it("summary load failure is a plain error with retry, never fake zeros", async () => {
    state.summaryError = new Error("boom");
    renderTab();
    expect(await screen.findByText(/commission figures could not be loaded/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText(/Your rate/)).not.toBeInTheDocument();
  });
});

describe("statements (mock API)", () => {
  it("PendingIssuance with and without issuanceState: bill being prepared, not payable", async () => {
    const pending = {
      invoiceId: null,
      invoiceNumber: null,
      dueAtUtc: null,
      invoiceTotal: null,
      invoicePaid: null,
      outstanding: 0,
      amountDueAtIssue: 1050,
    };
    state.statements = [
      statement({ id: "st-a", ...pending, issuanceState: "PendingIssuance" }),
      statement({ id: "st-b", ...pending, issuanceState: undefined }),
    ];
    // Pure-state legs agree for both payload shapes.
    expect(statementState(state.statements[0] as unknown as CommissionStatement)).toBe("pending-issuance");
    expect(statementState(state.statements[1] as unknown as CommissionStatement)).toBe("pending-issuance");
    expect(
      statementState(statement({ invoiceId: null, amountDueAtIssue: 0, preCreditNet: -100, creditEarned: 100 }) as unknown as CommissionStatement),
    ).toBe("nothing-to-pay");

    state.detail = {
      statement: state.statements[0],
      branchBands: [],
      adjustments: [],
    };
    renderTab();
    expect(await screen.findAllByText("Bill being prepared")).toHaveLength(2);
    // Headline amount is pre-credit and must say so — saved credit
    // not yet applied may make the final bill smaller.
    expect(
      screen.getAllByText(/Not ready to pay yet — amount before any credit is taken off/),
    ).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "See details and orders" })[0]!);
    expect(await screen.findByText(/This bill is being prepared — it is not ready to pay yet/)).toBeInTheDocument();
    expect(screen.getByText(/before any credit is taken off — credit you have saved may make the final bill smaller/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay this commission bill/ })).not.toBeInTheDocument();
  });

  it("detail: branch bands, adjustment label only, recovery-override accrual, pay reuses bill flow", async () => {
    const onPayBill = vi.fn();
    state.statements = [statement()];
    state.detail = {
      statement: statement(),
      branchBands: [
        {
          branchId: "br1",
          branchName: "Main Branch",
          ratePercent: 3,
          source: "Plan",
          eligibleOrderTotal: 40000,
          orderCount: 30,
          commissionAmount: 1200,
        },
      ],
      adjustments: [
        {
          kind: "ManualCredit",
          label: "Correction from Dastarkhwan — reduces your commission",
          signedAmount: -50,
          orderNumber: null,
          createdAtUtc: iso(-12),
        },
      ],
    };
    state.accruals = [
      {
        accrualId: "ac1",
        orderId: "o1",
        orderNumber: "ORD-9",
        branchId: "br1",
        branchName: "Main Branch",
        channel: "Website",
        completedAtUtc: iso(-15),
        orderTotal: 1000,
        ratePercent: 2,
        rateSource: "RecoveryOverride",
        commissionAmount: 20,
        statementId: "st1",
      },
    ];
    renderTab({ onPayBill });
    fireEvent.click(await screen.findByRole("button", { name: "See details and orders" }));
    expect(await screen.findByText("Main Branch")).toBeInTheDocument();
    expect(screen.getByText(/rate 3% — This is the rate from your plan/)).toBeInTheDocument();
    expect(
      screen.getByText("Correction from Dastarkhwan — reduces your commission"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/C-100/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "See orders from Main Branch" }));
    expect(await screen.findByText(/Order ORD-9/)).toBeInTheDocument();
    expect(screen.getByText(/rate set by Dastarkhwan for this order/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pay this commission bill" }));
    expect(onPayBill).toHaveBeenCalledWith("inv-comm-1");
  });

  it("settlement history shows commission payments only, labelled", async () => {
    renderTab({
      payments: [
        {
          id: "p1", invoiceId: "inv-comm-1", amount: 900, currency: "PKR", method: "BankTransfer",
          reference: "REF-C", paidAtUtc: iso(-1), status: "Approved", submittedAtUtc: iso(-1),
          purpose: "Commission", invoiceNumber: "C-100",
        },
        {
          id: "p2", invoiceId: "inv-plan-1", amount: 2999, currency: "PKR", method: "JazzCash",
          reference: "REF-P", paidAtUtc: iso(-1), status: "Approved", submittedAtUtc: iso(-1),
          purpose: "Renewal", invoiceNumber: "P-9",
        },
      ],
      invoices: [],
    });
    expect(await screen.findByText(/Commission bill payment/)).toBeInTheDocument();
    expect(screen.getByText(/REF-C/)).toBeInTheDocument();
    expect(screen.queryByText(/REF-P/)).not.toBeInTheDocument();
  });

  it("settlement history never asserts empty while loading or failed", async () => {
    const loading = renderTab({ settlementState: "loading" });
    expect(await screen.findByText(/Your rate: 3%/)).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading commission payments" })).toBeInTheDocument();
    expect(screen.queryByText(/No commission payments yet/)).not.toBeInTheDocument();
    loading.unmount();

    const onRetrySettlement = vi.fn();
    const failed = renderTab({ settlementState: "error", onRetrySettlement });
    expect(
      await screen.findByText(/Your commission payments could not be loaded/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No commission payments yet/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetrySettlement).toHaveBeenCalledTimes(1);
    failed.unmount();

    // Only a successful empty load may say there are none yet.
    renderTab({ settlementState: "ready" });
    expect(await screen.findByText(/No commission payments yet/)).toBeInTheDocument();
  });
});

describe("public pricing commission line (D8)", () => {
  it("null/absent = no line, explicit 0 = No commission, 3 = plain words with example", () => {
    expect(planCommissionLine(null)).toBeNull();
    expect(planCommissionLine(undefined)).toBeNull();
    expect(planCommissionLine(0)).toBe(
      "No commission on this plan, unless Dastarkhwan sets a special rate for your shop or a branch.",
    );
    expect(planCommissionLine(3)).toBe(
      "Commission: 3% of each completed order (Rs 30 on a Rs 1,000 order). Your shop's rate can differ if Dastarkhwan sets a special rate for your shop or a branch.",
    );
    expect(planCommissionLine(2.5)).toContain("2.5%");
    expect(planCommissionLine(2.5)).toContain("Rs 25");
    // The pricing-page copy of the line must never drift from this one.
    for (const r of [null, undefined, 0, 3, 2.5, 0.5])
      expect(pricingCommissionLine(r)).toBe(planCommissionLine(r));
  });

  it("trial commission line: never silent, effective-rate aware, identical in both copies (CT-03)", () => {
    // Set rate names itself with a worked example; no false
    // "you do not pay it now" promise (a bill can fall due
    // during a long trial).
    expect(trialCommissionLine(3)).toContain("Commission of 3%");
    expect(trialCommissionLine(3)).toContain("Rs 30 on a Rs 1,000 order");
    expect(trialCommissionLine(3)).toContain("bill can arrive and fall due during a long trial");
    expect(trialCommissionLine(3)).not.toContain("you do not pay it now");
    // Explicit 0 and missing rate both speak — silence was the hole.
    expect(trialCommissionLine(0)).toContain("this plan sets no commission");
    expect(trialCommissionLine(0, "Tenant")).toContain("your commission rate is 0%");
    expect(trialCommissionLine(null)).toContain("may still apply");
    expect(trialCommissionLine(undefined)).toContain("may still apply");
    expect(trialCommissionLine(null, "Missing")).toContain("may still apply");
    for (const r of [null, undefined, 0, 3, 2.5])
      expect(pricingTrialCommissionLine(r)).toBe(trialCommissionLine(r));
    for (const src of ["Branch", "Tenant", "Plan", "Platform", "Missing"])
      expect(pricingTrialCommissionLine(3, src)).toBe(trialCommissionLine(3, src));
  });

  it("plan card renders the line only when a rate is set", () => {
    const base = {
      id: "pl1", code: "A", name: "Growth", monthlyPrice: 2999, annualPrice: 29990,
      currency: "PKR", trialDays: 0, publishedVersionId: "v1", entitlements: [],
    };
    const withRate = render(
      <PlanCard plan={{ ...base, commissionRatePercent: 3 }} cycle={0} ctaLabel={null} />,
    );
    expect(screen.getByText(/Commission: 3% of each completed order/)).toBeInTheDocument();
    withRate.unmount();
    render(<PlanCard plan={{ ...base, commissionRatePercent: null }} cycle={0} ctaLabel={null} />);
    expect(screen.queryByText(/Commission:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No commission/)).not.toBeInTheDocument();
  });
});


describe("CT-07 trial subtotal, badges, tab visibility (D-176)", () => {
  it("trial subtotal rows + COD distinction render from server fields", async () => {
    state.summary = summary({
      trialAccruedUnbilled: 450,
      trialStatemented: 900,
      hasCommissionHistory: true,
      consentRecorded: true,
    });
    renderTab();
    expect(
      await screen.findByText("Of that, from your free trial (not on a bill yet)"),
    ).toBeInTheDocument();
    expect(screen.getByText("From your free trial, already on bills")).toBeInTheDocument();
    expect(screen.getByText(/Cash you collect from customers on delivery \(COD\) is your money/)).toBeInTheDocument();
  });

  it("statementBadge: overdue wins, part-paid needs a payment, settled is null", () => {
    const base = statement() as unknown as CommissionStatement;
    const now = new Date();
    expect(statementBadge({ ...base, dueAtUtc: iso(-1), invoicePaid: 100, outstanding: 800 }, now)).toBe("overdue");
    expect(statementBadge({ ...base, dueAtUtc: iso(5), invoicePaid: 100, outstanding: 800 }, now)).toBe("part-paid");
    expect(statementBadge({ ...base, dueAtUtc: iso(5), invoicePaid: 0, outstanding: 900 }, now)).toBeNull();
    expect(statementBadge({ ...base, dueAtUtc: iso(-1), outstanding: 0 }, now)).toBeNull();
    expect(statementBadge({ ...base, invoiceId: null, dueAtUtc: iso(-1) }, now)).toBeNull();
  });

  it("commissionTabVisible: dark+no history absent, history/Live visible, loading hidden, error reachable", () => {
    const dark = summary({ enablementMode: "None", hasCommissionHistory: false }) as unknown as CommissionSummary;
    const darkHistory = summary({ enablementMode: "None", hasCommissionHistory: true }) as unknown as CommissionSummary;
    const live = summary() as unknown as CommissionSummary;
    expect(commissionTabVisible(dark, "ready")).toBe(false);
    expect(commissionTabVisible(darkHistory, "ready")).toBe(true);
    expect(commissionTabVisible(live, "ready")).toBe(true);
    expect(commissionTabVisible(null, "loading")).toBe(false);
    expect(commissionTabVisible(null, "error")).toBe(true);
    expect(commissionTabVisible(null, "ready")).toBe(false);
  });

  it("disclosure card asks once and records acknowledgement", async () => {
    state.disclosure = { ...(state.disclosure as object), consentRecorded: false };
    renderTab();
    const btn = await screen.findByRole("button", { name: "I understand" });
    expect(screen.getByText(/Commission of 3% is counted/)).toBeInTheDocument();
    fireEvent.click(btn);
    expect(await screen.findByText(/Your rate: 3%/)).toBeInTheDocument();
    await vi.waitFor(() => expect(state.disclosurePosts).toContain("MerchantAcknowledgement"));
  });
});

describe("CT fix cycle 1 consent binding (mock API)", () => {
  it("rate-change notice names old vs new, incl. missing -> set", () => {
    expect(rateChangeNotice({
      effectiveRatePercent: 3, effectiveRateSource: "Platform",
      disclosureText: "", disclosureVersion: 1, consentRecorded: false,
      enablementMode: "None", isTrialing: true,
      needsReacknowledgement: true, consentRatePercent: null,
      consentRateSource: "Missing", hasAnyConsent: true,
    })).toContain("no rate was set when you last confirmed, and the rate is now 3%");
    expect(rateChangeNotice({
      effectiveRatePercent: 5, effectiveRateSource: "Tenant",
      disclosureText: "", disclosureVersion: 1, consentRecorded: false,
      enablementMode: "Live", isTrialing: false,
      needsReacknowledgement: true, consentRatePercent: 3,
      consentRateSource: "Plan", hasAnyConsent: true,
    })).toContain("the rate was 3% when you last confirmed, and the rate is now 5%");
    // Fix cycle 2 branch-only change: shop rate unchanged, so the
    // notice names the branch change, never "was 3% / now 3%".
    const branchOnly = rateChangeNotice({
      effectiveRatePercent: 3, effectiveRateSource: "Plan",
      disclosureText: "", disclosureVersion: 1, consentRecorded: false,
      enablementMode: "Live", isTrialing: true,
      branchRates: [{ branchId: "b1", branchName: "Main branch", ratePercent: 7 }],
      needsReacknowledgement: true, consentRatePercent: 3,
      consentRateSource: "Plan", hasAnyConsent: true,
    });
    expect(branchOnly).toContain("A branch special rate has changed");
    expect(branchOnly).toContain("your shop rate is still 3%");
    expect(branchOnly).not.toContain("rate was 3%");
    // Missing shop rate + branch-only change says so plainly.
    expect(rateChangeNotice({
      effectiveRatePercent: null, effectiveRateSource: "Missing",
      disclosureText: "", disclosureVersion: 1, consentRecorded: false,
      enablementMode: "None", isTrialing: true,
      branchRates: [{ branchId: "b1", branchName: "Main branch", ratePercent: 7 }],
      needsReacknowledgement: true, consentRatePercent: null,
      consentRateSource: "Missing", hasAnyConsent: true,
    })).toContain("your shop still has no rate set");
  });

  it("branch rates line + trial line branch suffix, both copies identical", () => {
    const branches = [{ branchId: "b1", branchName: "Main branch", ratePercent: 5 }];
    expect(branchRatesLine(branches)).toContain("Main branch pays 5%");
    expect(trialCommissionLine(3, "Plan", branches)).toContain(
      "Branch special rates: Main branch pays 5%");
    expect(pricingTrialCommissionLine(3, "Plan", branches)).toBe(
      trialCommissionLine(3, "Plan", branches));
    expect(pricingTrialCommissionLine(null, "Missing", branches)).toBe(
      trialCommissionLine(null, "Missing", branches));
    // Fix cycle 2: shop 0% + positive branch rate — scoped zero,
    // never "no commission is counted" beside a counting branch.
    const zeroBranch = trialCommissionLine(0, "Tenant", branches);
    expect(zeroBranch).toContain("your shop commission rate is 0%");
    expect(zeroBranch).toContain(
      "except at branches with their own special rate");
    expect(zeroBranch).toContain("Main branch pays 5%");
    expect(zeroBranch).not.toContain(
      "your commission rate is 0%, so no commission is counted");
    expect(pricingTrialCommissionLine(0, "Tenant", branches)).toBe(zeroBranch);
    // All-zero branch rates keep the plain absolute wording.
    expect(trialCommissionLine(0, "Tenant", [
      { branchName: "Main branch", ratePercent: 0 },
    ])).toContain("your commission rate is 0%");
  });

  it("tab visible with open exceptions even dark with no history flag", () => {
    const dark = summary({
      enablementMode: "None", hasCommissionHistory: false, openExceptionCount: 1,
    }) as unknown as CommissionSummary;
    expect(commissionTabVisible(dark, "ready")).toBe(true);
  });

  it("disclosure card re-asks on rate change with branch rates shown", async () => {
    state.summary = summary({ enablementMode: "Live", hasCommissionHistory: true });
    state.disclosure = {
      effectiveRatePercent: 5, effectiveRateSource: "Tenant",
      disclosureText: "Commission of 5% is counted on each completed order.",
      disclosureVersion: 1, consentRecorded: false, consentRecordedAtUtc: null,
      enablementMode: "Live", isTrialing: true,
      branchRates: [{ branchId: "b1", branchName: "Main branch", ratePercent: 7 }],
      needsReacknowledgement: true, consentRatePercent: 3,
      consentRateSource: "Plan", hasAnyConsent: true,
    };
    renderTab();
    expect(await screen.findByText("Your commission rate has changed")).toBeInTheDocument();
    expect(screen.getByText(/rate was 3%.*rate is now 5%/)).toBeInTheDocument();
    expect(screen.getByText(/Main branch pays 7%/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "I understand" }));
    await waitFor(() =>
      expect(state.disclosurePosts).toEqual(["MerchantAcknowledgement"]));
  });

  it("disclosure card branch-only change: terms heading, shop rate still named", async () => {
    state.summary = summary({ enablementMode: "Live", hasCommissionHistory: true });
    state.disclosure = {
      effectiveRatePercent: 3, effectiveRateSource: "Plan",
      disclosureText: "Commission of 3% is counted on each completed order.",
      disclosureVersion: 1, consentRecorded: false, consentRecordedAtUtc: null,
      enablementMode: "Live", isTrialing: true,
      branchRates: [{ branchId: "b1", branchName: "Main branch", ratePercent: 7 }],
      needsReacknowledgement: true, consentRatePercent: 3,
      consentRateSource: "Plan", hasAnyConsent: true,
    };
    renderTab();
    expect(await screen.findByText("Your commission terms have changed")).toBeInTheDocument();
    expect(screen.queryByText("Your commission rate has changed")).not.toBeInTheDocument();
    expect(screen.getByText(/A branch special rate has changed.*your shop rate is still 3%/)).toBeInTheDocument();
    expect(screen.getByText(/Main branch pays 7%/)).toBeInTheDocument();
  });
});

describe("commission billing tab pagination/filters/icons (mock server)", () => {
  function accrual(i: number, over: Record<string, unknown> = {}) {
    return {
      accrualId: `ac${i}`,
      orderId: `o${i}`,
      orderNumber: `DK-${100 + i}`,
      branchId: i % 2 ? "br1" : "br2",
      branchName: i % 2 ? "Main Branch" : "City Centre",
      channel: "Website",
      orderType: "Delivery",
      completedAtUtc: iso(-1 - (i % 5)),
      orderTotal: 1000 + i * 100,
      ratePercent: 3,
      rateSource: "Plan",
      commissionAmount: 30 + i * 3,
      statementId: null,
      ...over,
    };
  }

  it("hero amount, by branch, by order type and how counted render from server figures", async () => {
    state.summary = summary({
      branchBreakdown: [
        { branchId: "br1", branchName: "Main Branch", ratePercent: 3, orderCount: 30, eligibleOrderTotal: 40000, commissionAmount: 1200 },
        { branchId: "br2", branchName: "City Centre", ratePercent: 1.5, orderCount: 12, eligibleOrderTotal: 10000, commissionAmount: 300 },
      ],
      orderTypeBreakdown: [
        { orderType: "Delivery", orderCount: 25, eligibleOrderTotal: 30000, commissionAmount: 900 },
        { orderType: "WhatsApp", orderCount: 17, eligibleOrderTotal: 20000, commissionAmount: 600 },
      ],
    });
    renderTab();
    expect(await screen.findByText("Commission so far")).toBeInTheDocument();
    expect(screen.getAllByText(/Rs 1,500/).length).toBeGreaterThan(0);
    expect(screen.getByText("By branch")).toBeInTheDocument();
    expect(screen.getByText("City Centre")).toBeInTheDocument();
    expect(screen.getByText("By order type")).toBeInTheDocument();
    expect(screen.getByText("How commission is counted")).toBeInTheDocument();
    expect(screen.getByText("Completed orders only")).toBeInTheDocument();
    expect(screen.getByText("Separate bill")).toBeInTheDocument();
  });

  it("orders counted: server pagination, per-page, type chips with counts, filter resets page, subtotal, clear, empty", async () => {
    state.accruals = Array.from({ length: 25 }, (_, i) =>
      accrual(i + 1, i < 5 ? { orderType: "Pickup" } : {}));
    renderTab();
    expect(await screen.findByText("Orders counted")).toBeInTheDocument();
    expect(await screen.findByText("Showing 1–10 of 25")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pickup/ })).toHaveTextContent("5");
    // Filtered subtotal is the server total for all 25, not the page.
    expect(screen.getByText(/Filtered:/)).toHaveTextContent("25 orders");

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Showing 11–20 of 25")).toBeInTheDocument();
    expect(state.requests.some((r) => r.includes("/accruals?") && r.includes("page=2"))).toBe(true);

    // Changing a filter resets to page 1.
    fireEvent.click(screen.getByRole("button", { name: /Pickup/ }));
    expect(await screen.findByText("Showing 1–5 of 5")).toBeInTheDocument();
    expect(state.requests.some((r) => r.includes("orderType=Pickup") && r.includes("page=1"))).toBe(true);

    fireEvent.click(screen.getAllByRole("button", { name: /Clear filters/ })[0]!);
    expect(await screen.findByText("Showing 1–10 of 25")).toBeInTheDocument();

    // Per-page + go-to.
    fireEvent.change(screen.getAllByLabelText("Rows per page")[0]!, { target: { value: "20" } });
    expect(await screen.findByText("Showing 1–20 of 25")).toBeInTheDocument();

    // Search with no match: empty state + clear.
    fireEvent.change(screen.getByLabelText("Find order"), { target: { value: "no-such-order" } });
    expect(await screen.findByText("No orders match these filters.")).toBeInTheDocument();
  });

  it("past statements: server pagination, status chips, year, search, download", async () => {
    state.statements = Array.from({ length: 12 }, (_, i) =>
      statement({
        id: `st${i}`,
        statementNumber: `COM-2026-${String(12 - i).padStart(2, "0")}`,
        periodStartUtc: new Date(Date.UTC(2026, 11 - i, 1)).toISOString(),
        periodEndUtc: new Date(Date.UTC(2026, 12 - i, 1)).toISOString(),
        ...(i % 3 === 0
          ? { outstanding: 0, invoicePaid: 900 }
          : {}),
      }));
    state.detail = { statement: state.statements[0], branchBands: [], adjustments: [] };
    const createObjectURL = vi.fn(() => "blob:statement");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    renderTab();
    expect(await screen.findByText("Past commission statements")).toBeInTheDocument();
    expect(await screen.findByText("Showing 1–5 of 12")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Paid/ })).toHaveTextContent("4");

    fireEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(await screen.findByText("Showing 11–12 of 12")).toBeInTheDocument();
    expect(state.requests.some((r) => r.includes("/statements?") && r.includes("page=3"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Paid/ }));
    expect(await screen.findByText("Showing 1–4 of 4")).toBeInTheDocument();
    expect(state.requests.some((r) => r.includes("status=settled") && r.includes("page=1"))).toBe(true);

    fireEvent.click(screen.getAllByRole("button", { name: /Download/ })[0]!);
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  });

  it("not accepted: example amount, no charge banner; 0% Rs 0; missing rate never Rs 0 hero", async () => {
    state.summary = summary({ consentRecorded: false });
    const first = renderTab();
    expect(await screen.findByText(/Commission terms not accepted yet — no charge/)).toBeInTheDocument();
    expect(screen.getByText("Example amount — not charged")).toBeInTheDocument();
    first.unmount();

    state.summary = summary({
      effectiveRatePercent: 0,
      currentPeriod: {
        periodStartUtc: iso(-10), periodEndUtc: iso(20),
        eligibleOrderTotal: 50000, orderCount: 42, accruedCommission: 0,
      },
      accruedUnbilled: 0, outstandingCommission: 0,
    });
    const second = renderTab();
    expect(await screen.findByText(/no commission bill at this rate/)).toBeInTheDocument();
    second.unmount();

    state.summary = summary({
      effectiveRatePercent: null,
      effectiveRateSource: "Missing",
      openExceptionCount: 3,
    });
    renderTab();
    expect(await screen.findByText("Not known yet")).toBeInTheDocument();
    expect(screen.getByText(/still need a rate set — not counted as Rs 0/)).toBeInTheDocument();
  });

  it("403 renders owner-only lock with no amounts", async () => {
    state.summaryError = Object.assign(new Error("forbidden"), {
      status: 403,
      code: "subscription.forbidden",
    });
    renderTab();
    expect(
      await screen.findByText("Plan, bills and commission are owner-only"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Rs /)).not.toBeInTheDocument();
  });

  it("pageWindow keeps first/last/current±1 with gaps", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(5, 12)).toEqual([1, "…", 4, 5, 6, "…", 12]);
    expect(pageWindow(12, 12)).toEqual([1, "…", 11, 12]);
  });
});

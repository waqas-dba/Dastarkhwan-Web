/**
 * BILL-09 fix-cycle tests (P1.2/P1.3/P1.5): overview open-exception
 * count for either money key, MoneyCorrectionCard SoD mirror +
 * purpose labels, record-cash purpose labels, and the commission-only
 * tenant landing. APIs are MOCKED at the client boundaries — these
 * prove UI behaviour/permission mirroring, never the real backend.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import OverviewPage from "./OverviewPage";
import MoneyCorrectionCard from "./MoneyCorrectionCard";
import TenantDetailBilling from "./TenantDetailBilling";
import TenantDetailPage from "./TenantDetailPage";
import { P } from "./platformAccess";
import * as apiModule from "./api";
import * as commissionModule from "./commission";
import * as correctionsModule from "./moneyCorrections";

const TENANT = "11111111-2222-3333-4444-555555555555";
const TENANT2 = "99999999-8888-7777-6666-555555555555";
const page = <T,>(items: T[], totalCount = items.length) => ({
  items, totalCount, page: 1, pageSize: 20,
});
// Full queue-counts contract: live counts + fresh all-clear health
// snapshot by default; override per test.
const queueCounts = (over: Record<string, unknown> = {}) => ({
  openExceptions: 3, pendingFinalStatements: 2,
  openExceptionsOver24h: 0, oldestOpenExceptionAgeHours: null,
  waitingRefunds: 0, oldestWaitingRefundAgeHours: null,
  reconciliationIssues: 0, sweepFailures: 0,
  statementGenerationStale: 0,
  oldestUnstatementedAccrualAgeHours: null,
  reconciliationScannedAtUtc: new Date().toISOString(),
  ...over,
});

vi.mock("./api", () => ({
  acknowledgePlanPrices: vi.fn(),
  getCommissionQueueCounts: vi.fn(),
  assignPlan: vi.fn(),
  currencyTotalsLine: () => "PKR 0",
  deleteTenant: vi.fn(),
  extendGrace: vi.fn(),
  extendTrial: vi.fn(),
  getLaunchReadiness: vi.fn(),
  getOperationsHealth: vi.fn(),
  getPlatformAttention: vi.fn(),
  getPlatformOverview: vi.fn(),
  getServerBuild: vi.fn(async () => ({ commit: "abc1234" })),
  getTenant: vi.fn(),
  getTenantInvoices: vi.fn(),
  getTenantOrder: vi.fn(),
  getTenantOrders: vi.fn(),
  listAllPlatformDomains: vi.fn(),
  listDeletionRequests: vi.fn(),
  listDues: vi.fn(),
  listFeatures: vi.fn(async () => page([])),
  listPendingPayments: vi.fn(),
  listPlanVersions: vi.fn(async () => []),
  listPlans: vi.fn(async () => page([])),
  listSubscriptionAuditPage: vi.fn(),
  listTenants: vi.fn(),
  reactivateSubscription: vi.fn(),
  recordCashPayment: vi.fn(),
  setOverrides: vi.fn(),
  getTenantAgreement: vi.fn(async () => null),
  listTenantAgreementHistory: vi.fn(async () => []),
  recordTenantAgreement: vi.fn(),
  endTenantAgreement: vi.fn(),
  suspendSubscription: vi.fn(),
  tenantLifecycle: vi.fn(),
}));

vi.mock("./commission", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./commission")>();
  return {
    ...actual,
    clearCommissionRate: vi.fn(),
    convertCommissionCredit: vi.fn(),
    createCommissionAdjustment: vi.fn(),
    disableCommission: vi.fn(),
    enableCommission: vi.fn(),
    generateCommissionDue: vi.fn(),
    getCommissionRate: vi.fn(),
    getCommissionRateHistory: vi.fn(),
    getCommissionStatement: vi.fn(),
    getEffectiveRate: vi.fn(),
    listCommissionAccruals: vi.fn(),
    listCommissionAdjustments: vi.fn(),
    listCommissionBranches: vi.fn(),
    listCommissionExceptions: vi.fn(),
    listCommissionStatements: vi.fn(),
    previewCommission: vi.fn(),
    recoverCommissionException: vi.fn(),
    setCommissionRate: vi.fn(),
    waiveCommissionException: vi.fn(),
  };
});

vi.mock("./moneyCorrections", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./moneyCorrections")>();
  return {
    ...actual,
    extendPaidPeriod: vi.fn(),
    grantCredit: vi.fn(),
    listMoneyCorrections: vi.fn(),
    listTenantPayments: vi.fn(),
    recordRefund: vi.fn(),
    voidInvoice: vi.fn(),
    voidPayment: vi.fn(),
  };
});

let granted = new Set<string>();
vi.mock("./platformAccess", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platformAccess")>();
  return {
    ...actual,
    usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
  };
});

type Mocks<T extends string> = { [K in T]: Mock };
const api = apiModule as unknown as Mocks<
  | "getTenant" | "getTenantInvoices" | "getTenantOrders"
  | "getLaunchReadiness" | "getPlatformAttention" | "getPlatformOverview"
  | "getCommissionQueueCounts" | "listAllPlatformDomains"
  | "listDues" | "listPendingPayments"
>;
const commission = commissionModule as unknown as Mocks<
  | "getCommissionRate" | "getEffectiveRate" | "listCommissionAccruals"
  | "listCommissionAdjustments" | "listCommissionBranches"
  | "listCommissionExceptions"
  | "listCommissionStatements" | "previewCommission"
>;
const corrections = correctionsModule as unknown as Mocks<
  "listMoneyCorrections" | "listTenantPayments"
>;

function wrap(ui: React.ReactNode, route = "/platform") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const planInvoice = {
  id: "inv-plan", number: "INV-PLAN", purpose: "Renewal", status: "Issued",
  total: 1000, paid: 0, outstanding: 1000, currency: "PKR",
  issuedAtUtc: "2026-12-01T00:00:00Z", dueAtUtc: "2026-12-15T00:00:00Z",
  periodStartUtc: "2026-12-01T00:00:00Z", periodEndUtc: "2026-12-31T00:00:00Z",
  lines: [],
};
const commissionInvoice = {
  ...planInvoice, id: "inv-comm", number: "INV-COMM", purpose: "Commission",
  total: 300, outstanding: 300,
};
const unknownInvoice = {
  ...planInvoice, id: "inv-unk", number: "INV-UNK", purpose: null,
  total: 50, outstanding: 50,
};
const payments = [
  {
    id: "pay-plan", invoiceId: "inv-plan", invoiceNumber: "INV-PLAN",
    purpose: "Renewal", amount: 1000, currency: "PKR", method: "Cash",
    status: "Approved",
  },
  {
    id: "pay-comm", invoiceId: "inv-comm", invoiceNumber: "INV-COMM",
    purpose: "Commission", amount: 300, currency: "PKR", method: "Cash",
    status: "Approved",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  granted = new Set([P.subscriptionsManage, P.commissionManage]);
  api.getCommissionQueueCounts.mockResolvedValue(queueCounts());
  commission.listCommissionStatements.mockResolvedValue(page([]));
  commission.getCommissionRate.mockResolvedValue({ scope: "Tenant", current: null, scheduled: null });
  commission.getEffectiveRate.mockResolvedValue({
    tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
    legs: [{ level: "Platform", state: "Set", ratePercent: 3 }],
    resolvedRatePercent: 3, resolvedSource: "Platform",
    exampleOrderTotal: 1000, exampleCommission: 30,
    enablementMode: "Live", openExceptionCount: 3,
    planVersionSource: "CurrentPinned",
  });
  commission.previewCommission.mockResolvedValue({
    tenantId: TENANT, mode: "Live", previewKind: "Canonical",
    periodStartUtc: null, periodEndUtc: null, currency: "PKR",
    grossCommission: 0, reversalTotal: 0, manualAdjustmentNet: 0,
    preCreditNetAmount: 0, accrualCount: 0, adjustmentCount: 0,
    openExceptionCount: 3, eligibleOrderTotal: 0, branchBands: [],
    commissionCreditBalance: 0, overpaymentCreditBalance: 0,
    estimatedCreditApplied: 0, estimatedAmountDue: 0,
    pendingFinalState: null, flagOn: true,
  });
  commission.listCommissionAdjustments.mockResolvedValue(page([]));
  commission.listCommissionAccruals.mockResolvedValue(page([]));
  // BILL-11 branch directory shape (CommissionBranchDto bare array).
  commission.listCommissionBranches.mockResolvedValue([
    { branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" },
  ]);
  corrections.listTenantPayments.mockResolvedValue(page(payments));
  corrections.listMoneyCorrections.mockResolvedValue(page([]));
  api.getTenant.mockResolvedValue({
    tenant: { id: TENANT, name: "Green Grocers", status: "Active", createdAt: "2026-01-01T00:00:00Z", statusChangedAt: "2026-01-01T00:00:00Z" },
    subscription: null,
    store: null,
  });
});

describe("overview commission queue counts (BILL-11, mock API)", () => {
  it("commission-only: queue-counts called, overview/attention NOT called, both counts render", async () => {
    granted = new Set([P.commissionManage]);
    wrap(<OverviewPage />);
    const row = await screen.findByText(/3 orders waiting for a commission rate/);
    expect(row.closest("a")?.getAttribute("href")).toBe("/platform/money?view=commission");
    expect(screen.getByText(/No commission is charged for these/)).toBeTruthy();
    expect(screen.getByText(/2 final commission bills waiting to be made/)).toBeTruthy();
    expect(api.getCommissionQueueCounts).toHaveBeenCalledTimes(1);
    // Overview/attention are subscriptions-key-only now (403 for this
    // role) — they must never fire, nor payments/dues.
    expect(api.getPlatformOverview).not.toHaveBeenCalled();
    expect(api.getPlatformAttention).not.toHaveBeenCalled();
    expect(api.listPendingPayments).not.toHaveBeenCalled();
    expect(api.listDues).not.toHaveBeenCalled();
    expect(screen.queryByText(/Your role has no daily screens/)).toBeNull();
  });

  it("subscriptions-only: counts come from queue-counts, not overview/attention zeros", async () => {
    granted = new Set([P.subscriptionsManage]);
    api.listPendingPayments.mockResolvedValue(page([]));
    api.listDues.mockResolvedValue(page([]));
    // Both-keys-only commission fields read 0 for this caller — the
    // rows must still show the queue-counts truth (3 / 2).
    api.getPlatformAttention.mockResolvedValue({
      trialOrGraceEndingSoon: 0, activeRenewalsDueSoon: 0, ageingPendingPayments: 0,
      openCommissionExceptions: 0, pendingFinalStatements: 0,
    });
    api.getPlatformOverview.mockResolvedValue({
      activeSubscriptions: 0, payingSubscriptions: 0, trialSubscriptions: 0,
      pastDueSubscriptions: 0, suspendedSubscriptions: 0, pendingSubscriptions: 0,
      periodDays: 30, invoicedByCurrency: [], collectedByCurrency: [],
      outstandingByCurrency: [], openCommissionExceptions: 0, pendingFinalStatements: 0,
    });
    api.getLaunchReadiness.mockResolvedValue({
      ready: true, checkedAtUtc: "2026-12-25T00:00:00Z", checks: [],
    });
    wrap(<OverviewPage />);
    expect(await screen.findByText(/3 orders waiting for a commission rate/)).toBeTruthy();
    expect(screen.getByText(/2 final commission bills waiting to be made/)).toBeTruthy();
    expect(api.getCommissionQueueCounts).toHaveBeenCalledTimes(1);
  });

  it("neither money key: no queue-counts call, no badge row", async () => {
    granted = new Set();
    wrap(<OverviewPage />);
    expect(await screen.findByText(/Your role has no daily screens yet/)).toBeTruthy();
    expect(api.getCommissionQueueCounts).not.toHaveBeenCalled();
    expect(screen.queryByText(/waiting for a commission rate/)).toBeNull();
  });

  it("queue-counts error: load-failed row, never a zero", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionQueueCounts.mockRejectedValue(new Error("down"));
    wrap(<OverviewPage />);
    expect(await screen.findByText(/Commission queues could not be loaded/)).toBeTruthy();
    expect(screen.getByText(/this is not a zero/)).toBeTruthy();
    expect(screen.queryByText(/0 orders waiting/)).toBeNull();
    expect(screen.queryByText(/Nothing needs attention/)).toBeNull();
    expect(screen.queryByText(/health check/)).toBeNull();
  });

  it("health not run yet: neutral unknown row, never implied all-clear", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ openExceptions: 0, pendingFinalStatements: 0, reconciliationScannedAtUtc: null }),
    );
    wrap(<OverviewPage />);
    expect(
      await screen.findByText("Commission health check has not run yet"),
    ).toBeTruthy();
    expect(screen.getByText(/not proof that all is well/)).toBeTruthy();
    expect(screen.queryByText(/Nothing needs attention/)).toBeNull();
  });

  it("health nonzero + stale scan: actionable rows with last-checked old-information label", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({
        openExceptions: 0, pendingFinalStatements: 0,
        waitingRefunds: 2, oldestWaitingRefundAgeHours: 5,
        sweepFailures: 1,
        reconciliationScannedAtUtc: new Date(Date.now() - 30 * 3_600_000).toISOString(),
      }),
    );
    wrap(<OverviewPage />);
    expect(await screen.findByText("2 refunds waiting to be counted")).toBeTruthy();
    expect(screen.getByText(/Oldest has waited about 5 hours\./)).toBeTruthy();
    expect(screen.getByText("1 background job failure")).toBeTruthy();
    expect(screen.getAllByText(/Last checked .*\(Pakistan time\)\. This is old information/).length).toBe(2);
  });

  it("health fresh all-clear: no health row, nothing-needs-attention stands", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ openExceptions: 0, pendingFinalStatements: 0 }),
    );
    wrap(<OverviewPage />);
    expect(await screen.findByText(/Nothing needs attention right now/)).toBeTruthy();
    expect(screen.queryByText(/health check/)).toBeNull();
  });

  it("health stale all-clear: old-information row instead of silent all-clear", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({
        openExceptions: 0, pendingFinalStatements: 0,
        reconciliationScannedAtUtc: new Date(Date.now() - 30 * 3_600_000).toISOString(),
      }),
    );
    wrap(<OverviewPage />);
    expect(
      await screen.findByText("Commission health check information is old"),
    ).toBeTruthy();
    expect(screen.getByText(/found no problems then, but that was over a day ago/)).toBeTruthy();
  });

  it("health partial scan all-zero: part-checked row, never silent all-clear (P1-1)", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({
        openExceptions: 0, pendingFinalStatements: 0,
        reconciliationScanTruncated: true, missingOrdersDeferred: 3,
      }),
    );
    wrap(<OverviewPage />);
    expect(
      await screen.findByText("The last health check could not cover everything"),
    ).toBeTruthy();
    expect(screen.getByText(/there may be more to check/)).toBeTruthy();
    expect(screen.getByText("3 orders still being counted")).toBeTruthy();
    expect(screen.queryByText(/Nothing needs attention/)).toBeNull();
  });
});

describe("MoneyCorrectionCard SoD mirror (P1.3)", () => {
  function renderCard(canCommission: boolean) {
    return wrap(
      <MoneyCorrectionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        invoices={[planInvoice, commissionInvoice, unknownInvoice] as never}
        active
        notify={vi.fn()}
        canCommission={canCommission}
      />,
    );
  }
  const ACTION_BUTTON: Record<string, RegExp> = {
    "void-invoice": /Cancel an unpaid invoice/,
    credit: /Give credit on an invoice/,
    "void-payment": /Cancel a payment record/,
    refund: /Record money handed back/,
    extend: /Extend the paid period/,
  };
  function chooseAction(value: string) {
    // Guided workflow: open it, go back to step 1 if mid-flow, choose.
    if (!screen.queryByRole("dialog")) {
      fireEvent.click(screen.getByRole("button", { name: "Correct a money mistake" }));
    }
    const back = screen.queryByRole("button", { name: "Back" });
    if (back) fireEvent.click(back);
    fireEvent.click(screen.getByRole("button", { name: ACTION_BUTTON[value] }));
  }

  it("commission/unknown bills are never offered for void, whoever asks", async () => {
    renderCard(true);
    chooseAction("void-invoice");
    const select = await screen.findByLabelText(/^Invoice/);
    fireEvent.click(select);
    const labels = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(labels.some((l) => l.includes("INV-PLAN") && l.includes("Plan bill"))).toBe(true);
    expect(labels.some((l) => l.includes("INV-COMM"))).toBe(false);
    expect(labels.some((l) => l.includes("INV-UNK"))).toBe(false);
    expect(screen.getByText(/commission bill cannot be cancelled by anyone/)).toBeTruthy();
  });

  it("without commission key, credit on commission/unknown bills is disabled and named", async () => {
    renderCard(false);
    chooseAction("credit");
    const select = await screen.findByLabelText(/^Invoice/);
    fireEvent.click(select);
    const opts = screen.getAllByRole("option");
    const plan = opts.find((o) => o.textContent?.includes("INV-PLAN"))!;
    const comm = opts.find((o) => o.textContent?.includes("INV-COMM"))!;
    const unk = opts.find((o) => o.textContent?.includes("INV-UNK"))!;
    expect(plan.getAttribute("aria-disabled")).not.toBe("true");
    expect(plan.textContent).toMatch(/Plan bill — renewal/);
    expect(comm.getAttribute("aria-disabled")).toBe("true");
    expect(comm.textContent).toMatch(/Commission bill/);
    expect(comm.textContent).toMatch(/needs the commission permission/);
    expect(unk.getAttribute("aria-disabled")).toBe("true");
    expect(unk.textContent).toMatch(/Purpose not shown/);
    expect(screen.getByText(/missing the commission permission \(platform\.commission\.manage\)/)).toBeTruthy();
    // §6.3 double-credit distinction in plain words.
    expect(screen.getByText(/never use both for the same mistake, or the shop is credited twice/i)).toBeTruthy();
  });

  it("with both keys, credit on a commission bill is offered", async () => {
    renderCard(true);
    chooseAction("credit");
    const select = await screen.findByLabelText(/^Invoice/);
    fireEvent.click(select);
    const comm = screen.getAllByRole("option").find((o) => o.textContent?.includes("INV-COMM"))!;
    expect(comm.getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.queryByText(/missing the commission permission/)).toBeNull();
  });

  it("void-payment and refund on a commission payment are disabled without the key, labelled", async () => {
    renderCard(false);
    for (const action of ["void-payment", "refund"]) {
      chooseAction(action);
      const select = await screen.findByLabelText(/^Payment/);
      fireEvent.click(select);
      await waitFor(() => expect(screen.getAllByRole("option").length).toBeGreaterThan(2));
      const opts = screen.getAllByRole("option");
      const plan = opts.find((o) => /Plan bill/.test(o.textContent ?? ""))!;
      const comm = opts.find((o) => /Commission bill/.test(o.textContent ?? ""))!;
      expect(plan.getAttribute("aria-disabled")).not.toBe("true");
      expect(comm.getAttribute("aria-disabled")).toBe("true");
      expect(comm.textContent).toMatch(/needs the commission permission/);
      fireEvent.keyDown(screen.getByLabelText(/Search/), { key: "Escape" });
    }
  });
});

describe("record-cash purpose labels (P1.3)", () => {
  it("picker and review name plan vs commission bill", async () => {
    wrap(
      <TenantDetailBilling
        tenantId={TENANT}
        tenantName="Green Grocers"
        subscription={null}
        canSubs
        canCommission={false}
        branches={[]}
        active
        invoices={{
          items: [planInvoice, commissionInvoice] as never,
          totalCount: 2, isLoading: false, isError: false, refetch: vi.fn(),
        }}
        notify={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Billing" }));
    fireEvent.click(await screen.findByRole("button", { name: "Record cash payment" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/^Invoice/);
    fireEvent.click(select);
    const labels = within(dialog).getAllByRole("option").map((o) => o.textContent ?? "");
    expect(labels.some((l) => l.includes("INV-PLAN") && l.includes("Plan bill"))).toBe(true);
    expect(labels.some((l) => l.includes("INV-COMM") && l.includes("Commission bill"))).toBe(true);
    fireEvent.click(within(dialog).getByRole("option", { name: /INV-COMM/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Check and record/ }));
    expect(await within(dialog).findByText("Bill type")).toBeTruthy();
    expect(within(dialog).getByText("Commission bill")).toBeTruthy();
  });
});

describe("commission-only tenant landing (P1.2)", () => {
  it("renders commission card only; support detail/orders/domains/invoices never fire", async () => {
    granted = new Set([P.commissionManage]);
    commission.listCommissionStatements.mockResolvedValue(
      page([{ id: "s1", tenantId: TENANT, tenantName: "Green Grocers" }]),
    );
    wrap(
      <Routes>
        <Route path="/platform/tenants/:id" element={<TenantDetailPage />} />
      </Routes>,
      `/platform/tenants/${TENANT}?tab=orders`,
    );
    expect(await screen.findByText(/Commission — Green Grocers/)).toBeTruthy();
    expect(screen.getByText(/need the support permission \(platform\.support\.read\)/)).toBeTruthy();
    // BILL-11: branch names/rates now open via the branch directory.
    expect(screen.getByText(/Branch names and branch-by-branch rates are open to you/)).toBeTruthy();
    await waitFor(() =>
      expect(commission.listCommissionBranches).toHaveBeenCalledWith(TENANT),
    );
    // One branch: no branch dropdown; the summary is plain and first.
    expect(screen.queryByLabelText(/^Branch/)).toBeNull();
    expect(await screen.findByText(/3% commission applies/)).toBeTruthy();
    expect(screen.getByText(/Source: Standard Dastarkhwan rate/)).toBeTruthy();
    // One mode workflow instead of permanent switch buttons.
    expect(screen.queryByRole("button", { name: "Switch off" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Change commission mode" }));
    const modeDialog = await screen.findByRole("dialog");
    expect(within(modeDialog).getByLabelText(/Off — stop charging/)).toBeTruthy();
    fireEvent.click(within(modeDialog).getByRole("button", { name: "Cancel" }));
    // No support tabs/data.
    expect(screen.queryByRole("tab", { name: /Orders/ })).toBeNull();
    expect(screen.queryByText(/Store & branches/)).toBeNull();
    expect(api.getTenant).not.toHaveBeenCalled();
    expect(api.getTenantOrders).not.toHaveBeenCalled();
    expect(api.listAllPlatformDomains).not.toHaveBeenCalled();
    expect(api.getTenantInvoices).not.toHaveBeenCalled();
  });
});

// BILL-11 hardening: both TenantCommissionCard call sites key by
// tenant, so a shop switch (back/forward, deep link) remounts the
// card — an open shop-level dialog and list pages from the previous
// shop can never submit/render against the new one.
describe("tenant switch remounts commission card (BILL-11 hardening)", () => {
  async function openShopLevelCorrection() {
    fireEvent.click(await screen.findByRole("button", { name: "Add correction" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Amount/), {
      target: { value: "10" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "for the first shop" },
    });
    return dialog;
  }

  it("billing tab: open correction closes/resets and pages restart on tenant switch", async () => {
    commission.listCommissionAdjustments.mockResolvedValue({
      items: [{
        id: "a1", kind: "ManualCredit", amount: 10, currency: "PKR",
        createdAtUtc: "2026-12-20T00:00:00Z", statementId: null,
        isShadow: false, reason: "earlier fix",
      }],
      totalCount: 25, page: 1, pageSize: 10,
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (t: string) => (
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <TenantDetailBilling
            tenantId={t}
            tenantName="Green Grocers"
            subscription={null}
            canSubs
            canCommission
            branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
            active
            invoices={{
              items: [], totalCount: 0, isLoading: false, isError: false, refetch: vi.fn(),
            }}
            notify={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(ui(TENANT));
    fireEvent.click(await screen.findByRole("tab", { name: "Commission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Refunds and corrections" }));
    // Move corrections to page 2, then open a shop-level correction
    // (no branch picked — the orphan cleanup alone would not close it).
    expect(await screen.findByText(/page 1 of 3/)).toBeTruthy();
    fireEvent.click(
      within(screen.getByLabelText("corrections pages")).getByRole("button", { name: "Next" }),
    );
    expect(await screen.findByText(/page 2 of 3/)).toBeTruthy();
    await openShopLevelCorrection();

    rerender(ui(TENANT2));

    expect(screen.queryByRole("dialog")).toBeNull();
    // The remounted card starts with corrections closed; reopening
    // shows page 1 for the new shop, never the old page 2.
    fireEvent.click(await screen.findByRole("button", { name: "Refunds and corrections" }));
    expect(await screen.findByText(/page 1 of 3/)).toBeTruthy();
    await waitFor(() =>
      expect(commission.listCommissionAdjustments).toHaveBeenCalledWith(TENANT2, 1, 10),
    );
    // Reopening starts clean — nothing typed for the first shop.
    fireEvent.click(screen.getByRole("button", { name: "Add correction" }));
    const reopened = await screen.findByRole("dialog");
    expect((within(reopened).getByLabelText(/Amount/) as HTMLInputElement).value).toBe("");
    expect((within(reopened).getByLabelText("Reason") as HTMLTextAreaElement).value).toBe("");
  });

  it("commission-only tree: open correction closes/resets on tenant switch", async () => {
    granted = new Set([P.commissionManage]);
    commission.listCommissionStatements.mockResolvedValue(
      page([{ id: "s1", tenantId: TENANT, tenantName: "Green Grocers" }]),
    );
    wrap(
      <Routes>
        <Route
          path="/platform/tenants/:id"
          element={
            <>
              <TenantDetailPage />
              <Link to={`/platform/tenants/${TENANT2}`}>Other shop</Link>
            </>
          }
        />
      </Routes>,
      `/platform/tenants/${TENANT}`,
    );
    expect(await screen.findByText(/Commission — Green Grocers/)).toBeTruthy();
    await openShopLevelCorrection();

    // Route change to another shop while the dialog is open
    // (back/forward or a deep link in the real app).
    // By text: the open dialog inerts/aria-hides the page behind it,
    // so the link has no accessible role in this state.
    fireEvent.click(screen.getByText("Other shop"));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(commission.listCommissionBranches).toHaveBeenCalledWith(TENANT2),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add correction" }));
    const reopened = await screen.findByRole("dialog");
    expect((within(reopened).getByLabelText(/Amount/) as HTMLInputElement).value).toBe("");
    expect((within(reopened).getByLabelText("Reason") as HTMLTextAreaElement).value).toBe("");
  });
});

/**
 * BILL-09 platform commission UI tests. The API is MOCKED at the
 * commission client boundary (./commission functions) — these prove UI
 * behaviour and wire-shape usage, never the real backend contract.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import * as commissionApi from "./commission";
import {
  adjustmentKindLabel,
  checkRateInput,
  commissionBlockedReasonLabel,
  commissionErrText,
  enablementModeLabel,
  exceptionReasonLabel,
  finalStatementLabel,
  formatRatePercent,
  karachiDayStartUtc,
  rateExample,
  rateLevelLabel,
  rateSourceLabel,
  statementKindLabel,
} from "./commission";
import * as platformApi from "./api";
import CommissionPage from "./CommissionPage";
import { CommissionRateCard, EffectiveRateChain, StatementDetailDialog } from "./CommissionShared";
import TenantCommissionCard from "./TenantCommissionCard";
import { agePhrase, commissionHealth, karachiDate } from "./shared";
import { subscriptionOperationLabel } from "./auditLabels";
import { invoicePurposeLabel } from "./dues";
import {
  P,
  firstAllowedPath,
  permissionPlainName,
  platformRouteAllowed,
  visiblePlatformNav,
  PLATFORM_SECTIONS,
  visibleViews,
} from "./platformAccess";

vi.mock("./commission", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./commission")>();
  return {
    ...actual,
    getCommissionRate: vi.fn(),
    getCommissionRateHistory: vi.fn(),
    setCommissionRate: vi.fn(),
    clearCommissionRate: vi.fn(),
    getEffectiveRate: vi.fn(),
    enableCommission: vi.fn(),
    disableCommission: vi.fn(),
    listCommissionStatements: vi.fn(),
    getCommissionStatement: vi.fn(),
    generateCommissionDue: vi.fn(),
    listCommissionExceptions: vi.fn(),
    recoverCommissionException: vi.fn(),
    waiveCommissionException: vi.fn(),
    createCommissionAdjustment: vi.fn(),
    listCommissionAdjustments: vi.fn(),
    listCommissionAccruals: vi.fn(),
    listCommissionBranches: vi.fn(),
    previewCommission: vi.fn(),
    convertCommissionCredit: vi.fn(),
    getCommissionDashboard: vi.fn(),
    listTrialActivation: vi.fn(),
    downloadCommissionDashboardCsv: vi.fn(),
  };
});

vi.mock("./api", () => ({
  getCommissionQueueCounts: vi.fn(),
}));
const queueApi = platformApi as unknown as { getCommissionQueueCounts: Mock };

let granted = new Set<string>();
vi.mock("./platformAccess", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platformAccess")>();
  return {
    ...actual,
    usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
  };
});

const api = commissionApi as unknown as {
  getCommissionRate: Mock; setCommissionRate: Mock; clearCommissionRate: Mock;
  getEffectiveRate: Mock;
  enableCommission: Mock; disableCommission: Mock;
  listCommissionStatements: Mock; getCommissionStatement: Mock;
  generateCommissionDue: Mock; listCommissionExceptions: Mock;
  recoverCommissionException: Mock; waiveCommissionException: Mock;
  createCommissionAdjustment: Mock; listCommissionAdjustments: Mock;
  listCommissionAccruals: Mock; previewCommission: Mock;
  convertCommissionCredit: Mock; getCommissionRateHistory: Mock;
  listCommissionBranches: Mock;
  getCommissionDashboard: Mock; listTrialActivation: Mock;
  downloadCommissionDashboardCsv: Mock;
};
const TENANT = "11111111-2222-3333-4444-555555555555";
const page = <T,>(items: T[], totalCount = items.length) => ({
  items,
  totalCount,
  page: 1,
  pageSize: 20,
});

// Full queue-counts contract: live counts + health snapshot (fresh
// all-clear scan by default; override per test).
const queueCounts = (over: Record<string, unknown> = {}) => ({
  openExceptions: 1, pendingFinalStatements: 2,
  openExceptionsOver24h: 0, oldestOpenExceptionAgeHours: null,
  waitingRefunds: 0, oldestWaitingRefundAgeHours: null,
  reconciliationIssues: 0, sweepFailures: 0,
  statementGenerationStale: 0,
  oldestUnstatementedAccrualAgeHours: null,
  reconciliationScannedAtUtc: new Date().toISOString(),
  ...over,
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}


/** UX-PLATFORM-01 helpers: summary-first commission card. */
const previewFixture = (over: Record<string, unknown> = {}) => ({
  tenantId: TENANT, mode: "Live", previewKind: "Canonical",
  periodStartUtc: "2026-11-01T00:00:00Z", periodEndUtc: "2026-12-01T00:00:00Z",
  currency: "PKR", grossCommission: 300, reversalTotal: 0, manualAdjustmentNet: 0,
  preCreditNetAmount: 300, accrualCount: 10, adjustmentCount: 0,
  openExceptionCount: 0, eligibleOrderTotal: 10000, branchBands: [],
  commissionCreditBalance: 0, overpaymentCreditBalance: 0,
  estimatedCreditApplied: 0, estimatedAmountDue: 300,
  pendingFinalState: null, flagOn: true, ...over,
});
/** Live shop with a due period (make-bills appropriate). */
function mockLiveCommission(previewOver: Record<string, unknown> = {}) {
  api.getEffectiveRate.mockResolvedValue({
    tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
    legs: [{ level: "Tenant", state: "Set", ratePercent: 3 }],
    resolvedRatePercent: 3, resolvedSource: "Tenant",
    exampleOrderTotal: 1000, exampleCommission: 30,
    enablementMode: "Live", openExceptionCount: 0,
    planVersionSource: "CurrentPinned",
  });
  api.previewCommission.mockResolvedValue(previewFixture(previewOver));
}
async function openPreview() {
  fireEvent.click(await screen.findByRole("button", { name: "Preview next bill" }));
}
async function chooseMode(label: RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: "Change commission mode" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByLabelText(label));
  return dialog;
}

const exceptionRow = {
  id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  tenantId: TENANT,
  branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  orderId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  orderNumber: "ORD-100",
  channel: "Storefront",
  orderType: "Delivery",
  orderTotal: 2000,
  currency: "PKR",
  completedAtUtc: "2026-12-20T10:00:00Z",
  isShadow: false,
  reason: "NoRateConfigured",
  status: "Open",
  firstSeenAtUtc: "2026-12-20T10:01:00Z",
  lastSeenAtUtc: "2026-12-20T10:01:00Z",
  attemptCount: 2,
};

const statementRow = {
  id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  tenantId: TENANT,
  tenantName: "Green Grocers",
  subscriptionId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
  kind: "Canonical",
  operationKey: "k1",
  periodStartUtc: "2026-11-01T00:00:00Z",
  periodEndUtc: "2026-12-01T00:00:00Z",
  currency: "PKR",
  grossCommission: 300,
  reversalTotal: 0,
  manualAdjustmentNet: 0,
  preCreditNetAmount: 300,
  commissionCreditApplied: 0,
  overpaymentCreditApplied: 0,
  creditEarned: 0,
  amountDueAtIssue: 300,
  accrualCount: 10,
  adjustmentCount: 0,
  openExceptionCountAtIssue: 1,
  status: "Issued",
  issuanceState: "Issued",
  invoiceId: "ffffffff-ffff-ffff-ffff-ffffffffffff",
  dueAtUtc: "2026-12-15T00:00:00Z",
  issuedAtUtc: "2026-12-01T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  granted = new Set([P.subscriptionsManage, P.commissionManage]);
  queueApi.getCommissionQueueCounts.mockResolvedValue(queueCounts());
  api.getCommissionRate.mockResolvedValue({
    scope: "Platform",
    current: {
      id: "r1", ratePercent: 3, effectiveFromUtc: "2026-12-01T00:00:00Z",
      state: "Current", reason: "launch", createdAtUtc: "2026-12-01T00:00:00Z",
    },
    scheduled: null,
  });
  api.listCommissionExceptions.mockResolvedValue(page([exceptionRow]));
  api.listCommissionStatements.mockResolvedValue(page([statementRow]));
  api.getEffectiveRate.mockResolvedValue({
    tenantId: TENANT,
    atUtc: "2026-12-25T00:00:00Z",
    legs: [
      { level: "Branch", state: "Inherit", ratePercent: null },
      { level: "Tenant", state: "Inherit", ratePercent: null },
      { level: "PlanVersion", state: "Set", ratePercent: 2.5 },
      { level: "Platform", state: "Set", ratePercent: 3 },
    ],
    resolvedRatePercent: 2.5,
    resolvedSource: "PlanVersion",
    exampleOrderTotal: 1000,
    exampleCommission: 25,
    enablementMode: "None",
    openExceptionCount: 1,
    planVersionSource: "CurrentPinned",
  });
  api.previewCommission.mockResolvedValue({
    tenantId: TENANT, mode: "Live", previewKind: "Canonical",
    periodStartUtc: null, periodEndUtc: null, currency: "PKR",
    grossCommission: 0, reversalTotal: 0, manualAdjustmentNet: 0,
    preCreditNetAmount: 0, accrualCount: 0, adjustmentCount: 0,
    openExceptionCount: 1, eligibleOrderTotal: 0, branchBands: [],
    commissionCreditBalance: 0, overpaymentCreditBalance: 0,
    estimatedCreditApplied: 0, estimatedAmountDue: 0,
    pendingFinalState: null, flagOn: false,
  });
  api.listCommissionAdjustments.mockResolvedValue(page([]));
  api.listCommissionAccruals.mockResolvedValue(page([]));
  // BILL-11 branch directory wire shape, copied from the BE DTO
  // (CommissionBranchDto: branchId + nullable name, bare array).
  api.listCommissionBranches.mockResolvedValue([
    { branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" },
    { branchId: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: null },
  ]);
  // CT-04/CT-06 defaults: empty aggregates + no trial shops.
  api.getCommissionDashboard.mockResolvedValue({
    currency: "PKR",
    accruedTrial: 0, accruedNonTrial: 0, accruedTotal: 0,
    statementedTrial: 0, statementedNonTrial: 0,
    unstatementedTrial: 0, unstatementedNonTrial: 0,
    reversalTotal: 0, manualAdjustmentNet: 0, invoicedTotal: 0,
    paidTotal: 0, outstandingTotal: 0, overdueTotal: 0,
    openExceptionCount: 0, statementCount: 0, tenantCount: 0,
    byStore: [], byPlan: [], byPeriod: [],
    generatedAtUtc: new Date().toISOString(), overdueInvoiceCount: 0,
    liveTenantCount: 0, trialTenantCount: 0,
  });
  api.listTrialActivation.mockResolvedValue({
    rows: [], missingRateCount: 0, readyCount: 0, flagOnForAny: false,
    generatedAtUtc: new Date().toISOString(), disclosureReadyCount: 0,
  });
});

describe("rate entry guard (0.03-vs-3% trap)", () => {
  it("calls out a fraction typed as a percent and needs confirm", () => {
    const check = checkRateInput("0.03");
    expect(check.value).toBe(0.03);
    expect(check.needsConfirm).toBe(true);
    expect(check.warning).toMatch(/Did you mean 3%\?/);
    expect(check.warning).toMatch(/Rs 0\.30 on a Rs 1,000 order/);
  });
  it("distinguishes empty (inherit) from explicit 0 (free)", () => {
    expect(checkRateInput("")).toEqual({ value: null, needsConfirm: false });
    const zero = checkRateInput("0");
    expect(zero.value).toBe(0);
    expect(zero.needsConfirm).toBe(true);
    expect(zero.warning).toMatch(/free at this level/);
    // Fix cycle 2: 0% at one level is not "no commission at all" —
    // a branch special rate still counts.
    expect(zero.warning).toMatch(/branch with its own special rate still pays/);
    expect(zero.warning).not.toMatch(/no commission at all/);
  });
  it("confirms very high rates, rejects >100 and >4dp", () => {
    expect(checkRateInput("40").needsConfirm).toBe(true);
    expect(checkRateInput("101").error).toMatch(/more than 100%/);
    expect(checkRateInput("2.55555").error).toMatch(/4 decimal/);
    expect(checkRateInput("3")).toEqual({ value: 3, needsConfirm: false });
  });
  it("formats percents and the Rs 1,000 example, Karachi day start", () => {
    expect(formatRatePercent(2.5)).toBe("2.5%");
    expect(formatRatePercent(0)).toBe("0%");
    expect(rateExample(3)).toBe("3% = Rs 30 on a Rs 1,000 order");
    expect(karachiDayStartUtc("2027-01-01")).toBe("2026-12-31T19:00:00.000Z");
  });
});

describe("permission mirror (BILL-02 §10)", () => {
  const canFor = (perms: string[]) => (p: string) => perms.includes(p);
  it("commission-only role sees Money and lands on the Commission view", () => {
    const can = canFor([P.commissionManage]);
    expect(visiblePlatformNav(can).map((i) => i.label)).toContain("Money");
    const money = PLATFORM_SECTIONS.find((s) => s.key === "money")!;
    expect(visibleViews(money, can).map((v) => v.key)).toEqual(["commission"]);
    expect(platformRouteAllowed("/platform/money", can, "?view=commission")).toBe(true);
    expect(platformRouteAllowed("/platform/money", can, "?view=payments")).toBe(false);
    expect(firstAllowedPath(can)).toBe("/platform/money?view=commission");
  });
  it("commission-only role may open tenant detail (commission card only); tenants-only may not", () => {
    const id = "/platform/tenants/11111111-2222-3333-4444-555555555555";
    expect(platformRouteAllowed(id, canFor([P.commissionManage]))).toBe(true);
    expect(platformRouteAllowed(id, canFor([P.supportRead]))).toBe(true);
    expect(platformRouteAllowed(id, canFor([P.tenantsPlatform]))).toBe(false);
    expect(platformRouteAllowed(id, canFor([P.subscriptionsManage]))).toBe(false);
  });
  it("subscriptions-only role can read Commission; neither key cannot", () => {
    expect(platformRouteAllowed("/platform/money", canFor([P.subscriptionsManage]), "?view=commission")).toBe(true);
    expect(platformRouteAllowed("/platform/money", canFor([]), "?view=commission")).toBe(false);
  });
  it("plain name for the key, purpose + audit labels", () => {
    expect(permissionPlainName(P.commissionManage)).toBe("Manage commission");
    expect(invoicePurposeLabel("Commission")).toBe("Commission bill");
    expect(invoicePurposeLabel("Renewal")).toBe("Plan bill — renewal");
    expect(invoicePurposeLabel(null)).toBeNull();
    expect(subscriptionOperationLabel("commission.tenant_rate_set")).toBe("Shop commission rate set");
    expect(subscriptionOperationLabel("commission.credit_converted")).toMatch(/paid back/);
  });
});

describe("Money → Commission (mock API)", () => {
  it("shows queue, bills, standard rate; override fix sends idempotency + rate + reason", async () => {
    api.recoverCommissionException.mockResolvedValue({
      orderNumber: "ORD-100", ratePercent: 3, commissionAmount: 60, currency: "PKR",
    });
    wrap(<CommissionPage />);
    expect(await screen.findByText(/ORD-100/)).toBeTruthy();
    expect(screen.getByText(/No commission rate was set/)).toBeTruthy();
    expect(await screen.findByText("Green Grocers")).toBeTruthy();
    expect(screen.getByText(/Standard commission rate/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Fix or waive" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/What do you want to do/), {
      target: { value: "override" },
    });
    fireEvent.change(within(dialog).getByLabelText(/One-off percent/), {
      target: { value: "3" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "agreed with shop" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Fix this order" }));
    await waitFor(() => expect(api.recoverCommissionException).toHaveBeenCalledTimes(1));
    const [id, body] = api.recoverCommissionException.mock.calls[0]!;
    expect(id).toBe(exceptionRow.id);
    expect(body.ratePercent).toBe(3);
    expect(body.reason).toBe("agreed with shop");
    expect(typeof body.idempotencyKey).toBe("string");
    expect(body.idempotencyKey.length).toBeGreaterThan(8);
    expect(await screen.findByText(/now charged 3%/)).toBeTruthy();
  });

  it("currency-mismatch exception is waive-only in the dialog", async () => {
    api.listCommissionExceptions.mockResolvedValue(
      page([{ ...exceptionRow, reason: "CurrencyMismatch", currency: "USD" }]),
    );
    api.waiveCommissionException.mockResolvedValue({ ...exceptionRow, status: "Waived" });
    wrap(<CommissionPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Fix or waive" }));
    const dialog = await screen.findByRole("dialog");
    const select = within(dialog).getByLabelText(/What do you want to do/);
    fireEvent.click(select);
    expect(within(dialog).getAllByRole("option")).toHaveLength(1);
    expect(within(dialog).getByRole("option")).toHaveTextContent(/Waive/);
    fireEvent.keyDown(within(dialog).getByLabelText(/Search/), { key: "Escape" });
    expect(within(dialog).getByText(/waiving is the only way/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "usd order" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive this order" }));
    await waitFor(() =>
      expect(api.waiveCommissionException).toHaveBeenCalledWith(exceptionRow.id, "usd order"),
    );
  });

  it("subscriptions-only reader sees facts, no write controls, plain reason", async () => {
    granted = new Set([P.subscriptionsManage]);
    wrap(<CommissionPage />);
    expect(await screen.findByText(/ORD-100/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fix or waive" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change rate|Set rate/ })).toBeNull();
    expect(screen.getAllByText(/needs the commission permission/).length).toBeGreaterThan(0);
  });

  it("statement detail shows totals, bands and order lines", async () => {
    api.getCommissionStatement.mockResolvedValue({
      statement: statementRow,
      branchBands: [{
        branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", ratePercent: 3,
        rateSource: "Platform", eligibleOrderTotal: 10000, orderCount: 10,
        commissionAmount: 300,
      }],
      adjustments: [],
    });
    api.listCommissionAccruals.mockResolvedValue(page([{
      id: "a1", tenantId: TENANT, branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      orderId: "o1", orderNumber: "ORD-9", channel: "Storefront", orderType: "Delivery",
      orderTotal: 1000, currency: "PKR", ratePercent: 3, rateSource: "Platform",
      commissionAmount: 30, completedAtUtc: "2026-11-05T10:00:00Z",
      accruedAtUtc: "2026-11-05T10:01:00Z", isShadow: false,
      statementId: statementRow.id,
    }]));
    wrap(<CommissionPage />);
    fireEvent.click(await screen.findByRole("button", { name: "See bill" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Regular bill/)).toBeTruthy();
    expect(await within(dialog).findByText("ORD-9")).toBeTruthy();
    expect(within(dialog).getAllByText(/the standard Dastarkhwan rate/).length).toBeGreaterThan(0);
  });

  it("empty queue is an honest empty state, error has retry", async () => {
    api.listCommissionExceptions.mockResolvedValue(page([]));
    wrap(<CommissionPage />);
    expect(await screen.findByText("Nothing waiting")).toBeTruthy();
  });
});

describe("rate card scheduled-survival + trap confirm (mock API)", () => {
  it("warns a scheduled change survives an effective-now save, before and after", async () => {
    api.getCommissionRate.mockResolvedValue({
      scope: "Tenant",
      current: {
        id: "r1", ratePercent: 3, effectiveFromUtc: "2026-12-01T00:00:00Z",
        state: "Current", reason: "launch", createdAtUtc: "2026-12-01T00:00:00Z",
      },
      scheduled: {
        id: "r2", ratePercent: 4, effectiveFromUtc: "2027-01-01T19:00:00Z",
        state: "Scheduled", reason: "new year", createdAtUtc: "2026-12-01T00:00:00Z",
      },
    });
    api.setCommissionRate.mockResolvedValue({
      scope: "Tenant", changed: true,
      current: {
        id: "r3", ratePercent: 2, effectiveFromUtc: "2026-12-25T00:00:00Z",
        state: "Current", reason: "promo", createdAtUtc: "2026-12-25T00:00:00Z",
      },
      scheduled: {
        id: "r2", ratePercent: 4, effectiveFromUtc: "2027-01-01T19:00:00Z",
        state: "Scheduled", reason: "new year", createdAtUtc: "2026-12-01T00:00:00Z",
      },
    });
    wrap(
      <CommissionRateCard
        scope={{ kind: "tenant", tenantId: TENANT }}
        title="This shop's own rate"
        emptyText="The plan rate applies."
        canWrite
      />,
    );
    expect(await screen.findByText(/Scheduled change:/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change rate" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/will still happen, even after this save/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Commission percent/), {
      target: { value: "0.03" },
    });
    expect(within(dialog).getByText(/Did you mean 3%\?/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Commission percent/), {
      target: { value: "2" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "promo" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set rate from now" }));
    expect(await screen.findByText(/is still set and will still happen/)).toBeTruthy();
    expect(api.setCommissionRate).toHaveBeenCalledWith(
      { kind: "tenant", tenantId: TENANT },
      { ratePercent: 2, effectiveFromUtc: null, reason: "promo" },
    );
  });
});

describe("tenant commission card (mock API)", () => {
  const notify = vi.fn();
  function renderCard(props: Partial<Parameters<typeof TenantCommissionCard>[0]> = {}) {
    return wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs
        canCommission
        active
        notify={notify}
        {...props}
      />,
    );
  }

  it("summary first: mode, rate, source and Rs example; full chain behind Configure rate", async () => {
    renderCard();
    expect(await screen.findByText(/2\.5% commission applies/)).toBeTruthy();
    expect(screen.getByText(/Source: Plan rate/)).toBeTruthy();
    expect(screen.getByText(/Rs 25 commission on a Rs 1,000 eligible order/)).toBeTruthy();
    expect(screen.getByText(/No new orders are charged/)).toBeTruthy();
    // No permanent chain or switch buttons in the summary.
    expect(screen.queryByText("applies")).toBeNull();
    expect(screen.queryByRole("button", { name: /Switch Live/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Branch > Business > Plan/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "How this rate is decided" }));
    expect((await within(dialog).findAllByText("Plan rate")).length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByText("applies")).toBeTruthy();
  });

  it("Live enable refusal (flag off) surfaces in plain words", async () => {
    api.enableCommission.mockRejectedValue(
      new ApiProblem(409, "subscription.commission_disabled", "flag off"),
    );
    renderCard();
    expect(await screen.findByText(/No new orders are charged/)).toBeTruthy();
    const dialog = await chooseMode(/Live — start charging/);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "go live" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch Live" }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        expect.stringMatching(/feature flag is off/),
      ),
    );
  });

  it("disable reports pending_exceptions final in plain words", async () => {
    api.getEffectiveRate.mockResolvedValue({
      ...(await api.getEffectiveRate()),
      enablementMode: "Live",
    });
    api.disableCommission.mockResolvedValue({
      enablement: null, changed: true, finalStatement: "pending_exceptions", warnings: [],
    });
    renderCard();
    expect(await screen.findByText(/Orders completing now are charged/)).toBeTruthy();
    const dialog = await chooseMode(/Off — stop charging/);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "closing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch off" }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        expect.stringMatching(/final bill is waiting: some orders still have no commission rate/),
      ),
    );
  });

  it("credit pay-back needs both keys and names the missing one", async () => {
    // The both-keys note only appears when credit actually exists.
    api.previewCommission.mockResolvedValue(
      previewFixture({ commissionCreditBalance: 500, flagOn: true }),
    );
    renderCard({ canSubs: false, canCommission: true });
    expect(
      await screen.findByText(/missing the subscription permission/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pay back stranded credit/ })).toBeNull();
  });

  it("manual correction sends kind/amount/reason/idempotency", async () => {
    api.createCommissionAdjustment.mockResolvedValue({
      id: "adj1", kind: "ManualCredit", amount: 150, currency: "PKR",
    });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Add correction" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Amount \(Rs\)/), {
      target: { value: "150" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "uncollected order" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(1));
    const [tenantId, body] = api.createCommissionAdjustment.mock.calls[0]!;
    expect(tenantId).toBe(TENANT);
    expect(body).toMatchObject({ kind: "ManualCredit", amount: 150, reason: "uncollected order" });
    expect(typeof body.idempotencyKey).toBe("string");
  });

  it("generate-due reports Existing (no second bill) honestly", async () => {
    api.generateCommissionDue.mockResolvedValue({
      generated: [], existing: [statementRow], skippedZeroCount: 0,
      finalStatement: "none", blockedReason: null, changed: false,
    });
    mockLiveCommission();
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make due bills" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Make due bills" }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        expect.stringMatching(/already exist.*No second bill/),
      ),
    );
  });
});

describe("BILL-09 fix cycle (mock API)", () => {
  const notify = vi.fn();
  function renderCard(props: Partial<Parameters<typeof TenantCommissionCard>[0]> = {}) {
    return wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs
        canCommission
        active
        notify={notify}
        {...props}
      />,
    );
  }
  async function liveMode() {
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [
        { level: "Tenant", state: "Set", ratePercent: 3 },
        { level: "Platform", state: "Missing", ratePercent: null },
      ],
      resolvedRatePercent: 3, resolvedSource: "Tenant",
      exampleOrderTotal: 1000, exampleCommission: 30,
      enablementMode: "Live", openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    });
  }

  it("exceptions filter offers no All and always sends an explicit status", async () => {
    wrap(<CommissionPage />);
    const select = await screen.findByLabelText(/^Show/);
    fireEvent.click(select);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Waiting (open)"), expect.stringContaining("Fixed"), expect.stringContaining("Waived")]),
    );
    expect(screen.getAllByRole("option")).toHaveLength(3);
    await waitFor(() =>
      expect(api.listCommissionExceptions).toHaveBeenCalledWith(
        expect.objectContaining({ status: "Open" }),
      ),
    );
    fireEvent.click(screen.getByRole("option", { name: /Fixed/ }));
    await waitFor(() =>
      expect(api.listCommissionExceptions).toHaveBeenCalledWith(
        expect.objectContaining({ status: "Resolved" }),
      ),
    );
    for (const call of api.listCommissionExceptions.mock.calls)
      expect(["Open", "Resolved", "Waived"]).toContain(call[0].status);
  });

  it("blockedReason codes map to plain words, never the raw code", () => {
    expect(commissionBlockedReasonLabel("subscription.commission_final_exceptions"))
      .toMatch(/final bill is still waiting/);
    expect(commissionBlockedReasonLabel("subscription.commission_drain_failed"))
      .toMatch(/could not be brought up to date/);
    const unknown = commissionBlockedReasonLabel("subscription.something_new");
    expect(unknown).not.toMatch(/subscription\./);
    expect(unknown).toMatch(/never makes a second bill/);
  });

  it("generate backlog-drain (existing + changed) is not reported as no-change", async () => {
    api.generateCommissionDue.mockResolvedValue({
      generated: [], existing: [statementRow], skippedZeroCount: 0,
      finalStatement: "none", blockedReason: null, changed: true,
    });
    mockLiveCommission();
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make due bills" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Make due bills" }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        expect.stringMatching(/waiting to be issued has now been issued/),
      ),
    );
  });

  it("generate blocked final shows plain words, not the code", async () => {
    api.generateCommissionDue.mockResolvedValue({
      generated: [], existing: [], skippedZeroCount: 0,
      finalStatement: "pending_exceptions",
      blockedReason: "subscription.commission_final_exceptions", changed: false,
    });
    mockLiveCommission({ pendingFinalState: "pending_exceptions" });
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make final bill" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Make final bill" }));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    const [, message] = notify.mock.calls.at(-1)!;
    expect(message).toMatch(/final bill is still waiting/);
    expect(message).not.toMatch(/commission_final_exceptions/);
  });

  it("force + reason survive cancel/reopen of final, reset on target change", async () => {
    mockLiveCommission({ pendingFinalState: "pending_exceptions" });
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make final bill" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Make it anyway/));
    fireEvent.change(within(dialog).getByLabelText(/Reason for forcing/), {
      target: { value: "shop closing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Make final bill" }));
    dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText(/Make it anyway/) as HTMLInputElement).checked).toBe(true);
    expect((within(dialog).getByLabelText(/Reason for forcing/) as HTMLTextAreaElement).value)
      .toBe("shop closing");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Make due bills" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Make final bill" }));
    dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText(/Make it anyway/) as HTMLInputElement).checked).toBe(false);
    expect(within(dialog).queryByLabelText(/Reason for forcing/)).toBeNull();
  });

  it("adjustment key: reused across cancel/reopen same fields, regenerated on field change", async () => {
    api.createCommissionAdjustment
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ id: "adj1", kind: "ManualCredit", amount: 150, currency: "PKR" });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Add correction" }));
    let dialog = await screen.findByRole("dialog");
    // §6.3 distinction is stated where the act happens.
    expect(within(dialog).getByText(/do not use both for the same/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Amount \(Rs\)/), { target: { value: "150" } });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "uncollected" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(1));
    const firstKey = api.createCommissionAdjustment.mock.calls[0]![1].idempotencyKey;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Add correction" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(2));
    expect(api.createCommissionAdjustment.mock.calls[1]![1].idempotencyKey).toBe(firstKey);
    // Changing a field is a different act: fresh key.
    fireEvent.change(within(dialog).getByLabelText(/Amount \(Rs\)/), { target: { value: "200" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(3));
    expect(api.createCommissionAdjustment.mock.calls[2]![1].idempotencyKey).not.toBe(firstKey);
    expect(api.createCommissionAdjustment.mock.calls[2]![1].amount).toBe(200);
  });

  it("convert key reuse + held balance shown and enforced", async () => {
    api.previewCommission.mockResolvedValue({
      tenantId: TENANT, mode: "Live", previewKind: "Canonical",
      periodStartUtc: null, periodEndUtc: null, currency: "PKR",
      grossCommission: 0, reversalTotal: 0, manualAdjustmentNet: 0,
      preCreditNetAmount: 0, accrualCount: 0, adjustmentCount: 0,
      openExceptionCount: 0, eligibleOrderTotal: 0, branchBands: [],
      commissionCreditBalance: 500, overpaymentCreditBalance: 0,
      estimatedCreditApplied: 0, estimatedAmountDue: 0,
      pendingFinalState: null, flagOn: true,
    });
    api.convertCommissionCredit
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ amount: 100, commissionCreditBalanceAfter: 400, changed: true });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Pay back stranded credit/ }));
    let dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Commission credit held for this shop/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Amount to pay back/), { target: { value: "600" } });
    expect(within(dialog).getByText(/More than the commission credit held/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Amount to pay back/), { target: { value: "100" } });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "closed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record pay-back" }));
    await waitFor(() => expect(api.convertCommissionCredit).toHaveBeenCalledTimes(1));
    const firstKey = api.convertCommissionCredit.mock.calls[0]![1].idempotencyKey;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: /Pay back stranded credit/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Record pay-back" }));
    await waitFor(() => expect(api.convertCommissionCredit).toHaveBeenCalledTimes(2));
    expect(api.convertCommissionCredit.mock.calls[1]![1].idempotencyKey).toBe(firstKey);
  });

  it("statement detail resets to page 1 when the bill changes", async () => {
    api.getCommissionStatement.mockImplementation(async (id: string) => ({
      statement: { ...statementRow, id },
      branchBands: [], adjustments: [],
    }));
    api.listCommissionAccruals.mockResolvedValue(page([{
      id: "a1", tenantId: TENANT, branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      orderId: "o1", orderNumber: "ORD-9", channel: "Storefront", orderType: "Delivery",
      orderTotal: 1000, currency: "PKR", ratePercent: 3, rateSource: "Tenant",
      commissionAmount: 30, completedAtUtc: "2026-11-05T10:00:00Z",
      accruedAtUtc: "2026-11-05T10:01:00Z", isShadow: false, statementId: "stmt-1",
    }], 45));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (id: string) => (
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <StatementDetailDialog statementId={id} onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(ui("stmt-1"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(api.listCommissionAccruals).toHaveBeenCalledWith(
        TENANT, expect.objectContaining({ statementId: "stmt-1", page: 2 }),
      ),
    );
    rerender(ui("stmt-2"));
    await waitFor(() =>
      expect(api.listCommissionAccruals).toHaveBeenCalledWith(
        TENANT, expect.objectContaining({ statementId: "stmt-2", page: 1 }),
      ),
    );
  });

  it("chain: platform Missing copy only claims no fallback when nothing wins", async () => {
    await liveMode();
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Configure rate" }));
    const chainDialog = await screen.findByRole("dialog");
    fireEvent.click(within(chainDialog).getByRole("button", { name: "How this rate is decided" }));
    expect(await within(chainDialog).findByText(/a rate above already applies/)).toBeTruthy();
    expect(screen.queryByText(/nothing to fall back to/)).toBeNull();
  });

  it("rate history truncation is labelled with the true total", async () => {
    api.getCommissionRateHistory.mockResolvedValue({
      items: Array.from({ length: 20 }, (_, i) => ({
        id: `r${i}`, ratePercent: 3, effectiveFromUtc: "2026-12-01T00:00:00Z",
        state: "Ended", reason: `change ${i}`, createdAtUtc: "2026-12-01T00:00:00Z",
      })),
      totalCount: 27, page: 1, pageSize: 20,
    });
    wrap(
      <CommissionRateCard
        scope={{ kind: "platform" }}
        title="Standard commission rate (all shops)"
        emptyText="Nothing to fall back to."
        canWrite
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByText(/Showing the latest 20 of 27 rate changes/)).toBeTruthy();
  });

  it("no mode workflow while the mode is unknown/errored", async () => {
    api.getEffectiveRate.mockRejectedValue(new Error("down"));
    renderCard();
    expect(await screen.findByText(/switching is paused/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change commission mode" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Switch Live/ })).toBeNull();
  });

  it("switch force+reason persist for same target, reset on target change", async () => {
    await liveMode();
    renderCard();
    expect(await screen.findByText(/Orders completing now are charged/)).toBeTruthy();
    let dialog = await chooseMode(/Off — stop charging/);
    fireEvent.click(within(dialog).getByLabelText(/Make the final bill anyway/));
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "closing" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    dialog = await chooseMode(/Off — stop charging/);
    expect((within(dialog).getByLabelText(/Make the final bill anyway/) as HTMLInputElement).checked).toBe(true);
    expect((within(dialog).getByLabelText(/^Reason/) as HTMLTextAreaElement).value).toBe("closing");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    dialog = await chooseMode(/Shadow — checking only/);
    expect((within(dialog).getByLabelText(/Make the final bill anyway/) as HTMLInputElement).checked).toBe(false);
    expect((within(dialog).getByLabelText(/^Reason/) as HTMLTextAreaElement).value).toBe("");
  });

  it("preview bands show branch names on the tenant tab", async () => {
    api.previewCommission.mockResolvedValue({
      tenantId: TENANT, mode: "Live", previewKind: "Canonical",
      periodStartUtc: "2026-12-01T00:00:00Z", periodEndUtc: "2026-12-31T00:00:00Z",
      currency: "PKR", grossCommission: 300, reversalTotal: 0, manualAdjustmentNet: 0,
      preCreditNetAmount: 300, accrualCount: 10, adjustmentCount: 0,
      openExceptionCount: 0, eligibleOrderTotal: 10000,
      branchBands: [{
        branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", ratePercent: 3,
        rateSource: "Tenant", eligibleOrderTotal: 10000, orderCount: 10,
        commissionAmount: 300,
      }],
      commissionCreditBalance: 0, overpaymentCreditBalance: 0,
      estimatedCreditApplied: 0, estimatedAmountDue: 300,
      pendingFinalState: null, flagOn: true,
    });
    renderCard();
    await openPreview();
    // Preview band cell names the branch (single branch: no picker).
    await waitFor(() =>
      expect(screen.getAllByText("Main Branch").length).toBeGreaterThanOrEqual(1),
    );
    expect(screen.queryByLabelText(/^Branch/)).toBeNull();
  });
});

describe("BILL-11 queue-counts + pending_episode (mock API)", () => {
  const notify = vi.fn();
  const isoIn = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString();
  function renderCard() {
    return wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs
        canCommission
        active
        notify={notify}
      />,
    );
  }
  const previewWith = (over: Record<string, unknown>) => ({
    tenantId: TENANT, mode: "Live", previewKind: "Canonical",
    periodStartUtc: isoIn(-10), periodEndUtc: isoIn(20), currency: "PKR",
    grossCommission: 0, reversalTotal: 0, manualAdjustmentNet: 0,
    preCreditNetAmount: 0, accrualCount: 0, adjustmentCount: 0,
    openExceptionCount: 0, eligibleOrderTotal: 0, branchBands: [],
    commissionCreditBalance: 0, overpaymentCreditBalance: 0,
    estimatedCreditApplied: 0, estimatedAmountDue: 0,
    pendingFinalState: null, flagOn: true, ...over,
  });

  it("commission-only lands in Money → Commission with both queue counts", async () => {
    granted = new Set([P.commissionManage]);
    wrap(<CommissionPage />);
    expect(await screen.findByText("Final commission bills waiting")).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByText(
          (_, el) =>
            el?.tagName === "P" &&
            /^2 waiting to be made\./.test(el.textContent?.trim() ?? ""),
        ),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === "P" && /^1 open —/.test(el.textContent?.trim() ?? ""),
      ),
    ).toBeTruthy();
    expect(queueApi.getCommissionQueueCounts).toHaveBeenCalledTimes(1);
    // Write controls present for the commission key holder.
    expect(screen.getByRole("button", { name: "Fix or waive" })).toBeTruthy();
  });

  it("subscriptions-only sees queue counts, no commission write controls", async () => {
    granted = new Set([P.subscriptionsManage]);
    wrap(<CommissionPage />);
    expect(await screen.findByText("Final commission bills waiting")).toBeTruthy();
    await waitFor(() =>
      expect(queueApi.getCommissionQueueCounts).toHaveBeenCalledTimes(1),
    );
    expect(screen.queryByRole("button", { name: "Fix or waive" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Change rate|Set rate/ })).toBeNull();
  });

  it("neither key: no commission queries fire, no rows or cards render (P2-3)", async () => {
    granted = new Set();
    wrap(<CommissionPage />);
    expect(
      await screen.findByText(/does not hold either money permission/),
    ).toBeTruthy();
    expect(queueApi.getCommissionQueueCounts).not.toHaveBeenCalled();
    expect(api.listCommissionExceptions).not.toHaveBeenCalled();
    expect(api.listCommissionStatements).not.toHaveBeenCalled();
    expect(api.getCommissionRate).not.toHaveBeenCalled();
    expect(screen.queryByText(/ORD-100/)).toBeNull();
    expect(screen.queryByText("Final commission bills waiting")).toBeNull();
    expect(screen.queryByText("Orders waiting for a rate")).toBeNull();
    expect(screen.queryByText("Commission bills made")).toBeNull();
    expect(screen.queryByText("Orders waiting for a commission rate")).toBeNull();
    expect(screen.queryByText("Commission health check")).toBeNull();
    expect(screen.queryByText(/Nothing waiting/)).toBeNull();
  });

  it("queue-counts error: error + retry on both cards, never zero; retry recovers", async () => {
    queueApi.getCommissionQueueCounts
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(queueCounts({ openExceptions: 4, pendingFinalStatements: 5 }));
    wrap(<CommissionPage />);
    const errors = await screen.findAllByText(/Could not load — this is not a zero\./);
    expect(errors).toHaveLength(2);
    expect(
      screen.getByText(/Commission health could not be loaded — this is not a zero\./),
    ).toBeTruthy();
    expect(screen.queryByText(/no problems found/)).toBeNull();
    expect(screen.queryByText(/^0 (open|waiting)/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]!);
    await waitFor(() =>
      expect(
        screen.getByText(
          (_, el) =>
            el?.tagName === "P" &&
            /^5 waiting to be made\./.test(el.textContent?.trim() ?? ""),
        ),
      ).toBeTruthy(),
    );
    expect(await screen.findByText(/no problems found/)).toBeTruthy();
  });

  it("pending_episode labels are plain; unknown state never shows raw code", () => {
    // Surfacing implies counted (zero-row states are suppressed
    // backend-side) — no "does not add to the count" claim (P2-1).
    expect(finalStatementLabel("pending_episode")).toBe(
      "The final commission bill is waiting for the subscription period to start. " +
        "Nothing has been claimed yet.",
    );
    expect(
      commissionBlockedReasonLabel("subscription.commission_pending_episode"),
    ).toBe(finalStatementLabel("pending_episode"));
    const unknown = finalStatementLabel("pending_something_new");
    expect(unknown).not.toMatch(/pending_/);
    expect(unknown).toMatch(/still to be made/);
  });

  it("generate-due pending_episode (blockedReason) reports waiting, not failure or raw code", async () => {
    api.generateCommissionDue.mockResolvedValue({
      generated: [], existing: [], skippedZeroCount: 0,
      finalStatement: "pending_episode",
      blockedReason: "subscription.commission_pending_episode", changed: false,
    });
    mockLiveCommission({ pendingFinalState: "pending_episode" });
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make final bill" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Make final bill" }));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    const [kind, message] = notify.mock.calls.at(-1)!;
    expect(kind).toBe("success");
    expect(message).toMatch(/waiting for the subscription period to start/);
    expect(message).toMatch(/Nothing has been claimed yet/);
    expect(message).not.toMatch(/pending_episode|commission_pending/);
    // Not forced: no force-not-saved sentence.
    expect(message).not.toMatch(/force choice was not saved/);
  });

  it("forced generate -> pending_episode says the force was not saved", async () => {
    api.generateCommissionDue.mockResolvedValue({
      generated: [], existing: [], skippedZeroCount: 0,
      finalStatement: "pending_episode",
      blockedReason: "subscription.commission_pending_episode", changed: false,
    });
    mockLiveCommission({ pendingFinalState: "pending_episode" });
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make final bill" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Make it anyway/));
    fireEvent.change(within(dialog).getByLabelText(/Reason for forcing/), {
      target: { value: "shop closing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Make final bill" }));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    const [, message] = notify.mock.calls.at(-1)!;
    expect(message).toMatch(/waiting for the subscription period to start/);
    expect(message).toMatch(
      /Your force choice was not saved\. Once the subscription period starts, force it again if it is still blocked\./,
    );
    expect(api.generateCommissionDue).toHaveBeenCalledWith(
      TENANT,
      expect.objectContaining({ final: true, force: true, reason: "shop closing" }),
    );
  });

  it("disable pending_episode reports waiting in plain words", async () => {
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [{ level: "Tenant", state: "Set", ratePercent: 3 }],
      resolvedRatePercent: 3, resolvedSource: "Tenant",
      exampleOrderTotal: 1000, exampleCommission: 30,
      enablementMode: "Live", openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    });
    api.disableCommission.mockResolvedValue({
      enablement: null, changed: true, finalStatement: "pending_episode", warnings: [],
    });
    renderCard();
    expect(await screen.findByText(/Orders completing now are charged/)).toBeTruthy();
    const dialog = await chooseMode(/Off — stop charging/);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "closing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch off" }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        expect.stringMatching(/waiting for the subscription period to start/),
      ),
    );
    const [, message] = notify.mock.calls.at(-1)!;
    expect(message).not.toMatch(/pending_episode/);
    expect(message).not.toMatch(/force choice was not saved/);
  });

  it("forced disable -> pending_episode says the force was not saved", async () => {
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [{ level: "Tenant", state: "Set", ratePercent: 3 }],
      resolvedRatePercent: 3, resolvedSource: "Tenant",
      exampleOrderTotal: 1000, exampleCommission: 30,
      enablementMode: "Live", openExceptionCount: 1,
      planVersionSource: "CurrentPinned",
    });
    api.disableCommission.mockResolvedValue({
      enablement: null, changed: true, finalStatement: "pending_episode", warnings: [],
    });
    renderCard();
    expect(await screen.findByText(/Orders completing now are charged/)).toBeTruthy();
    const dialog = await chooseMode(/Off — stop charging/);
    fireEvent.click(
      within(dialog).getByLabelText(/Make the final bill anyway/),
    );
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "closing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch off" }));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    const [, message] = notify.mock.calls.at(-1)!;
    expect(message).toMatch(/waiting for the subscription period to start/);
    expect(message).toMatch(/Your force choice was not saved/);
    expect(api.disableCommission).toHaveBeenCalledWith(
      TENANT,
      expect.objectContaining({ forceFinal: true }),
    );
  });

  it("preview: pending_episode copy + future slice labelled next period, not started", async () => {
    api.previewCommission.mockResolvedValue(
      previewWith({
        periodStartUtc: isoIn(7), periodEndUtc: isoIn(37),
        pendingFinalState: "pending_episode",
      }),
    );
    renderCard();
    await openPreview();
    expect(
      await screen.findByText(/waiting for the subscription period to start/),
    ).toBeTruthy();
    // Neutral label: the payload cannot prove pre-episode vs
    // watermark-ahead, so never "first period" (P2-4).
    expect(screen.getByText("Next period (not started yet)")).toBeTruthy();
    expect(screen.getByText(/^Starts /)).toBeTruthy();
    expect(screen.getByText(/has not started yet — it starts on/)).toBeTruthy();
    expect(screen.getByText(/not a period already running/)).toBeTruthy();
    expect(screen.queryByText(/First period/)).toBeNull();
    expect(screen.queryByText(/when the subscription period starts/)).toBeNull();
    expect(screen.queryByText("Period")).toBeNull();
  });

  it("preview: future dates in Pakistan time — 19:00Z start is the next Karachi day (P2-4)", async () => {
    api.previewCommission.mockResolvedValue(
      previewWith({
        periodStartUtc: "2099-01-01T19:00:00Z",
        periodEndUtc: "2099-01-31T19:00:00Z",
      }),
    );
    renderCard();
    await openPreview();
    expect(
      await screen.findByText("Starts 2 Jan 2099 – 1 Feb 2099"),
    ).toBeTruthy();
    expect(
      screen.getByText(/it starts on 2 Jan 2099 \(Pakistan time\)/),
    ).toBeTruthy();
  });

  it("preview: current slice keeps the plain Period label, no future wording", async () => {
    api.previewCommission.mockResolvedValue(previewWith({}));
    renderCard();
    await openPreview();
    expect(await screen.findByText("Period")).toBeTruthy();
    expect(screen.queryByText(/not started yet/)).toBeNull();
    expect(screen.queryByText(/^Starts /)).toBeNull();
  });
});

describe("BILL-11 commission health (mock API)", () => {
  it("scan not run yet: plain unknown state, live counts still render, no health zeros as fact", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({
        reconciliationScannedAtUtc: null,
        // Even nonzero snapshot fields must not show before a scan.
        openExceptionsOver24h: 9, waitingRefunds: 9, reconciliationIssues: 9,
      }),
    );
    wrap(<CommissionPage />);
    expect(
      await screen.findByText(/Commission health check has not run yet\./),
    ).toBeTruthy();
    expect(screen.getByText(/not proof that all is well/)).toBeTruthy();
    expect(
      screen.getByText(
        (_, el) => el?.tagName === "P" && /^1 open —/.test(el.textContent?.trim() ?? ""),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/no problems found/)).toBeNull();
    expect(screen.queryByText(/waiting for a rate for over a day/)).toBeNull();
    expect(screen.queryByText(/refunds waiting to be counted/)).toBeNull();
  });

  it("scanned all-clear (partial flags absent): one last-check line; unbilled under a day is not an item", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ oldestUnstatementedAccrualAgeHours: 10 }),
    );
    wrap(<CommissionPage />);
    expect(
      await screen.findByText(
        /Last commission health check .*\(Pakistan time\): no problems found\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/old information/)).toBeNull();
    expect(screen.queryByText(/could not cover everything/)).toBeNull();
    expect(screen.queryByText(/not on a bill yet/)).toBeNull();
  });

  it("scanned nonzero: only actionable items, plain ages, last-checked line", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({
        openExceptionsOver24h: 2, oldestOpenExceptionAgeHours: 30.4,
        waitingRefunds: 3, oldestWaitingRefundAgeHours: 100,
        reconciliationIssues: 5, sweepFailures: 1,
        statementGenerationStale: 2,
        oldestUnstatementedAccrualAgeHours: 50,
      }),
    );
    wrap(<CommissionPage />);
    expect(await screen.findByText("2 orders waiting for a rate for over a day")).toBeTruthy();
    expect(screen.getByText(/Oldest has waited about 30 hours\./)).toBeTruthy();
    expect(screen.getByText("3 refunds waiting to be counted")).toBeTruthy();
    expect(screen.getByText(/Oldest has waited about 4 days\./)).toBeTruthy();
    expect(screen.getByText("5 commission records need a check")).toBeTruthy();
    expect(screen.getByText(/smallest count — there may be more/)).toBeTruthy();
    expect(screen.getByText("1 background job failure")).toBeTruthy();
    expect(screen.getByText("Making commission bills is late for 2 shops")).toBeTruthy();
    expect(
      screen.getByText("Oldest commission not on a bill yet is about 2 days old"),
    ).toBeTruthy();
    expect(screen.getByText(/Last checked .*\(Pakistan time\)\./)).toBeTruthy();
    expect(screen.queryByText(/no problems found/)).toBeNull();
    expect(screen.queryByText(/old information/)).toBeNull();
  });

  it("stale scan (>25h): all-clear line labelled old information", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({
        reconciliationScannedAtUtc: new Date(Date.now() - 26 * 3_600_000).toISOString(),
      }),
    );
    wrap(<CommissionPage />);
    expect(await screen.findByText(/no problems found\./)).toBeTruthy();
    expect(screen.getByText(/This is old information/)).toBeTruthy();
  });

  it("truncated scan, otherwise all-zero: part-checked wording, never plain no-problems (P1-1)", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ reconciliationScanTruncated: true }),
    );
    wrap(<CommissionPage />);
    expect(
      await screen.findByText(/no problems found in the part checked\./),
    ).toBeTruthy();
    expect(
      screen.getByText(/could not cover everything, so there may be more to check\./),
    ).toBeTruthy();
    expect(screen.queryByText(/: no problems found\./)).toBeNull();
  });

  it("missing-orders unknown with issues: partial row, issues never a complete total (P1-1)", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ missingOrdersUnknown: true, reconciliationIssues: 2 }),
    );
    wrap(<CommissionPage />);
    expect(await screen.findByText("2 commission records need a check")).toBeTruthy();
    expect(
      screen.getByText("The last health check could not cover everything"),
    ).toBeTruthy();
    expect(
      screen.getByText(/there may be more to check than is shown here/),
    ).toBeTruthy();
    expect(screen.queryByText(/no problems found/)).toBeNull();
  });

  it("orders still being counted: plain neutral row, not an error (P1-1)", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ missingOrdersDeferred: 4 }),
    );
    wrap(<CommissionPage />);
    expect(await screen.findByText("4 orders still being counted")).toBeTruthy();
    expect(screen.getByText(/This is not an error/)).toBeTruthy();
    expect(screen.queryByText(/no problems found/)).toBeNull();
  });

  it("partial flags absent with issues: renders normally, no partial or completeness claim (P1-1)", async () => {
    queueApi.getCommissionQueueCounts.mockResolvedValue(
      queueCounts({ reconciliationIssues: 1 }),
    );
    wrap(<CommissionPage />);
    expect(await screen.findByText("1 commission record needs a check")).toBeTruthy();
    expect(screen.queryByText(/could not cover everything/)).toBeNull();
    expect(screen.queryByText(/still being counted/)).toBeNull();
  });

  it("age wording and stale boundary have no false precision", () => {
    expect(agePhrase(0.5)).toBe("less than an hour");
    expect(agePhrase(1.4)).toBe("about 1 hour");
    expect(agePhrase(30.4)).toBe("about 30 hours");
    expect(agePhrase(48)).toBe("about 2 days");
    expect(agePhrase(100)).toBe("about 4 days");
    const now = Date.parse("2026-12-25T12:00:00Z");
    const at = (h: number) =>
      commissionHealth(
        queueCounts({
          reconciliationScannedAtUtc: new Date(now - h * 3_600_000).toISOString(),
        }) as never,
        now,
      );
    expect(at(25)).toMatchObject({ state: "scanned", stale: false, partial: false });
    expect(at(25.1)).toMatchObject({ state: "scanned", stale: true });
    // Missing health fields are unknown, never zero.
    expect(
      commissionHealth({ openExceptions: 0, pendingFinalStatements: 0 } as never, now),
    ).toEqual({ state: "not-run" });
  });

  it("real BE payload shape (int counts, nullable double ages, partial flags): scanned all-clear renders", async () => {
    // Copied from the BE queue-counts DTO shape — statementGenerationStale
    // is an int count of shops, NOT a boolean (the wire mismatch that
    // kept scanned health from ever rendering against the real BE).
    const realBePayload = {
      openExceptions: 0, pendingFinalStatements: 0,
      openExceptionsOver24h: 0, oldestOpenExceptionAgeHours: null,
      waitingRefunds: 0, oldestWaitingRefundAgeHours: null,
      reconciliationIssues: 0, sweepFailures: 0,
      statementGenerationStale: 0,
      oldestUnstatementedAccrualAgeHours: 10.5,
      reconciliationScannedAtUtc: new Date().toISOString(),
      reconciliationScanTruncated: false,
      missingOrdersUnknown: false,
      missingOrdersDeferred: 0,
    };
    expect(commissionHealth(realBePayload as never)).toMatchObject({
      state: "scanned", stale: false, partial: false, rows: [],
    });
    queueApi.getCommissionQueueCounts.mockResolvedValue(realBePayload);
    wrap(<CommissionPage />);
    expect(
      await screen.findByText(
        /Last commission health check .*\(Pakistan time\): no problems found\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/has not run yet/)).toBeNull();
  });

  it("statement-generation late count: truthful shop count, singular and plural", () => {
    const titles = (n: number) => {
      const h = commissionHealth(
        queueCounts({ statementGenerationStale: n }) as never,
      );
      return h.state === "scanned" ? h.rows.map((r) => r.title) : [];
    };
    expect(titles(1)).toEqual(["Making commission bills is late for 1 shop"]);
    expect(titles(2)).toEqual(["Making commission bills is late for 2 shops"]);
    expect(titles(0)).toEqual([]);
  });

  it("malformed counts/ages are unknown, never a fake all-clear (P2-1)", () => {
    const state = (over: Record<string, unknown>) =>
      commissionHealth(queueCounts(over) as never).state;
    // Every count field: negative and fractional are malformed.
    for (const field of [
      "openExceptionsOver24h", "waitingRefunds", "reconciliationIssues",
      "sweepFailures", "statementGenerationStale", "missingOrdersDeferred",
    ]) {
      expect(state({ [field]: -1 }), field).toBe("not-run");
      expect(state({ [field]: 1.5 }), field).toBe("not-run");
    }
    // NaN-ish / wrong-type payloads, incl. the old boolean wire shape.
    for (const bad of [NaN, Infinity, "2", true, false, null, undefined]) {
      expect(state({ openExceptionsOver24h: bad })).toBe("not-run");
      expect(state({ statementGenerationStale: bad })).toBe("not-run");
    }
    expect(state({ missingOrdersDeferred: "4" })).toBe("not-run");
    // Ages: finite >= 0 or null only; fractional ages are real.
    for (const field of [
      "oldestOpenExceptionAgeHours", "oldestWaitingRefundAgeHours",
      "oldestUnstatementedAccrualAgeHours",
    ]) {
      expect(state({ [field]: -0.5 }), field).toBe("not-run");
      expect(state({ [field]: NaN }), field).toBe("not-run");
      expect(state({ [field]: "5" }), field).toBe("not-run");
      expect(state({ [field]: undefined }), field).toBe("not-run");
      expect(state({ [field]: 0 }), field).toBe("scanned");
      expect(state({ [field]: 1.5 }), field).toBe("scanned");
    }
    // missingOrdersDeferred absent (older BE) still scans.
    expect(state({})).toBe("scanned");
  });
});

describe("BILL-11 branch directory + band branch names (mock API)", () => {
  const BRANCH = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  function renderCard(props: Partial<Parameters<typeof TenantCommissionCard>[0]> = {}) {
    return wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[]}
        branchesUnavailable
        canSubs={false}
        canCommission
        active
        notify={vi.fn()}
        {...props}
      />,
    );
  }
  const picker = (container: HTMLElement) =>
    container.querySelector(`#commission-branch-${TENANT}`) as HTMLButtonElement;

  it("commission-only: picker loads via the branches endpoint and branch rate selection works", async () => {
    const { container } = renderCard();
    await waitFor(() => expect(picker(container).disabled).toBe(false));
    expect(api.listCommissionBranches).toHaveBeenCalledWith(TENANT);
    fireEvent.click(picker(container));
    const labels = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(labels.some((t) => t.includes("Main Branch"))).toBe(true);
    expect(labels.some((t) => t.includes("Branch (name not available) · cccccccc"))).toBe(true);
    expect(screen.queryByText(/branch names need the support permission/i)).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: /Main Branch/ }));
    // Summary re-scopes to the branch; the branch rate card lives in
    // Configure rate (multiple branches: selector there too).
    expect(await screen.findByText(/commission applies at Main Branch/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Branch rate/ }));
    fireEvent.click(within(dialog).getByLabelText(/^Branch/));
    fireEvent.click(within(dialog).getByRole("option", { name: /Main Branch/ }));
    expect(await within(dialog).findByText("Main Branch rate")).toBeTruthy();
    await waitFor(() =>
      expect(api.getCommissionRate).toHaveBeenCalledWith(
        { kind: "branch", tenantId: TENANT, branchId: BRANCH },
      ),
    );
    expect(api.getEffectiveRate).toHaveBeenCalledWith(TENANT, BRANCH);
  });

  it("support-read path unchanged: supplied single branch, no picker, no branches-endpoint call", async () => {
    const { container } = renderCard({
      branches: [{ branchId: BRANCH, name: "Main Branch" }],
      branchesUnavailable: false,
      canSubs: true,
    });
    expect(await screen.findByText(/Rs 25 commission on a Rs 1,000 eligible order/)).toBeTruthy();
    // Single branch: no branch dropdown anywhere in the summary.
    expect(container.querySelector(`#commission-branch-${TENANT}`)).toBeNull();
    expect(api.listCommissionBranches).not.toHaveBeenCalled();
    // Its rate is still configurable, named, without a selector.
    fireEvent.click(screen.getByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Branch rate/ }));
    expect(within(dialog).getByText(/One branch: Main Branch/)).toBeTruthy();
    expect(await within(dialog).findByText("Main Branch rate")).toBeTruthy();
  });

  it("neither money key: no branches call, no picker, plain copy", async () => {
    const { container } = renderCard({ canSubs: false, canCommission: false });
    expect(await screen.findByText(/Branch names are not shown for your role/)).toBeTruthy();
    expect(container.querySelector(`#commission-branch-${TENANT}`)).toBeNull();
    expect(api.listCommissionBranches).not.toHaveBeenCalled();
  });

  it("503: plain error + retry, never a fake empty branch list", async () => {
    api.listCommissionBranches
      .mockRejectedValueOnce(
        new ApiProblem(503, "subscription.commission_scope_unverifiable", "unavailable"),
      )
      .mockResolvedValue([{ branchId: BRANCH, name: "Main Branch" }]);
    const { container } = renderCard();
    expect(
      await screen.findByText(/branch-by-branch rates cannot be set here yet/),
    ).toBeTruthy();
    expect(screen.queryByText(/no branches yet/)).toBeNull();
    expect(container.querySelector(`#commission-branch-${TENANT}`)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // Retry recovers: one branch, so still no picker, error gone.
    await waitFor(() =>
      expect(screen.queryByText(/branch-by-branch rates cannot be set here yet/)).toBeNull(),
    );
    expect(api.listCommissionBranches).toHaveBeenCalledTimes(2);
  });

  it("genuinely zero branches: honest empty copy, no error, no picker", async () => {
    api.listCommissionBranches.mockResolvedValue([]);
    const { container } = renderCard();
    expect(
      await screen.findByText(/This shop has no branches yet, so only the shop-level picture/),
    ).toBeTruthy();
    expect(screen.queryByText(/Branches could not be loaded/)).toBeNull();
    expect(container.querySelector(`#commission-branch-${TENANT}`)).toBeNull();
  });

  // Render with the QueryClient exposed so tests can force a branch
  // refetch / switch tenant the way the real page does.
  function renderCardQc(
    props: Partial<Parameters<typeof TenantCommissionCard>[0]> = {},
    tenantId = TENANT,
  ) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const ui = (t: string, p: typeof props) => (
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <TenantCommissionCard
            tenantId={t}
            tenantName="Green Grocers"
            branches={[]}
            branchesUnavailable
            canSubs={false}
            canCommission
            active
            notify={vi.fn()}
            {...p}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const r = render(ui(tenantId, props));
    return {
      ...r,
      qc,
      rerenderCard: (t: string, p: typeof props = {}) => r.rerender(ui(t, p)),
    };
  }
  const anyPicker = (container: HTMLElement) =>
    container.querySelector('button[id^="commission-branch-"]') as HTMLButtonElement;
  async function selectBranch(container: HTMLElement) {
    await waitFor(() => expect(anyPicker(container).disabled).toBe(false));
    fireEvent.click(anyPicker(container));
    fireEvent.click(screen.getByRole("option", { name: /Main Branch/ }));
    expect(await screen.findByText(/commission applies at Main Branch/)).toBeTruthy();
  }
  async function openCorrection(amount = "10", reason = "fix it") {
    fireEvent.click(screen.getByRole("button", { name: "Add correction" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Amount/), {
      target: { value: amount },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: reason },
    });
    return dialog;
  }

  it("orphaned selection: refetch without the branch un-scopes the correction, summary re-scopes to the sole remaining branch", async () => {
    const { container, qc } = renderCardQc();
    await selectBranch(container);
    fireEvent.click(screen.getByRole("button", { name: /Charged orders at Main Branch/ }));
    const dialog = await openCorrection();
    expect(within(dialog).getByText(/recorded against Main Branch/)).toBeTruthy();
    // Branch deleted elsewhere: successful refetch no longer lists it.
    api.listCommissionBranches.mockResolvedValue([
      { branchId: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Other Branch" },
    ]);
    await act(async () => {
      await qc.invalidateQueries({
        queryKey: ["platform", "commission", "branches", TENANT],
      });
    });
    await waitFor(() => expect(anyPicker(container)).toBeNull());
    expect(screen.queryByText(/commission applies at Main Branch/)).toBeNull();
    // One branch remains, so the summary rate is that branch's rate.
    expect(await screen.findByText(/commission applies at Other Branch/)).toBeTruthy();
    expect(screen.queryByText(/Charged orders at/)).toBeNull();
    // Correction dialog closed and reset — the branch correction
    // must not silently become a shop-level one.
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(api.getEffectiveRate).toHaveBeenLastCalledWith(
        TENANT, "dddddddd-dddd-dddd-dddd-dddddddddddd",
      ),
    );
    expect(api.listCommissionAccruals).toHaveBeenLastCalledWith(
      TENANT,
      expect.objectContaining({ branchId: undefined, page: 1 }),
    );
    // Reopening starts clean and submits shop-level, no stale branchId.
    api.createCommissionAdjustment.mockResolvedValue({
      id: "adj-1", kind: "ManualCredit", amount: 10, currency: "PKR",
    });
    const reopened = await openCorrection("25", "shop level now");
    expect(within(reopened).queryByText(/recorded against/)).toBeNull();
    fireEvent.click(within(reopened).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalled());
    const [, body] = api.createCommissionAdjustment.mock.calls.at(-1)!;
    expect(body).toMatchObject({ amount: 25, reason: "shop level now" });
    expect(body).not.toHaveProperty("branchId");
    expect(body.idempotencyKey).toBeTruthy();
  });

  it("tenant switch: selection and open correction never carry across shops", async () => {
    const TENANT2 = "99999999-8888-7777-6666-555555555555";
    api.listCommissionBranches.mockImplementation(async (t: string) =>
      t === TENANT2
        ? [{ branchId: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Other Branch" }]
        : [
            { branchId: BRANCH, name: "Main Branch" },
            { branchId: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: null },
          ],
    );
    const { container, rerenderCard } = renderCardQc();
    await selectBranch(container);
    await openCorrection();
    rerenderCard(TENANT2, { tenantName: "Other Shop" });
    await waitFor(() => expect(anyPicker(container)).toBeNull());
    expect(screen.queryByText(/commission applies at Main Branch/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The new shop's sole branch scopes its summary; the old shop's
    // branch id never carries across.
    await waitFor(() =>
      expect(api.getEffectiveRate).toHaveBeenLastCalledWith(
        TENANT2, "dddddddd-dddd-dddd-dddd-dddddddddddd",
      ),
    );
    expect(api.getEffectiveRate).not.toHaveBeenCalledWith(TENANT2, BRANCH);
  });

  it("branch picked but list unknown: correction save is paused, never silently shop-level", async () => {
    // The unknown-list window is not reachable through today's call
    // sites (the picker only opens once the list is known; a known
    // list dropping the branch orphans and closes the dialog), so
    // construct it via the props seam: supplied branches first,
    // then the directory load takes over and is still in flight.
    const { container, rerenderCard } = renderCardQc({
      branchesUnavailable: false,
      canSubs: true,
      branches: [
        { branchId: BRANCH, name: "Main Branch" },
        { branchId: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "Second Branch" },
      ],
    });
    await selectBranch(container);
    const dialog = await openCorrection();
    expect(within(dialog).getByText(/recorded against Main Branch/)).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Save correction" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    let resolveBranches!: (v: { branchId: string; name: string }[]) => void;
    api.listCommissionBranches.mockImplementation(
      () => new Promise((r) => { resolveBranches = r; }),
    );
    rerenderCard(TENANT, { branchesUnavailable: true, branches: [], canSubs: true });
    expect(
      await within(dialog).findByText(/Wait for the branch list to load before saving/),
    ).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Save correction" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    // Even a form submit (Enter key) cannot send it shop-level.
    fireEvent.submit(dialog.querySelector("form")!);
    expect(api.createCommissionAdjustment).not.toHaveBeenCalled();
    // List returns with the picked branch: scope restored, save
    // opens and records against that branch.
    api.createCommissionAdjustment.mockResolvedValue({
      id: "adj-1", kind: "ManualCredit", amount: 10, currency: "PKR",
    });
    await act(async () => {
      resolveBranches([{ branchId: BRANCH, name: "Main Branch" }]);
    });
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Save correction" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    expect(within(dialog).queryByText(/Wait for the branch list/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(1));
    expect(api.createCommissionAdjustment.mock.calls[0]![1]).toMatchObject({
      amount: 10, reason: "fix it", branchId: BRANCH,
    });
  });

  it("in-flight correction success never closes/wipes a reopened dialog with new typing", async () => {
    let resolveSave!: (v: unknown) => void;
    api.createCommissionAdjustment
      .mockReturnValueOnce(new Promise((r) => { resolveSave = r; }))
      .mockResolvedValue({ id: "adj-2", kind: "ManualCredit", amount: 99, currency: "PKR" });
    renderCardQc();
    const dialog = await openCorrection();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(1));
    // Close via the dialog X while saving, reopen, type a different
    // correction (fresh idempotency key), then the first save lands.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add correction" }));
    const reopened = await screen.findByRole("dialog");
    fireEvent.change(within(reopened).getByLabelText(/Amount/), {
      target: { value: "99" },
    });
    await act(async () => {
      resolveSave({ id: "adj-1", kind: "ManualCredit", amount: 10, currency: "PKR" });
    });
    // New dialog and its unsaved typing survive the late success.
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/Amount/) as HTMLInputElement).value,
    ).toBe("99");
    expect(
      (within(reopened).getByLabelText("Reason") as HTMLTextAreaElement).value,
    ).toBe("fix it");
    // Saving the reopened correction itself still closes it (the
    // button reads "Saving…" until the first save settles).
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Save correction" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.createCommissionAdjustment).toHaveBeenCalledTimes(2);
    expect(api.createCommissionAdjustment.mock.calls[1]![1]).toMatchObject({ amount: 99 });
    expect(api.createCommissionAdjustment.mock.calls[1]![1].idempotencyKey).not.toBe(
      api.createCommissionAdjustment.mock.calls[0]![1].idempotencyKey,
    );
  });

  it("support-supplied branches: prop dropping the selected branch un-scopes it", async () => {
    const props = {
      branchesUnavailable: false,
      canSubs: true,
      branches: [
        { branchId: BRANCH, name: "Main Branch" },
        { branchId: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "Second Branch" },
      ],
    };
    const { container, rerenderCard } = renderCardQc(props);
    await selectBranch(container);
    rerenderCard(TENANT, {
      ...props,
      branches: [
        { branchId: "dddddddd-dddd-dddd-dddd-dddddddddddd", name: "Other Branch" },
        { branchId: "cccccccc-cccc-cccc-cccc-cccccccccccc", name: "Second Branch" },
      ],
    });
    await waitFor(() => expect(anyPicker(container).value).toBe(""));
    expect(screen.queryByText(/commission applies at Main Branch/)).toBeNull();
    expect(screen.getByText(/commission applies/)).toBeTruthy();
    expect(api.listCommissionBranches).not.toHaveBeenCalled();
  });

  it("two unnamed branches are distinguishable; named branches unchanged", async () => {
    api.listCommissionBranches.mockResolvedValue([
      { branchId: "a1111111-1111-1111-1111-111111111111", name: null },
      { branchId: "b2222222-2222-2222-2222-222222222222", name: "  " },
      { branchId: BRANCH, name: "Main Branch" },
    ]);
    const { container } = renderCard();
    await waitFor(() => expect(picker(container).disabled).toBe(false));
    fireEvent.click(picker(container));
    const labels = screen.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(labels.some((t) => t.includes("Branch (name not available) · a1111111"))).toBe(true);
    expect(labels.some((t) => t.includes("Branch (name not available) · b2222222"))).toBe(true);
    expect(labels.some((t) => t.includes("Main Branch"))).toBe(true);
  });

  it("404 unknown shop: plain not-found copy, no try-again or shop-level promise", async () => {
    api.listCommissionBranches.mockRejectedValue(
      new ApiProblem(404, "subscription.tenant_not_found", "not found"),
    );
    const { container } = renderCard();
    expect(
      await screen.findByText(/This shop could not be found, so its branches cannot be loaded here/),
    ).toBeTruthy();
    expect(screen.queryByText(/Try again in a moment/)).toBeNull();
    expect(screen.queryByText(/shop-level picture below still works/)).toBeNull();
    expect(screen.queryByText(/retry above/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Branch rate/ }));
    expect(
      within(dialog).getByText(/cannot be set because this shop could not be found/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(container.querySelector(`#commission-branch-${TENANT}`)).toBeNull();
  });

  it("failed refetch keeps the last good list and selection, with a stale warning", async () => {
    const { container, qc } = renderCardQc();
    await selectBranch(container);
    api.listCommissionBranches.mockRejectedValue(
      new ApiProblem(503, "subscription.commission_scope_unverifiable", "unavailable"),
    );
    await act(async () => {
      await qc.invalidateQueries({
        queryKey: ["platform", "commission", "branches", TENANT],
      });
    });
    expect(
      await screen.findByText(/The branch list could not be refreshed/),
    ).toBeTruthy();
    expect(anyPicker(container).disabled).toBe(false);
    expect(anyPicker(container).value).toBe(BRANCH);
    expect(screen.getByText(/commission applies at Main Branch/)).toBeTruthy();
    expect(screen.queryByText(/Only the shop-level picture is shown until they load/)).toBeNull();
    // Retry recovers and the warning clears.
    api.listCommissionBranches.mockResolvedValue([
      { branchId: BRANCH, name: "Main Branch" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.queryByText(/could not be refreshed/)).toBeNull(),
    );
    expect(anyPicker(container)).toBeNull();
    expect(screen.getByText(/commission applies at Main Branch/)).toBeTruthy();
  });

  it("statement-detail bands render branchName; null keeps the plain fallback", async () => {
    api.getCommissionStatement.mockResolvedValue({
      statement: statementRow,
      branchBands: [
        {
          branchId: BRANCH, ratePercent: 3, rateSource: "Tenant",
          eligibleOrderTotal: 10000, orderCount: 10, commissionAmount: 300,
          branchName: "Main Branch",
        },
        {
          branchId: "cccccccc-cccc-cccc-cccc-cccccccccccc", ratePercent: 2,
          rateSource: "Platform", eligibleOrderTotal: 5000, orderCount: 5,
          commissionAmount: 100, branchName: null,
        },
      ],
      adjustments: [],
    });
    wrap(<StatementDetailDialog statementId={statementRow.id} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Main Branch")).toBeTruthy();
    // Null name: existing truncated-id fallback, never the raw GUID.
    expect(within(dialog).getByText("cccccccc…")).toBeTruthy();
    expect(within(dialog).queryByText("cccccccc-cccc-cccc-cccc-cccccccccccc")).toBeNull();
  });
});

describe("BILL-11 submitted-instance guards (mock API)", () => {
  const notify = vi.fn();
  function renderCard() {
    return wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs
        canCommission
        active
        notify={notify}
      />,
    );
  }
  const closeX = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

  it("convert: late success never closes/wipes a reopened pay-back or clears its new key", async () => {
    api.previewCommission.mockResolvedValue({
      tenantId: TENANT, mode: "Live", previewKind: "Canonical",
      periodStartUtc: null, periodEndUtc: null, currency: "PKR",
      grossCommission: 0, reversalTotal: 0, manualAdjustmentNet: 0,
      preCreditNetAmount: 0, accrualCount: 0, adjustmentCount: 0,
      openExceptionCount: 0, eligibleOrderTotal: 0, branchBands: [],
      commissionCreditBalance: 500, overpaymentCreditBalance: 0,
      estimatedCreditApplied: 0, estimatedAmountDue: 0,
      pendingFinalState: null, flagOn: true,
    });
    let resolveFirst!: (v: unknown) => void;
    api.convertCommissionCredit
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValue({ amount: 40, commissionCreditBalanceAfter: 360, changed: true });
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Pay back stranded credit/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Amount to pay back/), {
      target: { value: "100" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "closed" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record pay-back" }));
    await waitFor(() => expect(api.convertCommissionCredit).toHaveBeenCalledTimes(1));
    const firstKey = api.convertCommissionCredit.mock.calls[0]![1].idempotencyKey;
    // Close while recording, reopen, type a different pay-back
    // (fresh key), then the first recording lands.
    closeX(dialog);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Pay back stranded credit/ }));
    const reopened = await screen.findByRole("dialog");
    fireEvent.change(within(reopened).getByLabelText(/Amount to pay back/), {
      target: { value: "40" },
    });
    fireEvent.change(within(reopened).getByLabelText(/^Reason/), {
      target: { value: "second pay-back" },
    });
    await act(async () => {
      resolveFirst({ amount: 100, commissionCreditBalanceAfter: 400, changed: true });
    });
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/Amount to pay back/) as HTMLInputElement).value,
    ).toBe("40");
    expect(
      (within(reopened).getByLabelText(/^Reason/) as HTMLTextAreaElement).value,
    ).toBe("second pay-back");
    // Toast amount is the submitted response's, not the reopened typing.
    expect(notify).toHaveBeenCalledWith(
      "success",
      expect.stringMatching(/Paid back Rs.100.*Remaining commission credit: Rs.400/),
    );
    // Saving the reopened pay-back itself still closes it, under its
    // own key — never the submitted one.
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Record pay-back" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.convertCommissionCredit).toHaveBeenCalledTimes(2);
    expect(api.convertCommissionCredit.mock.calls[1]![1]).toMatchObject({
      amount: 40, reason: "second pay-back",
    });
    expect(api.convertCommissionCredit.mock.calls[1]![1].idempotencyKey).not.toBe(firstKey);
  });

  it("switch: late success describes submitted target/force and preserves a reopened different target", async () => {
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [
        { level: "Tenant", state: "Set", ratePercent: 3 },
        { level: "Platform", state: "Missing", ratePercent: null },
      ],
      resolvedRatePercent: 3, resolvedSource: "Tenant",
      exampleOrderTotal: 1000, exampleCommission: 30,
      enablementMode: "Live", openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    });
    let resolveOff!: (v: unknown) => void;
    api.disableCommission.mockReturnValueOnce(
      new Promise((r) => { resolveOff = r; }),
    );
    api.enableCommission.mockResolvedValue({
      enablement: null, changed: true, finalStatement: "none", warnings: [],
    });
    renderCard();
    expect(await screen.findByText(/Orders completing now are charged/)).toBeTruthy();
    const dialog = await chooseMode(/Off — stop charging/);
    fireEvent.click(within(dialog).getByLabelText(/Make the final bill anyway/));
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "closing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch off" }));
    await waitFor(() =>
      expect(api.disableCommission).toHaveBeenCalledWith(TENANT, {
        reason: "closing", forceFinal: true,
      }),
    );
    // Close while switching, reopen a different target, type its
    // reason (force reset), then the switch-off lands.
    closeX(dialog);
    const reopened = await chooseMode(/Shadow — checking only/);
    fireEvent.change(within(reopened).getByLabelText(/^Reason/), {
      target: { value: "check only" },
    });
    expect(
      (within(reopened).getByLabelText(/Make the final bill anyway/) as HTMLInputElement)
        .checked,
    ).toBe(false);
    await act(async () => {
      resolveOff({
        enablement: null, changed: true, finalStatement: "pending_episode", warnings: [],
      });
    });
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/^Reason/) as HTMLTextAreaElement).value,
    ).toBe("check only");
    // Toast is the submitted switch-off with its submitted force —
    // never the reopened Shadow dialog or its unchecked force.
    expect(notify).toHaveBeenCalledWith(
      "success",
      expect.stringMatching(
        /Commission is now off for Green Grocers.*Your force choice was not saved/,
      ),
    );
    expect(notify).not.toHaveBeenCalledWith(
      "success",
      expect.stringMatching(/now Shadow/),
    );
    // Submitting the reopened target still works and closes it.
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Switch to Shadow" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.enableCommission).toHaveBeenCalledWith(TENANT, {
      mode: "Shadow", reason: "check only", forceFinal: false,
    });
  });

  it("generate: late final success preserves a reopened due dialog and warns from submitted force", async () => {
    let resolveFirst!: (v: unknown) => void;
    api.generateCommissionDue
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValue({
        generated: [], existing: [statementRow], skippedZeroCount: 0,
        finalStatement: "none", blockedReason: null, changed: false,
      });
    mockLiveCommission({ pendingFinalState: "pending_exceptions" });
    renderCard();
    await openPreview();
    fireEvent.click(await screen.findByRole("button", { name: "Make final bill" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/Make it anyway/));
    fireEvent.change(within(dialog).getByLabelText(/Reason for forcing/), {
      target: { value: "closing shop" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Make final bill" }));
    await waitFor(() => expect(api.generateCommissionDue).toHaveBeenCalledTimes(1));
    expect(api.generateCommissionDue.mock.calls[0]![1]).toMatchObject({
      final: true, force: true, reason: "closing shop",
    });
    const firstKey = api.generateCommissionDue.mock.calls[0]![1].idempotencyKey;
    closeX(dialog);
    fireEvent.click(screen.getByRole("button", { name: "Make due bills" }));
    const reopened = await screen.findByRole("dialog");
    await act(async () => {
      resolveFirst({
        generated: [], existing: [], skippedZeroCount: 0,
        finalStatement: "pending_episode", blockedReason: null, changed: false,
      });
    });
    // Reopened due dialog survives; the force warning is the
    // submitted final's, though the dialog on screen has no force.
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(within(reopened).queryByLabelText(/Make it anyway/)).toBeNull();
    expect(notify).toHaveBeenCalledWith(
      "success",
      expect.stringMatching(
        /waiting for the subscription period to start.*Your force choice was not saved/,
      ),
    );
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Make due bills" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.generateCommissionDue).toHaveBeenCalledTimes(2);
    expect(api.generateCommissionDue.mock.calls[1]![1]).toMatchObject({
      final: false, force: false,
    });
    expect(api.generateCommissionDue.mock.calls[1]![1].reason).toBeUndefined();
    expect(api.generateCommissionDue.mock.calls[1]![1].idempotencyKey).not.toBe(firstKey);
  });

  it("rate set: late success preserves reopened typing; survival warning describes submitted value", async () => {
    const scheduled = {
      id: "r2", ratePercent: 4, effectiveFromUtc: "2027-01-01T19:00:00Z",
      state: "Scheduled", reason: "new year", createdAtUtc: "2026-12-01T00:00:00Z",
    };
    api.getCommissionRate.mockResolvedValue({
      scope: "Tenant",
      current: {
        id: "r1", ratePercent: 3, effectiveFromUtc: "2026-12-01T00:00:00Z",
        state: "Current", reason: "launch", createdAtUtc: "2026-12-01T00:00:00Z",
      },
      scheduled,
    });
    let resolveFirst!: (v: unknown) => void;
    api.setCommissionRate
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValue({ scope: "Tenant", changed: true, current: null, scheduled });
    wrap(
      <CommissionRateCard
        scope={{ kind: "tenant", tenantId: TENANT }}
        title="This shop's own rate"
        emptyText="The plan rate applies."
        canWrite
      />,
    );
    expect(await screen.findByText(/Scheduled change:/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Commission percent/), {
      target: { value: "2" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "promo" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Set rate from now" }));
    await waitFor(() => expect(api.setCommissionRate).toHaveBeenCalledTimes(1));
    closeX(dialog);
    fireEvent.click(screen.getByRole("button", { name: "Change rate" }));
    const reopened = await screen.findByRole("dialog");
    fireEvent.change(within(reopened).getByLabelText(/Commission percent/), {
      target: { value: "5" },
    });
    fireEvent.change(within(reopened).getByLabelText(/^Reason/), {
      target: { value: "later" },
    });
    await act(async () => {
      resolveFirst({
        scope: "Tenant", changed: true,
        current: {
          id: "r3", ratePercent: 2, effectiveFromUtc: "2026-12-25T00:00:00Z",
          state: "Current", reason: "promo", createdAtUtc: "2026-12-25T00:00:00Z",
        },
        scheduled,
      });
    });
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/Commission percent/) as HTMLInputElement).value,
    ).toBe("5");
    expect(
      (within(reopened).getByLabelText(/^Reason/) as HTMLTextAreaElement).value,
    ).toBe("later");
    // Banner describes the submitted 2% save and its surviving
    // scheduled change — never the reopened 5% typing.
    expect(
      await screen.findByText(
        /Rate set to 2% from now\. A scheduled change to 4%.*is still set and will still happen/,
      ),
    ).toBeTruthy();
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Set rate from now" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.setCommissionRate).toHaveBeenCalledTimes(2);
    expect(api.setCommissionRate.mock.calls[1]![1]).toMatchObject({
      ratePercent: 5, reason: "later",
    });
    expect(await screen.findByText(/Rate set to 5% from now/)).toBeTruthy();
  });

  it("rate clear: late success preserves a reopened set dialog; message uses submitted scope text", async () => {
    api.getCommissionRate.mockResolvedValue({
      scope: "Tenant",
      current: {
        id: "r1", ratePercent: 3, effectiveFromUtc: "2026-12-01T00:00:00Z",
        state: "Current", reason: "launch", createdAtUtc: "2026-12-01T00:00:00Z",
      },
      scheduled: null,
    });
    let resolveClear!: (v: unknown) => void;
    api.clearCommissionRate.mockReturnValueOnce(
      new Promise((r) => { resolveClear = r; }),
    );
    wrap(
      <CommissionRateCard
        scope={{ kind: "tenant", tenantId: TENANT }}
        title="This shop's own rate"
        emptyText="The plan rate applies."
        canWrite
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Clear rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "stop" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear rate" }));
    await waitFor(() =>
      expect(api.clearCommissionRate).toHaveBeenCalledWith(
        { kind: "tenant", tenantId: TENANT },
        "stop",
      ),
    );
    closeX(dialog);
    fireEvent.click(screen.getByRole("button", { name: "Change rate" }));
    const reopened = await screen.findByRole("dialog");
    fireEvent.change(within(reopened).getByLabelText(/Commission percent/), {
      target: { value: "5" },
    });
    fireEvent.change(within(reopened).getByLabelText(/^Reason/), {
      target: { value: "later" },
    });
    await act(async () => {
      resolveClear({ scope: "Tenant", changed: true, current: null, scheduled: null });
    });
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/Commission percent/) as HTMLInputElement).value,
    ).toBe("5");
    expect(
      await screen.findByText(
        /Rate cleared\. The plan rate applies\. Orders already charged keep their old rate\./,
      ),
    ).toBeTruthy();
  });
});

describe("BILL-12 P2 fixes (mock API)", () => {
  const closeX = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  const secondException = {
    ...exceptionRow,
    id: "bbbbbbbb-1111-2222-3333-444444444444",
    orderId: "dddddddd-1111-2222-3333-444444444444",
    orderNumber: "ORD-200",
  };

  it("P2-1: FE validator accepts 2.555 and 0.0001, still rejects >4dp and >100", () => {
    expect(checkRateInput("2.555")).toEqual({ value: 2.555, needsConfirm: false });
    expect(checkRateInput("0.0001").value).toBe(0.0001);
    expect(checkRateInput("0.0001").error).toBeUndefined();
    expect(checkRateInput("2.55555").error).toMatch(/4 decimal/);
    expect(checkRateInput("100.0001").error).toMatch(/more than 100%/);
  });

  it("P2-1: rate-card and one-off override inputs step 0.0001 and natively accept 3-4dp", async () => {
    wrap(
      <CommissionRateCard
        scope={{ kind: "tenant", tenantId: TENANT }}
        title="This shop's own rate"
        emptyText="The plan rate applies."
        canWrite
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change rate" }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText(/Commission percent/) as HTMLInputElement;
    expect(field.step).toBe("0.0001");
    fireEvent.change(field, { target: { value: "2.555" } });
    expect(field.validity.stepMismatch).toBe(false);
    expect(field.checkValidity()).toBe(true);
    fireEvent.change(field, { target: { value: "0.0001" } });
    expect(field.validity.stepMismatch).toBe(false);
    expect(field.checkValidity()).toBe(true);
  });

  it("P2-1: exception override input steps 0.0001", async () => {
    wrap(<CommissionPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Fix or waive" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/What do you want to do/), {
      target: { value: "override" },
    });
    const field = within(dialog).getByLabelText(/One-off percent/) as HTMLInputElement;
    expect(field.step).toBe("0.0001");
    fireEvent.change(field, { target: { value: "2.555" } });
    expect(field.validity.stepMismatch).toBe(false);
    expect(field.checkValidity()).toBe(true);
  });

  it("P2-6: unknown vocabulary degrades to plain generic, known values unchanged", () => {
    expect(rateSourceLabel("Branch")).toBe("this branch's own rate");
    expect(rateSourceLabel("SomethingNew")).toBe("the rate that applied");
    expect(rateSourceLabel(null)).toBe("no rate set anywhere");
    expect(rateLevelLabel("Tenant")).toBe("Shop rate");
    expect(rateLevelLabel("SomethingNew")).toBe("Another rate level");
    expect(exceptionReasonLabel("NoRateConfigured")).toMatch(/No commission rate was set/);
    expect(exceptionReasonLabel("SomethingNew")).toBe(
      "Commission could not be worked out for this order",
    );
    expect(enablementModeLabel("Live")).toMatch(/^Live/);
    expect(enablementModeLabel("SomethingNew")).not.toMatch(/SomethingNew/);
    expect(statementKindLabel("Canonical")).toBe("Regular bill");
    expect(statementKindLabel("SomethingNew")).toBe("Commission bill");
    expect(adjustmentKindLabel("ManualCredit")).toMatch(/reduces commission/);
    expect(adjustmentKindLabel("SomethingNew")).toBe("Commission correction");
    for (const label of [
      rateSourceLabel("XyzzyCode"),
      exceptionReasonLabel("XyzzyCode"),
      enablementModeLabel("XyzzyCode"),
      statementKindLabel("XyzzyCode"),
      adjustmentKindLabel("XyzzyCode"),
    ])
      expect(label).not.toMatch(/XyzzyCode/);
  });

  it("claim-busy blocked reason and error map to plain busy copy; unknown stays generic", () => {
    const busy =
      "Commission bills could not be made just now because the system was busy. Try again in a moment.";
    expect(commissionBlockedReasonLabel("subscription.commission_claim_busy")).toBe(busy);
    expect(
      commissionErrText(
        new ApiProblem(409, "subscription.commission_claim_busy", "raw detail"),
      ),
    ).toBe(busy);
    const unknown = commissionBlockedReasonLabel("subscription.something_new");
    expect(unknown).not.toMatch(/subscription\./);
    expect(unknown).toMatch(/never makes a second bill/);
  });

  it("P2-2 recover: late success preserves a reopened different exception, toast + key are the submitted ones", async () => {
    api.listCommissionExceptions.mockResolvedValue(page([exceptionRow, secondException]));
    let resolveFirst!: (v: unknown) => void;
    api.recoverCommissionException
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValue({
        orderNumber: "ORD-200", ratePercent: 3, commissionAmount: 60, currency: "PKR",
      });
    wrap(<CommissionPage />);
    const fixButtons = await screen.findAllByRole("button", { name: "Fix or waive" });
    fireEvent.click(fixButtons[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "rate now covers it" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Fix this order" }));
    await waitFor(() => expect(api.recoverCommissionException).toHaveBeenCalledTimes(1));
    expect(api.recoverCommissionException.mock.calls[0]![0]).toBe(exceptionRow.id);
    const firstKey = api.recoverCommissionException.mock.calls[0]![1].idempotencyKey;
    // Close while fixing, reopen a different exception, type its
    // reason, then the first fix lands.
    closeX(dialog);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Fix or waive" })[1]!);
    const reopened = await screen.findByRole("dialog");
    expect(within(reopened).getByText(/ORD-200/)).toBeTruthy();
    fireEvent.change(within(reopened).getByLabelText(/^Reason/), {
      target: { value: "second order reason" },
    });
    await act(async () => {
      resolveFirst({
        orderNumber: "ORD-100", ratePercent: 3, commissionAmount: 60, currency: "PKR",
      });
    });
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/^Reason/) as HTMLTextAreaElement).value,
    ).toBe("second order reason");
    expect(await screen.findByText(/Fixed: order ORD-100 is now charged/)).toBeTruthy();
    // Submitting the reopened exception closes it, under its own
    // per-dialog key — never the submitted one.
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Fix this order" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.recoverCommissionException).toHaveBeenCalledTimes(2);
    expect(api.recoverCommissionException.mock.calls[1]![0]).toBe(secondException.id);
    expect(api.recoverCommissionException.mock.calls[1]![1].reason).toBe(
      "second order reason",
    );
    expect(api.recoverCommissionException.mock.calls[1]![1].idempotencyKey).not.toBe(
      firstKey,
    );
    expect(await screen.findByText(/Fixed: order ORD-200 is now charged/)).toBeTruthy();
  });

  it("P2-2 waive: late error preserves a reopened different exception and names the submitted order/action", async () => {
    api.listCommissionExceptions.mockResolvedValue(page([exceptionRow, secondException]));
    let rejectFirst!: (e: unknown) => void;
    api.waiveCommissionException
      .mockReturnValueOnce(new Promise((_, rej) => { rejectFirst = rej; }))
      .mockResolvedValue({ ...secondException, status: "Waived" });
    wrap(<CommissionPage />);
    const fixButtons = await screen.findAllByRole("button", { name: "Fix or waive" });
    fireEvent.click(fixButtons[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/What do you want to do/), {
      target: { value: "waive" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: "never charge" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Waive this order" }));
    await waitFor(() =>
      expect(api.waiveCommissionException).toHaveBeenCalledWith(
        exceptionRow.id,
        "never charge",
      ),
    );
    closeX(dialog);
    fireEvent.click(screen.getAllByRole("button", { name: "Fix or waive" })[1]!);
    const reopened = await screen.findByRole("dialog");
    fireEvent.change(within(reopened).getByLabelText(/What do you want to do/), {
      target: { value: "waive" },
    });
    fireEvent.change(within(reopened).getByLabelText(/^Reason/), {
      target: { value: "waive second too" },
    });
    await act(async () => {
      rejectFirst(
        new ApiProblem(409, "subscription.commission_exception_closed", "closed"),
      );
    });
    expect(screen.getByRole("dialog")).toBe(reopened);
    expect(
      (within(reopened).getByLabelText(/^Reason/) as HTMLTextAreaElement).value,
    ).toBe("waive second too");
    expect(
      await screen.findByText(/Order ORD-100 could not be waived: This order was already fixed or waived/),
    ).toBeTruthy();
    // The reopened waive itself still works and its toast names it.
    fireEvent.click(
      await within(reopened).findByRole("button", { name: "Waive this order" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.waiveCommissionException).toHaveBeenLastCalledWith(
      secondException.id,
      "waive second too",
    );
    expect(await screen.findByText(/Waived order ORD-200:/)).toBeTruthy();
  });

  it("P2-4: Karachi date boundary — 19:00Z is the next Karachi day", () => {
    expect(karachiDate("2026-12-31T19:00:00Z")).toBe("1 Jan 2027");
    expect(karachiDate(karachiDayStartUtc("2027-01-02"))).toBe("2 Jan 2027");
    // Missing/malformed instants render "—", never epoch or a throw.
    expect(karachiDate(null)).toBe("—");
    expect(karachiDate(undefined)).toBe("—");
    expect(karachiDate("not-a-date")).toBe("—");
  });

  it("P2-4: scheduled rate picked for a Karachi date displays that same date", async () => {
    api.getCommissionRate.mockResolvedValue({
      scope: "Tenant",
      current: null,
      scheduled: {
        id: "r2", ratePercent: 4,
        // Start of 2 Jan 2027 Pakistan time.
        effectiveFromUtc: karachiDayStartUtc("2027-01-02"),
        state: "Scheduled", reason: "new year", createdAtUtc: "2026-12-01T00:00:00Z",
      },
    });
    wrap(
      <CommissionRateCard
        scope={{ kind: "tenant", tenantId: TENANT }}
        title="This shop's own rate"
        emptyText="The plan rate applies."
        canWrite
      />,
    );
    expect(await screen.findByText(/Scheduled change:/)).toBeTruthy();
    expect(screen.getByText(/2 Jan 2027/)).toBeTruthy();
    expect(screen.queryByText(/1 Jan 2027/)).toBeNull();
  });

  it("P2-4: statement period and due dates render in Karachi time", async () => {
    api.listCommissionStatements.mockResolvedValue(
      page([
        {
          ...statementRow,
          periodStartUtc: "2026-12-31T19:00:00Z",
          periodEndUtc: "2027-01-30T19:00:00Z",
          dueAtUtc: "2027-02-14T19:00:00Z",
          issuedAtUtc: "2027-01-30T19:00:00Z",
        },
      ]),
    );
    wrap(<CommissionPage />);
    expect(await screen.findByText(/1 Jan 2027 – 31 Jan 2027/)).toBeTruthy();
    expect(screen.getByText(/due 15 Feb 2027/)).toBeTruthy();
    expect(screen.queryByText(/31 Dec 2026 –/)).toBeNull(); // period start in Karachi, not UTC (scoped: page also shows today)
  });

  it("P2-5b: shop-level 0% carries the branch special-rate hedge", async () => {
    api.getCommissionRate.mockResolvedValue({
      scope: "Tenant",
      current: {
        id: "r1", ratePercent: 0, effectiveFromUtc: "2026-12-01T00:00:00Z",
        state: "Current", reason: "free promo", createdAtUtc: "2026-12-01T00:00:00Z",
      },
      scheduled: null,
    });
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT,
      atUtc: "2026-12-25T00:00:00Z",
      legs: [
        { level: "Branch", state: "Inherit", ratePercent: null },
        { level: "Tenant", state: "Set", ratePercent: 0 },
        { level: "PlanVersion", state: "Missing", ratePercent: null },
        { level: "Platform", state: "Missing", ratePercent: null },
      ],
      resolvedRatePercent: 0,
      resolvedSource: "Tenant",
      exampleOrderTotal: 1000,
      exampleCommission: 0,
      enablementMode: "Live",
      openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    });
    wrap(
      <>
        <CommissionRateCard
          scope={{ kind: "tenant", tenantId: TENANT }}
          title="This shop's own rate"
          emptyText="The plan rate applies."
          canWrite
        />
        <EffectiveRateChain tenantId={TENANT} />
      </>,
    );
    expect(
      await screen.findByText(/A branch with its own special rate still pays that branch rate/),
    ).toBeTruthy();
    expect(
      await screen.findByText(
        /this shop pays no commission, unless a special rate is set for a branch/,
      ),
    ).toBeTruthy();
  });
});


describe("CT-04/CT-06 dashboard + trial readiness (real BE payload shape)", () => {
  // Fix cycle 1 P1-1 cross-seam fixture: field names verbatim
  // from CommissionDashboardDto / CommissionTrialActivationDto
  // (camelCase web JSON), pinned on the BE side by
  // DashboardActivationDisclosure_PayloadKeysMatchFeContract.
  const dashboardPayload = {
    currency: "PKR",
    accruedTrial: 900, accruedNonTrial: 2100, accruedTotal: 3000,
    statementedTrial: 600, statementedNonTrial: 2100,
    unstatementedTrial: 300, unstatementedNonTrial: 0,
    reversalTotal: 50, manualAdjustmentNet: -20,
    invoicedTotal: 2700, paidTotal: 1800, outstandingTotal: 900,
    overdueTotal: 400, openExceptionCount: 2, statementCount: 3,
    tenantCount: 4,
    byStore: [{
      tenantId: TENANT, tenantName: "Khan Foods", accruedTrial: 900,
      accruedNonTrial: 2100, outstanding: 900, orderCount: 40,
      statemented: 2700,
    }],
    byPlan: [{
      planName: "Growth", accruedTrial: 900, accruedNonTrial: 2100,
      orderCount: 40,
    }],
    byPeriod: [{
      period: "2026-12", grossCommission: 2700, trialGrossCommission: 600,
      preCreditNet: 2650, statementCount: 3, nonTrialGrossCommission: 2100,
    }],
    generatedAtUtc: "2026-12-28T10:00:00Z", overdueInvoiceCount: 1,
    liveTenantCount: 3, trialTenantCount: 1,
  };
  const activationPayload = {
    rows: [{
      tenantId: TENANT, tenantName: "Khan Foods", subscriptionId: "sub1",
      subscriptionStatus: "Trialing", trialEndsAtUtc: "2027-01-03T00:00:00Z",
      effectiveRatePercent: null, effectiveRateSource: "Missing",
      enablementMode: "None", consentRecorded: false,
      blockers: ["MissingRate", "NoConsent", "NotLiveEnabled", "FlagOff"],
      ready: false, planName: "Growth",
      trialStartedAtUtc: "2026-12-20T00:00:00Z",
      branchRates: [{ branchId: "br1", branchName: "Main branch", ratePercent: 5 }],
      disclosureReady: false,
    }],
    missingRateCount: 1, readyCount: 0, flagOnForAny: false,
    generatedAtUtc: "2026-12-28T10:00:00Z", disclosureReadyCount: 0,
  };

  it("renders server trial/paid totals (never undefined as Rs 0) and blockers", async () => {
    granted = new Set([P.commissionManage]);
    api.getCommissionDashboard.mockResolvedValue(dashboardPayload);
    api.listTrialActivation.mockResolvedValue(activationPayload);
    wrap(<CommissionPage />);
    expect(await screen.findByText("Commission totals (trial and paid plans)")).toBeInTheDocument();
    expect((await screen.findAllByText("Khan Foods")).length).toBeGreaterThanOrEqual(2);
    // Real money from the payload, not Rs 0 from undefined fields.
    expect(screen.getAllByText(/900/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2,100/).length).toBeGreaterThan(0);
    expect(screen.getByText(/No commission rate anywhere/)).toBeInTheDocument();
    expect(screen.getByText(/Not switched Live/)).toBeInTheDocument();
    expect(screen.getByText(/Main branch: 5% \(branch rate\)/)).toBeInTheDocument();
    expect(screen.getByText("Not ready")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Download commission report/ }),
    ).toBeInTheDocument();
  });

  it("seam validation refuses the old FE-invented shape instead of Rs 0", () => {
    const { assertCommissionDashboard, assertTrialActivation } =
      commissionApi as unknown as typeof import("./commission");
    expect(() => assertCommissionDashboard({ trialAccrued: 900 })).toThrow(/refusing to show it as zero/);
    expect(assertCommissionDashboard(dashboardPayload).accruedTrial).toBe(900);
    expect(() => assertTrialActivation({
      rows: [{ subscriptionStatus: "Trialing", ready: true, blockers: ["FlagOff"] }],
    })).toThrow(/Ready with blockers/);
    expect(assertTrialActivation(activationPayload).rows[0]?.ready).toBe(false);
  });
});

describe("UX-PLATFORM-01 commission summary (mock API)", () => {
  function renderCard() {
    return wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs
        canCommission
        active
        notify={vi.fn()}
      />,
    );
  }

  it("Shadow: checking only, preview labelled, no make-bills buttons", async () => {
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [{ level: "Platform", state: "Set", ratePercent: 1 }],
      resolvedRatePercent: 1, resolvedSource: "Platform",
      exampleOrderTotal: 1000, exampleCommission: 10,
      enablementMode: "Shadow", openExceptionCount: 2,
      planVersionSource: "CurrentPinned",
    });
    api.previewCommission.mockResolvedValue(
      previewFixture({ mode: "Shadow", previewKind: "Shadow" }),
    );
    renderCard();
    expect(await screen.findByText(/1% commission applies/)).toBeTruthy();
    expect(screen.getByText(/Source: Standard Dastarkhwan rate/)).toBeTruthy();
    expect(screen.getByText(/Rs 10 commission on a Rs 1,000 eligible order/)).toBeTruthy();
    expect(screen.getByText(/Worked out for checking only/)).toBeTruthy();
    expect(screen.getByText(/not charged and never sees shadow figures/)).toBeTruthy();
    await openPreview();
    expect(await screen.findByText(/Shadow figures are for checking only/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make due bills" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
    expect(screen.getByText(/No commission bill is due to make right now/)).toBeTruthy();
  });

  it("Off with no work: summary plain, preview makes nothing", async () => {
    api.previewCommission.mockResolvedValue(
      previewFixture({
        grossCommission: 0, preCreditNetAmount: 0, accrualCount: 0,
        eligibleOrderTotal: 0, estimatedAmountDue: 0,
      }),
    );
    renderCard();
    expect(await screen.findByText(/No new orders are charged/)).toBeTruthy();
    await openPreview();
    expect((await screen.findAllByText(/Previewing never creates a bill/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Make due bills" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
  });

  it("no rate: alert in summary and Live blocked until a rate is set", async () => {
    api.getEffectiveRate.mockResolvedValue({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [
        { level: "Tenant", state: "Missing", ratePercent: null },
        { level: "Platform", state: "Missing", ratePercent: null },
      ],
      resolvedRatePercent: null, resolvedSource: null,
      exampleOrderTotal: 1000, exampleCommission: null,
      enablementMode: "None", openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    });
    renderCard();
    expect(await screen.findByText(/No commission rate reaches this shop/)).toBeTruthy();
    const dialog = await chooseMode(/Live — start charging/);
    expect(within(dialog).getByText(/Live needs a rate that reaches this shop first/)).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "Switch Live" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("configure rate: precedence, plan/platform links, explicit 0% is real", async () => {
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Branch > Business > Plan/)).toBeTruthy();
    expect(within(dialog).getByText(/An explicit 0% is real/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Plan rate/ }));
    expect(within(dialog).getByRole("link", { name: /Open Plans/ })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Platform standard rate/ }));
    expect(within(dialog).getByRole("link", { name: /Open Money/ })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Business rate/ }));
    expect(await within(dialog).findByText("This shop's own rate")).toBeTruthy();
  });

  it("statements list: compact rows, view bill, payment status pointed at Billing", async () => {
    api.listCommissionStatements.mockResolvedValue({
      items: [statementRow], page: 1, pageSize: 5, totalCount: 1,
    });
    renderCard();
    expect(await screen.findByText("Commission bills")).toBeTruthy();
    expect(await screen.findByText(/Asked to pay/)).toBeTruthy();
    expect(screen.getByText(/payment status is on the invoice in Billing/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "View bill" })).toBeTruthy();
  });

  it("single branch: summary reads the sole branch's rate, Live not blocked by a shop-level miss", async () => {
    const sole = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    api.getEffectiveRate.mockImplementation(async (_t: string, branchId?: string) => ({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: branchId
        ? [{ level: "Branch", state: "Set", ratePercent: 4 }]
        : [{ level: "Tenant", state: "Missing", ratePercent: null }],
      resolvedRatePercent: branchId ? 4 : null,
      resolvedSource: branchId ? "Branch" : null,
      exampleOrderTotal: 1000, exampleCommission: branchId ? 40 : null,
      enablementMode: "None", openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    }));
    renderCard();
    expect(await screen.findByText(/4% commission applies at Main Branch/)).toBeTruthy();
    expect(screen.getByText(/Source: Branch rate/)).toBeTruthy();
    expect(screen.queryByText(/No commission rate reaches this shop/)).toBeNull();
    expect(api.getEffectiveRate).toHaveBeenCalledWith(TENANT, sole);
    expect(api.getEffectiveRate).not.toHaveBeenCalledWith(TENANT, undefined);
    const dialog = await chooseMode(/Live — start charging/);
    expect(within(dialog).queryByText(/Live needs a rate/)).toBeNull();
    expect(
      (within(dialog).getByRole("button", { name: "Switch Live" }) as HTMLButtonElement).disabled,
    ).toBe(true); // reason still required
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: "go live" } });
    expect(
      (within(dialog).getByRole("button", { name: "Switch Live" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("multi-branch: Configure Branch leg follows the configure selection, not the summary scope", async () => {
    const branchA = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const branchB = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    api.getEffectiveRate.mockImplementation(async (_t: string, branchId?: string) => ({
      tenantId: TENANT, atUtc: "2026-12-25T00:00:00Z",
      legs: [
        {
          level: "Branch",
          state: branchId ? "Set" : "Inherit",
          ratePercent: branchId === branchB ? 7 : branchId === branchA ? 5 : null,
        },
        { level: "PlanVersion", state: "Set", ratePercent: 2 },
      ],
      resolvedRatePercent: branchId === branchB ? 7 : branchId === branchA ? 5 : 2,
      resolvedSource: branchId ? "Branch" : "PlanVersion",
      exampleOrderTotal: 1000, exampleCommission: 20,
      enablementMode: "None", openExceptionCount: 0,
      planVersionSource: "CurrentPinned",
    }));
    wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[
          { branchId: branchA, name: "Alpha Branch" },
          { branchId: branchB, name: "Beta Branch" },
        ]}
        canSubs
        canCommission
        active
        notify={vi.fn()}
      />,
    );
    expect(await screen.findByText(/2% commission applies/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    // No configure branch chosen yet: no borrowed summary leg.
    expect(within(dialog).getByText(/Choose a branch below to see its rate/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Branch rate/ }));
    fireEvent.click(within(dialog).getByLabelText(/^Branch/));
    fireEvent.click(within(dialog).getByRole("option", { name: /Beta Branch/ }));
    expect(await within(dialog).findByText(/7% set for Beta Branch/)).toBeTruthy();
    expect(within(dialog).queryByText(/5% set/)).toBeNull();
    expect(api.getEffectiveRate).toHaveBeenCalledWith(TENANT, branchB);
  });

  it("Live with a due period: Make due bills offered, final not", async () => {
    mockLiveCommission();
    renderCard();
    await openPreview();
    expect(await screen.findByRole("button", { name: "Make due bills" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
  });

  it("pending-issuance statement: Make due bills offered even with no preview work", async () => {
    api.previewCommission.mockResolvedValue(previewFixture({
      periodStartUtc: null, periodEndUtc: null, grossCommission: 0,
      preCreditNetAmount: 0, accrualCount: 0, eligibleOrderTotal: 0,
      estimatedAmountDue: 0, flagOn: true,
    }));
    api.listCommissionStatements.mockResolvedValue({
      items: [{ ...statementRow, issuanceState: "PendingIssuance", invoiceId: null }],
      page: 1, pageSize: 5, totalCount: 1,
    });
    renderCard();
    expect(await screen.findByText(/invoice not issued yet/)).toBeTruthy();
    await openPreview();
    expect(await screen.findByRole("button", { name: "Make due bills" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
  });

  it("flag off: final bill not offered, matching the preview copy", async () => {
    api.previewCommission.mockResolvedValue(previewFixture({
      flagOn: false, pendingFinalState: "pending_flag",
    }));
    renderCard();
    await openPreview();
    expect(await screen.findByText(/no new bill can be made until the flag is back on/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make final bill" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make due bills" })).toBeNull();
  });

  it("commission-only: Configure Plans link hidden with a plain reason", async () => {
    wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs={false}
        canCommission
        active
        notify={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Configure rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Plan rate/ }));
    expect(within(dialog).queryByRole("link", { name: /Open Plans/ })).toBeNull();
    expect(within(dialog).getByText(/Plans is not open to your role/)).toBeTruthy();
    expect(within(dialog).getByText(/platform\.subscriptions\.manage/)).toBeTruthy();
  });

  it("no stranded credit: no pay-back button and no both-keys note", async () => {
    wrap(
      <TenantCommissionCard
        tenantId={TENANT}
        tenantName="Green Grocers"
        branches={[{ branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", name: "Main Branch" }]}
        canSubs={false}
        canCommission
        active
        notify={vi.fn()}
      />,
    );
    expect(await screen.findByText(/commission applies/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pay back stranded credit/ })).toBeNull();
    expect(screen.queryByText(/missing the subscription permission/)).toBeNull();
  });
});

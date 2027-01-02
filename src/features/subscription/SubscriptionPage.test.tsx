import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SubscriptionPage from "./SubscriptionPage";
import { ApiProblem } from "@/lib/api/problem";
import { setTenantSession } from "@/lib/auth/session";

/** Mutable fake backend, driven per-test. Dates are relative to today so
 *  the status panel's day counts stay honest whenever the suite runs. */
const day = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString();
const page = (items: unknown[], totalCount = items.length) => ({ items, totalCount, page: 1, pageSize: 20 });

const PLANS = [
  {
    id: "plan-starter", code: "STARTER", name: "Starter", description: "For small shops",
    monthlyPrice: 1500, annualPrice: 15000, currency: "PKR", trialDays: 14,
    recommended: false, publishedVersionId: "ver-starter",
    entitlements: [{ featureKey: "store.max_branches", numericValue: 1 }],
  },
  {
    id: "plan-growth", code: "GROWTH", name: "Growth", description: "For busy shops",
    monthlyPrice: 2999, annualPrice: 29990, currency: "PKR", trialDays: 14,
    recommended: true, publishedVersionId: "ver-growth",
    entitlements: [
      { featureKey: "store.max_branches", numericValue: 3 },
      { featureKey: "ordering.delivery", booleanValue: true },
    ],
  },
  {
    id: "plan-pro", code: "PRO", name: "Pro", description: "Coming soon plan",
    monthlyPrice: null, annualPrice: null, currency: "PKR", trialDays: 0,
    recommended: false, publishedVersionId: null, entitlements: [],
  },
];

const state = vi.hoisted(() => ({
  permissions: ["subscription.view", "subscription.manage", "subscription.payments.submit"] as string[],
  current: null as Record<string, unknown> | null,
  currentError: null as Error | null,
  plans: [] as unknown[],
  invoices: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
  invoicesError: null as Error | null,
  payments: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
  instructions: [] as unknown[],
  instructionsError: null as Error | null,
  alerts: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
  history: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
  commissionSummary: null as Record<string, unknown> | null,
  commissionDisclosure: null as Record<string, unknown> | null,
  agreement: null as Record<string, unknown> | null,
  planChangeWarnings: null as string[] | null,
  commissionStatements: [] as Record<string, unknown>[],
  retryResult: null as Record<string, unknown> | null,
  billingDetails: null as Record<string, unknown> | null,
  proofGate: null as Promise<void> | null,
  calls: [] as { path: string; method: string; body?: unknown }[],
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    const method = opts?.method ?? "GET";
    state.calls.push({ path, method, body: opts?.body });
    if (path === "/tenants/me") return [{ tenantId: "t1", name: "Test Foods", isOwner: true, isDefault: true }];
    if (path === "/access/me")
      return { isMember: true, isOwner: true, permissions: state.permissions, roles: ["Owner"] };
    if (path === "/subscription/current") {
      if (state.currentError) throw state.currentError;
      if (!state.current) throw new ApiProblem(404, "subscription.not_found", "No current subscription.");
      return state.current;
    }
    if (path.startsWith("/subscription/plans") && method === "GET")
      return { items: state.plans, totalCount: state.plans.length, page: 1, pageSize: 50 };
    if (path === "/subscription/plans" && method === "POST") {
      // Initial self-selection is retired (owner 2026-12-28).
      throw new ApiProblem(400, "subscription.self_selection_retired", "Initial plan selection is retired.");
    }
    if (path === "/subscription/default-assignment/retry" && method === "POST") {
      if (state.retryResult?.current) state.current = state.retryResult.current as Record<string, unknown>;
      return state.retryResult ?? { assignmentState: "setup_pending", message: null };
    }
    const paged = (list: { items: unknown[]; totalCount: number }) => {
      const q = new URLSearchParams(path.split("?")[1] ?? "");
      const pg = Number(q.get("page") ?? 1);
      const size = Number(q.get("pageSize") ?? 20);
      return { items: list.items.slice((pg - 1) * size, pg * size), totalCount: list.totalCount, page: pg, pageSize: size };
    };
    if (path.startsWith("/subscription/invoices")) {
      if (state.invoicesError) throw state.invoicesError;
      return paged(state.invoices);
    }
    if (path.startsWith("/subscription/payments") && method === "GET") return paged(state.payments);
    if (/^\/subscription\/payments\/[^/]+\/withdraw$/.test(path) && method === "POST") {
      state.payments = page(
        (state.payments.items as Record<string, unknown>[]).map((pay) => ({ ...pay, status: 4 })),
      );
      return {};
    }
    if (path === "/subscription/payments" && method === "POST")
      return {
        id: "11111111-2222-3333-4444-555555555555",
        submissionReference: "PAY-111111112222",
        senderName: (opts?.body as { senderName?: string })?.senderName ?? null,
        senderMobile: (opts?.body as { senderMobile?: string })?.senderMobile ?? null,
        status: "PendingReview",
      };
    if (path === "/subscription/payment-instructions") {
      if (state.instructionsError) throw state.instructionsError;
      return state.instructions;
    }
    if (path === "/subscription/alerts/read-all" && method === "POST") {
      const items = state.alerts.items as Record<string, unknown>[];
      const newly = items.filter((a) => !a.isRead).length;
      state.alerts = page(items.map((a) => ({ ...a, isRead: true })));
      return newly;
    }
    if (path.startsWith("/subscription/alerts") && method === "GET") return paged(state.alerts);
    if (path.includes("/alerts/") && path.endsWith("/read")) return {};
    if (path.startsWith("/subscription/history")) return paged(state.history);
    if (path.startsWith("/subscription/audit")) return page([]);
    if (path === "/subscription/commission/summary")
      return state.commissionSummary ?? {
        currency: "PKR", enablementMode: "None", effectiveRatePercent: null,
        effectiveRateSource: "Missing", currentPeriod: null, accruedUnbilled: 0,
        outstandingCommission: 0, outstandingSubscription: 0, commissionCreditBalance: 0,
        overpaymentCreditBalance: 0, openExceptionCount: 0, nextStatementAtUtc: null,
        paused: false,
      };
    if (path.startsWith("/subscription/commission/statements?")) return page(state.commissionStatements);
    if (path.startsWith("/subscription/commission/statements/"))
      return { statement: state.commissionStatements[0], branchBands: [], adjustments: [] };
    if (path.startsWith("/subscription/commission/accruals")) return page([]);
    if (path === "/subscription/commission/disclosure")
      return state.commissionDisclosure ?? {
        effectiveRatePercent: 3, effectiveRateSource: "Plan",
        disclosureText: "Commission of 3% is counted on each completed order.",
        disclosureVersion: 1, consentRecorded: true,
        consentRecordedAtUtc: iso(-1), enablementMode: "None",
        isTrialing: false, branchRates: [], needsReacknowledgement: false,
        consentRatePercent: 3, consentRateSource: "Plan", hasAnyConsent: true,
      };
    if (path === "/subscription/plan-change" && method === "DELETE") {
      if (state.current) {
        state.current = { ...state.current, pendingPlanChangeStatus: null, pendingPlanName: null };
      }
      return state.current;
    }
    if (path === "/subscription/cancellation/undo" && method === "POST") {
      if (state.current) state.current = { ...state.current, cancelAtUtc: null };
      return state.current;
    }
    if (path === "/subscription/agreement") return state.agreement;
    if (path === "/subscription/billing-details" && method === "GET")
      return state.billingDetails ?? { legalName: null, shopName: "Test Foods", billingEmail: null, billingMobile: null, address: null, taxNumber: null };
    if (path === "/subscription/billing-details" && method === "PUT") {
      state.billingDetails = { ...(opts?.body as Record<string, unknown>), shopName: "Test Foods" };
      return state.billingDetails;
    }
    if (path.startsWith("/store/branches"))
      return { items: [], totalCount: 1, branchCount: 1, branchLimit: 3, isUnlimited: false, isOverLimit: false };
    if (path === "/subscription/plan-change" && method === "POST")
      return { ...(state.current ?? {}), planChangeWarnings: state.planChangeWarnings };
    if (path === "/subscription/renewals" || path === "/subscription/cancellation")
      return state.current ?? {};
    if (path === "/media/usage") return { usageBytes: 0, quotaBytes: 524288000 };
    if (path.startsWith("/media/list")) return { items: [], totalCount: 0, usageBytes: 0, quotaBytes: 524288000 };
    if (path === "/media/upload" && method === "POST") {
      if (state.proofGate) await state.proofGate;
      return {
        url: `/media/files/${"a".repeat(32)}/${"b".repeat(32)}.png`,
        fileName: `${"b".repeat(32)}.png`, contentType: "image/png",
        sizeBytes: 1234, usageBytes: 1234, quotaBytes: 524288000,
      };
    }
    throw new Error(`unexpected ${method} ${path}`);
  }),
}));

function activeSub(over: Record<string, unknown> = {}) {
  return {
    id: "sub1", planId: "plan-growth", planVersionId: "ver-growth", planName: "Growth",
    planVersion: 1, status: "Active", billingCycle: 0, agreedPrice: 2999, currency: "PKR",
    startsAtUtc: iso(-20), currentPeriodEndsAtUtc: iso(10), graceExtensionDays: 0,
    entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }],
    ...over,
  };
}

/** Plan & bills top tabs (owner 2027-01-01): Plan / Bills /
 *  Payment history / Plan details / Commission / History under the
 *  title, one shown at a time. */
async function openTab(name: string | RegExp) {
  const label = typeof name === "string" ? name : "Pay a bill";
  // Six tabs (owner 2027-01-02): pay flow is a sheet over any tab.
  if (label === "Pay a bill") {
    const btns = await screen.findAllByRole("button", { name: /^(Pay bill|See how to pay)/ });
    fireEvent.click(btns[0]!);
    return;
  }
  const target = label === "My plan" ? "Plan" : label;
  fireEvent.click(await screen.findByRole("tab", { name: new RegExp(`^${target}`) }));
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SubscriptionPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  setTenantSession({
    accessToken: `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`,
    user: { id: "u1", email: "a@b.c" },
  });
  state.permissions = ["subscription.view", "subscription.manage", "subscription.payments.submit"];
  state.current = null;
  state.currentError = null;
  state.plans = PLANS;
  state.invoices = page([]);
  state.invoicesError = null;
  state.payments = page([]);
  state.instructions = [
    { id: "i1", method: "BankTransfer", accountTitle: "Dastarkhwan", accountNumber: "PK00TEST123", instructions: "Use your bill number", active: true },
  ];
  state.instructionsError = null;
  state.alerts = page([]);
  state.history = page([]);
  state.commissionSummary = null;
  state.commissionDisclosure = null;
  state.agreement = null;
  state.planChangeWarnings = null;
  state.commissionStatements = [];
  state.retryResult = null;
  state.billingDetails = null;
  state.proofGate = null;
  state.calls = [];
});

describe("Plan & bills status panel", () => {
  it("trial: panel names the trial and days left", async () => {
    state.current = activeSub({ status: "Trialing", trialEndsAtUtc: iso(9) });
    renderPage();
    expect(await screen.findByText(/Free trial — Growth/)).toBeInTheDocument();
    expect(screen.getAllByText(/free trial ends/i).length).toBeGreaterThan(0);
  });

  it("payment waiting for checking is the headline, not confirmed yet", async () => {
    state.current = activeSub({ status: "Pending" });
    state.payments = page([
      { id: "p1", invoiceId: "inv1", amount: 2999, currency: "PKR", method: "BankTransfer", reference: "REF1", paidAtUtc: iso(0), status: "PendingReview", submittedAtUtc: iso(0) },
    ]);
    renderPage();
    expect(await screen.findByText("Waiting for confirmation")).toBeInTheDocument();
    expect(screen.getByText(/not confirmed yet/i)).toBeInTheDocument();
  });

  it("no plan: setup-pending truth with Retry setup, no selector, no trial tick", async () => {
    renderPage();
    expect((await screen.findAllByText("Your plan is being set up")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/being set up/).length).toBeGreaterThan(0);
    expect(screen.getByText(/you do not need to choose one/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Choose (a )?plan/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/free trial/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose a plan" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^Bills/ })).toBeInTheDocument();
    // No catalogue fetch for a plan-less shop, no self-selection POST.
    expect(state.calls.some((c) => c.path.startsWith("/subscription/plans"))).toBe(false);
    expect(screen.getAllByRole("button", { name: "Retry setup" }).length).toBeGreaterThan(0);
  });

  it("Retry setup assigns the default plan and shows it", async () => {
    state.retryResult = {
      assignmentState: "assigned", planName: "Basic", subscriptionStatus: "Pending",
      amountDue: 1500, currency: "PKR", periodEndsAtUtc: iso(30), message: null,
      current: {
        id: "sub1", planId: "plan-basic", planVersionId: "ver-basic", planName: "Basic",
        planVersion: 1, status: "Pending", billingCycle: 0, agreedPrice: 1500,
        currency: "PKR", startsAtUtc: iso(0), currentPeriodEndsAtUtc: iso(30),
        graceExtensionDays: 0, entitlements: [],
      },
    };
    state.invoices = page([
      {
        id: "inv1", number: "INV-1", issuedAtUtc: iso(0), dueAtUtc: iso(30),
        periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
        subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued", lines: [],
      },
    ]);
    renderPage();
    const buttons = await screen.findAllByRole("button", { name: "Retry setup" });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(await screen.findByText(/Your plan is set up: Basic/)).toBeInTheDocument();
    expect(
      state.calls.some((c) => c.path === "/subscription/default-assignment/retry" && c.method === "POST"),
    ).toBe(true);
    expect(state.calls.some((c) => c.path === "/subscription/plans" && c.method === "POST")).toBe(false);
  });

  it("assigned Pending: panel and plan section say assigned is not paid, amount + how to pay", async () => {
    state.current = activeSub({ status: "Pending", planName: "Basic", agreedPrice: 1500 });
    state.invoices = page([
      {
        id: "inv1", number: "INV-1", issuedAtUtc: iso(0), dueAtUtc: iso(30),
        periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
        subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued", lines: [],
      },
    ]);
    renderPage();
    expect(await screen.findByText(/Your plan: Basic — payment pending/)).toBeInTheDocument();
    expect(screen.getAllByText(/not the same as paying for it/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,500/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/bank transfer, JazzCash or Easypaisa/).length).toBeGreaterThan(0);
  });

  it("current plan card is marked with no redundant CTA; change needs confirm", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText("Your plan now")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Change to Growth" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change to Starter" }));
    expect(await screen.findByText("Downgrade to Starter?")).toBeInTheDocument();
    expect(screen.getByText(/No charge today/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask for downgrade" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "POST")).toBe(true),
    );
  });
});

describe("pay-form guard (G3)", () => {
  it("no account details from the backend = no pay form, honest message", async () => {
    state.current = activeSub({ status: "Pending" });
    state.invoices = page([{
      id: "inv1", number: "INV-1", purpose: "Initial",
      issuedAtUtc: iso(0), dueAtUtc: iso(7),
      periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
      subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued", lines: [],
    }]);
    state.instructions = [];
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByText(/Payment details are not available right now/)).toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit details/ })).not.toBeInTheDocument();
  });

  it("D2: no payment details still shows the bill amount and due date, do-not-pay-yet", async () => {
    // Shot 164: upgrade bill unpaid, instructions unconfigured — the
    // Pay tab must not hide what is owed.
    state.current = activeSub({
      planName: "Basic",
      agreedPrice: 1000,
      pendingPlanChangeStatus: "Pending",
      pendingPlanName: "Pro",
      pendingChangeDirection: "Upgrade",
      operationsRestricted: true,
    });
    state.instructions = [];
    state.invoices = page([
      {
        id: "inv-upgrade", number: "INV-9", purpose: "PlanChange",
        issuedAtUtc: iso(0), dueAtUtc: iso(7),
        periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
        subtotal: 2000, total: 2000, paid: 0, outstanding: 2000, status: "Issued", lines: [],
      },
    ]);
    renderPage();
    await openTab(/Pay a bill/);
    expect(await screen.findByText(/Payment details are not available right now/)).toBeInTheDocument();
    expect(screen.getByText(/please do not pay yet/)).toBeInTheDocument();
    expect(screen.getByText("Bill to pay")).toBeInTheDocument();
    expect(screen.getAllByText("INV-9").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2,000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/bill due/).length).toBeGreaterThan(0);
    expect(screen.getByText(/add the payment details here|contact Dastarkhwan/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit details/ })).not.toBeInTheDocument();
  });

  it("D2: instructions error still shows the bill amount, never hides it", async () => {
    state.current = activeSub({ status: "Pending" });
    state.instructionsError = new ApiProblem(500, "server.error", "Boom");
    state.invoices = page([
      {
        id: "inv1", number: "INV-1", purpose: "Initial",
        issuedAtUtc: iso(0), dueAtUtc: iso(7),
        periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
        subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued", lines: [],
      },
    ]);
    renderPage();
    await openTab(/Pay a bill/);
    expect(await screen.findByText(/could not load the payment details/i)).toBeInTheDocument();
    expect(screen.getByText("Bill to pay")).toBeInTheDocument();
    expect(screen.getAllByText(/1,500/).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
  });

  it("instructions error = error with retry, still no pay form", async () => {
    state.current = activeSub({ status: "Pending" });
    state.invoices = page([{
      id: "inv1", number: "INV-1", purpose: "Initial",
      issuedAtUtc: iso(0), dueAtUtc: iso(7),
      periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
      subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued", lines: [],
    }]);
    state.instructionsError = new ApiProblem(500, "server.error", "Boom");
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByText(/could not load the payment details/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
  });

  it("with account details the form shows, with a copy button for the number", async () => {
    state.current = activeSub({ status: "Pending" });
    state.invoices = page([{
      id: "inv1", number: "INV-1", purpose: "Initial",
      issuedAtUtc: iso(0), dueAtUtc: iso(7),
      periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
      subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued", lines: [],
    }]);

    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByLabelText("How did you pay?")).toBeInTheDocument();
    expect(screen.getAllByText("PK00TEST123").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Copy Bank transfer iban/ })).toBeInTheDocument();
  });
});

describe("withdraw a payment waiting for checking", () => {
  it("PendingReview payment can be withdrawn after a plain confirm", async () => {
    state.current = activeSub({ status: "Pending" });
    state.payments = page([
      { id: "p1", invoiceId: "inv1", amount: 2999, currency: "PKR", method: "BankTransfer", reference: "REF1", paidAtUtc: iso(0), status: 0, submittedAtUtc: iso(0) },
    ]);
    renderPage();
    await openTab("Payments");
    fireEvent.click((await screen.findAllByRole("button", { name: "Withdraw this payment" }))[0]!);
    expect(await screen.findByText("Withdraw this payment?")).toBeInTheDocument();
    expect(screen.getByText(/bill stays unpaid/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, withdraw it" }));
    expect(await screen.findByText(/that payment is withdrawn/i)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/subscription/payments/p1/withdraw" && c.method === "POST")).toBe(true);
    expect(await screen.findByText("Withdrawn by you")).toBeInTheDocument();
  });

  it("without payments.submit there is no withdraw button", async () => {
    state.permissions = ["subscription.view"];
    state.current = activeSub({ status: "Pending" });
    state.payments = page([
      { id: "p1", invoiceId: "inv1", amount: 2999, currency: "PKR", method: "BankTransfer", reference: "REF1", paidAtUtc: iso(0), status: 0, submittedAtUtc: iso(0) },
    ]);
    renderPage();
    await openTab("Payments");
    expect(await screen.findByText("Waiting for checking")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw this payment" })).not.toBeInTheDocument();
  });
});

describe("withdraw change / undo cancellation", () => {
  it("pending change can be withdrawn after confirming", async () => {
    state.current = activeSub({
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Starter",
      pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
    });
    renderPage();
    expect(await screen.findByText(/Changing to Starter/)).toBeInTheDocument();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: /Cancel pending change/ }));
    expect(await screen.findByText("Keep your current plan?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, keep my current plan" }));
    expect(await screen.findByText(/plan change is cancelled/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "DELETE")).toBe(true);
  });

  it("scheduled cancellation can be undone after confirming", async () => {
    state.current = activeSub({ cancelAtUtc: iso(10) });
    renderPage();
    expect(await screen.findByText(/Your plan cancels on/)).toBeInTheDocument();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Keep my plan" }));
    expect(await screen.findByText("Keep your plan?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, keep my plan" }));
    expect(await screen.findByText(/will not cancel/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/subscription/cancellation/undo" && c.method === "POST")).toBe(true);
  });

  it("view-only user sees status but no manage actions", async () => {
    state.permissions = ["subscription.view"];
    state.current = activeSub({ cancelAtUtc: iso(10) });
    state.invoices = page([{
      id: "inv1", number: "INV-1", purpose: "Initial",
      issuedAtUtc: iso(0), dueAtUtc: iso(7),
      periodStartUtc: iso(0), periodEndUtc: iso(30), currency: "PKR",
      subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued", lines: [],
    }]);

    renderPage();
    expect(await screen.findByText(/Your plan cancels on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep my plan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel my plan" })).not.toBeInTheDocument();
    await openTab("Pay a bill");
    expect(screen.getByText(/Ask the shop owner to pay bills/)).toBeInTheDocument();
  });
});

describe("lists never masquerade loading as empty (G2/G5)", () => {
  it("bills numbered pager appears from totalCount", async () => {
    state.current = activeSub();
    const bills = Array.from({ length: 25 }, (_, i) => ({
      id: `inv${i}`, number: `DK-${i}`, issuedAtUtc: iso(-i), dueAtUtc: iso(14 - i),
      periodStartUtc: iso(-30 - i), periodEndUtc: iso(-i), currency: "PKR",
      subtotal: 2999, total: 2999, paid: 2999, outstanding: 0, status: "Paid", lines: [],
    }));
    state.invoices = { items: bills, totalCount: 25, page: 1, pageSize: 20 };
    renderPage();
    await openTab("Bills");
    // All pages fetched (derivations see every row); rendering slices.
    expect(await screen.findByText("Showing 1–5 of 25 bills")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path.includes("/subscription/invoices?page=2"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Page 5" }));
    expect(await screen.findByText("DK-24")).toBeInTheDocument();
  });
});

describe("billing messages read-all", () => {
  it("Mark all as read uses the one read-all call, not per-message reads", async () => {
    state.current = activeSub();
    const alert = (id: string) => ({
      id, kind: 1, planName: "Growth", invoiceNumber: "INV-1", amountDue: 2999,
      currency: "PKR", periodStartUtc: iso(-20), periodEndUtc: iso(10),
      graceEndsAtUtc: iso(5), daysRemaining: 5, createdAtUtc: iso(-1), isRead: false,
    });
    state.alerts = page([alert("a1"), alert("a2")]);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));
    expect(await screen.findByText("All messages marked as read.")).toBeInTheDocument();
    const posts = state.calls.filter((c) => c.method === "POST" && c.path.includes("/alerts"));
    expect(posts).toEqual([{ path: "/subscription/alerts/read-all", method: "POST" }]);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Mark all as read" })).not.toBeInTheDocument(),
    );
  });
});

describe("pending change target matched by ID, not name", () => {
  const growthTwin = (id: string, versionId: string, price: number) => ({
    id, code: id.toUpperCase(), name: "Growth", description: "For busy shops",
    monthlyPrice: price, annualPrice: price * 10, currency: "PKR", trialDays: 14,
    recommended: false, publishedVersionId: versionId, entitlements: [],
  });

  it("two plans with the same name: only the pending ID loses its CTA", async () => {
    state.plans = [PLANS[0], growthTwin("plan-growth-a", "ver-growth-a", 2999), growthTwin("plan-growth-b", "ver-growth-b", 3499)];
    state.current = activeSub({
      planId: "plan-starter", planVersionId: "ver-starter", planName: "Starter", agreedPrice: 1500,
      pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-growth-b",
      pendingPlanVersionId: "ver-growth-b", pendingPlanName: "Growth",
      pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
    });
    renderPage();
    await openTab("My plan");
    expect(await screen.findByText("Changing to this plan")).toBeInTheDocument();
    expect(screen.getAllByText("Changing to this plan")).toHaveLength(1);
    const cards = screen.getAllByLabelText("Growth plan");
    expect(cards).toHaveLength(2);
    const [firstGrowth, secondGrowth] = cards as [HTMLElement, HTMLElement];
    // One pending change at a time: no other change can be asked for.
    expect(within(firstGrowth).queryByRole("button", { name: "Change to Growth" })).not.toBeInTheDocument();
    expect(screen.getByText(/One plan change at a time/)).toBeInTheDocument();
    expect(within(secondGrowth).queryByRole("button", { name: "Change to Growth" })).not.toBeInTheDocument();
    expect(within(secondGrowth).getByText("Changing to this plan")).toBeInTheDocument();
  });

  it("older payload without pendingPlanId falls back to the version ID", async () => {
    state.current = activeSub({
      pendingPlanChangeStatus: "Pending", pendingPlanVersionId: "ver-starter",
      pendingPlanName: "Growth", pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
    });
    renderPage();
    await openTab("My plan");
    // Name says Growth (current plan) but the version ID is Starter's:
    // Starter is the pending target and loses its CTA.
    expect(await screen.findByText("Changing to this plan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change to Starter" })).not.toBeInTheDocument();
    const starter = await screen.findByLabelText("Starter plan");
    expect(within(starter).getByText("Changing to this plan")).toBeInTheDocument();
  });

  it("pending change marks the target and blocks re-asking; no cycle toggle exists", async () => {
    state.current = activeSub({
      pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-growth",
      pendingPlanVersionId: "ver-growth", pendingPlanName: "Growth",
      pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
    });
    renderPage();
    await openTab("My plan");
    const growth = await screen.findByLabelText("Growth plan");
    expect(within(growth).getByText("Your plan now")).toBeInTheDocument();
    expect(within(growth).getByText("Changing to this plan")).toBeInTheDocument();
    // The cycle is locked to the shop's own — no toggle, no cycle-only change.
    expect(screen.queryByRole("button", { name: "Pay yearly" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay monthly" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change to (yearly|monthly)/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Your billing cycle stays monthly — contact support to change it/)).toBeInTheDocument();
    // One pending change at a time: other plans wait too.
    expect(screen.queryByRole("button", { name: "Change to Starter" })).not.toBeInTheDocument();
  });

  it("annual shop: yearly prices only, cycle locked, downgrade sends billingCycle 1", async () => {
    state.current = activeSub({ billingCycle: 1, agreedPrice: 29990 });
    renderPage();
    await openTab("My plan");
    expect(await screen.findByText(/Your billing cycle stays yearly — contact support to change it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay monthly" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pay yearly" })).not.toBeInTheDocument();
    // Header truth: assigned plan, no trial, upgrade terms, downgrade at renewal.
    expect(screen.getByText(/gave your shop its starting plan/)).toBeInTheDocument();
    expect(screen.getByText(/do not start with a free trial/)).toBeInTheDocument();
    expect(screen.getByText(/new plan starts as soon as we confirm your payment/)).toBeInTheDocument();
    expect(screen.getByText(/keeps working on your current plan/)).toBeInTheDocument();
    expect(screen.queryByText(/normal shop work is restricted/)).not.toBeInTheDocument();
    expect(screen.getByText(/Downgrading starts at renewal/)).toBeInTheDocument();
    expect(screen.queryByText(/never in the middle/)).not.toBeInTheDocument();
    expect(screen.queryByText(/only change monthly\/yearly/)).not.toBeInTheDocument();
    // Starter card prices yearly (15,000), never its monthly 1,500.
    const starter = await screen.findByLabelText("Starter plan");
    expect(within(starter).getByText(/15,000/)).toBeInTheDocument();
    expect(within(starter).queryByText(/1,500(?!0)/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change to Starter" }));
    expect(await screen.findByText("Downgrade to Starter?")).toBeInTheDocument();
    expect(screen.getByText(/15,000.*every year/)).toBeInTheDocument();
    expect(screen.getAllByText(/No money is returned/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Ask for downgrade" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "POST")).toBe(true),
    );
    expect(state.calls.find((c) => c.path === "/subscription/plan-change")?.body).toEqual({
      planVersionId: "ver-starter", billingCycle: 1, atNextRenewal: true, reason: null,
    });
  });

  it("annual shop upgrading: difference for days left, shop keeps working, cycle preserved", async () => {
    state.current = activeSub({
      planId: "plan-starter", planVersionId: "ver-starter", planName: "Starter",
      billingCycle: 1, agreedPrice: 15000,
    });
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to Growth" }));
    expect(await screen.findByText("Upgrade to Growth?")).toBeInTheDocument();
    expect(screen.getAllByText(/only the difference for the days left/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Growth is .*29,990.* every year/)).toBeInTheDocument();
    expect(screen.getAllByText(/keeps working on Starter/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/normal shop work is restricted/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask for upgrade" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "POST")).toBe(true),
    );
    expect(state.calls.find((c) => c.path === "/subscription/plan-change")?.body).toMatchObject({
      planVersionId: "ver-growth", billingCycle: 1,
    });
    expect(await screen.findByText(/Upgrade asked for/)).toBeInTheDocument();
  });
});

describe("optional reason on cancel / plan change", () => {
  it("cancel sends the trimmed reason; the field resets on reopen", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel my plan" }));
    const field = await screen.findByLabelText(/Why are you cancelling\?/);
    expect(screen.getByText(/This helps us improve\. You can leave it empty\./)).toBeInTheDocument();
    expect(field).toHaveAttribute("maxlength", "500");
    fireEvent.change(field, { target: { value: "  Too costly now  " } });
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel my plan" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/cancellation" && c.method === "POST")).toBe(true),
    );
    const call = state.calls.find((c) => c.path === "/subscription/cancellation");
    expect(call?.body).toEqual({ atPeriodEnd: true, reason: "Too costly now" });
    // Dialog closed after success; reopening starts with an empty field.
    expect(await screen.findByText(/Cancellation saved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel my plan" }));
    expect(await screen.findByLabelText(/Why are you cancelling\?/)).toHaveValue("");
  });

  it("cancel with no reason sends null; Go back also resets the field", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel my plan" }));
    fireEvent.change(await screen.findByLabelText(/Why are you cancelling\?/), {
      target: { value: "Changed my mind about telling" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel my plan" }));
    expect(await screen.findByLabelText(/Why are you cancelling\?/)).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel my plan" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/cancellation" && c.method === "POST")).toBe(true),
    );
    expect(state.calls.find((c) => c.path === "/subscription/cancellation")?.body).toEqual({
      atPeriodEnd: true, reason: null,
    });
  });

  it("plan change sends the trimmed reason", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to Starter" }));
    const field = await screen.findByLabelText(/Why are you changing\?/);
    expect(field).toHaveAttribute("maxlength", "500");
    fireEvent.change(field, { target: { value: "  Smaller shop now " } });
    fireEvent.click(screen.getByRole("button", { name: "Ask for downgrade" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "POST")).toBe(true),
    );
    expect(state.calls.find((c) => c.path === "/subscription/plan-change")?.body).toEqual({
      planVersionId: "ver-starter", billingCycle: 0, atNextRenewal: true, reason: "Smaller shop now",
    });
  });

  it("J-09: own agreed terms are shown read-only on My plan", async () => {
    state.current = activeSub();
    state.agreement = {
      id: "a1", agreedPrice: 1000, currency: "PKR", billingCycle: 0,
      terms: "Rs. 1,000 a month fixed while this agreement runs.",
      validFromUtc: iso(-5), validUntilUtc: null, renewalBehaviour: 0,
      status: 0, createdAtUtc: iso(-5),
    };
    renderPage();
    await openTab("My plan");
    expect(await screen.findByText("Your agreed terms")).toBeInTheDocument();
    expect(screen.getByText(/Rs\. 1,000 a month fixed/)).toBeInTheDocument();
    expect(screen.getByText(/agreed price stays at renewal/)).toBeInTheDocument();
  });

  it("J-09: no agreement recorded shows no agreed-terms block", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    expect(await screen.findByRole("heading", { name: /Your plan: Growth/ })).toBeInTheDocument();
    expect(screen.queryByText("Your agreed terms")).not.toBeInTheDocument();
  });

  it("J-08: plan-change loss warnings are said plainly at scheduling", async () => {
    state.current = activeSub();
    state.planChangeWarnings = [
      "Deals are not included in the new plan: deals you already made keep working, but you will not be able to create new deals.",
      "Phone alerts are not included in the new plan: alerts inside the app keep working, but new-order alerts will not reach your phone.",
    ];
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to Starter" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask for downgrade" }));
    expect(await screen.findByText(/Plan change saved/)).toBeInTheDocument();
    expect(screen.getByText(/Deals are not included in the new plan/)).toBeInTheDocument();
    expect(screen.getByText(/Phone alerts are not included in the new plan/)).toBeInTheDocument();
  });

  it("saved cancellation reason is shown back while cancellation stands", async () => {
    state.current = activeSub({ cancelAtUtc: iso(10), cancellationReason: "Shop is closing for winter" });
    renderPage();
    await openTab("My plan");
    expect(await screen.findByText("Reason you gave")).toBeInTheDocument();
    expect(screen.getByText("Shop is closing for winter")).toBeInTheDocument();
  });

  it("reason is not shown when no cancellation stands", async () => {
    state.current = activeSub({ cancellationReason: "Old reason" });
    renderPage();
    await openTab("My plan");
    expect(await screen.findByRole("heading", { name: /Your plan: Growth/ })).toBeInTheDocument();
    expect(screen.queryByText("Reason you gave")).not.toBeInTheDocument();
    expect(screen.queryByText("Old reason")).not.toBeInTheDocument();
  });
});

describe("current plan load failure keeps the rest of the page (Scenario L)", () => {
  it("bills/payments stay visible, no plan selector, Try again recovers", async () => {
    state.currentError = new ApiProblem(500, "server.error", "Boom");
    state.invoices = page([
      {
        id: "inv9", number: "DK-9", issuedAtUtc: iso(-2), dueAtUtc: iso(12),
        periodStartUtc: iso(-2), periodEndUtc: iso(28), currency: "PKR",
        subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued", lines: [],
      },
    ]);
    state.payments = page([
      { id: "p9", invoiceId: "inv9", amount: 2999, currency: "PKR", method: "BankTransfer", reference: "REF9", paidAtUtc: iso(-1), status: "Confirmed", submittedAtUtc: iso(-1) },
    ]);
    renderPage();
    expect(await screen.findByText("We could not load your plan")).toBeInTheDocument();
    // Sections that do not depend on the current plan still render
    // on the one page.
    await openTab("Pay a bill");
    expect(await screen.findByText("How to pay your bill")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    await openTab("Bills");
    expect((await screen.findAllByText("DK-9")).length).toBeGreaterThan(0);
    await openTab("Payments");
    expect(screen.getAllByText(/REF9/).length).toBeGreaterThan(0);
    // Nothing implies there is no plan.
    expect(screen.queryByText("Your plan is being set up")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Choose (a )?plan/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose a plan" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Your plan: Growth/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Your plan:/)).not.toBeInTheDocument();
    // Retry recovers the full page.
    state.currentError = null;
    state.current = activeSub();
    fireEvent.click(screen.getByRole("tab", { name: /^Plan$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await openTab("My plan");
    expect(await screen.findByRole("heading", { name: /Your plan: Growth/ })).toBeInTheDocument();
    expect(screen.queryByText("We could not load your plan")).not.toBeInTheDocument();
  });
});

describe("commission tab permission gating (BILL-10 + CT-07, mock API)", () => {
  it("subscription.view holder gets a Commission section when Live", async () => {
    state.current = activeSub();
    state.commissionSummary = {
      currency: "PKR", enablementMode: "Live", effectiveRatePercent: 3,
      effectiveRateSource: "Plan", currentPeriod: null, accruedUnbilled: 0,
      outstandingCommission: 0, outstandingSubscription: 0, commissionCreditBalance: 0,
      overpaymentCreditBalance: 0, openExceptionCount: 0, nextStatementAtUtc: null,
      paused: false, hasCommissionHistory: true,
    };
    renderPage();
    expect(await screen.findByRole("tab", { name: "Commission" })).toBeInTheDocument();
  });

  it("dark with no history: no Commission section at all (CT-07 born-dark absent)", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    expect(await screen.findByRole("heading", { name: /Your plan: Growth/ })).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(screen.queryByRole("tab", { name: "Commission" })).not.toBeInTheDocument(),
    );
  });

  it("dark trialling without acknowledgement: no tab, but consent recovery card on overview", async () => {
    state.current = activeSub({ status: "Trialing" });
    state.commissionSummary = {
      currency: "PKR", enablementMode: "None", effectiveRatePercent: 3,
      effectiveRateSource: "Plan", currentPeriod: null, accruedUnbilled: 0,
      outstandingCommission: 0, outstandingSubscription: 0, commissionCreditBalance: 0,
      overpaymentCreditBalance: 0, openExceptionCount: 0, nextStatementAtUtc: null,
      paused: false, hasCommissionHistory: false, consentRecorded: false,
      consentNeedsReacknowledgement: false, isTrialing: true,
    };
    state.commissionDisclosure = {
      effectiveRatePercent: 3, effectiveRateSource: "Plan",
      disclosureText: "Commission of 3% is counted on each completed order during the trial.",
      disclosureVersion: 1, consentRecorded: false, consentRecordedAtUtc: null,
      enablementMode: "None", isTrialing: true,
      branchRates: [{ branchId: "b1", branchName: "Main branch", ratePercent: 5 }],
      needsReacknowledgement: false, consentRatePercent: null,
      consentRateSource: null, hasAnyConsent: false,
    };
    renderPage();
    expect(await screen.findByText("How commission works for your shop")).toBeInTheDocument();
    expect(screen.getByText(/Main branch pays 5%/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I understand" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fees — Commission" })).not.toBeInTheDocument();
  });

  it("branch manager (no subscription.view) gets no commission surface at all", async () => {
    state.permissions = ["orders.view", "orders.update", "kitchen.view"];
    state.current = activeSub();
    renderPage();
    expect(await screen.findByText(/Plan & bills is not part of your job/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fees — Commission" })).not.toBeInTheDocument();
    expect(state.calls.some((c) => c.path.includes("/commission/"))).toBe(false);
    // No-view = no billing queries at all.
    expect(state.calls.some((c) => c.path.startsWith("/subscription/"))).toBe(false);
  });
});

describe("Rs 0 plan price never promises nothing to pay (BILL-10 fix, mock API)", () => {
  const zeroPlan = (name: string, commissionRatePercent: number | null, trialDays = 0) => ({
    id: `plan-${name}`, code: name.toUpperCase(), name, description: "For small shops",
    monthlyPrice: 0, annualPrice: 0, currency: "PKR", trialDays,
    recommended: false, publishedVersionId: `ver-${name}`, entitlements: [],
    commissionRatePercent,
  });

  it("price 0 + commission rate: change card, confirm and result all disclose commission", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], zeroPlan("ZeroPrice", 3)];
    renderPage();
    await openTab("My plan");
    const card = await screen.findByLabelText("ZeroPrice plan");
    expect(within(card).getByText(/Commission: 3% of each completed order \(Rs 30 on a Rs 1,000 order\)/)).toBeInTheDocument();
    expect(
      within(card).getByText(
        "No plan price — you pay commission on completed orders instead, unless Dastarkhwan sets a special rate for your shop or a branch.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/does not cost anything|nothing to pay/i)).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Change to ZeroPrice" }));
    expect(
      await screen.findByText(/ZeroPrice starts .*\(no plan price\)\..*Commission: 3% of each completed order/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/nothing to pay/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ask for downgrade" }));
    expect(
      await screen.findByText(/Plan change saved\. ZeroPrice will start .*Commission: 3% of each completed order/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/nothing to pay/i)).not.toBeInTheDocument();
  });

  it("price 0 + explicit 0% rate: scoped no-plan-price / no-commission wording", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], zeroPlan("TrulyFree", 0)];
    renderPage();
    await openTab("My plan");
    const card = await screen.findByLabelText("TrulyFree plan");
    expect(
      within(card).getByText(
        "No commission on this plan, unless Dastarkhwan sets a special rate for your shop or a branch.",
      ),
    ).toBeInTheDocument();
    expect(within(card).getByText("No plan price.")).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Change to TrulyFree" }));
    expect(
      await screen.findByText(/TrulyFree starts .*\(no plan price\)\..*No commission on this plan/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/nothing to pay/i)).not.toBeInTheDocument();
  });

  it("price 0 + no rate set: no commission line and no absolute promise (D8)", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], zeroPlan("NullRate", null)];
    renderPage();
    await openTab("My plan");
    const card = await screen.findByLabelText("NullRate plan");
    expect(within(card).getByText("No plan price.")).toBeInTheDocument();
    expect(within(card).queryByText(/Commission:/)).not.toBeInTheDocument();
    expect(within(card).queryByText(/No commission/)).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Change to NullRate" }));
    expect(await screen.findByText(/NullRate starts .*\(no plan price\)/)).toBeInTheDocument();
    expect(screen.queryByText(/nothing to pay|does not cost anything/i)).not.toBeInTheDocument();
  });

  it("change dialog to an Rs 0 commission plan discloses the rate, never '(free)'", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], zeroPlan("ZeroPrice", 3)];
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to ZeroPrice" }));
    expect(
      await screen.findByText(/ZeroPrice starts .*\(no plan price\)\..*Commission: 3% of each completed order/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\(free\)/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask for downgrade" }));
    expect(
      await screen.findByText(/Plan change saved\. ZeroPrice will start .*Commission: 3% of each completed order/),
    ).toBeInTheDocument();
  });
});


describe("change-plan commission disclosure, no trial tick (mock API)", () => {
  const plan = (
    name: string,
    monthlyPrice: number,
    commissionRatePercent: number | null,
    trialDays = 14,
  ) => ({
    id: `plan-${name}`, code: name.toUpperCase(), name, description: "For small shops",
    monthlyPrice, annualPrice: monthlyPrice * 10, currency: "PKR", trialDays,
    recommended: false, publishedVersionId: `ver-${name}`, entitlements: [],
    commissionRatePercent,
  });

  it("change cards never offer a trial tick, even when the catalogue carries trial days", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], plan("PaidRate", 1500, 3)];
    renderPage();
    await openTab("My plan");
    const card = await screen.findByLabelText("PaidRate plan");
    expect(within(card).getByText(/Commission: 3% of each completed order/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/free trial/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/tick/i)).not.toBeInTheDocument();
  });

  it("paid plan + no rate set: change confirm shows no commission line (D8)", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], plan("PaidNull", 1500, null)];
    renderPage();
    await openTab("My plan");
    const card = await screen.findByLabelText("PaidNull plan");
    expect(within(card).queryByText(/Commission:/)).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Change to PaidNull" }));
    expect(await screen.findByText(/PaidNull starts/)).toBeInTheDocument();
    expect(screen.queryByText(/Commission:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No commission/)).not.toBeInTheDocument();
  });

  it("change to a paid plan + rate: dialog and result disclose commission", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], plan("PaidRate", 1500, 3, 0)];
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to PaidRate" }));
    expect(
      await screen.findByText(/PaidRate starts .*\(.* every month\)\..*No charge today\..*Commission: 3% of each completed order/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask for downgrade" }));
    expect(
      await screen.findByText(/Plan change saved\. PaidRate will start .*no charge today\..*Commission: 3% of each completed order/),
    ).toBeInTheDocument();
  });

  it("downgrade loss warnings from the server render generically, Kitchen board included", async () => {
    state.current = activeSub();
    state.plans = [PLANS[1], plan("Basic", 1000, null, 0)];
    state.planChangeWarnings = [
      "Kitchen board will stop when the new plan starts.",
      "Deals will stop when the new plan starts.",
    ];
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to Basic" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask for downgrade" }));
    expect(
      await screen.findByText(/Kitchen board will stop when the new plan starts\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Deals will stop/)).toBeInTheDocument();
  });
});


describe("upgrade/downgrade truth (owner-approved 2027-01-01)", () => {
  it("upgrade confirm: difference for days left, shop keeps working, renewal preserved", async () => {
    state.current = activeSub({
      planId: "plan-starter", planVersionId: "ver-starter", planName: "Starter", agreedPrice: 1500,
    });
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to Growth" }));
    expect(await screen.findByText("Upgrade to Growth?")).toBeInTheDocument();
    expect(screen.getAllByText(/pay only the difference for the days left/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/no part-payment and no credit for time left/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Renewal date stays/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/keeps working on Starter/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/normal shop work is restricted/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/starts as soon as we confirm your payment/).length).toBeGreaterThan(0);
    expect(screen.getByText(/cancel this change before we confirm/)).toBeInTheDocument();
    expect(screen.queryByText(/No charge today/)).not.toBeInTheDocument();
  });

  it("downgrade confirm: renewal date, current keeps working, no money returned, impact, nothing deleted", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("My plan");
    fireEvent.click(await screen.findByRole("button", { name: "Change to Starter" }));
    expect(await screen.findByText("Downgrade to Starter?")).toBeInTheDocument();
    expect(screen.getByText(/keeps working normally/)).toBeInTheDocument();
    expect(screen.getAllByText(/No money is returned/).length).toBeGreaterThan(0);
    expect(screen.getByText(/[Nn]othing.*deleted/)).toBeInTheDocument();
    expect(screen.getByText(/cancel this downgrade before/)).toBeInTheDocument();
  });

  it("pending upgrade with unpaid difference bill: working normally + cancel upgrade", async () => {
    state.current = activeSub({
      planId: "plan-starter", planVersionId: "ver-starter", planName: "Starter", agreedPrice: 1500,
      pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-growth",
      pendingPlanName: "Growth", pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
      pendingChangeDirection: "Upgrade", pendingChangePrice: 2999,
    });
    state.invoices = page([
      {
        id: "inv-up", number: "UP-1", issuedAtUtc: iso(0), dueAtUtc: iso(10),
        periodStartUtc: iso(0), periodEndUtc: iso(10), currency: "PKR",
        subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued",
        purpose: "PlanChange", lines: [],
      },
    ]);
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText(/waiting for payment/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/working normally on Starter/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Normal shop work is restricted/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancel upgrade/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change to / })).not.toBeInTheDocument();
  });
});

describe("pay tab purpose wording + stale selection (BILL-10 fix, mock API)", () => {
  const bill = (over: Record<string, unknown>) => ({
    id: "inv-plan", number: "P-9", issuedAtUtc: iso(-2), dueAtUtc: iso(12),
    periodStartUtc: iso(-2), periodEndUtc: iso(28), currency: "PKR",
    subtotal: 2999, total: 2999, paid: 0, outstanding: 2999, status: "Issued",
    purpose: "Renewal", lines: [], ...over,
  });

  it("commission bill selected: commission wording, not plan activation", async () => {
    state.current = activeSub();
    state.invoices = page([
      bill({}),
      bill({ id: "inv-comm", number: "C-100", subtotal: 900, total: 900, outstanding: 900, purpose: "Commission" }),
    ]);
    renderPage();
    await openTab(/Pay a bill/);
    expect(await screen.findByText(/your plan is not active until we confirm/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Which bill?"), { target: { value: "inv-comm" } });
    expect(
      await screen.findByText(/this commission bill still shows as unpaid until we confirm/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/your plan is not active until we confirm/)).not.toBeInTheDocument();
  });

  it("paying a commission bill missing from the loaded list clears the stale selection", async () => {
    state.current = activeSub();
    state.invoices = page([bill({})]);
    state.commissionSummary = {
      currency: "PKR", enablementMode: "Live", effectiveRatePercent: 3,
      effectiveRateSource: "Plan", currentPeriod: null, accruedUnbilled: 0,
      outstandingCommission: 900, outstandingSubscription: 2999,
      commissionCreditBalance: 0, overpaymentCreditBalance: 0,
      openExceptionCount: 0, nextStatementAtUtc: null, paused: false,
    };
    state.commissionStatements = [{
      id: "st1", kind: "Canonical", periodStartUtc: iso(-40), periodEndUtc: iso(-10),
      currency: "PKR", grossCommission: 900, reversalTotal: 0, manualAdjustmentNet: 0,
      preCreditNet: 900, commissionCreditApplied: 0, overpaymentCreditApplied: 0,
      creditEarned: 0, amountDueAtIssue: 900, accrualCount: 30, adjustmentCount: 0,
      openExceptionCountAtIssue: 0, issuedAtUtc: iso(-10), invoiceId: "inv-comm-missing",
      invoiceNumber: "C-100", dueAtUtc: iso(5), invoiceTotal: 900, invoicePaid: 0,
      outstanding: 900, issuanceState: "Issued",
    }];
    renderPage();
    // Select the plan bill first, so a stale selection exists.
    await openTab(/Pay a bill/);
    fireEvent.change(await screen.findByLabelText("Which bill?"), { target: { value: "inv-plan" } });
    expect(screen.getByLabelText("Which bill?")).toHaveValue("inv-plan");
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    await openTab("Commission");
    // Parent wiring: loaded payments/invoices = ready, so the honest
    // empty history may show.
    expect(await screen.findByText(/No commission payments yet/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "See details and orders" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pay this commission bill" }));

    // The named bill is not in the loaded invoices: selection and
    // amount are cleared, not left on the earlier plan bill.
    expect(await screen.findByLabelText("Which bill?")).toHaveValue("");
    expect(screen.getByLabelText(/Amount you paid/)).toHaveValue("");
  });
});

describe("plan & billing one page (Phases 1-2)", () => {
  const bill = (over: Record<string, unknown> = {}) => ({
    id: "inv1", number: "INV-1", issuedAtUtc: iso(-2), dueAtUtc: iso(12),
    periodStartUtc: iso(-2), periodEndUtc: iso(28), currency: "PKR",
    subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued",
    purpose: "Initial", lines: [], ...over,
  });

  it("cash-only setup: in-person note, not do-not-pay; Cash never in the pay form", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill()]);
    state.instructions = [
      { id: "i1", method: "BankTransfer", accountTitle: "Dastarkhwan", accountNumber: "   ", instructions: null, active: true },
      { id: "i2", method: "Cash", accountTitle: "Counter", accountNumber: "pay at counter", instructions: null, active: true },
    ];
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByText(/Only cash payment is set up right now/)).toBeInTheDocument();
    expect(screen.getByText(/paying cash in person\? Our team will record it for you/)).toBeInTheDocument();
    expect(screen.queryByText(/please do not pay yet/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
    expect(screen.queryByText(/pay at counter/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/1,500/).length).toBeGreaterThan(0);
  });

  it("blank account title does not enable the pay form (agrees BE title+number)", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill()]);
    state.instructions = [
      { id: "i1", method: "BankTransfer", accountTitle: "   ", accountNumber: "PK00TEST123", instructions: null, active: true },
    ];
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByText(/Payment details are not available right now/)).toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
    expect(screen.queryByText(/PK00TEST123/)).not.toBeInTheDocument();
  });

  it("auto-selects the bill, repeats exact amount, part/over truth, check summary, duplicate guard", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill()]);
    state.payments = page([
      { id: "p0", invoiceId: "inv-old", amount: 1500, currency: "PKR", method: "BankTransfer", reference: "REF-USED", paidAtUtc: iso(-30), status: "Approved", submittedAtUtc: iso(-30), purpose: "Initial" },
    ]);
    renderPage();
    await openTab("Pay a bill");
    const billSelect = await screen.findByLabelText("Which bill?");
    await waitFor(() => expect(billSelect).toHaveValue("inv1"));
    expect(screen.getByText(/Pay exactly/)).toBeInTheDocument();
    expect(screen.getByLabelText("Check before sending")).toBeInTheDocument();
    const amount = screen.getByLabelText(/Amount you paid/);
    expect(amount).toHaveValue("1500");
    fireEvent.change(amount, { target: { value: "500" } });
    expect(await screen.findByText(/still be owed and your plan will not start/)).toBeInTheDocument();
    fireEvent.change(amount, { target: { value: "2000" } });
    expect(await screen.findByText(/kept as credit and taken off your next bill/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Transaction ID"), { target: { value: "ref-used" } });
    expect(await screen.findByText(/already confirmed for an earlier payment/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Submit details/ })).toBeDisabled();
  });

  it("rejected payment: reason + Send corrected details preselects bill, clears reference", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill()]);
    state.payments = page([
      { id: "p1", invoiceId: "inv1", amount: 1500, currency: "PKR", method: "BankTransfer", reference: "REF-BAD", paidAtUtc: iso(-1), status: "Rejected", submittedAtUtc: iso(-1), purpose: "Initial", rejectionReason: "Reference did not match" },
    ]);
    renderPage();
    expect((await screen.findAllByText(/could not be confirmed/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Reference did not match/).length).toBeGreaterThan(0);
    const buttons = await screen.findAllByRole("button", { name: "Send corrected details" });
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(screen.getByLabelText("Which bill?")).toHaveValue("inv1"));
    expect(screen.getByLabelText("Transaction ID")).toHaveValue("");
    expect(screen.getByLabelText(/Amount you paid/)).toHaveValue("1500");
  });

  it("free plan + credit visible on the main page, not only Commission", async () => {
    state.current = activeSub({ agreedPrice: 0, planName: "Basic" });
    state.commissionSummary = {
      currency: "PKR", enablementMode: "None", effectiveRatePercent: null,
      effectiveRateSource: "Missing", currentPeriod: null, accruedUnbilled: 0,
      outstandingCommission: 0, outstandingSubscription: 0, commissionCreditBalance: 0,
      overpaymentCreditBalance: 700, openExceptionCount: 0, nextStatementAtUtc: null,
      paused: false, hasCommissionHistory: false,
    };
    renderPage();
    expect((await screen.findAllByText(/Free plan — no payment due/)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/Credit saved up/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/700/).length).toBeGreaterThan(0);
    expect(screen.queryByText("Paid until")).not.toBeInTheDocument();
  });

  it("free plan with no bill hides the pay form and account details", async () => {
    state.current = activeSub({ agreedPrice: 0, planName: "Basic" });
    renderPage();
    expect((await screen.findAllByText(/Free plan — no payment due/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Pay bill/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Which bill?")).not.toBeInTheDocument();
    expect(screen.queryByText(/PK00TEST123/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit details/ })).not.toBeInTheDocument();
  });

  it("?tab=history opens History timeline; All time loads older", async () => {
    state.current = activeSub({});
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/subscription?tab=history"]}>
          <SubscriptionPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Everything about money, in order/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download statement/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    expect(screen.getByRole("button", { name: "All time" })).toHaveAttribute("aria-pressed", "true");
  });

  it("withdraw copy is purpose-aware for a commission payment", async () => {
    state.current = activeSub({});
    state.invoices = page([bill({ id: "inv-comm", number: "C-1", purpose: "Commission", total: 900, outstanding: 900 })]);
    state.payments = page([
      { id: "p1", invoiceId: "inv-comm", amount: 900, currency: "PKR", method: "BankTransfer", reference: "REF-C", paidAtUtc: iso(-1), status: "PendingReview", submittedAtUtc: iso(-1), purpose: "Commission" },
    ]);
    renderPage();
    await openTab("Payments");
    const buttons = await screen.findAllByRole("button", { name: "Withdraw this payment" });
    fireEvent.click(buttons[0]!);
    expect(await screen.findByText(/The commission bill stays unpaid/)).toBeInTheDocument();
    expect(screen.queryByText(/plan does not start or continue/)).not.toBeInTheDocument();
  });

  it("auto-select skips a bill already waiting for checking", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([
      bill(),
      bill({ id: "inv2", number: "INV-2", purpose: "Commission", total: 300, outstanding: 300, dueAtUtc: iso(5) }),
    ]);
    state.payments = page([
      { id: "p1", invoiceId: "inv1", amount: 1500, currency: "PKR", method: "BankTransfer", reference: "REF-P", paidAtUtc: iso(-1), status: "PendingReview", submittedAtUtc: iso(-1), purpose: "Initial" },
    ]);
    renderPage();
    await openTab("Pay a bill");
    const billSelect = await screen.findByLabelText("Which bill?");
    await waitFor(() => expect(billSelect).toHaveValue("inv2"));
  });

  it("?tab=pay alias lands on the one page with the pay section", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill()]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/subscription?tab=pay"]}>
          <SubscriptionPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("How to pay your bill")).toBeInTheDocument();
    expect(await screen.findByLabelText("Which bill?")).toBeInTheDocument();
  });
});

describe("Pay Bill sender + compact page (owner 2026-12-30)", () => {
  const bill = {
    id: "inv1", number: "INV-1", issuedAtUtc: iso(-2), dueAtUtc: iso(12),
    periodStartUtc: iso(-2), periodEndUtc: iso(28), currency: "PKR",
    subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued",
    purpose: "Initial", lines: [],
  };

  it("sender name + mobile required; submit sends them and shows PAY- reference under review", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill]);
    renderPage();
    await openTab("Pay a bill");
    const submit = await screen.findByRole("button", { name: /Submit details/ });
    fireEvent.change(screen.getByLabelText("Transaction ID"), { target: { value: "TXN-9" } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Sender name"), { target: { value: "Ahmed Khan" } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Sender mobile number"), { target: { value: "123" } });
    expect(await screen.findByText(/Use a Pakistani mobile number/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Sender mobile number"), { target: { value: "0300 1234567" } });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText(/Payment details submitted/)).toBeInTheDocument();
    expect(screen.getAllByText(/PAY-111111112222/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Under review/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/not confirmed yet/).length).toBeGreaterThan(0);
    const post = state.calls.find((c) => c.path === "/subscription/payments" && c.method === "POST");
    expect(post?.body).toMatchObject({
      invoiceId: "inv1", reference: "TXN-9",
      senderName: "Ahmed Khan", senderMobile: "0300 1234567",
    });
  });

  it("compact: secondary sections hidden until their tab; deep-link aliases select them", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill]);
    renderPage();
    // Six tabs: Plan first, next-action strip above tabs, pay sheet on tap.
    expect(await screen.findByRole("tab", { name: /^Plan/ })).toBeInTheDocument();
    expect(screen.getByLabelText("Plan and amount summary")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Bills" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Payments" })).not.toBeInTheDocument();
    await openTab("Bills");
    expect(await screen.findByRole("heading", { name: "Bills" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Payments" })).not.toBeInTheDocument();
  });

  it("?tab=payment-history alias opens Payments", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/app/subscription?tab=payment-history"]}>
          <SubscriptionPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Payments" })).toBeInTheDocument();
  });

  it.each([
    ["free", { agreedPrice: 0, planName: "Basic" }, /Free plan — no payment due/],
    ["trial", { status: "Trialing", trialEndsAtUtc: iso(9) }, /Free trial — no plan price to pay now/],
    ["no-bill", {}, /No bill is waiting to be paid right now/],
  ])("compact strip: %s claim waits for bills to load, then shows", async (_name, over, claim) => {
    state.current = activeSub(over);
    state.invoicesError = new ApiProblem(500, "server.error", "Boom");
    renderPage();
    // Bills read failed: the strip must not claim nothing is due.
    expect(await screen.findByText(/We could not load your bills/)).toBeInTheDocument();
    const strip = screen.getByLabelText("Plan and amount summary");
    expect(within(strip).queryByText(claim)).not.toBeInTheDocument();
    // Once bills load (empty), the claim is honest and appears.
    state.invoicesError = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await within(strip).findByText(claim)).toBeInTheDocument();
  });

  it("compact strip: amount to pay says payment waiting for checking while pending", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill]);
    state.payments = page([
      { id: "p1", invoiceId: "inv1", amount: 1500, currency: "PKR", method: "BankTransfer", reference: "REF-P", paidAtUtc: iso(-1), status: "PendingReview", submittedAtUtc: iso(-1), purpose: "Initial" },
    ]);
    renderPage();
    const strip = await screen.findByLabelText("Plan and amount summary");
    expect(await within(strip).findByText(/Amount to pay/)).toBeInTheDocument();
    expect(within(strip).getByText(/payment waiting for checking/)).toBeInTheDocument();
  });
});

describe("media lifecycle: proof upload locks the bill (wrong-bill race)", () => {
  it("bill cannot change while its receipt uploads; proof lands on the same bill", async () => {
    const bill = (id: string, number: string) => ({
      id, number, issuedAtUtc: iso(-2), dueAtUtc: iso(12),
      periodStartUtc: iso(-2), periodEndUtc: iso(28), currency: "PKR",
      subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued",
      purpose: "Initial", lines: [],
    });
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([bill("inv1", "INV-1"), bill("inv2", "INV-2")]);
    let release!: () => void;
    state.proofGate = new Promise<void>((res) => { release = res; });
    const { container } = renderPage();
    await openTab("Pay a bill");
    const billSelect = await screen.findByLabelText("Which bill?");
    await waitFor(() => expect(billSelect).toHaveValue("inv1"));

    const input = container.querySelector("#payProof") as HTMLInputElement;
    expect(input).not.toBeNull();
    fireEvent.change(input, {
      target: { files: [new File(["x"], "receipt.png", { type: "image/png" })] },
    });
    // While the receipt is in flight the bill is locked.
    await waitFor(() => expect(screen.getByLabelText("Which bill?")).toBeDisabled());
    // Disabled dropdown cannot open, so the bill cannot change.
    fireEvent.click(screen.getByLabelText("Which bill?"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Which bill?")).toHaveValue("inv1");

    release();
    expect(await screen.findByText(/Receipt attached/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Which bill?")).not.toBeDisabled());
    expect(screen.getByLabelText("Which bill?")).toHaveValue("inv1");
  });
});

describe("plan change 2027-01-01 pending states + roles", () => {
  const pendingUpgrade = (over: Record<string, unknown> = {}) =>
    activeSub({
      planId: "plan-starter", planVersionId: "ver-starter", planName: "Starter", agreedPrice: 2000,
      pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-growth",
      pendingPlanName: "Growth", pendingBillingCycle: 0, pendingChangeAtUtc: iso(15),
      pendingChangeDirection: "Upgrade", pendingChangePrice: 5000,
      // Exact BE summary fields (38b808b), no nested calculation.
      pendingChangeCurrentPrice: 2000, pendingChangeNewPrice: 5000,
      pendingChangeDaysLeft: 15, pendingChangeDaysInPeriod: 30,
      pendingChangeAmountDue: 1500, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 1500,
      pendingChangeAwaitingAdminAcceptance: false,
      ...over,
    });
  const upgradeBill = (over: Record<string, unknown> = {}) =>
    page([{
      id: "inv-up", number: "UP-1", issuedAtUtc: iso(0), dueAtUtc: iso(15),
      periodStartUtc: iso(-15), periodEndUtc: iso(15), currency: "PKR",
      subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued",
      purpose: "PlanChange", lines: [], ...over,
    }]);

  it("part-payment confirmed: balance left named, shop working normally", async () => {
    state.current = pendingUpgrade({
      pendingChangeAmountPaid: 1000, pendingChangeAmountOutstanding: 500,
    });
    state.invoices = upgradeBill({ paid: 1000, outstanding: 500 });
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText(/still left to pay/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/working normally on Starter/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Cancel upgrade/ })).toBeInTheDocument();
  });

  it("corrected-details rejection: reason shown with resubmit, shop working normally", async () => {
    state.current = pendingUpgrade();
    state.invoices = upgradeBill();
    state.payments = page([{
      id: "p1", invoiceId: "inv-up", amount: 1500, currency: "PKR", method: "BankTransfer",
      reference: "REF1", paidAtUtc: iso(0), status: "Rejected", submittedAtUtc: iso(0),
      purpose: "PlanChange", rejectionReason: "Transaction ID is wrong",
      senderName: "Ahmed Khan", senderMobile: "03001234567",
      submissionReference: "PAY-111111112222",
    }]);
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText(/corrected details needed/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Transaction ID is wrong/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/working normally on Starter/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Send corrected details" }).length).toBeGreaterThan(0);
  });

  it("payment under review: not active yet, no pay-again", async () => {
    state.current = pendingUpgrade();
    state.invoices = upgradeBill();
    state.payments = page([{
      id: "p1", invoiceId: "inv-up", amount: 1500, currency: "PKR", method: "BankTransfer",
      reference: "REF1", paidAtUtc: iso(0), status: "PendingReview", submittedAtUtc: iso(0),
      purpose: "PlanChange", senderName: "Ahmed Khan", senderMobile: "03001234567",
      submissionReference: "PAY-111111112222",
    }]);
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText(/payment under review/i)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/working normally on Starter/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/not active yet/).length).toBeGreaterThan(0);
  });

  it("zero-due upgrade: waiting for acceptance, nothing to pay, cancel offered", async () => {
    state.current = pendingUpgrade({
      pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 0,
      pendingChangeAwaitingAdminAcceptance: true,
      pendingChangeDaysLeft: 1,
    });
    state.invoices = page([]);
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText(/waiting for Dastarkhwan to accept/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Nothing is left to pay/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/working normally on Starter/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/waiting for payment/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancel upgrade/ })).toBeInTheDocument();
  });

  it("branch manager (view only): no change/pay/cancel controls", async () => {
    state.permissions = ["subscription.view"];
    state.current = pendingUpgrade();
    state.invoices = upgradeBill();
    renderPage();
    await openTab("My plan");
    expect((await screen.findAllByText(/working normally on Starter/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Change to / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel upgrade/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Submit details/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Change your plan")).not.toBeInTheDocument();
  });

  it("pending downgrade: impact list, cancel before date, nothing deleted", async () => {
    state.current = activeSub({
      entitlements: [{ featureKey: "store.max_branches", numericValue: 3 }],
      pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-starter",
      pendingPlanName: "Starter", pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
      pendingChangeDirection: "Downgrade", pendingChangePrice: 1500,
      pendingChangeImpact: [
        { featureKey: "store.max_branches", label: "Branches", currentUsage: 3, newLimit: 1, unlimited: false, overLimit: true },
        { featureKey: "store.max_employees_per_branch", label: "Employees per branch", currentUsage: 2, newLimit: null, unlimited: true, overLimit: false },
        { featureKey: "delivery.max_zones_per_branch", label: "Delivery areas per branch", currentUsage: null, newLimit: 1, unlimited: false, overLimit: false },
      ],
    });
    renderPage();
    await openTab("My plan");
    expect(await screen.findByText(/allows 1 branches/)).toBeInTheDocument();
    expect(screen.getByText(/You have 3/)).toBeInTheDocument();
    expect(screen.getByText(/cannot add more until you are within the limit/)).toBeInTheDocument();
    expect(screen.getByText(/unlimited employees per branch/)).toBeInTheDocument();
    expect(screen.getByText(/could not check how many you have/)).toBeInTheDocument();
    expect(screen.queryByText(/stop taking orders|become inactive/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Nothing is deleted|nothing you already have is deleted/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Cancel downgrade/ })).toBeInTheDocument();
    expect(screen.getAllByText(/No money is returned/).length).toBeGreaterThan(0);
  });
});

describe("Plan & bills six tabs (owner 2027-01-02 prototype)", () => {
  it("tab order Plan Bills Payments History Details; commission absent while dark", async () => {
    state.current = activeSub();
    renderPage();
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      "Plan", "Bills", "Payments", "History", "Details",
    ]);
    expect(await screen.findByText("What you are using")).toBeInTheDocument();
  });

  it("Details: same-as-shop default, optional empty fine, dirty save sends billing details", async () => {
    state.current = activeSub();
    renderPage();
    await openTab("Details");
    expect(await screen.findByText("Billing details")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Same as shop name/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Your agreed terms")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Billing email"), { target: { value: "not-an-email" } });
    expect(await screen.findByText(/or clear it\. Empty is fine/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Billing email"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Billing mobile"), { target: { value: "0300 1234567" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save details" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/billing-details" && c.method === "PUT")).toBe(true),
    );
    expect(await screen.findByText("Billing details saved.")).toBeInTheDocument();
  });

  it("Bills search/filter/pager and Details button opens bill detail", async () => {
    state.current = activeSub({ status: "Pending", agreedPrice: 1500 });
    state.invoices = page([
      { id: "inv1", number: "INV-1", issuedAtUtc: iso(-2), dueAtUtc: iso(12), periodStartUtc: iso(-2), periodEndUtc: iso(28), currency: "PKR", subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued", purpose: "Initial", lines: [] },
      { id: "inv2", number: "INV-2", issuedAtUtc: iso(-32), dueAtUtc: iso(-20), periodStartUtc: iso(-32), periodEndUtc: iso(-2), currency: "PKR", subtotal: 1500, total: 1500, paid: 1500, outstanding: 0, status: "Paid", purpose: "Renewal", lines: [] },
    ]);
    renderPage();
    await openTab("Bills");
    expect(await screen.findByText("To pay now")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Paid/ }));
    expect(await screen.findByText("Showing 1–1 of 1 bills")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Clear filters/ }));
    const details = await screen.findAllByRole("button", { name: "Details" });
    fireEvent.click(details[0]!);
    expect(await screen.findByText("Back to bills")).toBeInTheDocument();
    expect(screen.getByText("Billing details")).toBeInTheDocument();
  });
});

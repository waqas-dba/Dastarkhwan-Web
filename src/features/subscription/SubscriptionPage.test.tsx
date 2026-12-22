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
  payments: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
  instructions: [] as unknown[],
  instructionsError: null as Error | null,
  alerts: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
  history: { items: [] as unknown[], totalCount: 0, page: 1, pageSize: 20 },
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
      state.current = {
        id: "sub1", planId: "plan-growth", planVersionId: "ver-growth", planName: "Growth",
        planVersion: 1, status: "Trialing", billingCycle: 0, agreedPrice: 2999, currency: "PKR",
        startsAtUtc: new Date().toISOString(), trialEndsAtUtc: iso(14), graceExtensionDays: 0,
        entitlements: [],
      };
      return state.current;
    }
    const paged = (list: { items: unknown[]; totalCount: number }) => {
      const q = new URLSearchParams(path.split("?")[1] ?? "");
      const pg = Number(q.get("page") ?? 1);
      const size = Number(q.get("pageSize") ?? 20);
      return { items: list.items.slice((pg - 1) * size, pg * size), totalCount: list.totalCount, page: pg, pageSize: size };
    };
    if (path.startsWith("/subscription/invoices")) return paged(state.invoices);
    if (path.startsWith("/subscription/payments") && method === "GET") return paged(state.payments);
    if (/^\/subscription\/payments\/[^/]+\/withdraw$/.test(path) && method === "POST") {
      state.payments = page(
        (state.payments.items as Record<string, unknown>[]).map((pay) => ({ ...pay, status: 4 })),
      );
      return {};
    }
    if (path === "/subscription/payments" && method === "POST") return {};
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
    if (path === "/subscription/plan-change" || path === "/subscription/renewals" || path === "/subscription/cancellation")
      return state.current ?? {};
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

/** P1 real tabs: status/next-action first, one job per tab. */
async function openTab(name: string) {
  fireEvent.click(await screen.findByRole("tab", { name }));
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
  setTenantSession({
    accessToken: `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`,
    user: { id: "u1", email: "a@b.c" },
  });
  state.permissions = ["subscription.view", "subscription.manage", "subscription.payments.submit"];
  state.current = null;
  state.currentError = null;
  state.plans = PLANS;
  state.invoices = page([]);
  state.payments = page([]);
  state.instructions = [
    { id: "i1", method: "BankTransfer", accountTitle: "Dastarkhwan", accountNumber: "PK00TEST123", instructions: "Use your bill number", active: true },
  ];
  state.instructionsError = null;
  state.alerts = page([]);
  state.history = page([]);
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
    expect(await screen.findByText("Payment waiting for checking")).toBeInTheDocument();
    expect(screen.getByText(/not confirmed yet/i)).toBeInTheDocument();
  });

  it("no plan: choose-a-plan panel with plan cards, recommended + coming soon", async () => {
    renderPage();
    expect(await screen.findByText("Your shop has no plan yet")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Choose Growth" })).toBeInTheDocument();
    expect(screen.getByText("Recommended")).toBeInTheDocument();
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose Pro" })).not.toBeInTheDocument();
    expect(screen.getByText(/For busy shops/)).toBeInTheDocument();
  });

  it("trial is opt-in: untouched box sends startTrial false (D-146F)", async () => {
    renderPage();
    const box = await screen.findByLabelText(/Start with a free trial/);
    expect(box).not.toBeChecked();
    fireEvent.click(await screen.findByRole("button", { name: "Choose Growth" }));
    expect(await screen.findByText("Start Growth?")).toBeInTheDocument();
    expect(screen.getByText(/No trial\. Bill:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start this plan" }));
    await waitFor(() =>
      expect(
        state.calls.some(
          (c) =>
            c.path === "/subscription/plans" &&
            c.method === "POST" &&
            (c.body as { startTrial?: boolean } | undefined)?.startTrial === false,
        ),
      ).toBe(true),
    );
  });

  it("choose flow asks to confirm before starting, then starts once", async () => {
    renderPage();
    // Trial only when the owner ticks the box (D-146F opt-in).
    fireEvent.click(await screen.findByLabelText(/Start with a free trial/));
    fireEvent.click(await screen.findByRole("button", { name: "Choose Growth" }));
    expect(await screen.findByText("Start Growth?")).toBeInTheDocument();
    expect(state.calls.filter((c) => c.path === "/subscription/plans" && c.method === "POST")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Start this plan" }));
    expect(await screen.findByText(/Your free trial of Growth has started/)).toBeInTheDocument();
    expect(state.calls.filter((c) => c.path === "/subscription/plans" && c.method === "POST")).toHaveLength(1);
  });

  it("current plan card is marked with no redundant CTA; change needs confirm", async () => {
    state.current = activeSub();
    renderPage();
    expect(await screen.findByText("Your plan now")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change to Growth" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change to Starter" }));
    expect(await screen.findByText("Change to Starter?")).toBeInTheDocument();
    expect(screen.getByText(/No charge today/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save plan change" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "POST")).toBe(true),
    );
  });
});

describe("pay-form guard (G3)", () => {
  it("no account details from the backend = no pay form, honest message", async () => {
    state.current = activeSub({ status: "Pending" });
    state.instructions = [];
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByText(/Payment details are not available right now/)).toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tell us I paid" })).not.toBeInTheDocument();
  });

  it("instructions error = error with retry, still no pay form", async () => {
    state.current = activeSub({ status: "Pending" });
    state.instructionsError = new ApiProblem(500, "server.error", "Boom");
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByText(/could not load the payment details/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("How did you pay?")).not.toBeInTheDocument();
  });

  it("with account details the form shows, with a copy button for the number", async () => {
    state.current = activeSub({ status: "Pending" });
    renderPage();
    await openTab("Pay a bill");
    expect(await screen.findByLabelText("How did you pay?")).toBeInTheDocument();
    expect(screen.getByText("PK00TEST123")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy Bank transfer account number/ })).toBeInTheDocument();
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
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw this payment" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Keep my current plan" }));
    expect(await screen.findByText("Keep your current plan?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, keep my current plan" }));
    expect(await screen.findByText(/plan change is withdrawn/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "DELETE")).toBe(true);
  });

  it("scheduled cancellation can be undone after confirming", async () => {
    state.current = activeSub({ cancelAtUtc: iso(10) });
    renderPage();
    expect(await screen.findByText(/Your plan cancels on/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep my plan" }));
    expect(await screen.findByText("Keep your plan?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, keep my plan" }));
    expect(await screen.findByText(/will not cancel/)).toBeInTheDocument();
    expect(state.calls.some((c) => c.path === "/subscription/cancellation/undo" && c.method === "POST")).toBe(true);
  });

  it("view-only user sees status but no manage actions", async () => {
    state.permissions = ["subscription.view"];
    state.current = activeSub({ cancelAtUtc: iso(10) });
    renderPage();
    expect(await screen.findByText(/Your plan cancels on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep my plan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel my plan" })).not.toBeInTheDocument();
    await openTab("Pay a bill");
    expect(screen.getByText(/Ask the shop owner to pay bills/)).toBeInTheDocument();
  });
});

describe("lists never masquerade loading as empty (G2/G5)", () => {
  it("bills show-more appears from totalCount", async () => {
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
    expect(await screen.findByRole("button", { name: "Show more bills" })).toBeInTheDocument();
    expect(screen.getByText("Showing 20 of 25")).toBeInTheDocument();
    expect(state.calls.some((c) => c.path.includes("/subscription/invoices?page=2"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Show more bills" }));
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
    expect(await screen.findByText("Changing to this plan")).toBeInTheDocument();
    expect(screen.getAllByText("Changing to this plan")).toHaveLength(1);
    const cards = screen.getAllByLabelText("Growth plan");
    expect(cards).toHaveLength(2);
    const [firstGrowth, secondGrowth] = cards as [HTMLElement, HTMLElement];
    // First Growth (not the target) can still be chosen; second cannot.
    expect(within(firstGrowth).getByRole("button", { name: "Change to Growth" })).toBeInTheDocument();
    expect(within(secondGrowth).queryByRole("button", { name: "Change to Growth" })).not.toBeInTheDocument();
    expect(within(secondGrowth).getByText("Changing to this plan")).toBeInTheDocument();
  });

  it("older payload without pendingPlanId falls back to the version ID", async () => {
    state.current = activeSub({
      pendingPlanChangeStatus: "Pending", pendingPlanVersionId: "ver-starter",
      pendingPlanName: "Growth", pendingBillingCycle: 0, pendingChangeAtUtc: iso(10),
    });
    renderPage();
    // Name says Growth (current plan) but the version ID is Starter's:
    // Starter is the pending target and loses its CTA.
    expect(await screen.findByText("Changing to this plan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change to Starter" })).not.toBeInTheDocument();
    const starter = screen.getByLabelText("Starter plan");
    expect(within(starter).getByText("Changing to this plan")).toBeInTheDocument();
  });

  it("cycle-only pending change marks the current plan and blocks re-asking", async () => {
    state.current = activeSub({
      pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-growth",
      pendingPlanVersionId: "ver-growth", pendingPlanName: "Growth",
      pendingBillingCycle: 1, pendingChangeAtUtc: iso(10),
    });
    renderPage();
    const growth = await screen.findByLabelText("Growth plan");
    expect(within(growth).getByText("Your plan now")).toBeInTheDocument();
    expect(within(growth).getByText("Changing to this plan")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pay yearly" }));
    expect(screen.queryByRole("button", { name: "Change to yearly" })).not.toBeInTheDocument();
    // Other plans can still be chosen instead.
    expect(screen.getByRole("button", { name: "Change to Starter" })).toBeInTheDocument();
  });
});

describe("optional reason on cancel / plan change", () => {
  it("cancel sends the trimmed reason; the field resets on reopen", async () => {
    state.current = activeSub();
    renderPage();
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
    fireEvent.click(await screen.findByRole("button", { name: "Change to Starter" }));
    const field = await screen.findByLabelText(/Why are you changing\?/);
    expect(field).toHaveAttribute("maxlength", "500");
    fireEvent.change(field, { target: { value: "  Smaller shop now " } });
    fireEvent.click(screen.getByRole("button", { name: "Save plan change" }));
    await waitFor(() =>
      expect(state.calls.some((c) => c.path === "/subscription/plan-change" && c.method === "POST")).toBe(true),
    );
    expect(state.calls.find((c) => c.path === "/subscription/plan-change")?.body).toEqual({
      planVersionId: "ver-starter", billingCycle: 0, atNextRenewal: true, reason: "Smaller shop now",
    });
  });

  it("saved cancellation reason is shown back while cancellation stands", async () => {
    state.current = activeSub({ cancelAtUtc: iso(10), cancellationReason: "Shop is closing for winter" });
    renderPage();
    expect(await screen.findByText("Reason you gave")).toBeInTheDocument();
    expect(screen.getByText("Shop is closing for winter")).toBeInTheDocument();
  });

  it("reason is not shown when no cancellation stands", async () => {
    state.current = activeSub({ cancellationReason: "Old reason" });
    renderPage();
    expect(await screen.findByText(/Your plan: Growth/)).toBeInTheDocument();
    expect(screen.queryByText("Reason you gave")).not.toBeInTheDocument();
    expect(screen.queryByText("Old reason")).not.toBeInTheDocument();
  });
});

describe("current plan load failure keeps the rest of the page (Scenario L)", () => {
  it("bills/payments stay visible, no choose-plan, Try again recovers", async () => {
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
    // Sections that do not depend on the current plan still render,
    // one tab at a time; Pay a bill is the landing tab.
    expect(screen.getByText("How to pay your bill")).toBeInTheDocument();
    await openTab("Bills");
    expect(await screen.findByText("DK-9")).toBeInTheDocument();
    await openTab("Payments");
    expect(screen.getByText(/REF9/)).toBeInTheDocument();
    // Nothing implies there is no plan.
    expect(screen.queryByText("Your shop has no plan yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose Growth" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Choose a plan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "My plan" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Your plan:/)).not.toBeInTheDocument();
    // Retry recovers the full page.
    state.currentError = null;
    state.current = activeSub();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("tab", { name: "My plan" })).toBeInTheDocument();
    await openTab("My plan");
    expect(await screen.findByText(/Your plan: Growth/)).toBeInTheDocument();
    expect(screen.queryByText("We could not load your plan")).not.toBeInTheDocument();
  });
});

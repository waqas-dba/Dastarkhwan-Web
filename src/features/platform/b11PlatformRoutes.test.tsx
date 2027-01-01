import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DomainsPage from "./DomainsPage";
import DuesPage from "./DuesPage";
import ErasurePage from "./ErasurePage";
import InstructionsPage from "./InstructionsPage";
import OperationsPage from "./OperationsPage";
import PaymentsPage from "./PaymentsPage";
import SubscriptionsPage from "./SubscriptionsPage";
import UsersPage from "./UsersPage";

/**
 * B11 (UX-016): direct component tests for the eight platform routes that
 * had none after B4/B9 — domains, subscriptions, payments, dues,
 * instructions, users, operations, erasure. (Overview/tenants/audit are
 * in b9Platform.test.tsx; tenant detail, features, members, plans wizard
 * and platform login already had direct tests.)
 *
 * Mock-API component tests: the ./api module is stubbed, so these prove
 * FE wiring — money/lifecycle actions call the right endpoint function
 * with the right arguments, confirm gates hold, and permission gates
 * hide what a narrow role must not use. Backend contract/authorization
 * truth stays with the backend suites; nothing here proves the server
 * accepts these calls.
 */
const api = vi.hoisted(() => ({
  listAllPlatformDomains: vi.fn(),
  listDues: vi.fn(),
  listTenantSubscriptions: vi.fn(),
  getOperationsHealth: vi.fn(),
  listPendingPayments: vi.fn(),
  acceptPlanChange: vi.fn(),
  verifyPayment: vi.fn(),
  rejectPayment: vi.fn(),
  getPaymentInstructions: vi.fn(),
  savePaymentInstructions: vi.fn(),
  deletePaymentInstruction: vi.fn(),
  listUsers: vi.fn(),
  getPlatformMe: vi.fn(),
  getUser: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  listDeletionRequests: vi.fn(),
  executeDeletion: vi.fn(),
  resetUserMfa: vi.fn(),
  userMfaEnrollmentToken: vi.fn(),
  listTenants: vi.fn(),
  getTenant: vi.fn(),
  eraseTenantOrders: vi.fn(),
  listErasureLog: vi.fn(),
}));
vi.mock("./api", () => api);

let granted = new Set<string>();
vi.mock("./platformAccess", () => ({
  P: {
    tenantsPlatform: "tenants.platform",
    supportRead: "platform.support.read",
    usersCreate: "identity.users.create",
    usersUpdate: "identity.users.update",
    usersDelete: "identity.users.delete",
  },
  isGuid: (v: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim()) &&
    !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(v.trim()),
  usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
}));

const ADMIN = [
  "tenants.platform", "platform.support.read",
  "identity.users.create", "identity.users.update", "identity.users.delete",
];
const page = <T,>(items: T[], totalCount = items.length) =>
  ({ items, totalCount, page: 1, pageSize: 50 });

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/platform"]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const TENANT_ID = "11111111-2222-3333-4444-555555555555";
const tenant = {
  id: TENANT_ID, name: "Green Grocers", status: "Active",
  createdAt: "2026-11-01T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  granted = new Set(ADMIN);
  api.listAllPlatformDomains.mockResolvedValue(page([]));
  api.listDues.mockResolvedValue(page([]));
  api.listTenantSubscriptions.mockResolvedValue(page([]));
  api.getOperationsHealth.mockResolvedValue({
    outboxes: [], subscriptionLifecycle: { lastSweepSucceeded: true },
  });
  api.listPendingPayments.mockResolvedValue(page([]));
  api.acceptPlanChange.mockResolvedValue({});
  api.verifyPayment.mockResolvedValue({});
  api.rejectPayment.mockResolvedValue({});
  api.getPaymentInstructions.mockResolvedValue([]);
  api.savePaymentInstructions.mockResolvedValue(undefined);
  api.deletePaymentInstruction.mockResolvedValue({});
  api.listUsers.mockResolvedValue(page([]));
  api.getPlatformMe.mockResolvedValue({ id: "admin-self-id", email: "admin@dastarkhwan.pk" });
  api.listDeletionRequests.mockResolvedValue([]);
  api.createUser.mockResolvedValue({});
  api.updateUser.mockResolvedValue({});
  api.deleteUser.mockResolvedValue({});
  api.executeDeletion.mockResolvedValue({});
  api.resetUserMfa.mockResolvedValue({});
  api.userMfaEnrollmentToken.mockResolvedValue("tok-123");
  api.listTenants.mockResolvedValue(page([tenant]));
  api.getTenant.mockResolvedValue({ tenant, subscription: null, store: null });
  api.listErasureLog.mockResolvedValue([]);
  api.eraseTenantOrders.mockResolvedValue({
    tenantId: TENANT_ID, ordersAnonymised: 3, tableSessionsAnonymised: 1,
    erasedAtUtc: "2026-12-17T10:00:00Z",
  });
});

describe("platform domains (read-only oversight)", () => {
  it("maps numeric status honestly (verified is not live), marks main, links tenant, searches", async () => {
    api.listAllPlatformDomains.mockResolvedValue(page([
      { id: "d1", tenantId: TENANT_ID, tenantName: "Green Kitchen", storeId: "s1", storeSlug: "green", host: "shop.green.example", status: 1, isPrimary: false, createdAtUtc: "2026-12-01T00:00:00Z", verifiedAtUtc: "2026-12-02T00:00:00Z" },
      { id: "d2", tenantId: TENANT_ID, tenantName: "Green Kitchen", storeId: "s1", storeSlug: "green", host: "green.example", status: 2, isPrimary: true, createdAtUtc: "2026-12-01T00:00:00Z" },
      { id: "d3", tenantId: TENANT_ID, storeId: "s2", storeSlug: "blue", host: "blue.example", status: 0, isPrimary: false, createdAtUtc: "2026-12-03T00:00:00Z" },
    ]));
    wrap(<DomainsPage />);
    expect((await screen.findAllByText("shop.green.example")).length).toBe(2); // table+card twin
    expect(screen.getAllByText("Green Kitchen").length).toBe(4); // 2 domains x table+card twin (DS-11c)
    expect(screen.getAllByText("Verified — not main yet").length).toBe(2);
    expect(screen.getAllByText("Main address (active)").length).toBe(2);
    expect(screen.getAllByText("Waiting for DNS proof").length).toBe(2);
    expect(screen.getAllByText("Main").length).toBe(2);
    expect(screen.getAllByRole("link")[0]!.getAttribute("href")).toBe(`/platform/tenants/${TENANT_ID}?tab=business`);
    fireEvent.change(screen.getByLabelText("Search domains"), { target: { value: "blue" } });
    expect(screen.getAllByText("blue.example").length).toBe(2);
    expect(screen.queryAllByText("green.example")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Search domains"), { target: { value: "zzz" } });
    expect(screen.getByText("No domains match your search.")).toBeTruthy();
  });

  it("empty and error states are honest, never a blank table", async () => {
    wrap(<DomainsPage />);
    expect(await screen.findByText("No custom domains yet.")).toBeTruthy();
  });

  it("load failure shows could-not-load with retry", async () => {
    api.listAllPlatformDomains.mockRejectedValue(new Error("boom"));
    wrap(<DomainsPage />);
    expect(await screen.findByText(/Could not load domains/)).toBeTruthy();
  });
});

describe("platform subscriptions (money list)", () => {
  const sub = (over: Record<string, unknown>) => ({
    id: "s1", tenantId: TENANT_ID, planId: "p1", planVersionId: "v1",
    planName: "Starter", planVersion: 2, status: 2, billingCycle: 0,
    agreedPrice: 1500, currency: "PKR", startsAtUtc: "2026-12-01",
    currentPeriodEndsAtUtc: "2026-12-31T00:00:00Z", graceExtensionDays: 0,
    entitlements: [], tenantName: "Green Grocers", ...over,
  });

  it("shows plan, plain status, price per period and pending change; filter works", async () => {
    api.listTenantSubscriptions.mockResolvedValue(page([
      sub({ pendingPlanName: "Growth" }),
      sub({ id: "s2", status: 1, billingCycle: 1, agreedPrice: 15000, tenantName: "Blue Bakery", trialEndsAtUtc: "2026-12-25T00:00:00Z" }),
    ]));
    wrap(<SubscriptionsPage />);
    expect((await screen.findAllByText("Green Grocers")).length).toBe(2); // table+card twin
    expect(screen.getAllByText("Active").length).toBe(2); // table/card badges (filter dropdown closed)
    expect(screen.getAllByText(/1,500/).length).toBe(2);
    expect(screen.getAllByText("per month (30 days)").length).toBe(1); // table node; card line combines plan/cycle/price
    expect(screen.getAllByText("Changing to Growth at renewal").length).toBe(1); // table node; card appends it to the period line
    expect(screen.getAllByText("Free trial").length).toBe(2); // table/card badges (filter dropdown closed)
    expect(screen.getAllByText(/Trial ends/).length).toBe(2);
    expect(screen.getAllByText("per year (365 days)").length).toBe(1);
    fireEvent.click(screen.getByLabelText("Filter by status"));
    fireEvent.click(screen.getByRole("option", { name: "Free trial" }));
    expect(screen.queryAllByText("Green Grocers")).toHaveLength(0);
    expect(screen.getAllByText("Blue Bakery").length).toBe(2);
    fireEvent.click(screen.getByLabelText("Filter by status"));
    fireEvent.click(screen.getByRole("option", { name: "Paused" }));
    expect(screen.getByText("No subscriptions with this status")).toBeTruthy();
  });

  it("zero-due upgrade reads waiting for acceptance, not changing at renewal", async () => {
    api.listTenantSubscriptions.mockResolvedValue(page([
      sub({
        pendingPlanName: "Growth", pendingPlanChangeStatus: "Pending",
        pendingChangeDirection: "Upgrade",
        pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
        pendingChangeAmountOutstanding: 0,
        pendingChangeAwaitingAdminAcceptance: true,
      }),
    ]));
    wrap(<SubscriptionsPage />);
    expect((await screen.findAllByText(/waiting for acceptance/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Changing to Growth at renewal/)).toBeNull();
  });

  it("without support-read the tenant name is plain text, not a link", async () => {
    granted = new Set([]);
    api.listTenantSubscriptions.mockResolvedValue(page([sub({})]));
    wrap(<SubscriptionsPage />);
    expect((await screen.findAllByText("Green Grocers")).length).toBe(2); // table+card twin
    expect(screen.queryByRole("link", { name: "Green Grocers" })).toBeNull();
  });
});

describe("platform dues (money to chase)", () => {
  it("totals per currency, overdue badge, partial payment, WhatsApp reminder opens owner link", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    api.listDues.mockResolvedValue(page([
      { tenantId: TENANT_ID, tenantName: "Green Grocers", invoiceId: "i1", invoiceNumber: "INV-1", purpose: "Renewal", issuedAtUtc: "2026-12-01", dueAtUtc: "2026-12-15", currency: "PKR", total: 2000, paid: 500, amountDue: 1500, isOverdue: true, daysOverdue: 2, ownerWhatsAppUrl: "https://wa.me/923001234567?text=due" },
      { tenantId: TENANT_ID, tenantName: "Blue Bakery", invoiceId: "i2", invoiceNumber: "INV-2", purpose: "Initial", issuedAtUtc: "2026-12-10", dueAtUtc: "2026-12-24", currency: "PKR", total: 1000, paid: 0, amountDue: 1000, isOverdue: false, daysOverdue: 0 },
    ]));
    wrap(<DuesPage />);
    expect(await screen.findByText(/2 open · Rs 2,500 outstanding/)).toBeTruthy();
    expect(screen.getByText(/2,500/)).toBeTruthy(); // 1500 + 1000 outstanding
    // Mobile cards + desktop table both render (CSS shows one), so
    // row assertions scope to the table.
    const table = within(screen.getByRole("table"));
    expect(table.getByText(/Plan bill — renewal/)).toBeTruthy();
    expect(table.getByText(/Plan bill — first/)).toBeTruthy();
    expect(table.getByText("2 days")).toBeTruthy();
    expect(table.getByText("Not yet")).toBeTruthy();
    expect(table.getByText(/500.*paid/)).toBeTruthy();
    // Only the row with an owner link gets a reminder button.
    const buttons = table.getAllByRole("button", { name: /Send reminder on WhatsApp/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(open).toHaveBeenCalledWith("https://wa.me/923001234567?text=due", "_blank", "noopener,noreferrer");
    open.mockRestore();
  });

  it("empty state says every tenant is paid up", async () => {
    wrap(<DuesPage />);
    expect(await screen.findByText("No dues")).toBeTruthy();
  });
});

describe("platform payments review (verify / reject money)", () => {
  const payment = {
    id: "pay1", invoiceId: "i1", amount: 1500, currency: "PKR",
    method: "BankTransfer", reference: "REF-9", paidAtUtc: "2026-12-16",
    status: 0, submittedAtUtc: "2026-12-16T10:00:00Z", remarks: "sent",
    tenantId: TENANT_ID, tenantName: "Green Grocers",
    invoiceNumber: "INV-1", planName: "Starter", proofUrl: null,
    senderName: "Ahmed Khan", senderMobile: "+923001234567",
    submissionReference: "PAY-ABC123DEF456",
  };

  it("verify confirm names amount + tenant and calls verifyPayment with trimmed note", async () => {
    api.listPendingPayments.mockResolvedValue(page([payment]));
    wrap(<PaymentsPage />);
    expect((await screen.findAllByText(/Ahmed Khan/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/PAY-ABC123DEF456/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Pending \/ under review: 1/)).toBeTruthy();
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Verify/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/1,500/)).toBeTruthy();
    expect(within(dialog).getByText(/Green Grocers/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Note/), { target: { value: "  seen in bank  " } });
    const confirmBtn = within(dialog).getByRole("button", { name: "Confirm payment" });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText(/I checked our account/));
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(api.verifyPayment).toHaveBeenCalledWith("pay1", "seen in bank"));
    expect(await screen.findByText(/Payment confirmed/)).toBeTruthy();
    expect(api.rejectPayment).not.toHaveBeenCalled();
  });

  it("reject is blocked until a reason is written, then calls rejectPayment", async () => {
    api.listPendingPayments.mockResolvedValue(page([payment]));
    wrap(<PaymentsPage />);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Reject/ }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Reject payment" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Reason for rejecting/), {
      target: { value: "Money did not arrive" },
    });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.rejectPayment).toHaveBeenCalledWith("pay1", "Money did not arrive"));
    expect(await screen.findByText(/Payment rejected/)).toBeTruthy();
  });

  it("ask for corrected details maps to reject-with-reason, labelled clearly", async () => {
    api.listPendingPayments.mockResolvedValue(page([payment]));
    api.rejectPayment.mockResolvedValue({ ...payment, verifiedByName: "Admin One", verifiedAtUtc: "2026-12-16T11:00:00Z" });
    wrap(<PaymentsPage />);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Ask for corrected details/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/marks the payment not accepted/)).toBeTruthy();
    const submit = within(dialog).getByRole("button", { name: "Send correction request" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/What must they correct/), {
      target: { value: "Transaction ID is wrong" },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.rejectPayment).toHaveBeenCalledWith("pay1", "Transaction ID is wrong"));
    expect(await screen.findByText(/Corrected details requested/)).toBeTruthy();
    expect(screen.getByText(/checked by Admin One/)).toBeTruthy();
  });

  it("a refused verify surfaces the error and keeps the queue", async () => {
    api.listPendingPayments.mockResolvedValue(page([payment]));
    api.verifyPayment.mockRejectedValue(new Error("already decided"));
    wrap(<PaymentsPage />);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Verify/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/I checked our account/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    // Queue row stays behind the dialog (cards + table both render).
    expect(screen.getAllByText("Green Grocers").length).toBe(2); // table+card twin
  });

  it("plan-change row: from→to, due/paid/balance, accept & start plan", async () => {
    const upgrade = {
      ...payment, purpose: "PlanChange", amount: 1500,
      currentPlanName: "Basic", pendingPlanName: "Premium", planName: "Premium",
      invoiceTotal: 1500, invoiceOutstanding: 1500, amountDue: 1500,
      amountPaid: 0, balance: 1500,
    };
    api.listPendingPayments.mockResolvedValue(page([upgrade]));
    api.verifyPayment.mockResolvedValue({ ...upgrade, verifiedByName: "Admin One", verifiedAtUtc: "2026-12-16T11:00:00Z" });
    wrap(<PaymentsPage />);
    expect((await screen.findAllByText(/Basic → Premium/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/difference due/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/balance/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Ahmed Khan/).length).toBeGreaterThan(0);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Accept payment & start plan/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/starts the new plan now/)).toBeTruthy();
    expect(within(dialog).getByText(/no way to start it without verified full payment/i)).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText(/I checked our account/));
    fireEvent.click(within(dialog).getByRole("button", { name: /Accept payment & start plan/ }));
    await waitFor(() => expect(api.verifyPayment).toHaveBeenCalledWith("pay1", ""));
    expect(await screen.findByText(/Premium starts now/)).toBeTruthy();
  });

  it("plan-change part payment: accept does not start the new plan", async () => {
    const part = {
      ...payment, purpose: "PlanChange", amount: 1000,
      currentPlanName: "Basic", pendingPlanName: "Premium", planName: "Premium",
      invoiceTotal: 1500, invoiceOutstanding: 1500, amountDue: 1500,
      amountPaid: 0, balance: 1500,
    };
    api.listPendingPayments.mockResolvedValue(page([part]));
    wrap(<PaymentsPage />);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Accept part payment/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/does NOT start yet/)).toBeTruthy();
    expect(within(dialog).getAllByText(/current plan keeps working normally/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/Accepting this part payment does not start the new plan/)).toBeTruthy();
  });

  it("zero-due upgrade queue: accept plan change starts the new plan", async () => {
    api.listTenantSubscriptions.mockResolvedValue(page([{
      id: "s1", tenantId: TENANT_ID, tenantName: "Green Grocers",
      planName: "Basic", pendingPlanName: "Premium",
      pendingPlanChangeStatus: "Pending", pendingChangeDirection: "Upgrade",
      pendingChangeCurrentPrice: 2000, pendingChangeNewPrice: 5000,
      pendingChangeDaysLeft: 1, pendingChangeDaysInPeriod: 30,
      pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 0,
      pendingChangeAwaitingAdminAcceptance: true,
      currency: "PKR", currentPeriodEndsAtUtc: "2027-01-28T00:00:00Z",
      status: 2, billingCycle: 0, agreedPrice: 2000, entitlements: [],
    }]));
    api.acceptPlanChange.mockResolvedValue({
      planName: "Premium", currentPeriodEndsAtUtc: "2027-01-28T00:00:00Z",
    });
    wrap(<PaymentsPage />);
    expect(await screen.findByText(/Plan changes waiting for acceptance \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Basic → Premium/)).toBeTruthy();
    expect(screen.getByText(/balance/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Accept plan change/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Nothing is outstanding/)).toBeTruthy();
    expect(within(dialog).getByText(/Acceptance cannot replace/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /Accept plan change/ }));
    await waitFor(() => expect(api.acceptPlanChange).toHaveBeenCalledWith(TENANT_ID, ""));
    expect(await screen.findByText(/Plan change accepted — Premium starts now/)).toBeTruthy();
  });

  it("accept refusal (409 outstanding) stays in the dialog", async () => {
    api.listTenantSubscriptions.mockResolvedValue(page([{
      id: "s1", tenantId: TENANT_ID, tenantName: "Green Grocers",
      planName: "Basic", pendingPlanName: "Premium",
      pendingPlanChangeStatus: "Pending", pendingChangeDirection: "Upgrade",
      pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 0,
      pendingChangeAwaitingAdminAcceptance: true,
      currency: "PKR", currentPeriodEndsAtUtc: "2027-01-28T00:00:00Z",
      status: 2, billingCycle: 0, agreedPrice: 2000, entitlements: [],
    }]));
    api.acceptPlanChange.mockRejectedValue(
      new Error("The upgrade difference is not fully verified yet: Rs 500 is still owed."),
    );
    wrap(<PaymentsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Accept plan change/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Accept plan change/ }));
    expect(await within(dialog).findByText(/still owed/)).toBeTruthy();
  });

  it("empty queue is honest", async () => {
    wrap(<PaymentsPage />);
    expect(await screen.findByText("No payments waiting")).toBeTruthy();
  });

  it("deep link jumps once; a poll refresh does not fight the admin's page", async () => {
    const rows = Array.from({ length: 51 }, (_, i) => ({
      ...payment, id: `pay${i}`, reference: `REF-${i}`,
    }));
    api.listPendingPayments.mockResolvedValue(page(rows));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/platform/money?payment=pay50"]}>
          <PaymentsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Jumped to page 2 where pay50 lives.
    expect((await screen.findAllByText("REF-50")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect((await screen.findAllByText("REF-0")).length).toBeGreaterThan(0);
    // Poll/refresh: a new submission shifts pay50's index; the page
    // must stay where the admin put it.
    api.listPendingPayments.mockResolvedValue(
      page([{ ...payment, id: "pay-new", reference: "REF-NEW" }, ...rows]),
    );
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    expect((await screen.findAllByText("REF-NEW")).length).toBeGreaterThan(0);
    expect(screen.queryByText("REF-50")).toBeNull();
    // 51 rows render as mobile cards + desktop table; jsdom role
    // queries over that DOM need more than the default 5s on slow CI.
  }, 20000);
});

describe("platform payment instructions (where tenants send money)", () => {
  const row = {
    id: "ins1", method: "BankTransfer", accountTitle: "Dastarkhwan",
    accountNumber: "PK00TEST123", instructions: "Use your invoice number", active: true,
  };

  it("existing row: method locked, save sends the edited rows", async () => {
    api.getPaymentInstructions.mockResolvedValue([row]);
    wrap(<InstructionsPage />);
    const method = await screen.findByLabelText("Method");
    expect((method as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Account number"), { target: { value: "PK00NEW456" } });
    fireEvent.click(screen.getByRole("button", { name: "Save instructions" }));
    await waitFor(() => expect(api.savePaymentInstructions).toHaveBeenCalledTimes(1));
    expect(api.savePaymentInstructions.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ id: "ins1", method: "BankTransfer", accountNumber: "PK00NEW456" }),
    ]);
    expect(await screen.findByText("Payment instructions saved.")).toBeTruthy();
  });

  it("blank title/number blocks save; hiding flips active=false", async () => {
    api.getPaymentInstructions.mockResolvedValue([row]);
    wrap(<InstructionsPage />);
    await screen.findByLabelText("Method");
    fireEvent.click(screen.getByRole("switch", { name: /Shown to tenants/ }));
    expect(screen.getByText("Hidden from tenants")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Account title"), { target: { value: "  " } });
    expect((screen.getByRole("button", { name: "Save instructions" }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.savePaymentInstructions).not.toHaveBeenCalled();
  });

  it("delete needs the confirm and calls deletePaymentInstruction", async () => {
    api.getPaymentInstructions.mockResolvedValue([row]);
    wrap(<InstructionsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete instruction" }));
    await waitFor(() => expect(api.deletePaymentInstruction).toHaveBeenCalledWith("ins1"));
    expect(await screen.findByText("Payment instruction deleted.")).toBeTruthy();
  });

  it("add account offers only unused methods (one per method)", async () => {
    api.getPaymentInstructions.mockResolvedValue([row]);
    wrap(<InstructionsPage />);
    await screen.findByLabelText("Method");
    fireEvent.click(screen.getByRole("button", { name: /Add account/ }));
    const selects = screen.getAllByLabelText("Method") as HTMLButtonElement[];
    expect(selects).toHaveLength(2);
    expect(selects[1]!.disabled).toBe(false);
    fireEvent.click(selects[1]!);
    const bankOption = screen.getByRole("option", { name: /Bank/ });
    expect(bankOption.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("platform operations health", () => {
  it("failed outbox + failed sweep reads Needs attention with counts, never Healthy", async () => {
    api.getOperationsHealth.mockResolvedValue({
      outboxes: [
        { module: "Orders", pendingCount: 4, failedCount: 2 },
        { module: "Subscription", pendingCount: 0, failedCount: 0 },
      ],
      subscriptionLifecycle: {
        lastSweepAtUtc: "2026-12-17T09:00:00Z", lastProcessedCount: 12,
        lastSweepSucceeded: false, lastFailureKind: "timeout",
      },
    });
    wrap(<OperationsPage />);
    expect(await screen.findByText("Needs attention")).toBeTruthy();
    expect(screen.getByText(/4 message\(s\) waiting/)).toBeTruthy();
    expect(screen.getByText(/2 failed/)).toBeTruthy();
    expect(screen.getByText("Orders")).toBeTruthy();
    expect(screen.getByText(/Failed \(timeout\)/)).toBeTruthy();
    expect(screen.queryByText("Healthy")).toBeNull();
  });

  it("no sweep yet is a warning, and refresh refetches", async () => {
    api.getOperationsHealth.mockResolvedValue({
      outboxes: [], subscriptionLifecycle: {},
    });
    wrap(<OperationsPage />);
    expect(await screen.findByText("No sweep yet in this process")).toBeTruthy();
    expect(screen.getByText("None yet in this process")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.getOperationsHealth).toHaveBeenCalledTimes(2));
  });

  it("load failure is could-not-load, never zero/healthy", async () => {
    api.getOperationsHealth.mockRejectedValue(new Error("down"));
    wrap(<OperationsPage />);
    expect(await screen.findByText(/Health could not be loaded/)).toBeTruthy();
    expect(screen.queryByText("Healthy")).toBeNull();
  });
});

describe("platform users (lifecycle + MFA + permission gates)", () => {
  const user = {
    id: "u9", email: "staff@example.com", mobile: "03001234567",
    displayName: "Staff One", isActive: true, emailConfirmed: true,
    mfaEnrolled: true, isPlatformMember: true, createdAt: "2026-11-01T00:00:00Z",
  };

  it("read-only role: no create/edit/MFA/deactivate/delete controls", async () => {
    granted = new Set([]);
    api.listUsers.mockResolvedValue(page([user]));
    wrap(<UsersPage />);
    const table = within(await screen.findByRole("table"));
    expect(table.getByText("Staff One")).toBeTruthy();
    expect(table.getByText("Read only")).toBeTruthy();
    for (const name of [/New user/, /Edit/, /Enrollment token/, /Reset authenticator/, /Deactivate/, /Delete/])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("search + status filter go to the server query", async () => {
    api.listUsers.mockResolvedValue(page([user]));
    wrap(<UsersPage />);
    await screen.findAllByText("Staff One");
    fireEvent.change(screen.getByLabelText("Search users"), { target: { value: "staff@" } });
    await waitFor(() =>
      expect(api.listUsers).toHaveBeenCalledWith(
        expect.objectContaining({ search: "staff@", page: 1, pageSize: 50 })));
    fireEvent.change(screen.getByLabelText("Filter by account status"), { target: { value: "deactivated" } });
    await waitFor(() =>
      expect(api.listUsers).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: false })));
  });

  it("deactivate needs confirm naming the email, then updateUser isActive=false", async () => {
    api.listUsers.mockResolvedValue(page([user]));
    wrap(<UsersPage />);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/staff@example\.com/)).toBeTruthy();
    expect(api.updateUser).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(api.updateUser).toHaveBeenCalledWith("u9", { isActive: false }));
  });

  it("MFA reset confirm + enrollment token shown for platform member only", async () => {
    api.listUsers.mockResolvedValue(page([
      user,
      { ...user, id: "u10", email: "owner@example.com", displayName: "Owner", isPlatformMember: false, mfaEnrolled: false },
    ]));
    wrap(<UsersPage />);
    const table = within(await screen.findByRole("table"));
    expect(table.getByText("Staff One")).toBeTruthy();
    // Non-member row gets no MFA controls: exactly one of each (table).
    expect(table.getAllByRole("button", { name: /Reset authenticator/ })).toHaveLength(1);
    fireEvent.click(table.getByRole("button", { name: /Enrollment token/ }));
    expect(await screen.findByText("tok-123")).toBeTruthy();
    expect(api.userMfaEnrollmentToken).toHaveBeenCalledWith("u9");
    fireEvent.click(screen.getByRole("button", { name: "Close and hide" }));
    fireEvent.click(table.getByRole("button", { name: /Reset authenticator/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset authenticator" }));
    await waitFor(() => expect(api.resetUserMfa).toHaveBeenCalledWith("u9"));
  });

  it("create user validates mobile + password before calling createUser", async () => {
    wrap(<UsersPage />);
    fireEvent.click(await screen.findByRole("button", { name: "New user" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "Create user" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: "new@example.com" } });
    fireEvent.change(within(dialog).getByLabelText(/^Mobile/), { target: { value: "0300 1234567" } });
    fireEvent.change(within(dialog).getByLabelText(/^Password/), { target: { value: "short" } });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Password/), { target: { value: "long-enough-10" } });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(api.createUser).toHaveBeenCalledWith({
        email: "new@example.com", password: "long-enough-10",
        mobile: "0300 1234567", displayName: undefined,
      }));
  });

  it("deletion request names the person; execute needs confirm + delete permission", async () => {
    api.listDeletionRequests.mockResolvedValue([
      { id: "dr1", userId: "u9", status: 0, requestedAtUtc: "2026-12-16T00:00:00Z" },
    ]);
    api.getUser.mockResolvedValue(user);
    wrap(<UsersPage />);
    expect(await screen.findByText(/Staff One/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Carry out deletion" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Staff One \(staff@example\.com\)/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(api.executeDeletion).toHaveBeenCalledWith("u9"));
  });

  it("without users.delete a deletion request only waits", async () => {
    granted = new Set(["identity.users.update"]);
    api.listDeletionRequests.mockResolvedValue([
      { id: "dr1", userId: "u9", status: 0, requestedAtUtc: "2026-12-16T00:00:00Z" },
    ]);
    api.getUser.mockResolvedValue(user);
    wrap(<UsersPage />);
    expect(await screen.findByText("Waiting")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Carry out deletion" })).toBeNull();
  });
});

describe("platform erasure (danger zone identity gates)", () => {
  it("search-pick path: continue blocked until picked; typed ERASE confirm names the business", async () => {
    wrap(<ErasurePage />);
    const cont = screen.getByRole("button", { name: "Continue to confirmation" });
    expect((cont as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Customer request" } });
    expect((cont as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Business whose customer details/), {
      target: { value: "Green" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Green Grocers/ }));
    expect((cont as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cont);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Remove customer details for "Green Grocers"/)).toBeTruthy();
    expect(within(dialog).getByText(/Reason recorded: "Customer request"/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "Remove customer details" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Type/), { target: { value: "ERASE" } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(api.eraseTenantOrders).toHaveBeenCalledWith({
        tenantId: TENANT_ID, reason: "Customer request",
      }));
    expect(await screen.findByText(/removed from 3 order\(s\) and 1 table session\(s\)/)).toBeTruthy();
    expect(screen.getByText(/Order totals and payment records were kept/)).toBeTruthy();
  });

  it("support-read fallback: pasted id must resolve to a named business before continuing", async () => {
    granted = new Set(["platform.support.read"]);
    wrap(<ErasurePage />);
    const cont = screen.getByRole("button", { name: "Continue to confirmation" });
    fireEvent.change(screen.getByLabelText(/Tenant ID/), { target: { value: "not-an-id" } });
    expect(screen.getByText("That is not a tenant id.")).toBeTruthy();
    expect((cont as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Customer request" } });
    fireEvent.change(screen.getByLabelText(/Tenant ID/), { target: { value: TENANT_ID } });
    expect(await screen.findByText("Green Grocers")).toBeTruthy();
    await waitFor(() => expect((cont as HTMLButtonElement).disabled).toBe(false));
    expect(api.getTenant).toHaveBeenCalledWith(TENANT_ID);
  });

  it("support-read fallback: unknown id keeps erasure blocked", async () => {
    granted = new Set(["platform.support.read"]);
    api.getTenant.mockRejectedValue(new Error("404"));
    wrap(<ErasurePage />);
    fireEvent.change(screen.getByLabelText(/Tenant ID/), { target: { value: TENANT_ID } });
    expect(await screen.findByText(/Erasure stays blocked/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Continue to confirmation" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("neither search nor support-read: identity-not-checked warning is explicit", async () => {
    granted = new Set([]);
    wrap(<ErasurePage />);
    expect(screen.getByText(/identity cannot be checked on this screen/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Customer request" } });
    fireEvent.change(screen.getByLabelText(/Tenant ID/), { target: { value: TENANT_ID } });
    const cont = screen.getByRole("button", { name: "Continue to confirmation" });
    expect((cont as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cont);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/identity NOT checked on this screen/)).toBeTruthy();
    expect(api.eraseTenantOrders).not.toHaveBeenCalled();
  });
});

describe("payments queue Phase 3 (refresh / deep link / quantified confirm)", () => {
  const payment = {
    id: "pay1", invoiceId: "i1", amount: 500, currency: "PKR",
    method: "BankTransfer", reference: "REF-9", paidAtUtc: "2026-12-16",
    status: 0, submittedAtUtc: "2026-12-16T10:00:00Z", remarks: null,
    tenantId: TENANT_ID, tenantName: "Green Grocers",
    invoiceNumber: "INV-1", planName: "Starter", proofUrl: null,
    senderName: "Ahmed Khan", senderMobile: "+923001234567",
    submissionReference: "PAY-ABC123DEF456",
    invoiceTotal: 1500, invoiceOutstanding: 1500, purpose: "Renewal",
  };

  it("refresh button + waiting count, never a false zero on load failure", async () => {
    api.listPendingPayments.mockRejectedValue(new Error("down"));
    wrap(<PaymentsPage />);
    expect(await screen.findByText(/Payment count could not be loaded/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Refresh/ })).toBeTruthy();
    expect(screen.queryByText(/0 payment\(s\) waiting/)).toBeNull();
  });

  it("exact deep link highlights the payment; missing link is honest", async () => {
    api.listPendingPayments.mockResolvedValue(page([payment]));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/platform/money?payment=pay1"]}>
          <PaymentsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findAllByText(/Opened from link/)).length).toBeGreaterThan(0);
  });

  it("confirm dialog quantifies remaining balance for a part payment", async () => {
    api.listPendingPayments.mockResolvedValue(page([payment]));
    wrap(<PaymentsPage />);
    fireEvent.click(within(await screen.findByRole("table")).getByRole("button", { name: /Verify/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Still owed on this bill before confirming/)).toBeTruthy();
    expect(within(dialog).getByText(/will still be owed/)).toBeTruthy();
    expect(within(dialog).getByText(/does not activate the plan/)).toBeTruthy();
  });
});

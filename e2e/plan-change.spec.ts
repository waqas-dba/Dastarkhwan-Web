import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

/**
 * Plan change (owner-approved 2027-01-01, MOCK API — labelled
 * evidence, not a real-backend proof): upgrade pays only the
 * difference for the days left, shop keeps working on the current
 * plan while pending, admin accepts payment & starts the plan.
 * Screenshots only when PLAN_CHANGE_SHOTS=1, into the goal files.
 */
async function shot(page: Page, name: string) {
  if (process.env.PLAN_CHANGE_SHOTS !== "1") return;
  const width = page.viewportSize()?.width ?? 0;
  const kind = width <= 480 ? "phone" : "desktop";
  await page.screenshot({
    path: `../../goals/dastarkhwan-plan-bills/files/screenshots-plan-change/${kind}-${name}-mock.png`,
    fullPage: true,
  });
}

const day = 86_400_000;
const iso = (offset: number) => new Date(Date.now() + offset * day).toISOString();
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const pageOf = (items: unknown[]) => ({ items, totalCount: items.length, page: 1, pageSize: 20 });

const BASIC = {
  id: "sub1", planId: "plan-basic", planVersionId: "ver-basic", planName: "Basic",
  planVersion: 1, status: "Active", billingCycle: 0, agreedPrice: 2000, currency: "PKR",
  startsAtUtc: iso(-15), currentPeriodEndsAtUtc: iso(15), graceExtensionDays: 0,
  entitlements: [{ featureKey: "store.max_branches", numericValue: 1 }],
};
const PLANS = [
  {
    id: "plan-basic", code: "BASIC", name: "Basic", monthlyPrice: 2000, annualPrice: 20000,
    currency: "PKR", publishedVersionId: "ver-basic",
    entitlements: [{ featureKey: "store.max_branches", numericValue: 1 }],
  },
  {
    id: "plan-premium", code: "PREMIUM", name: "Premium", monthlyPrice: 5000, annualPrice: 50000,
    currency: "PKR", publishedVersionId: "ver-premium",
    entitlements: [{ featureKey: "store.max_branches", numericValue: 3 }],
  },
];
// Exact SubscriptionSummaryDto fields (BE 38b808b) — no nested
// calculation object exists on the wire.
const CALC = {
  pendingChangeCurrentPrice: 2000, pendingChangeNewPrice: 5000,
  pendingChangeDaysLeft: 15, pendingChangeDaysInPeriod: 30,
  pendingChangeAmountDue: 1500, pendingChangeAmountPaid: 0,
  pendingChangeAmountOutstanding: 1500,
  pendingChangeAwaitingAdminAcceptance: false,
  pendingChangeImpact: [
    { featureKey: "store.max_branches", label: "Branches", currentUsage: 1, newLimit: 3, unlimited: false, overLimit: false },
  ],
};
const UPGRADE_BILL = {
  id: "inv-up", number: "UP-1", issuedAtUtc: iso(0), dueAtUtc: iso(15),
  periodStartUtc: iso(-15), periodEndUtc: iso(15), currency: "PKR",
  subtotal: 1500, total: 1500, paid: 0, outstanding: 1500, status: "Issued",
  purpose: "PlanChange", lines: [],
};

test("owner: upgrade difference, pay, pending — shop keeps working (mock)", async ({ page }) => {
  const world = b11World();
  world.subscription = { ...BASIC };
  world.invoices = [];
  await mockApi(page, {
    permissions: ["subscription.view", "subscription.manage", "subscription.payments.submit"],
    placedOrders: [],
    b11: world,
  });
  let pending = false;
  await page.route("**/subscription/plans*", (route) => route.fulfill(json(pageOf(PLANS))));
  await page.route("**/subscription/current", (route) =>
    route.fulfill(json(pending
      ? {
          ...BASIC, pendingPlanChangeStatus: "Pending", pendingPlanId: "plan-premium",
          pendingPlanName: "Premium", pendingBillingCycle: 0, pendingChangeAtUtc: iso(15),
          pendingChangeDirection: "Upgrade", pendingChangePrice: 5000,
          ...CALC,
        }
      : BASIC)),
  );
  await page.route("**/subscription/invoices*", (route) =>
    route.fulfill(json(pageOf(pending ? [UPGRADE_BILL] : []))),
  );
  await page.route("**/subscription/plan-change", (route) => {
    pending = true;
    return route.fulfill(json({
      ...BASIC, pendingPlanChangeStatus: "Pending", pendingPlanName: "Premium",
      pendingChangeDirection: "Upgrade", ...CALC,
    }));
  });

  await page.goto(`/login?returnTo=${encodeURIComponent("/app/subscription")}`);
  await signIn(page);
  await page.getByRole("tab", { name: /Plan details/ }).click();
  await page.getByRole("button", { name: "Change to Premium" }).click();
  await expect(page.getByText("Upgrade to Premium?")).toBeVisible();
  await expect(page.getByText(/You pay only the difference for the days left/)).toBeVisible();
  // Dialog estimate is date-dependent (days left / days in the
  // current month); the server bill below is the exact Rs 1,500.
  await expect(page.getByRole("dialog").getByText(/1,[0-9]{3}/).first()).toBeVisible();
  await expect(page.getByText(/keeps working on Basic/).first()).toBeVisible();
  await expect(page.getByText(/Renewal date stays/).first()).toBeVisible();
  await expect(page.getByText(/restricted/)).toHaveCount(0);
  await shot(page, "owner-upgrade-confirm");
  await page.getByRole("button", { name: "Ask for upgrade" }).click();
  await expect(page.getByText(/Upgrade asked for/)).toBeVisible();
  await expect(page.getByText(/working normally on Basic/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Cancel upgrade/ })).toBeVisible();
  await shot(page, "owner-upgrade-pending");

  // Pay the difference bill with sender + mobile + transaction ID.
  await page.getByRole("button", { name: /See how to pay/ }).first().click();
  await expect(page.getByLabel("Which bill?")).toHaveAttribute("value", "inv-up");
  await page.getByLabel("Transaction ID").fill("TID-E2E-1");
  await page.getByLabel("Sender name").fill("Ahmed Khan");
  await page.getByLabel("Sender mobile number").fill("0300 1234567");
  await shot(page, "owner-upgrade-pay");
  await page.getByRole("button", { name: /Submit details/ }).click();
  await expect(page.getByText(/Payment details submitted/)).toBeVisible();
  await expect(page.getByText(/Under review/).first()).toBeVisible();
  await shot(page, "owner-upgrade-under-review");
});

test("admin: plan-change queue, accept payment & start plan (mock)", async ({ page }) => {
  await mockApi(page, {
    permissions: [],
    placedOrders: [],
    platformPermissions: ["platform.subscriptions.manage", "platform.support.read", "tenants.platform"],
  });
  const payment = {
    id: "pay1", invoiceId: "inv-up", amount: 1500, currency: "PKR",
    method: "BankTransfer", reference: "TID-E2E-1", paidAtUtc: iso(0),
    status: 0, submittedAtUtc: new Date().toISOString(), remarks: null,
    tenantId: "11111111-2222-3333-4444-555555555555", tenantName: "Khan Foods",
    invoiceNumber: "UP-1", planName: "Premium", purpose: "PlanChange",
    currentPlanName: "Basic", pendingPlanName: "Premium",
    invoiceTotal: 1500, invoiceOutstanding: 1500, amountDue: 1500,
    amountPaid: 0, balance: 1500, proofUrl: null,
    senderName: "Ahmed Khan", senderMobile: "+923001234567",
    submissionReference: "PAY-111111112222",
  };
  let decided = false;
  await page.route("**/platform/subscriptions/payments/pending*", (route) =>
    route.fulfill(json(pageOf(decided ? [] : [payment]))),
  );
  await page.route("**/platform/subscriptions/payments/pay1/verify", (route) => {
    decided = true;
    return route.fulfill(json({ ...payment, status: 1, verifiedByName: "Admin One", verifiedAtUtc: new Date().toISOString() }));
  });
  await page.route("**/platform/subscriptions/?*", (route) =>
    route.fulfill(json(pageOf([{
      id: "sub1", tenantId: payment.tenantId, tenantName: "Khan Foods",
      planName: "Basic", pendingPlanName: "Premium",
      pendingPlanChangeStatus: "Pending", pendingChangeDirection: "Upgrade",
      ...CALC, currency: "PKR", currentPeriodEndsAtUtc: iso(15),
      status: 2, billingCycle: 0, agreedPrice: 2000, entitlements: [],
    }]))),
  );
  await page.route("**/platform/subscriptions/attention", (route) =>
    route.fulfill(json({ pendingPayments: 1, ageingPendingPayments: 0, overdueDues: 0, pendingPlanPayments: 1, pendingCommissionPayments: 0 })),
  );

  await page.goto("/platform/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.goto("/platform/money?view=payments");
  await expect(page.getByText(/Basic → Premium/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/difference due/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/PAY-111111112222/).filter({ visible: true }).first()).toBeVisible();
  await shot(page, "admin-plan-change-queue");
  await page.getByRole("button", { name: /Accept payment & start plan/ }).filter({ visible: true }).first().click();
  await expect(page.getByText(/starts the new plan now/)).toBeVisible();
  await shot(page, "admin-accept-start-plan");
  await page.getByLabel(/I checked our account/).check();
  await page.getByRole("button", { name: /Accept payment & start plan/ }).last().click();
  await expect(page.getByText(/Premium starts now/)).toBeVisible();
});

test("admin: zero-due upgrade queue, accept plan change (mock)", async ({ page }) => {
  await mockApi(page, {
    permissions: [],
    placedOrders: [],
    platformPermissions: ["platform.subscriptions.manage", "platform.support.read", "tenants.platform"],
  });
  const tenantId = "11111111-2222-3333-4444-555555555555";
  let accepted = false;
  await page.route("**/platform/subscriptions/payments/pending*", (route) =>
    route.fulfill(json(pageOf([]))),
  );
  await page.route("**/platform/subscriptions/?*", (route) =>
    route.fulfill(json(pageOf(accepted ? [] : [{
      id: "sub1", tenantId, tenantName: "Khan Foods",
      planName: "Basic", pendingPlanName: "Premium",
      pendingPlanChangeStatus: "Pending", pendingChangeDirection: "Upgrade",
      pendingChangeCurrentPrice: 2000, pendingChangeNewPrice: 5000,
      pendingChangeDaysLeft: 1, pendingChangeDaysInPeriod: 30,
      pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 0,
      pendingChangeAwaitingAdminAcceptance: true,
      pendingChangeImpact: null,
      currency: "PKR", currentPeriodEndsAtUtc: iso(1),
      status: 2, billingCycle: 0, agreedPrice: 2000, entitlements: [],
    }]))),
  );
  await page.route(`**/platform/subscriptions/${tenantId}/plan-change/accept`, (route) => {
    accepted = true;
    return route.fulfill(json({
      id: "sub1", tenantId, tenantName: "Khan Foods", planName: "Premium",
      pendingPlanChangeStatus: null, pendingChangeAwaitingAdminAcceptance: false,
      currency: "PKR", currentPeriodEndsAtUtc: iso(1),
      status: 2, billingCycle: 0, agreedPrice: 5000, entitlements: [],
    }));
  });
  await page.route("**/platform/subscriptions/attention", (route) =>
    route.fulfill(json({ pendingPayments: 0, ageingPendingPayments: 0, overdueDues: 0, pendingPlanPayments: 0, pendingCommissionPayments: 0 })),
  );

  await page.goto("/platform/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.goto("/platform/money?view=payments");
  await expect(page.getByText(/Plan changes waiting for acceptance \(1\)/)).toBeVisible();
  await expect(page.getByText(/Basic → Premium/)).toBeVisible();
  await expect(page.getByText(/Nothing is left to pay/)).toBeVisible();
  await shot(page, "admin-zero-due-queue");
  await page.getByRole("button", { name: /Accept plan change/ }).first().click();
  await expect(page.getByText(/Nothing is outstanding/)).toBeVisible();
  await shot(page, "admin-accept-plan-change");
  await page.getByRole("button", { name: /Accept plan change/ }).last().click();
  await expect(page.getByText(/Plan change accepted — Premium starts now/)).toBeVisible();
});

import { describe, expect, it } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import {
  alertBillPaid,
  anyPlanPurchasable,
  latestEpisodeCanRenew,
  auditOperationLabel,
  canChangePlan,
  canRequestRenewalBill,
  daysLeftText,
  displaySubscriptionStatus,
  effectivePaymentMethod,
  invoiceStatusLabel,
  isGraceEndingAlert,
  isPayableInvoice,
  isPlatformRecorded,
  isNoCurrentSubscription,
  money,
  paidAtUtcFromInput,
  paidDateError,
  paymentReferenceError,
  senderNameError,
  senderMobileError,
  submissionReference,
  accountNumberLabel,
  paymentMethodLabel,
  paymentStatusLabel,
  pendingReviewInvoiceIds,
  planChangeDirection,
  planPriceForCycle,
  subscriptionStatusLabel,
  deriveStatusPanel,
  autoSelectPayableInvoice,
  configuredPaymentInstructions,
  duplicateReferenceState,
  hasActiveCashInstruction,
  latestPaymentsByPurpose,
  paymentAmountConsequence,
  downgradeImpactLines,
  pendingUpgradeCalc,
  periodDays,
  upgradeConfirmCopy,
  upgradeDifferenceAmount,
  wholeDaysUntil,
  type StatusPanelInput,
} from "./model";

describe("plain-word status labels (S-9)", () => {
  it("maps every subscription status by backend enum order", () => {
    expect(subscriptionStatusLabel(0)).toBe("Waiting to start");
    expect(subscriptionStatusLabel(1)).toBe("Free trial");
    expect(subscriptionStatusLabel(2)).toBe("Active");
    expect(subscriptionStatusLabel(3)).toBe("Payment due");
    expect(subscriptionStatusLabel(4)).toBe("Paused");
    expect(subscriptionStatusLabel(5)).toBe("Ended");
    expect(subscriptionStatusLabel(6)).toBe("Cancelled");
    expect(subscriptionStatusLabel("PastDue")).toBe("Payment due");
  });
  it("maps invoice and payment statuses", () => {
    expect(invoiceStatusLabel(1)).toBe("To pay");
    expect(invoiceStatusLabel("Overdue")).toBe("Overdue");
    expect(paymentStatusLabel(0)).toBe("Waiting for checking");
    expect(paymentStatusLabel("Rejected")).toBe("Not accepted");
  });
  it("maps payment methods, including the operator-only Cash", () => {
    expect(paymentMethodLabel("BankTransfer")).toBe("Bank transfer");
    expect(paymentMethodLabel("JazzCash")).toBe("JazzCash");
    expect(paymentMethodLabel(3)).toBe("Cash (in person)");
  });
});

describe("no-current-subscription state (S-1)", () => {
  it("is exactly a 404 from /subscription/current", () => {
    expect(isNoCurrentSubscription(new ApiProblem(404, "subscription.not_found", "x"))).toBe(true);
    expect(isNoCurrentSubscription(new ApiProblem(403, "forbidden", "x"))).toBe(false);
    expect(isNoCurrentSubscription(new Error("boom"))).toBe(false);
    expect(isNoCurrentSubscription(null)).toBe(false);
  });
});

describe("status-gated actions (S-3/S-7)", () => {
  it("renewal bill only from Pending/Trialing/Active/PastDue", () => {
    for (const s of [0, 1, 2, 3]) expect(canRequestRenewalBill(s)).toBe(true);
    for (const s of [4, 5, 6]) expect(canRequestRenewalBill(s)).toBe(false);
  });
  it("plan change only from Active/Trialing/PastDue", () => {
    for (const s of [1, 2, 3]) expect(canChangePlan(s)).toBe(true);
    for (const s of [0, 4, 5, 6]) expect(canChangePlan(s)).toBe(false);
  });
});

describe("payment form rules (S-6)", () => {
  it("finds invoices already waiting for checking", () => {
    const ids = pendingReviewInvoiceIds([
      { invoiceId: "a", status: 0 },
      { invoiceId: "b", status: "Approved" },
      { invoiceId: "c", status: "PendingReview" },
      { invoiceId: "d", status: 2 },
    ]);
    expect([...ids].sort()).toEqual(["a", "c"]);
  });
  it("prices a plan by the selected cycle", () => {
    const plan = { monthlyPrice: 3000, annualPrice: 30000 };
    expect(planPriceForCycle(plan, 0)).toBe(3000);
    expect(planPriceForCycle(plan, 1)).toBe(30000);
    expect(planPriceForCycle({ monthlyPrice: null, annualPrice: null }, 0)).toBeNull();
  });
});

describe("alerts and money (S-8/S-9)", () => {
  it("recognises the grace-ending alert kind", () => {
    expect(isGraceEndingAlert(1)).toBe(true);
    expect(isGraceEndingAlert("GraceEnding")).toBe(true);
    expect(isGraceEndingAlert(0)).toBe(false);
  });
  it("computes days left from the deadline, not a stale snapshot", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    expect(daysLeftText("2026-12-13T00:00:00Z", now)).toBe("3 days left");
    expect(daysLeftText("2026-12-11T00:00:00Z", now)).toBe("1 day left");
    expect(daysLeftText("2026-12-09T00:00:00Z", now)).toBe("overdue");
    expect(daysLeftText(null, now)).toBeNull();
    // Floored like the panel (one helper): 2.5 days reads 2, half a day
    // is "less than a day", never rounded up.
    expect(daysLeftText("2026-12-12T12:00:00Z", now)).toBe("2 days left");
    expect(daysLeftText("2026-12-10T12:00:00Z", now)).toBe("less than a day left");
  });
  it("formats money in its own currency", () => {
    expect(money(3000, "PKR")).toContain("3,000");
    expect(money(10, "USD")).toContain("$");
    expect(money(null, null)).toContain("0");
  });
  it("keeps an earlier payment date on that calendar day", () => {
    const now = new Date("2026-12-10T10:00:00");
    expect(paidAtUtcFromInput("2026-12-10", now)).toBe(now.toISOString());
    const earlier = new Date(paidAtUtcFromInput("2026-12-09", now));
    expect(earlier.getDate()).toBe(9);
  });
});

describe("audit plain words (Lane D)", () => {
  it("never shows raw operation codes for known operations", () => {
    expect(auditOperationLabel("subscription.plan_change_requested")).toBe("Plan change asked for");
    expect(auditOperationLabel("payment.rejected")).toBe("Payment not accepted");
    expect(auditOperationLabel("something.new_here")).toBe("Something new here");
    expect(auditOperationLabel("subscription.plan_change_cancelled")).toBe("Plan change withdrawn");
    expect(auditOperationLabel("subscription.cancellation_undone")).toContain("Cancellation undone");
    expect(auditOperationLabel("invoice.voided")).toBe("Bill voided");
    expect(auditOperationLabel("invoice.reissued")).toBe("Bill sent again");
    expect(auditOperationLabel("payment.sla_warning")).toContain("taking longer");
  });
});

describe("payable bills, reference and date validation", () => {
  it("only Issued/Overdue bills with outstanding are payable — never Voided", () => {
    expect(isPayableInvoice({ status: 1, outstanding: 100 })).toBe(true);
    expect(isPayableInvoice({ status: "Overdue", outstanding: 100 })).toBe(true);
    expect(isPayableInvoice({ status: 4, outstanding: 100 })).toBe(false);
    expect(isPayableInvoice({ status: "Paid", outstanding: 0 })).toBe(false);
    expect(isPayableInvoice({ status: 0, outstanding: 100 })).toBe(false);
  });
  it("rejects empty and CASH- references before submit", () => {
    expect(paymentReferenceError("")).not.toBeNull();
    expect(paymentReferenceError("cash-123")).not.toBeNull();
    expect(paymentReferenceError("FT12345")).toBeNull();
  });
  it("rejects empty, future and too-old payment dates", () => {
    const now = new Date("2026-12-10T10:00:00");
    expect(paidDateError("", now)).not.toBeNull();
    expect(paidDateError("2026-12-11", now)).not.toBeNull();
    expect(paidDateError("2025-01-01", now)).not.toBeNull();
    expect(paidDateError("2026-12-10", now)).toBeNull();
  });
  it("submitted method is always an offered method", () => {
    expect(effectivePaymentMethod("BankTransfer", ["JazzCash"])).toBe("JazzCash");
    expect(effectivePaymentMethod("JazzCash", ["BankTransfer", "JazzCash"])).toBe("JazzCash");
  });
  it("recognises platform-recorded cash and paid alert bills", () => {
    expect(isPlatformRecorded(1)).toBe(true);
    expect(isPlatformRecorded("PlatformRecorded")).toBe(true);
    expect(isPlatformRecorded(0)).toBe(false);
    const bills = [{ number: "DK-1", outstanding: 0, status: 2 }];
    expect(alertBillPaid({ invoiceNumber: "DK-1" }, bills)).toBe(true);
    expect(alertBillPaid({ invoiceNumber: "DK-2" }, bills)).toBe(false);
    expect(alertBillPaid({ invoiceNumber: null }, bills)).toBe(false);
  });
});


describe("status panel derivation (spec §7.3 — backend state only)", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  const owner: StatusPanelInput = {
    sub: null, canView: true, canManage: true, canSubmitPayment: true, now,
  };
  const sub = (over: Record<string, unknown> = {}) => ({
    planName: "Growth", status: "Active", agreedPrice: 2999, currency: "PKR",
    currentPeriodEndsAtUtc: "2027-01-10T00:00:00Z", ...over,
  });

  it("trialing: heading, floored days, view-plans CTA", () => {
    const p = deriveStatusPanel({ ...owner, sub: sub({ status: "Trialing", trialEndsAtUtc: "2026-12-20T22:00:00Z" }) });
    expect(p.kind).toBe("trial");
    expect(p.heading).toContain("Free trial — Growth");
    expect(p.daysLeft).toBe(9); // 9.5 days floored
    expect(p.expiringSoon).toBe(false);
    expect(p.cta).toEqual({ label: "View plans", action: "view-plans" });
  });

  it("trial expiring within a week warns; payable bill switches CTA to pay", () => {
    const p = deriveStatusPanel({
      ...owner, hasPayableBill: true,
      sub: sub({ status: "Trialing", trialEndsAtUtc: "2026-12-15T10:00:00Z" }),
    });
    expect(p.expiringSoon).toBe(true);
    expect(p.tone).toBe("warning");
    expect(p.cta?.action).toBe("how-to-pay");
  });

  it("active: paid-until wording; expiring active nudges renewal", () => {
    const p = deriveStatusPanel({ ...owner, sub: sub() });
    expect(p.kind).toBe("active");
    expect(p.body).toContain("Paid until");
    const soon = deriveStatusPanel({ ...owner, sub: sub({ currentPeriodEndsAtUtc: "2026-12-17T10:00:00Z" }) });
    expect(soon.expiringSoon).toBe(true);
    expect(soon.daysLeft).toBe(6);
  });

  it("past due: exact grace date + days, pay CTA, no invented urgency", () => {
    const p = deriveStatusPanel({ ...owner, sub: sub({ status: "PastDue", graceEndsAtUtc: "2026-12-14T10:00:00Z" }) });
    expect(p.kind).toBe("past-due");
    expect(p.daysLeft).toBe(3);
    expect(p.body).toContain("3 days left");
    expect(p.cta?.action).toBe("how-to-pay");
  });

  it("pending unpaid: bill amount shown, how-to-pay CTA", () => {
    const p = deriveStatusPanel({
      ...owner, sub: sub({ status: "Pending" }),
      hasPayableBill: true, payableAmount: { amount: 2999, currency: "PKR" },
    });
    expect(p.kind).toBe("pending");
    expect(p.body).toContain("2,999");
    expect(p.cta?.action).toBe("how-to-pay");
  });

  it("payment pending review outranks the subscription status", () => {
    const p = deriveStatusPanel({
      ...owner, sub: sub({ status: "Pending" }),
      payments: [{ status: "PendingReview", submittedAtUtc: "2026-12-11T09:00:00Z" }],
    });
    expect(p.kind).toBe("payment-pending");
    expect(p.body).toContain("not confirmed yet");
    expect(p.cta?.action).toBe("see-payment");
  });

  it("payment rejected shows the backend reason and tell-again CTA", () => {
    const p = deriveStatusPanel({
      ...owner, sub: sub({ status: "PastDue", graceEndsAtUtc: "2026-12-14T10:00:00Z" }),
      hasPayableBill: true,
      payments: [{ status: "Rejected", submittedAtUtc: "2026-12-10T09:00:00Z", rejectionReason: "Reference not found" }],
    });
    expect(p.kind).toBe("payment-rejected");
    expect(p.body).toContain("Reference not found");
    expect(p.cta?.action).toBe("tell-again");
  });

  it("an older rejection re-told as pending does not alarm again", () => {
    const p = deriveStatusPanel({
      ...owner, sub: sub({ status: "Pending" }), hasPayableBill: true,
      payments: [
        { status: "Rejected", submittedAtUtc: "2026-12-09T09:00:00Z", rejectionReason: "x" },
        { status: "PendingReview", submittedAtUtc: "2026-12-11T09:00:00Z" },
      ],
    });
    expect(p.kind).toBe("payment-pending");
  });

  it("payment expired offers tell-again only while a bill is still payable", () => {
    const p = deriveStatusPanel({
      ...owner, sub: sub({ status: "PastDue", graceEndsAtUtc: "2026-12-14T10:00:00Z" }),
      hasPayableBill: true,
      payments: [{ status: "Expired", submittedAtUtc: "2026-12-04T09:00:00Z" }],
    });
    expect(p.kind).toBe("payment-expired");
    const settled = deriveStatusPanel({
      ...owner, sub: sub(),
      payments: [{ status: "Expired", submittedAtUtc: "2026-12-04T09:00:00Z" }],
    });
    expect(settled.kind).toBe("active");
  });

  it("no subscription: setup-pending with Retry setup; ended episode says ended", () => {
    const p = deriveStatusPanel(owner);
    expect(p.kind).toBe("no-subscription");
    expect(p.heading).toContain("being set up");
    expect(p.cta?.action).toBe("retry-setup");
    expect(p.body).toContain("you do not need to choose one");
    const ended = deriveStatusPanel({ ...owner, endedEpisode: true });
    expect(ended.kind).toBe("ended");
    expect(ended.heading).toContain("has ended");
    expect(ended.cta?.action).toBe("retry-setup");
  });

  it("empty catalogue never changes the setup-pending panel (no selector exists)", () => {
    const p = deriveStatusPanel({ ...owner, noPlansAvailable: true });
    expect(p.kind).toBe("no-subscription");
    expect(p.cta?.action).toBe("retry-setup");
  });

  it("suspended: paused by Dastarkhwan, contact only when configured", () => {
    const p = deriveStatusPanel({ ...owner, sub: sub({ status: "Suspended" }) });
    expect(p.kind).toBe("suspended");
    expect(p.cta).toBeNull();
    expect(deriveStatusPanel({ ...owner, sub: sub({ status: "Suspended" }), supportAvailable: true }).cta?.action).toBe("contact");
  });

  it("cancel scheduled and pending change outrank plain active", () => {
    const cancel = deriveStatusPanel({ ...owner, sub: sub({ cancelAtUtc: "2027-01-10T00:00:00Z" }) });
    expect(cancel.kind).toBe("cancel-scheduled");
    expect(cancel.heading).toContain("cancels on");
    const change = deriveStatusPanel({
      ...owner,
      sub: sub({ pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro", pendingChangeAtUtc: "2027-01-10T00:00:00Z" }),
    });
    expect(change.kind).toBe("pending-change");
    expect(change.heading).toContain("Changing to Pro");
    expect(change.body).toContain("no charge today");
  });

  it("direction: same-cycle price comparison only, backend direction wins", () => {
    expect(planChangeDirection(1500, 2999)).toBe("upgrade");
    expect(planChangeDirection(2999, 1500)).toBe("downgrade");
    // Annual shop: annual prices compare directly, never monthly-equivalent.
    expect(planChangeDirection(29990, 15000)).toBe("downgrade");
    expect(planChangeDirection(15000, 29990)).toBe("upgrade");
    expect(planChangeDirection(1500, 1500)).toBe("same");
    expect(planChangeDirection(1500, 2999, "Downgrade")).toBe("downgrade");
    expect(planChangeDirection(null, 2999)).toBe("same");
  });

  it("pending upgrade panel: shop works normally, new plan not active yet", () => {
    const p = deriveStatusPanel({
      ...owner,
      sub: sub({ pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro", pendingChangeAtUtc: "2027-01-10T00:00:00Z" }),
      hasPayableBill: true,
      pendingUpgrade: { awaitingVerification: true, balance: 1500, currency: "PKR" },
    });
    expect(p.heading).toContain("payment under review");
    expect(p.body).toContain("working normally");
    expect(p.body).toContain("not active yet");
    expect(p.body).toContain("not the same as us checking it");
    expect(p.body).toContain("Renewal date stays");
    expect(p.body).toContain("cancel the upgrade");
    expect(p.body).not.toContain("restricted");
  });

  it("zero-due upgrade panel: waiting for acceptance, no pay CTA", () => {
    const p = deriveStatusPanel({
      ...owner,
      sub: sub({ pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro", pendingChangeAtUtc: null, currentPeriodEndsAtUtc: "2027-01-10T00:00:00Z" }),
      hasPayableBill: false,
      pendingUpgrade: { awaitingAdminAcceptance: true, balance: 0, amountPaid: 0, currency: "PKR" },
    });
    expect(p.heading).toContain("waiting for Dastarkhwan to accept");
    expect(p.body).toContain("working normally");
    expect(p.body).toContain("Nothing is left to pay");
    expect(p.body).toContain("not accepted by then");
    expect(p.cta?.action).toBe("view-plan");
  });

  it("pending upgrade part-payment panel names balance left", () => {
    const p = deriveStatusPanel({
      ...owner,
      sub: sub({ pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro", pendingChangeAtUtc: "2027-01-10T00:00:00Z" }),
      hasPayableBill: true,
      pendingUpgrade: { balance: 500, amountPaid: 1000, currency: "PKR" },
    });
    expect(p.body).toContain("still left to pay");
    expect(p.body).toContain("working normally");
  });

  it("payment due outranks a scheduled cancellation", () => {
    const p = deriveStatusPanel({
      ...owner,
      sub: sub({ status: "PastDue", graceEndsAtUtc: "2026-12-14T10:00:00Z", cancelAtUtc: "2026-12-20T00:00:00Z" }),
    });
    expect(p.kind).toBe("past-due");
  });

  it("API error and no-view rows never fake a status", () => {
    const err = deriveStatusPanel({ ...owner, loadError: true });
    expect(err.kind).toBe("error");
    expect(err.cta?.action).toBe("retry");
    const noView = deriveStatusPanel({ ...owner, canView: false, canManage: false, canSubmitPayment: false });
    expect(noView.kind).toBe("no-view");
    expect(noView.cta).toBeNull();
  });

  it("restricted view-only user: full status, no manage CTA, ask-owner words", () => {
    const p = deriveStatusPanel({
      sub: null, canView: true, canManage: false, canSubmitPayment: false, now,
    });
    expect(p.kind).toBe("no-subscription");
    expect(p.cta).toBeNull();
    expect(p.body).toContain("Ask the shop owner");
    const active = deriveStatusPanel({
      sub: sub(), canView: true, canManage: false, canSubmitPayment: false, now,
    });
    expect(active.kind).toBe("active");
    expect(active.body).toContain("Ask the shop owner");
  });

  it("status is never inferred from the clock; days floor and never go negative", () => {
    // Trial end already past but backend still says Trialing (unswept).
    const p = deriveStatusPanel({ ...owner, sub: sub({ status: "Trialing", trialEndsAtUtc: "2026-12-01T00:00:00Z" }) });
    expect(p.kind).toBe("trial");
    expect(p.daysLeft).toBeNull();
    expect(p.body).not.toContain("days left");
    expect(wholeDaysUntil("2026-12-11T22:00:00Z", now)).toBe(0);
    expect(wholeDaysUntil("2026-12-10T00:00:00Z", now)).toBeNull();
    expect(wholeDaysUntil(null, now)).toBeNull();
    expect(wholeDaysUntil("not-a-date", now)).toBeNull();
  });

  it("manage-only user gets no pay CTA (dead end) and is told who pays; submit-only keeps pay CTA", () => {
    const manageOnly = deriveStatusPanel({
      sub: sub({ status: "PastDue", graceEndsAtUtc: "2026-12-14T10:00:00Z" }),
      canView: true, canManage: true, canSubmitPayment: false, now, hasPayableBill: true,
    });
    expect(manageOnly.cta).toBeNull();
    expect(manageOnly.body).toContain("Paying bills is not part of your job");
    const submitOnly = deriveStatusPanel({
      sub: sub({ status: "PastDue", graceEndsAtUtc: "2026-12-14T10:00:00Z" }),
      canView: true, canManage: false, canSubmitPayment: true, now, hasPayableBill: true,
    });
    expect(submitOnly.cta?.action).toBe("how-to-pay");
    const submitOnlyNoPlan = deriveStatusPanel({
      sub: null, canView: true, canManage: false, canSubmitPayment: true, now,
    });
    expect(submitOnlyNoPlan.cta).toBeNull();
    expect(submitOnlyNoPlan.body).toContain("your job includes paying bills");
  });

  it("ended + empty catalogue: ended panel with Retry setup, never a selector", () => {
    const p = deriveStatusPanel({ ...owner, endedEpisode: true, noPlansAvailable: true, supportAvailable: true });
    expect(p.kind).toBe("ended");
    expect(p.heading).toContain("has ended");
    expect(p.cta?.action).toBe("retry-setup");
    expect(latestEpisodeCanRenew([{ status: "Cancelled" }, { status: "Expired" }])).toBe(false);
    expect(latestEpisodeCanRenew([{ status: "Expired" }, { status: "Cancelled" }])).toBe(true);
    expect(latestEpisodeCanRenew([])).toBe(false);
  });

  it("pending change with a payable bill says the bill is ready, never 'no charge today'", () => {
    const p = deriveStatusPanel({
      ...owner, hasPayableBill: true,
      sub: sub({ pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro", pendingChangeAtUtc: "2027-01-10T00:00:00Z" }),
    });
    expect(p.kind).toBe("pending-change");
    expect(p.body).toContain("bill for the new plan is ready");
    expect(p.body).not.toContain("no charge today");
    expect(p.cta?.action).toBe("how-to-pay");
  });

  it("trial + pending change shows the trial end too; cancel-scheduled names a payable bill", () => {
    const p = deriveStatusPanel({
      ...owner,
      sub: sub({
        status: "Trialing", trialEndsAtUtc: "2026-12-20T00:00:00Z",
        pendingPlanChangeStatus: "Pending", pendingPlanName: "Pro", pendingChangeAtUtc: "2026-12-20T00:00:00Z",
      }),
    });
    expect(p.kind).toBe("pending-change");
    expect(p.body).toContain("free trial of Growth ends");
    const cancel = deriveStatusPanel({
      ...owner, hasPayableBill: true,
      sub: sub({ cancelAtUtc: "2027-01-10T00:00:00Z" }),
    });
    expect(cancel.body).toContain("bill is still waiting to be paid");
    expect(cancel.cta?.action).toBe("how-to-pay");
  });

  it("annual-only plan is purchasable (no-plans checks both cycles)", () => {
    expect(anyPlanPurchasable([{ publishedVersionId: "v1", monthlyPrice: null, annualPrice: 30000 }])).toBe(true);
    expect(anyPlanPurchasable([{ publishedVersionId: "v1", monthlyPrice: 0, annualPrice: null }])).toBe(true);
    expect(anyPlanPurchasable([{ publishedVersionId: null, monthlyPrice: 100, annualPrice: null }])).toBe(false);
    expect(anyPlanPurchasable([])).toBe(false);
  });

  it("numeric backend enums derive identically", () => {
    const p = deriveStatusPanel({ ...owner, sub: sub({ status: 1, trialEndsAtUtc: "2026-12-20T10:00:00Z" }) });
    expect(p.kind).toBe("trial");
  });
});

describe("effectiveStatus is the displayed status (01 §3)", () => {
  it("prefers effectiveStatus, falls back to stored status", () => {
    expect(displaySubscriptionStatus({ status: "Active", effectiveStatus: "PastDue" })).toBe("PastDue");
    expect(displaySubscriptionStatus({ status: 2, effectiveStatus: 5 })).toBe(5);
    expect(displaySubscriptionStatus({ status: "Active" })).toBe("Active");
    expect(displaySubscriptionStatus({ status: "Active", effectiveStatus: null })).toBe("Active");
  });
  it("status panel follows effectiveStatus, not the unswept stored status", () => {
    const p = deriveStatusPanel({
      sub: { planName: "Pro", status: "Active", effectiveStatus: "Expired" },
      canView: true,
      canManage: true,
      canSubmitPayment: true,
    });
    expect(p.kind).not.toBe("active");
  });
});

describe("plan & billing one-page helpers (Phases 1-2)", () => {
  it("configured instructions: tenant methods with title AND number only, no Cash (agrees BE)", () => {
    const rows = [
      { method: "BankTransfer", accountTitle: "Dastarkhwan", accountNumber: " PK1 ", active: true },
      { method: "JazzCash", accountTitle: "Dastarkhwan", accountNumber: "  ", active: true },
      { method: "Easypaisa", accountTitle: "   ", accountNumber: "0300", active: true },
      { method: "Cash", accountTitle: "Counter", accountNumber: "counter", active: true },
      { method: "Easypaisa", accountTitle: "Dastarkhwan", accountNumber: "0300", active: false },
    ];
    expect(configuredPaymentInstructions(rows).map((r) => r.method)).toEqual(["BankTransfer"]);
    expect(hasActiveCashInstruction(rows)).toBe(true);
    expect(hasActiveCashInstruction([{ method: "Cash", active: false }])).toBe(false);
  });
  it("part payment: still owed, no activation; extra: credit next bill", () => {
    expect(paymentAmountConsequence(500, 1500, "PKR", "Renewal")).toMatch(/still be owed/);
    expect(paymentAmountConsequence(500, 1500, "PKR", "Renewal")).toMatch(/will not start/);
    expect(paymentAmountConsequence(2000, 1500, "PKR", "Renewal")).toMatch(/kept as credit/);
    expect(paymentAmountConsequence(1500, 1500, "PKR", "Commission")).toMatch(/commission bill is settled/);
    expect(paymentAmountConsequence(0, 1500, "PKR")).toBeNull();
  });
  it("latest payments are purpose-separated", () => {
    const pays = [
      { submittedAtUtc: "2026-12-20", purpose: "Commission", id: "c" },
      { submittedAtUtc: "2026-12-19", purpose: "Renewal", id: "p" },
    ];
    const latest = latestPaymentsByPurpose(pays);
    expect(latest.plan?.id).toBe("p");
    expect(latest.commission?.id).toBe("c");
  });
  it("duplicate reference: pending/confirmed block, rejected only warns", () => {
    expect(duplicateReferenceState(" ref1 ", [{ reference: "REF1", status: "PendingReview" }])?.kind).toBe("block");
    expect(duplicateReferenceState("REF1", [{ reference: "ref1", status: "Approved" }])?.kind).toBe("block");
    expect(duplicateReferenceState("REF1", [{ reference: "REF1", status: "Rejected" }])?.kind).toBe("warn");
    expect(duplicateReferenceState("NEW", [{ reference: "REF1", status: "Approved" }])).toBeNull();
  });
  it("duplicate reference is method-aware; strongest state wins over rejected", () => {
    const rows = [
      { reference: "REF1", status: "Rejected", method: "BankTransfer" },
      { reference: "REF1", status: "Approved", method: "BankTransfer" },
      { reference: "REF1", status: "PendingReview", method: "JazzCash" },
    ];
    // Same method: approved beside rejected still blocks.
    expect(duplicateReferenceState("REF1", rows, "BankTransfer")?.kind).toBe("block");
    expect(duplicateReferenceState("REF1", rows, "BankTransfer")?.message).toMatch(/already confirmed/);
    // Waiting on the chosen method blocks as waiting.
    expect(duplicateReferenceState("REF1", rows, "JazzCash")?.message).toMatch(/waiting for checking/);
    // Same reference on other methods only: no duplicate (BE rule).
    expect(duplicateReferenceState("REF1", rows, "Easypaisa")).toBeNull();
    // Numeric method on the row still matches its name.
    expect(
      duplicateReferenceState("REF1", [{ reference: "REF1", status: 0, method: 1 }], "JazzCash")?.kind,
    ).toBe("block");
  });
  it("auto-select waits for payments and skips bills waiting for checking", () => {
    const bills = [
      { id: "comm", status: "Issued", outstanding: 100, dueAtUtc: "2026-12-01", purpose: "Commission" },
      { id: "plan", status: "Issued", outstanding: 1500, dueAtUtc: "2026-12-10", purpose: "Initial" },
    ];
    expect(autoSelectPayableInvoice(bills, undefined)).toBeNull();
    expect(autoSelectPayableInvoice(undefined, [])).toBeNull();
    expect(autoSelectPayableInvoice(bills, [])?.id).toBe("plan");
    expect(
      autoSelectPayableInvoice(bills, [{ invoiceId: "plan", status: "PendingReview" }])?.id,
    ).toBe("comm");
    expect(
      autoSelectPayableInvoice(bills, [
        { invoiceId: "plan", status: "PendingReview" },
        { invoiceId: "comm", status: "PendingReview" },
      ]),
    ).toBeNull();
  });
  it("free active plan panel: no payment due, never Paid until", () => {
    const p = deriveStatusPanel({
      sub: { planName: "Basic", status: "Active", agreedPrice: 0, currency: "PKR", currentPeriodEndsAtUtc: "2027-01-01" },
      canView: true, canManage: true, canSubmitPayment: true,
    });
    expect(p.heading).toMatch(/Free plan/);
    expect(p.body).toMatch(/no payment due/);
  });
  it("commission payment never headlines the plan panel", () => {
    const p = deriveStatusPanel({
      sub: { planName: "Growth", status: "Active", agreedPrice: 2999, currency: "PKR" },
      payments: [{ status: "PendingReview", submittedAtUtc: "2026-12-20", purpose: "Commission" }],
      canView: true, canManage: true, canSubmitPayment: true,
    });
    expect(p.kind).toBe("active");
  });
});

describe("Pay Bill sender + reference (owner 2026-12-30)", () => {
  it("sender name and Pakistani mobile are required", () => {
    expect(senderNameError("")).toMatch(/sender name/);
    expect(senderNameError("Ahmed Khan")).toBeNull();
    expect(senderMobileError("")).toMatch(/sender mobile/);
    expect(senderMobileError("123")).toMatch(/Pakistani mobile/);
    expect(senderMobileError("0300 1234567")).toBeNull();
    expect(senderMobileError("+923001234567")).toBeNull();
  });
  it("PAY- reference prefers backend value, derives the same shape otherwise", () => {
    expect(submissionReference({ id: "x", submissionReference: "PAY-ABC" })).toBe("PAY-ABC");
    expect(submissionReference({ id: "11111111-2222-3333-4444-555555555555" }))
      .toBe("PAY-111111112222");
  });
  it("account number label names IBAN vs wallet", () => {
    expect(accountNumberLabel("BankTransfer")).toMatch(/IBAN/);
    expect(accountNumberLabel("JazzCash")).toMatch(/Wallet/);
    expect(accountNumberLabel("Easypaisa")).toMatch(/Wallet/);
  });
});

describe("plan change 2027-01-01 helpers", () => {
  it("difference for days left: Basic 2000 -> Premium 5000, 15 of 30 days = 1500", () => {
    expect(upgradeDifferenceAmount(2000, 5000, 15, 30)).toBe(1500);
    expect(upgradeDifferenceAmount(2000, 5000, 0, 30)).toBe(0);
    expect(upgradeDifferenceAmount(5000, 2000, 15, 30)).toBe(0);
    // rounded to nearest Rs. 10
    expect(upgradeDifferenceAmount(2000, 5000, 7, 31)).toBe(680);
    // clamped to the full difference, like the backend
    expect(upgradeDifferenceAmount(2000, 2095, 30, 30)).toBe(95);
    // tiny difference late in the cycle rounds to zero (admin accepts)
    expect(upgradeDifferenceAmount(2000, 2100, 1, 30)).toBe(0);
  });
  it("periodDays counts left and period length", () => {
    const d = periodDays("2027-01-28T00:00:00Z", 0, "2026-12-29T00:00:00Z", new Date("2027-01-13T00:00:00Z"));
    expect(d).toEqual({ daysLeft: 15, daysInPeriod: 30 });
  });
  it("periodDays rounds days left UP like the backend (no floor off-by-one)", () => {
    // 14.5 days remaining counts as 15, the last part-day as 1,
    // on/after renewal as 0 — ProratedUpgradeAmount exactly.
    const end = "2027-01-28T00:00:00Z";
    expect(periodDays(end, 0, "2026-12-29T00:00:00Z", new Date("2027-01-13T12:00:00Z"))?.daysLeft).toBe(15);
    expect(periodDays(end, 0, "2026-12-29T00:00:00Z", new Date("2027-01-27T12:00:00Z"))?.daysLeft).toBe(1);
    expect(periodDays(end, 0, "2026-12-29T00:00:00Z", new Date("2027-01-28T00:00:00Z"))?.daysLeft).toBe(0);
  });
  it("confirm copy is plain, no prorated word", () => {
    const copy = upgradeConfirmCopy({
      currentPlanName: "Basic", newPlanName: "Premium", currentPrice: 2000,
      newPrice: 5000, amountDue: 1500, daysLeft: 15,
      renewalAtUtc: "2027-01-28T00:00:00Z", cycleWord: "month", currency: "PKR",
    });
    expect(copy).toContain("only the difference for the days left");
    expect(copy).toContain("keeps working on Basic");
    expect(copy).toContain("starts as soon as we confirm your payment");
    expect(copy).toContain("Renewal date stays");
    expect(copy).toContain("cancel this change before we confirm");
    expect(copy.toLowerCase()).not.toContain("prorat");
    expect(copy).not.toContain("restricted");
  });
  it("zero-due confirm copy: nothing to pay, admin acceptance starts it", () => {
    const copy = upgradeConfirmCopy({
      currentPlanName: "Basic", newPlanName: "Premium", currentPrice: 2000,
      newPrice: 2100, amountDue: 0, daysLeft: 1,
      renewalAtUtc: "2027-01-28T00:00:00Z", cycleWord: "month", currency: "PKR",
    });
    expect(copy).toContain("Nothing to pay");
    expect(copy).toContain("no payment to confirm");
    expect(copy).toContain("Dastarkhwan accepts your request");
    expect(copy).toContain("has not accepted this request by then");
    expect(copy).not.toContain("confirm your payment");
  });
  it("calc reads defensive aliases and bill fallback", () => {
    const c = pendingUpgradeCalc(
      { pendingChangeCalculation: { currentPlanPrice: 2000, targetPrice: 5000, daysRemaining: 15, totalDays: 30, differenceAmount: 1500, paidAmount: 1000 } },
      { total: 1500, outstanding: 500, paid: 1000, currency: "PKR" },
    );
    expect(c).toMatchObject({ currentPrice: 2000, newPrice: 5000, daysLeft: 15, daysInPeriod: 30, amountDue: 1500, amountPaid: 1000, balance: 500 });
    const flat = pendingUpgradeCalc({ pendingChangeAmountDue: 1500, pendingChangeBalance: 1500 }, null);
    expect(flat.amountDue).toBe(1500);
  });
  it("calc reads the exact BE summary fields (38b808b), outstanding wins over alias", () => {
    const c = pendingUpgradeCalc({
      pendingChangeCurrentPrice: 2000, pendingChangeNewPrice: 5000,
      pendingChangeDaysLeft: 15, pendingChangeDaysInPeriod: 30,
      pendingChangeAmountDue: 1500, pendingChangeAmountPaid: 1000,
      pendingChangeAmountOutstanding: 500, pendingChangeBalance: 9999,
      pendingChangeAwaitingAdminAcceptance: false, currency: "PKR",
    }, null);
    expect(c).toMatchObject({
      currentPrice: 2000, newPrice: 5000, daysLeft: 15, daysInPeriod: 30,
      amountDue: 1500, amountPaid: 1000, balance: 500,
      awaitingAdminAcceptance: false,
    });
    const zero = pendingUpgradeCalc({
      pendingChangeAmountDue: 0, pendingChangeAmountPaid: 0,
      pendingChangeAmountOutstanding: 0,
      pendingChangeAwaitingAdminAcceptance: true,
    }, null);
    expect(zero.awaitingAdminAcceptance).toBe(true);
    expect(zero.balance).toBe(0);
  });
  it("downgrade impact from exact server rows: excess stays, additions refused", () => {
    const server = downgradeImpactLines({
      newPlanName: "Basic", effectiveAtUtc: "2027-01-28T00:00:00Z",
      serverImpact: [
        { featureKey: "store.max_branches", label: "Branches", currentUsage: 3, newLimit: 1, unlimited: false, overLimit: true },
        { featureKey: "store.max_employees_per_branch", label: "Employees per branch", currentUsage: 4, newLimit: null, unlimited: true, overLimit: false },
        { featureKey: "delivery.max_zones_per_branch", label: "Delivery areas per branch", currentUsage: null, newLimit: 1, unlimited: false, overLimit: false },
      ],
    });
    expect(server[0]).toContain("allows 1 branches");
    expect(server[0]).toContain("You have 3");
    // Grandfathered truth — never inactive/stopped promises.
    expect(server[0]).toContain("Nothing is deleted: what you already have stays");
    expect(server[0]).toContain("cannot add more until you are within the limit");
    expect(server.join(" ")).not.toMatch(/stop taking orders|become inactive|stop working/);
    expect(server[1]).toContain("unlimited employees per branch");
    expect(server[1]).toContain("You have 4");
    // Unknown usage is named, never a guessed zero.
    expect(server[2]).toContain("allows 1 delivery areas per branch");
    expect(server[2]).toContain("could not check");
    expect(server[2]).not.toContain("You have 0");
    // No-limit-set row renders honestly, not as 0 or unlimited.
    const noValue = downgradeImpactLines({
      newPlanName: "Basic", effectiveAtUtc: null,
      serverImpact: [{ featureKey: "store.max_branches", label: "Branches", currentUsage: 2, newLimit: null, unlimited: false, overLimit: true }],
    });
    expect(noValue[0]).toContain("does not set a limit for branches");
    expect(noValue[0]).toContain("cannot add more");
    const compared = downgradeImpactLines({
      newPlanName: "Basic", effectiveAtUtc: "2027-01-28T00:00:00Z",
      currentEntitlements: [
        { featureKey: "store.max_employees_per_branch", numericValue: 10 },
        { featureKey: "delivery.max_zones_per_branch", numericValue: 5 },
      ],
      targetEntitlements: [
        { featureKey: "store.max_employees_per_branch", numericValue: 5 },
        { featureKey: "delivery.max_zones_per_branch", numericValue: 1 },
      ],
    });
    expect(compared.join(" ")).toContain("employees per branch");
    expect(compared.join(" ")).toContain("delivery areas per branch");
    expect(compared.join(" ")).toContain("nothing is deleted");
    expect(compared.join(" ")).toContain("cannot add more until you are within the limit");
    expect(compared.join(" ")).not.toMatch(/stop taking orders|become inactive|stop working/);
  });
  it("part/extra consequence for plan-change bill", () => {
    expect(paymentAmountConsequence(1000, 1500, "PKR", "PlanChange")).toContain("500");
    expect(paymentAmountConsequence(1000, 1500, "PKR", "PlanChange")).toContain("keeps working normally");
    expect(paymentAmountConsequence(2000, 1500, "PKR", "PlanChange")).toContain("credit");
    expect(paymentAmountConsequence(1500, 1500, "PKR", "PlanChange")).toContain("full difference");
  });
});

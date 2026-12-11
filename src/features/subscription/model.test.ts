import { describe, expect, it } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import {
  alertBillPaid,
  auditOperationLabel,
  canChangePlan,
  canRequestRenewalBill,
  daysLeftText,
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
  paymentMethodLabel,
  paymentStatusLabel,
  pendingReviewInvoiceIds,
  planPriceForCycle,
  subscriptionStatusLabel,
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

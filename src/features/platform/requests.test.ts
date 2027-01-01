import { describe, expect, it } from "vitest";
import {
  buildNotifications,
  buildRequests,
  isOverdueRequest,
  isTodayUtc,
  loadReadNotifications,
  requestMatches,
  requestsForTab,
  saveReadNotifications,
  waitingLabel,
} from "./requests";
import type { PaymentDto, TenantSubscriptionDto } from "./api";

const now = new Date("2027-01-02T12:00:00Z").getTime();
const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();

const payment = (over: Partial<PaymentDto> = {}): PaymentDto =>
  ({
    id: "pay1", tenantId: "t1", tenantName: "Green Grocers",
    invoiceId: "inv1", invoiceNumber: "INV-1", purpose: "Plan",
    amount: 3000, currency: "PKR", method: "BankTransfer",
    reference: "TXN-1", paidAtUtc: iso(30), submittedAtUtc: iso(30),
    status: "PendingReview", submissionReference: "PAY-111111112222",
    senderName: "Ahmed Khan", senderMobile: "03001234567",
    ...over,
  }) as PaymentDto;

const sub = (over: Partial<TenantSubscriptionDto> = {}): TenantSubscriptionDto =>
  ({
    id: "s1", tenantId: "t2", tenantName: "Blue Bakery",
    planId: "p1", planName: "Starter", currency: "PKR", status: "Active",
    pendingPlanChangeStatus: "Pending", pendingPlanName: "Growth",
    pendingChangeDirection: "Upgrade",
    pendingChangeRequestedAtUtc: iso(2),
    pendingChangeAwaitingAdminAcceptance: true,
    pendingChangeAmountDue: 0, pendingChangeAmountOutstanding: 0,
    ...over,
  }) as TenantSubscriptionDto;

describe("platform requests derivation", () => {
  it("waiting-longest first, overdue over 24h, tabs + search", () => {
    const reqs = buildRequests(
      [payment(), payment({ id: "pay2", tenantName: "New Shop", submittedAtUtc: iso(1), purpose: "PlanChange", submissionReference: "PAY-333333334444" })],
      [sub()],
    );
    expect(reqs.map((r) => r.key)).toEqual(["payment:pay1", "plan:t2", "payment:pay2"]);
    expect(isOverdueRequest(reqs[0]!, now)).toBe(true);
    expect(isOverdueRequest(reqs[1]!, now)).toBe(false);
    expect(requestsForTab(reqs, "needs")).toHaveLength(3);
    expect(requestsForTab(reqs, "plan").map((r) => r.key)).toEqual(["plan:t2", "payment:pay2"]);
    expect(requestsForTab(reqs, "payments").map((r) => r.key)).toEqual(["payment:pay1"]);
    expect(waitingLabel(reqs[0]!, now)).toContain("day");
    expect(requestMatches(reqs[0]!, "PAY-1111")).toBe(true);
    expect(requestMatches(reqs[0]!, "ahmed")).toBe(true);
    expect(requestMatches(reqs[0]!, "zzz")).toBe(false);
  });

  it("scheduled change is notification-only, never needs action", () => {
    const reqs = buildRequests([], [sub({
      pendingChangeAwaitingAdminAcceptance: false,
      pendingChangeDirection: "Downgrade",
      pendingChangeAtUtc: iso(-24 * 10),
    })]);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]?.needsAction).toBe(false);
    expect(requestsForTab(reqs, "needs")).toHaveLength(0);
    expect(isOverdueRequest(reqs[0]!, now)).toBe(false);
  });

  it("notifications carry request key; read marks device-local per user", () => {
    const reqs = buildRequests([payment(), payment({ id: "pay9", submittedAtUtc: iso(1) })], []);
    const notes = buildNotifications(reqs, (a, c) => `${c} ${a}`);
    expect(notes.map((n) => n.requestKey)).toEqual(["payment:pay1", "payment:pay9"]);
    expect(isTodayUtc(iso(1), new Date(now))).toBe(true);
    expect(isTodayUtc(iso(30), new Date(now))).toBe(false);
    const user = `test-${Math.random()}`;
    expect(loadReadNotifications(user).size).toBe(0);
    saveReadNotifications(user, new Set(["notif:payment:pay9"]));
    expect(loadReadNotifications(user).has("notif:payment:pay9")).toBe(true);
    expect(loadReadNotifications("someone-else").size).toBe(0);
  });
});

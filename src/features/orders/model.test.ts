import { describe, expect, it } from "vitest";
import {
  canDownloadOrdersCsv,
  dateRangeWindow,
  dineInTableLabel,
  dineInVerificationOutcomeLabel,
  dineInVerificationPolicyLabel,
  discountProblem,
  discountedPreview,
  fulfillmentLabel,
  isPakistaniMobile,
  itemEligible,
  linesDroppedBySwitch,
  staffChannelTypeAllowed,
  staffOrderKindHelp,
  needsCheckCount,
  orderChannelLabel,
  orderStatusCount,
  orderTypeLabel,
  paymentStatusLabel,
  QUEUE_GROUPS,
  groupForStatus,
  mergeQueueOrders,
  mergeQueuePage,
  queueGroup,
  queueGroupCount,
  zonedDayWindow,
} from "./model";

describe("plain enum labels", () => {
  it("never shows raw backend enum names", () => {
    expect(orderTypeLabel(1)).toBe("Walk-in");
    expect(orderTypeLabel("DineIn")).toBe("Dine-in");
    expect(orderChannelLabel(1)).toBe("Counter / phone");
    expect(paymentStatusLabel(0)).toBe("Not paid yet");
    expect(fulfillmentLabel(2)).toBe("Waiting to send out");
    expect(fulfillmentLabel("DeliveryFailed")).toBe("Delivery failed");
  });
});

describe("dine-in table identity + verification words", () => {
  it("names the table, or nothing when there is no table", () => {
    expect(dineInTableLabel({ tableName: "Table 4" })).toBe("Dine-in · Table 4");
    expect(dineInTableLabel({ tableName: "  " })).toBeNull();
    expect(dineInTableLabel({ tableName: null })).toBeNull();
    expect(dineInTableLabel({})).toBeNull();
  });

  it("verification outcome and policy in plain words", () => {
    expect(dineInVerificationOutcomeLabel("verified")).toMatch(/inside the restaurant/);
    expect(dineInVerificationOutcomeLabel("denied")).toMatch(/not shared/);
    expect(dineInVerificationOutcomeLabel("accuracy_too_low")).toMatch(/not exact enough/);
    expect(dineInVerificationOutcomeLabel("outside_area")).toMatch(/outside/);
    expect(dineInVerificationOutcomeLabel("qr_only")).toMatch(/no location check/);
    expect(dineInVerificationOutcomeLabel(null)).toBeNull();
    // Unknown backend words are humanised, never raw snake_case.
    expect(dineInVerificationOutcomeLabel("some_new_state")).toBe(
      "Location check: Some new state",
    );
    expect(dineInVerificationPolicyLabel("strict")).toBe("QR + strict location check");
    expect(dineInVerificationPolicyLabel("check")).toBe("QR + location check");
    expect(dineInVerificationPolicyLabel(null)).toBeNull();
  });
});

describe("isPakistaniMobile", () => {
  it("accepts local and international forms", () => {
    for (const ok of ["03001234567", "+92 300 1234567", "923001234567", "(0300) 123.4567"])
      expect(isPakistaniMobile(ok)).toBe(true);
    // The backend normalizer refuses these spellings — the UI must too.
    for (const bad of ["00923001234567", "3001234567", "+03001234567"])
      expect(isPakistaniMobile(bad)).toBe(false);
  });
  it("rejects landlines and short numbers", () => {
    for (const bad of ["04235781234", "0300123", "", "abcdefghijk"]) expect(isPakistaniMobile(bad)).toBe(false);
  });
});

describe("discountProblem", () => {
  it("mirrors backend rules", () => {
    expect(discountProblem("0", "", "", 1000)).toBeNull();
    expect(discountProblem("1", "", "staff", 1000)).toMatch(/how much/);
    expect(discountProblem("1", "101", "staff", 1000)).toMatch(/100%/);
    expect(discountProblem("2", "1001", "staff", 1000)).toMatch(/food total/);
    expect(discountProblem("1", "10.123", "staff", 1000)).toMatch(/2 decimal/);
    expect(discountProblem("1", "10", " ", 1000)).toMatch(/why/);
    expect(discountProblem("1", "10", "regular", 1000)).toBeNull();
  });
  it("previews the discounted total", () => {
    expect(discountedPreview(1000, "1", "10")).toBe(900);
    expect(discountedPreview(1000, "2", "1500")).toBe(0);
    expect(discountedPreview(1000, "0", "")).toBe(1000);
  });
});

describe("itemEligible", () => {
  const item = { takeaway: true, delivery: false, whatsAppOrdering: false, dineIn: true };
  it("filters by channel/type legs", () => {
    expect(itemEligible(item, "1", "0")).toBe(true);
    expect(itemEligible(item, "1", "2")).toBe(false); // delivery flag off
    expect(itemEligible(item, "2", "0")).toBe(false); // whatsapp flag off
    expect(itemEligible({ ...item, delivery: true, whatsAppOrdering: true }, "2", "2")).toBe(true);
  });
});

describe("zonedDayWindow", () => {
  it("today in Karachi starts 19:00 UTC the day before", () => {
    // 2026-12-10 21:30 PKT = 16:30 UTC
    const w = zonedDayWindow(new Date("2026-12-10T16:30:00Z"));
    expect(w.fromUtc).toBe("2026-12-09T19:00:00.000Z");
    expect(w.toUtc).toBe("2026-12-10T19:00:00.000Z");
  });
  it("early morning PKT still belongs to the PKT day", () => {
    // 2026-12-11 02:00 PKT = 2026-12-10 21:00 UTC
    const w = zonedDayWindow(new Date("2026-12-10T21:00:00Z"));
    expect(w.fromUtc).toBe("2026-12-10T19:00:00.000Z");
  });
  it("date range is end-exclusive", () => {
    expect(dateRangeWindow("2026-12-01", "2026-12-01")).toEqual({
      fromUtc: "2026-11-30T19:00:00.000Z",
      toUtc: "2026-12-01T19:00:00.000Z",
    });
  });
});

describe("orders CSV download gate (MVP-06)", () => {
  const withPerms = (...perms: string[]) => (p: string) => perms.includes(p);
  it("hides the download from waiter/kitchen (see orders only)", () => {
    expect(canDownloadOrdersCsv(withPerms("orders.view", "orders.create", "orders.update"))).toBe(false);
    expect(canDownloadOrdersCsv(withPerms("orders.view", "kitchen.view", "kitchen.update"))).toBe(false);
  });
  it("shows it to cashier (billing.view) and manager (tenants.members.read)", () => {
    expect(canDownloadOrdersCsv(withPerms("orders.view", "billing.view"))).toBe(true);
    expect(canDownloadOrdersCsv(withPerms("orders.view", "tenants.members.read"))).toBe(true);
  });
  it("still needs see-orders itself", () => {
    expect(canDownloadOrdersCsv(withPerms("billing.view"))).toBe(false);
    expect(canDownloadOrdersCsv(withPerms())).toBe(false);
  });
});

describe("Q-05 staff order-kind clarity + line safety", () => {
  it("explains walk-in vs takeaway plainly", () => {
    expect(staffOrderKindHelp("1")).toMatch(/here now/);
    expect(staffOrderKindHelp("1")).toMatch(/optional/);
    expect(staffOrderKindHelp("0")).toMatch(/collect later/);
  });
  it("forbids WhatsApp + walk-in only", () => {
    expect(staffChannelTypeAllowed("2", "1")).toBe(false);
    expect(staffChannelTypeAllowed("2", "0")).toBe(true);
    expect(staffChannelTypeAllowed("1", "1")).toBe(true);
  });
  it("names lines a switch would drop", () => {
    const lines = [
      { name: "Burger", takeaway: true, delivery: false, whatsAppOrdering: true, dineIn: true },
      { name: "Shake", takeaway: true, delivery: true, whatsAppOrdering: false, dineIn: true },
    ];
    expect(linesDroppedBySwitch(lines, "2", "0")).toEqual(["Shake"]);
    expect(linesDroppedBySwitch(lines, "1", "2")).toEqual(["Burger"]);
    expect(linesDroppedBySwitch(lines, "1", "0")).toEqual([]);
  });
});

describe("reliable status counts (deep review)", () => {
  const counts = { pendingConfirmation: 2, confirmed: 3, preparing: 1, ready: 4, completed: 9, rejected: 1, cancelled: 0, needsCheck: 5 };
  it("per-status and All sum from real numbers only", () => {
    expect(orderStatusCount(counts, "0")).toBe(2);
    expect(orderStatusCount(counts, "3")).toBe(4);
    expect(orderStatusCount(counts, "")).toBe(20);
    expect(needsCheckCount(counts)).toBe(5);
  });
  it("missing/error shapes are unknown, never fake zero", () => {
    expect(orderStatusCount(undefined, "0")).toBeNull();
    expect(orderStatusCount(null, "")).toBeNull();
    expect(orderStatusCount({ pendingConfirmation: 2 }, "")).toBeNull();
    expect(orderStatusCount({ ready: "4" }, "3")).toBeNull();
    expect(needsCheckCount({})).toBeNull();
  });
});

describe("ORD-UX-02 work queue groups", () => {
  it("groups cover every status exactly once", () => {
    const all = QUEUE_GROUPS.flatMap((g) => [...g.statuses]).sort();
    expect(all).toEqual(["0", "1", "2", "3", "4", "5", "6"]);
    expect(groupForStatus("1")).toBe("preparing");
    expect(groupForStatus("6")).toBe("history");
    expect(queueGroup("bogus").value).toBe("new");
  });
  it("group counts need every member count, never a fake partial", () => {
    const counts = { pendingConfirmation: 2, confirmed: 3, preparing: 4, ready: 1, completed: 5, rejected: 1, cancelled: 2 };
    expect(queueGroupCount(counts, "preparing")).toBe(7);
    expect(queueGroupCount(counts, "history")).toBe(8);
    expect(queueGroupCount({ confirmed: 3 }, "preparing")).toBeNull();
    expect(queueGroupCount(null, "new")).toBeNull();
  });
  it("merge dedupes and orders live work oldest first, history newest first", () => {
    const o = (id: string, mins: number) => ({ id, createdAtUtc: new Date(Date.now() - mins * 60000).toISOString() });
    const merged = mergeQueueOrders([[o("a", 5), o("b", 30)], [o("b", 30), o("c", 10)]], "preparing");
    expect(merged.map((x) => x.id)).toEqual(["b", "c", "a"]);
    expect(mergeQueueOrders([[o("a", 5), o("b", 30)]], "history").map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("merged page past 30 per status is exactly the queue's oldest 30", () => {
    // Each status page is the server's oldest 30 of 35; interleaved
    // ages prove the merged cut, not per-status blocks.
    const at = (id: string, mins: number) => ({ id, createdAtUtc: new Date(mins * 60000).toISOString() });
    const confirmed = Array.from({ length: 30 }, (_, i) => at(`c${i}`, i * 2));
    const preparing = Array.from({ length: 30 }, (_, i) => at(`p${i}`, i * 2 + 1));
    const page = mergeQueuePage([confirmed, preparing], "preparing");
    expect(page).toHaveLength(30);
    expect(page[0]!.id).toBe("c0");
    expect(page[29]!.id).toBe("p14"); // minutes 0..29, nothing newer
    const history = mergeQueuePage(
      [Array.from({ length: 30 }, (_, i) => at(`h${i}`, 100 - i))], "history");
    expect(history[0]!.id).toBe("h0");
  });
});

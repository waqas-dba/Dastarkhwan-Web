import { describe, expect, it } from "vitest";
import { domainOwnershipView, domainServingView, domainStatusView, normalizeHost } from "./status";

describe("domainStatusView", () => {
  it("maps server statuses to the three plain states", () => {
    expect(domainStatusView("Pending").key).toBe("waiting");
    expect(domainStatusView("pending_verification").key).toBe("waiting");
    expect(domainStatusView("Verified").key).toBe("ready");
    expect(domainStatusView("ready").label).toBe("Proved — not main yet");
    expect(domainStatusView("Active").key).toBe("live");
    // Verified alone does NOT serve — only Active + primary does.
    expect(domainStatusView("LIVE").label).toBe("Live — main address");
    expect(domainStatusView("Active").hint).toContain("main address");
  });

  it("maps the numeric wire enum 0|1|2 (Pending|Verified|Active)", () => {
    expect(domainStatusView(0).key).toBe("waiting");
    expect(domainStatusView(1).key).toBe("ready");
    expect(domainStatusView(2).key).toBe("live");
    expect(domainStatusView("1").key).toBe("ready");
    expect(domainStatusView("2").label).toBe("Live — main address");
  });

  it("unknown or missing statuses fall back to Waiting, failures to Not working", () => {
    expect(domainStatusView(undefined).key).toBe("waiting");
    expect(domainStatusView("").key).toBe("waiting");
    expect(domainStatusView("failed").key).toBe("problem");
  });
});

describe("normalizeHost", () => {
  it("accepts a plain host and cleans up pasted URLs", () => {
    expect(normalizeHost("www.myrestaurant.pk")).toBe("www.myrestaurant.pk");
    expect(normalizeHost("  HTTPS://www.MyRestaurant.pk/ ")).toBe("www.myrestaurant.pk");
    expect(normalizeHost("myrestaurant.pk/menu")).toBe("myrestaurant.pk");
  });

  it("rejects things that cannot be a web address", () => {
    expect(normalizeHost("")).toBeNull();
    expect(normalizeHost("myrestaurant")).toBeNull();
    expect(normalizeHost("my restaurant.pk")).toBeNull();
    expect(normalizeHost("www.my_restaurant.pk")).toBeNull();
  });
});

describe("domainServingView", () => {
  it("only Active + primary serves", () => {
    expect(domainServingView({ status: 2, isPrimary: true }, true)).toEqual({ serving: true, reason: null });
    // Plan unreadable: never claim live.
    const unknown = domainServingView({ status: 2, isPrimary: true }, null);
    expect(unknown.serving).toBe(false);
    expect(unknown.unknown).toBe(true);
    // Server-stated truth wins either way.
    expect(domainServingView({ status: 2, isPrimary: true, isServing: true }, null).serving).toBe(true);
    expect(domainServingView({ status: 2, isPrimary: true, isServing: false, notServingReason: "Plan paused." }, true).reason).toBe("Plan paused.");
    const verified = domainServingView({ status: 1, isPrimary: false });
    expect(verified.serving).toBe(false);
    expect(verified.reason).toContain("not your main address yet");
    expect(domainServingView({ status: 2, isPrimary: false }).serving).toBe(false);
  });
  it("known missing entitlement is the plain reason", () => {
    const v = domainServingView({ status: 2, isPrimary: true }, false);
    expect(v.serving).toBe(false);
    expect(v.reason).toContain("plan does not include");
  });
  it("pending is not serving with proof reason", () => {
    expect(domainServingView({ status: 0 }).serving).toBe(false);
  });
});

describe("domainOwnershipView (Q-08)", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  it("no failure standing = no warning", () => {
    expect(domainOwnershipView({}, now)).toBeNull();
    expect(domainOwnershipView({ ownershipCheckFailedSinceUtc: null }, now)).toBeNull();
  });
  it("inside grace warns with days left", () => {
    const v = domainOwnershipView({ ownershipCheckFailedSinceUtc: "2026-12-15T12:00:00Z" }, now);
    expect(v?.level).toBe("warning");
    expect(v?.text).toContain("5 more days");
  });
  it("past grace is lapsed and says stopped", () => {
    const v = domainOwnershipView({ ownershipCheckFailedSinceUtc: "2026-12-01T12:00:00Z" }, now);
    expect(v?.level).toBe("lapsed");
    expect(v?.text).toContain("stopped opening your shop");
  });
});

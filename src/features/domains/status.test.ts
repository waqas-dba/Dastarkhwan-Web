import { describe, expect, it } from "vitest";
import { domainStatusView, normalizeHost } from "./status";

describe("domainStatusView", () => {
  it("maps server statuses to the three plain states", () => {
    expect(domainStatusView("Pending").key).toBe("waiting");
    expect(domainStatusView("pending_verification").key).toBe("waiting");
    expect(domainStatusView("Verified").key).toBe("ready");
    expect(domainStatusView("ready").label).toBe("Proved");
    expect(domainStatusView("Active").key).toBe("live");
    // Never "Live": a proved/chosen domain does not serve the shop yet.
    expect(domainStatusView("LIVE").label).toBe("Chosen as main");
    expect(domainStatusView("Active").hint).toContain("not live yet");
  });

  it("maps the numeric wire enum 0|1|2 (Pending|Verified|Active)", () => {
    expect(domainStatusView(0).key).toBe("waiting");
    expect(domainStatusView(1).key).toBe("ready");
    expect(domainStatusView(2).key).toBe("live");
    expect(domainStatusView("1").key).toBe("ready");
    expect(domainStatusView("2").label).toBe("Chosen as main");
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

import { describe, expect, it } from "vitest";
import { hostKind, rootDecision } from "./customDomain";

describe("custom-domain boot", () => {
  it("platform and dev hosts never resolve", () => {
    expect(hostKind("dastarkhwan.pk", ["dastarkhwan.pk"])).toBe("platform");
    expect(hostKind("localhost", [])).toBe("platform");
    expect(hostKind("127.0.0.1", ["dastarkhwan.pk"])).toBe("platform");
    expect(rootDecision("platform", null)).toEqual({ kind: "platform-home" });
  });
  it("resolved custom domain opens the shop slug route", () => {
    expect(hostKind("www.myrestaurant.pk", ["dastarkhwan.pk"])).toBe("custom-strict");
    expect(rootDecision("custom-strict", "my-shop")).toEqual({ kind: "shop", slug: "my-shop" });
    expect(rootDecision("custom-tolerant", "my-shop")).toEqual({ kind: "shop", slug: "my-shop" });
  });
  it("identical 404 is a plain not-found when platform hosts are configured", () => {
    expect(rootDecision("custom-strict", null)).toEqual({ kind: "not-found" });
  });
  it("unconfigured platform hosts fall back tolerantly instead of breaking home", () => {
    expect(hostKind("www.myrestaurant.pk", [])).toBe("custom-tolerant");
    expect(rootDecision("custom-tolerant", null)).toEqual({ kind: "platform-home" });
  });
});

import { describe, expect, it } from "vitest";
import { originState, readOrigin, resolveBack } from "./origin";

describe("NAV contextual Back origin", () => {
  it("origin carries exact path+query, label and scroll", () => {
    const s = originState("/app/orders?group=preparing&branchId=b1&page=2", "Orders");
    expect(readOrigin(s)).toMatchObject({
      to: "/app/orders?group=preparing&branchId=b1&page=2",
      label: "Orders",
    });
  });
  it("Back returns to the origin with scroll restore and grandparent re-armed", () => {
    const state = {
      origin: { to: "/app/orders/o1", label: "order", scrollY: 120 },
      parentOrigin: { to: "/app/orders?group=new", label: "Orders", scrollY: 40 },
    };
    const back = resolveBack(state, "/app/orders/o1/receipt", { to: "/app/orders/o1", label: "order" });
    expect(back.to).toBe("/app/orders/o1");
    expect(back.state.restoreScroll).toBe(120);
    expect(back.state.origin?.to).toBe("/app/orders?group=new");
  });
  it("scroll is captured at click time, not render time", () => {
    let y = 0;
    Object.defineProperty(window, "scrollY", { configurable: true, get: () => y });
    const s = originState("/app/orders?group=new", "Orders");
    y = 640; // person scrolled down the queue after render, then tapped
    // The router clones state into history on navigation, evaluating
    // the getter then; structuredClone is that same read.
    const cloned = structuredClone(s);
    expect(readOrigin(cloned)?.scrollY).toBe(640);
  });
  it("direct entry (no state) uses the safe fallback, never history", () => {
    const back = resolveBack(null, "/app/orders/o1", { to: "/app/orders", label: "Orders" });
    expect(back).toEqual({ to: "/app/orders", label: "Orders", state: {} });
  });
  it("rejects off-app or self origins", () => {
    expect(readOrigin({ origin: { to: "https://evil.example", label: "x" } })).toBeNull();
    expect(readOrigin({ origin: { to: "//evil.example", label: "x" } })).toBeNull();
    const back = resolveBack(
      { origin: { to: "/app/orders/o1", label: "order" } },
      "/app/orders/o1",
      { to: "/app/orders", label: "Orders" },
    );
    expect(back.to).toBe("/app/orders");
  });
});

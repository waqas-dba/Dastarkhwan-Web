import { describe, expect, it } from "vitest";
import { PLAN_PAUSED_WORDS, shopStatusWords } from "./shopStatus";

describe("shopStatusWords (UX-010 one vocabulary)", () => {
  it("maps each state to its plain words with the remedy named", () => {
    expect(shopStatusWords({ status: "Active", withinHours: true })).toMatchObject({
      key: "open-now",
      label: "Open now",
    });
    expect(shopStatusWords({ status: "Active", withinHours: false })).toMatchObject({
      key: "closed-outside-hours",
      label: "Closed — outside hours",
    });
    expect(shopStatusWords({ status: "Active", withinHours: false }).helper).toMatch(/Opening hours/);
    expect(shopStatusWords({ status: "Suspended" })).toMatchObject({
      key: "paused-by-you",
      label: "Paused by you",
    });
    expect(shopStatusWords({ status: "Suspended" }).helper).toMatch(/open it again/);
    expect(shopStatusWords({ status: "Active", planPaused: true })).toMatchObject({
      key: "paused-plan",
      label: "Paused — plan needed",
    });
    expect(shopStatusWords({ status: "Active", planPaused: true }).helper).toMatch(/Plan & bills/);
    expect(shopStatusWords({ status: "Draft" })).toMatchObject({
      key: "not-open-yet",
      label: "Not open yet",
    });
    expect(shopStatusWords({ status: "Closed" })).toMatchObject({
      key: "closed-forever",
      label: "Closed forever",
    });
  });

  it("pending upgrade reads Upgrade waiting and working normally, never plan needed", () => {
    const words = shopStatusWords({
      status: "Active",
      planPaused: true,
      upgradeRestricted: true,
      subject: "branch",
    });
    expect(words).toMatchObject({ key: "upgrade-waiting", label: "Upgrade waiting" });
    expect(words.helper).toMatch(/working normally on your current plan/);
    expect(words.helper).not.toMatch(/restricted/);
    expect(words.helper).not.toMatch(/Choose or pay for a plan/);
    // Lifecycle still wins over the upgrade axis.
    expect(
      shopStatusWords({ status: "Suspended", upgradeRestricted: true }).key,
    ).toBe("paused-by-you");
    expect(shopStatusWords({ status: "Draft", upgradeRestricted: true }).key).toBe(
      "not-open-yet",
    );
  });

  it("self-paused and plan-paused never share a headline", () => {
    expect(shopStatusWords({ status: "Suspended" }).label).not.toBe(PLAN_PAUSED_WORDS.label);
    expect(PLAN_PAUSED_WORDS.label).toBe("Paused — plan needed");
  });

  it("precedence: closed/draft/self-paused win over plan and hours", () => {
    expect(shopStatusWords({ status: "Closed", planPaused: true, withinHours: true }).key).toBe("closed-forever");
    expect(shopStatusWords({ status: "Draft", planPaused: true }).key).toBe("not-open-yet");
    expect(shopStatusWords({ status: "Suspended", planPaused: true, withinHours: true }).key).toBe("paused-by-you");
    expect(shopStatusWords({ status: "Active", planPaused: true, withinHours: true }).key).toBe("paused-plan");
  });

  it("never fakes open-now when hours are unknown, and reads numeric enums", () => {
    expect(shopStatusWords({ status: "Active" })).toMatchObject({ key: "open-hours-unknown", label: "Open" });
    expect(shopStatusWords({ status: 1, withinHours: true }).label).toBe("Open now");
    expect(shopStatusWords({ status: 2 }).label).toBe("Paused by you");
    expect(shopStatusWords({ status: "0" }).label).toBe("Not open yet");
    expect(shopStatusWords({ status: "Mystery" }).key).toBe("unknown");
  });

  it("branch subject reads as the branch", () => {
    expect(shopStatusWords({ status: "Suspended", subject: "branch" }).helper).toMatch(/this branch/);
    expect(shopStatusWords({ status: "Active", withinHours: false, subject: "branch" }).helper).toMatch(
      /^This branch is outside/,
    );
  });
});

describe("backend verdict legs (Q-11)", () => {
  it("plan leg wins over hours leg with the plan remedy", () => {
    expect(
      shopStatusWords({ status: "Active", planPaused: true, withinHours: true, subject: "branch" }),
    ).toMatchObject({ key: "paused-plan", label: "Paused — plan needed" });
    expect(
      shopStatusWords({ status: "Active", planPaused: false, withinHours: false, subject: "branch" }),
    ).toMatchObject({ key: "closed-outside-hours" });
  });

  it("unknown legs stay plain Open, never faked Open now", () => {
    expect(shopStatusWords({ status: "Active", withinHours: null })).toMatchObject({
      key: "open-hours-unknown",
      label: "Open",
    });
  });
});

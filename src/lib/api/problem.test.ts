import { describe, expect, it } from "vitest";
import { networkFailureProblem } from "./problem";

describe("networkFailureProblem — offline device vs unreachable server", () => {
  it("device offline: plain internet message", () => {
    const p = networkFailureProblem(false);
    expect(p.code).toBe("network.offline");
    expect(p.detail).toBe("No internet connection. Check your connection and try again.");
  });
  it("device online but fetch failed: server message, not internet blame", () => {
    const p = networkFailureProblem(true);
    expect(p.code).toBe("network.server_unreachable");
    expect(p.detail).toBe("We could not reach the server. Please try again in a moment.");
    expect(p.detail).not.toMatch(/internet/i);
  });
});

import { parseProblem } from "./problem";

describe("parseProblem — bare 5xx means server unreachable", () => {
  it("bare text/plain 500 (dev proxy, API down) maps to server message", async () => {
    const res = new Response("", { status: 500, headers: { "Content-Type": "text/plain" } });
    const p = await parseProblem(res);
    expect(p.detail).toBe("We could not reach the server. Please try again in a moment.");
  });
  it("API 500 with problem body keeps its detail", async () => {
    const res = new Response(
      JSON.stringify({ type: "urn:x", title: "Boom", status: 500, detail: "Database exploded." }),
      { status: 500, headers: { "Content-Type": "application/problem+json" } },
    );
    const p = await parseProblem(res);
    expect(p.detail).toBe("Database exploded.");
  });
});

describe("parseProblem — problems[] extension (M-2)", () => {
  it("parses the full structured problem list", async () => {
    const res = new Response(
      JSON.stringify({
        type: "catalog.publish_validation_failed",
        title: "Cannot publish",
        status: 422,
        detail: "First problem… (+1 more)",
        problems: [
          { code: "no_price", message: "Burger has no price.", productName: "Burger" },
          { code: "no_choices", message: "Pizza extras have no choices.", productName: "Pizza" },
        ],
      }),
      { status: 422, headers: { "Content-Type": "application/problem+json" } },
    );
    const p = await parseProblem(res);
    expect(p.code).toBe("catalog.publish_validation_failed");
    expect(p.problems).toEqual([
      { code: "no_price", message: "Burger has no price.", productName: "Burger" },
      { code: "no_choices", message: "Pizza extras have no choices.", productName: "Pizza" },
    ]);
  });
  it("absent problems parse as an empty list", async () => {
    const res = new Response(
      JSON.stringify({ type: "x", title: "Nope", status: 409, detail: "Already done." }),
      { status: 409, headers: { "Content-Type": "application/problem+json" } },
    );
    expect((await parseProblem(res)).problems).toEqual([]);
  });
});

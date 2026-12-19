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
    expect(p.detail).not.toMatch(/internet|backend/i);
  });
});

import { parseProblem } from "./problem";

describe("parseProblem — H4: only proxy 502/503/504 is network; bare 500 is a server error", () => {
  it("bare text/plain 500 is a server error, NOT server-unreachable", async () => {
    const res = new Response("", { status: 500, headers: { "Content-Type": "text/plain" } });
    const p = await parseProblem(res);
    expect(p.status).toBe(500);
    expect(p.code).toBe("http.500");
    expect(p.code).not.toMatch(/^network\./);
    expect(p.detail).not.toMatch(/backend/i);
  });
  it("HTML 500 error page is a server error, not network", async () => {
    const res = new Response("<html><body><h1>500 Internal Server Error</h1></body></html>", {
      status: 500,
      headers: { "Content-Type": "text/html" },
    });
    const p = await parseProblem(res);
    expect(p.status).toBe(500);
    expect(p.code).not.toMatch(/^network\./);
  });
  it("generic-detail 500 with only an http.500 code is a server error", async () => {
    const res = new Response(
      JSON.stringify({
        type: "https://dastarkhwan.example/problems/http.500",
        title: "http.500",
        status: 500,
        detail: "Something went wrong. Please try again.",
      }),
      { status: 500, headers: { "Content-Type": "application/problem+json" } },
    );
    const p = await parseProblem(res);
    expect(p.status).toBe(500);
    expect(p.code).toBe("http.500");
  });
  it.each([502, 503, 504])("bare proxy %i maps to customer-safe server-unreachable", async (status) => {
    const res = new Response("", { status, headers: { "Content-Type": "text/plain" } });
    const p = await parseProblem(res);
    expect(p.code).toBe("network.server_unreachable");
    expect(p.detail).toBe("We could not reach the server. Please try again in a moment.");
    expect(p.detail).not.toMatch(/backend/i);
  });
  it("gateway JSON 502 with only a title maps to server-unreachable", async () => {
    const res = new Response(
      JSON.stringify({ title: "Bad Gateway", status: 502 }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
    const p = await parseProblem(res);
    expect(p.code).toBe("network.server_unreachable");
    expect(p.detail).not.toMatch(/backend|Something went wrong/i);
  });
  it("503 with a real backend code is the API answering — keeps its detail", async () => {
    const res = new Response(
      JSON.stringify({
        type: "https://dastarkhwan.example/problems/server.busy",
        title: "server.busy",
        status: 503,
        detail: "Busy right now.",
      }),
      { status: 503, headers: { "Content-Type": "application/problem+json" } },
    );
    const p = await parseProblem(res);
    expect(p.status).toBe(503);
    expect(p.code).toBe("server.busy");
    expect(p.detail).toBe("Busy right now.");
  });
  it("API 500 with a real backend code keeps its detail", async () => {
    const res = new Response(
      JSON.stringify({
        type: "https://dastarkhwan.example/problems/store.boundary_failed",
        title: "store.boundary_failed",
        status: 500,
        detail: "The boundary could not be saved because the shop is closed.",
      }),
      { status: 500, headers: { "Content-Type": "application/problem+json" } },
    );
    const p = await parseProblem(res);
    expect(p.code).toBe("store.boundary_failed");
    expect(p.detail).toMatch(/shop is closed/);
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

describe("parseProblem — OB-09 field errors", () => {
  it("parses the additive errors extension, detail stays first message", async () => {
    const res = new Response(
      JSON.stringify({
        type: "urn:corekit:store:error:store.validation",
        title: "Invalid request",
        status: 400,
        detail: "A store name is required.",
        errorCode: "store.validation",
        errors: [
          { field: "name", message: "A store name is required." },
          { field: "address.city", message: "A city is required." },
          { field: "", message: "Check the form." },
          { nope: true },
        ],
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
    const p = await parseProblem(res);
    expect(p.detail).toBe("A store name is required.");
    expect(p.fieldErrors).toEqual([
      { field: "name", message: "A store name is required." },
      { field: "address.city", message: "A city is required." },
      { field: "", message: "Check the form." },
    ]);
  });

  it("older backends without errors parse to an empty list", async () => {
    const res = new Response(
      JSON.stringify({ title: "Invalid request", status: 400, detail: "Nope.", errorCode: "x.y" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
    expect((await parseProblem(res)).fieldErrors).toEqual([]);
  });
});

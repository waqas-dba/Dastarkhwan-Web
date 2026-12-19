import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installGlobalErrorHandlers,
  reportClientError,
  setClientErrorReporter,
  type ClientErrorEvent,
} from "./errorReporting";

/** OPS-03 telemetry hook: structured, PII-free events to the
 *  pluggable reporter (structured console by default), deduped and
 *  capped, and reporting itself never throws. */

let events: ClientErrorEvent[] = [];

beforeEach(() => {
  events = [];
  setClientErrorReporter((event) => events.push(event));
  window.history.pushState({}, "", "/s/my-shop/order/12345?token=secret-value");
});

afterEach(() => {
  setClientErrorReporter(null);
  window.history.pushState({}, "", "/");
});

describe("reportClientError (OPS-03)", () => {
  it("emits a structured event with redacted path and no query string", () => {
    reportClientError("render", new TypeError("cannot read x of undefined"));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "render",
      name: "TypeError",
      message: "cannot read x of undefined",
      // Order number redacted; the ?token= query never appears.
      path: "/s/my-shop/order/:id",
    });
    expect(JSON.stringify(events[0])).not.toContain("secret-value");
    expect(events[0]?.at).toBeTruthy();
  });

  it("redacts long opaque path segments (table QR tokens)", () => {
    window.history.pushState({}, "", "/t/abcdefghijklmnopqrstuvwxyz0123456789");
    reportClientError("window", new Error("boom on table page"));
    expect(events[0]?.path).toBe("/t/:id");
  });

  it("strips query strings embedded in error messages", () => {
    reportClientError(
      "rejection",
      new Error("fetch failed https://example.test/x?token=secret-value"),
    );
    expect(events[0]?.message).not.toContain("secret-value");
  });

  it("redacts DK-… order numbers and short ids/tokens in paths", () => {
    // Real order-number shapes (DK-1042, DK-main-101) are neither
    // long nor numeric, and a table token need not be long either.
    window.history.pushState({}, "", "/s/my-shop/order/DK-main-101");
    reportClientError("render", new Error("order page crash one"));
    window.history.pushState({}, "", "/s/my-shop/order/DK-1042");
    reportClientError("render", new Error("order page crash two"));
    window.history.pushState({}, "", "/t/secret-token");
    reportClientError("render", new Error("table page crash"));
    window.history.pushState({}, "", "/app/orders/o1/receipt");
    reportClientError("render", new Error("receipt crash"));
    window.history.pushState({}, "", "/app/tables/sessions/s9");
    reportClientError("render", new Error("session crash"));
    expect(events.map((e) => e.path)).toEqual([
      "/s/my-shop/order/:id",
      "/s/my-shop/order/:id",
      "/t/:id",
      "/app/orders/:id/receipt",
      "/app/tables/sessions/:id",
    ]);
  });

  it("keeps literal route segments under id parents readable", () => {
    window.history.pushState({}, "", "/app/orders/new");
    reportClientError("render", new Error("new order crash"));
    window.history.pushState({}, "", "/app/menu/products/new");
    reportClientError("render", new Error("new product crash"));
    expect(events.map((e) => e.path)).toEqual([
      "/app/orders/new",
      "/app/menu/products/new",
    ]);
  });

  it("scrubs order numbers, emails and phones from messages", () => {
    reportClientError(
      "rejection",
      new Error(
        "Order DK-main-101 failed for owner@shop.example.pk, call +92 300 1234567 or 0300-7654321",
      ),
    );
    expect(events[0]?.message).toBe(
      "Order [order] failed for [email], call [phone] or [phone]",
    );
  });

  it("scrubs token-bearing URLs and credential assignments from messages", () => {
    reportClientError(
      "window",
      new Error("fetch https://shop.example/t/AbC123xYz9?token=secret-value failed"),
    );
    reportClientError(
      "window",
      new Error("GET /s/my-shop/order/DK-1042?access=xyz789 refused"),
    );
    reportClientError(
      "window",
      new Error("Authorization: Bearer abc.def-123456 token=xyz789"),
    );
    expect(events.map((e) => e.message)).toEqual([
      "fetch /t/:id failed",
      "GET /s/my-shop/order/:id refused",
      "Authorization: [redacted] [redacted] token=[redacted]",
    ]);
    expect(JSON.stringify(events)).not.toContain("secret-value");
    expect(JSON.stringify(events)).not.toContain("AbC123xYz9");
  });

  it("scrubs GUIDs and short alphanumeric ids from messages", () => {
    reportClientError(
      "render",
      new Error(
        "customer 3f8a1c2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b (c42, ord-123) not found",
      ),
    );
    expect(events[0]?.message).toBe("customer [id] ([id], [id]) not found");
  });

  it("keeps safe diagnostic text, asset names, dates and status codes", () => {
    reportClientError(
      "render",
      new TypeError("Cannot read properties of undefined (reading 'total')"),
    );
    reportClientError(
      "window",
      new Error("Unable to preload CSS for /assets/index-a1b2c3d4.css"),
    );
    reportClientError("rejection", new Error("API 500 on 2026-12-19 after 3000 ms"));
    expect(events.map((e) => e.message)).toEqual([
      "Cannot read properties of undefined (reading 'total')",
      "Unable to preload CSS for /assets/index-a1b2c3d4.css",
      "API 500 on 2026-12-19 after 3000 ms",
    ]);
  });

  it("scrubs a free-text error name too", () => {
    const error = new Error("boom");
    error.name = "owner@shop.example.pk";
    reportClientError("render", error);
    expect(events[0]?.name).toBe("[email]");
  });

  it("dedupes repeat failures and skips benign ResizeObserver noise", () => {
    reportClientError("render", new Error("same crash"));
    reportClientError("render", new Error("same crash"));
    reportClientError("window", new Error("ResizeObserver loop limit exceeded"));
    expect(events).toHaveLength(1);
  });

  it("never throws, even when the registered reporter throws", () => {
    setClientErrorReporter(() => {
      throw new Error("sink down");
    });
    expect(() => reportClientError("render", new Error("crash"))).not.toThrow();
  });

  it("defaults to one structured console line when no reporter is registered", () => {
    setClientErrorReporter(null);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      reportClientError("route", new Error("route blew up"));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]?.[0]).toContain("client error");
      expect(spy.mock.calls[0]?.[1]).toMatchObject({ kind: "route" });
    } finally {
      spy.mockRestore();
    }
  });

  it("global handlers capture window errors and unhandled rejections", () => {
    installGlobalErrorHandlers();
    installGlobalErrorHandlers(); // idempotent: still one report each
    window.dispatchEvent(
      new ErrorEvent("error", { error: new Error("async throw") }),
    );
    const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
    rejection.reason = new Error("promise blew up");
    window.dispatchEvent(rejection);
    expect(events.map((e) => [e.kind, e.message])).toEqual([
      ["window", "async throw"],
      ["rejection", "promise blew up"],
    ]);
  });
});

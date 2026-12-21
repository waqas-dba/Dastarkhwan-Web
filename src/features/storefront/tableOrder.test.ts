import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ requests: [] as { path: string; body?: unknown }[] }));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    calls.requests.push({ path, body: opts?.body });
    return { orderNumber: "DK-1", status: 0 };
  }),
}));

import { getMenu, getTableMenu, getTablePolicy, placeTableOrder } from "./api";

describe("guest table order payload", () => {
  it("sends token, lines, customerName, customerPhone and idempotencyKey", async () => {
    calls.requests.length = 0;
    await placeTableOrder(
      "tok-123",
      [
        {
          menuItemId: "00000000-0000-0000-0000-000000000000",
          variantId: null,
          modifierIds: [],
          quantity: 2,
          notes: null,
          orderCode: "1-0.0",
          variantOrderCode: null,
          modifierOrderCodes: [],
        },
      ],
      {
        customerName: "Guest One",
        customerPhone: "0300 1234567",
        idempotencyKey: "idem-abc",
        expectedTotal: 1150,
        acceptOrderingTerms: false,
        acceptedTermsContentSha256: null,
      },
    );
    expect(calls.requests).toHaveLength(1);
    expect(calls.requests[0]!.path).toBe("/qr/table/orders");
    expect(calls.requests[0]!.body).toEqual({
      token: "tok-123",
      lines: [
        {
          menuItemId: "00000000-0000-0000-0000-000000000000",
          variantId: null,
          modifierIds: [],
          quantity: 2,
          notes: null,
          orderCode: "1-0.0",
          variantOrderCode: null,
          modifierOrderCodes: [],
        },
      ],
      customerName: "Guest One",
      customerPhone: "0300 1234567",
      idempotencyKey: "idem-abc",
      expectedTotal: 1150,
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
    });
  });

  it("E-02: omits name/mobile entirely when the guest gave neither", async () => {
    calls.requests.length = 0;
    await placeTableOrder("tok-123", [], {
      idempotencyKey: "idem-anon",
      expectedTotal: 500,
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
    });
    expect(calls.requests[0]!.body).toEqual({
      token: "tok-123",
      lines: [],
      idempotencyKey: "idem-anon",
      expectedTotal: 500,
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
    });
  });

  it("carries the verification location and status when the guest shared it", async () => {
    calls.requests.length = 0;
    await placeTableOrder("tok-123", [], {
      customerName: "Guest One",
      customerPhone: "0300 1234567",
      idempotencyKey: "idem-abc",
      expectedTotal: 500,
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
      location: { latitude: 33.7, longitude: 73.0, accuracyMeters: 24 },
      locationStatus: "granted",
    });
    expect(calls.requests[0]!.body).toMatchObject({
      location: { latitude: 33.7, longitude: 73.0, accuracyMeters: 24 },
      locationStatus: "granted",
    });
    // Denied under a check policy: status only, no invented location.
    calls.requests.length = 0;
    await placeTableOrder("tok-123", [], {
      customerName: "Guest One",
      customerPhone: "0300 1234567",
      idempotencyKey: "idem-def",
      expectedTotal: 500,
      acceptOrderingTerms: false,
      acceptedTermsContentSha256: null,
      locationStatus: "denied",
    });
    expect(calls.requests[0]!.body).toMatchObject({ locationStatus: "denied" });
    expect(calls.requests[0]!.body).not.toHaveProperty("location");
  });

  it("sends the agreed terms snapshot when terms are published", async () => {
    calls.requests.length = 0;
    await placeTableOrder("tok-123", [], {
      idempotencyKey: "idem-terms",
      expectedTotal: 500,
      acceptOrderingTerms: true,
      acceptedTermsContentSha256: "terms-sha-2",
    });
    expect(calls.requests[0]!.body).toMatchObject({
      acceptOrderingTerms: true,
      acceptedTermsContentSha256: "terms-sha-2",
    });
  });

  it("fetches a published policy by QR token and kind, never by slug", async () => {
    calls.requests.length = 0;
    await getTablePolicy("tok-123", "terms");
    await getTablePolicy("tok-123", "privacy");
    expect(calls.requests).toEqual([
      { path: "/qr/table/policy", body: { token: "tok-123", kind: "terms" } },
      { path: "/qr/table/policy", body: { token: "tok-123", kind: "privacy" } },
    ]);
  });

  it("fetches the table menu by QR token", async () => {
    calls.requests.length = 0;
    await getTableMenu("tok-123");
    expect(calls.requests).toHaveLength(1);
    expect(calls.requests[0]!.path).toBe("/qr/table/menu");
    expect(calls.requests[0]!.body).toEqual({ token: "tok-123" });
  });

  it("fetches the guest menu in dine-in channel for the branch when known", async () => {
    calls.requests.length = 0;
    await getMenu("shop", "main", "DineIn");
    expect(calls.requests[0]!.path).toBe("/s/shop/branches/main/menu?channel=DineIn");
    calls.requests.length = 0;
    await getMenu("shop", null, "DineIn");
    expect(calls.requests[0]!.path).toBe("/s/shop/menu?channel=DineIn");
  });
});

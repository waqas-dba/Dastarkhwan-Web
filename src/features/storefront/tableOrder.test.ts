import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ requests: [] as { path: string; body?: unknown }[] }));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { body?: unknown }) => {
    calls.requests.push({ path, body: opts?.body });
    return { orderNumber: "DK-1", status: 0 };
  }),
}));

import { getMenu, placeTableOrder } from "./api";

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
    });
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

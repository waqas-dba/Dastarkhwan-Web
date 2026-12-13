import { describe, expect, it, vi } from "vitest";

const apiRequest = vi.fn(async (..._args: unknown[]) => 3);
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...(args as [string])),
}));

import { ordersApi } from "./api";

describe("ordersApi.markAllRead", () => {
  it("posts once to the set-based read-all endpoint, no body", async () => {
    await expect(ordersApi.markAllRead()).resolves.toBe(3);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith("/orders/notifications/read-all", {
      method: "POST",
    });
  });
});

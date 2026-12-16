import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { path: string; method?: string; body?: unknown }[]);

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ path, method: options?.method, body: options?.body });
    return { id: "s1", latitude: 31.52, longitude: 74.36 };
  }),
  apiDownload: vi.fn(),
}));

import { storeApi } from "./api";

describe("store location contract", () => {
  it("PUT /store/location with { latitude, longitude }", async () => {
    const store = await storeApi.updateStoreLocation(31.52, 74.36);
    expect(calls).toEqual([
      {
        path: "/store/location",
        method: "PUT",
        body: { latitude: 31.52, longitude: 74.36 },
      },
    ]);
    expect(store.latitude).toBe(31.52);
    expect(store.longitude).toBe(74.36);
  });
});

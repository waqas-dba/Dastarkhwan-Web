import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  logoutSession: vi.fn(),
  refreshPlatformSession: vi.fn(),
}));

import {
  getPlatformNotificationReadState,
  markAllPlatformNotificationsRead,
  markPlatformNotificationRead,
} from "./api";

describe("platform notifications read-state contract", () => {
  beforeEach(() => apiRequestMock.mockReset());

  it("GET read-state, keeping only string keys", async () => {
    apiRequestMock.mockResolvedValueOnce({ readKeys: ["notif:payment:p1", 7, null] });
    await expect(getPlatformNotificationReadState()).resolves.toEqual({
      readKeys: ["notif:payment:p1"],
    });
    expect(apiRequestMock).toHaveBeenCalledWith("/platform/notifications/read-state", {
      auth: "platform",
    });
  });

  it("empty/absent body reads as no read keys, never a crash", async () => {
    apiRequestMock.mockResolvedValueOnce(null);
    await expect(getPlatformNotificationReadState()).resolves.toEqual({ readKeys: [] });
  });

  it("POST read {key} and read-all {keys}", async () => {
    apiRequestMock.mockResolvedValue({});
    await markPlatformNotificationRead("notif:payment:p1");
    expect(apiRequestMock).toHaveBeenCalledWith("/platform/notifications/read", {
      auth: "platform",
      method: "POST",
      body: { key: "notif:payment:p1" },
    });
    await markAllPlatformNotificationsRead(["notif:payment:p1", "notif:plan:t2"]);
    expect(apiRequestMock).toHaveBeenCalledWith("/platform/notifications/read-all", {
      auth: "platform",
      method: "POST",
      body: { keys: ["notif:payment:p1", "notif:plan:t2"] },
    });
  });
});

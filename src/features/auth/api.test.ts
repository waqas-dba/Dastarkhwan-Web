import { beforeEach, describe, expect, it, vi } from "vitest";
import { changePassword, logout, requestAccountDeletion } from "./api";
import { apiRequest, logoutSession } from "@/lib/api/client";
import { deregisterPushBestEffort } from "@/lib/push/deregisterForSignOut";

/** D-02: logout / password change / account deletion always proceed
 *  even when the push deregister pre-step fails outright. */
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async () => ({ id: "del-1", userId: "u1", status: 0, requestedAtUtc: "" })),
  logoutSession: vi.fn(async () => true),
}));
vi.mock("@/lib/push/deregisterForSignOut", () => ({
  deregisterPushBestEffort: vi.fn(async () => undefined),
}));

const mockedDeregister = vi.mocked(deregisterPushBestEffort);
const mockedApi = vi.mocked(apiRequest);
const mockedLogoutSession = vi.mocked(logoutSession);

beforeEach(() => {
  vi.clearAllMocks();
  mockedDeregister.mockRejectedValue(new Error("push chunk failed to load"));
  mockedApi.mockResolvedValue({
    id: "del-1",
    userId: "u1",
    status: 0,
    requestedAtUtc: "",
  } as never);
  mockedLogoutSession.mockResolvedValue(true);
});

describe("auth api sign-out pre-step (D-02)", () => {
  it("logout proceeds to sign-out when push deregister fails", async () => {
    await expect(logout()).resolves.toBe(true);
    expect(mockedLogoutSession).toHaveBeenCalledWith("tenant");
  });

  it("changePassword proceeds when push deregister fails", async () => {
    await expect(
      changePassword("old-password-1", "new-password-1"),
    ).resolves.toBeUndefined();
    expect(mockedApi).toHaveBeenCalledWith(
      "/identity/auth/change-password",
      expect.objectContaining({
        body: { currentPassword: "old-password-1", newPassword: "new-password-1" },
      }),
    );
  });

  it("requestAccountDeletion proceeds when push deregister fails", async () => {
    await expect(requestAccountDeletion("my-password-1")).resolves.toMatchObject({
      id: "del-1",
    });
    expect(mockedApi).toHaveBeenCalledWith(
      "/identity/auth/account-deletion-request",
      expect.objectContaining({ body: { password: "my-password-1" } }),
    );
  });
});

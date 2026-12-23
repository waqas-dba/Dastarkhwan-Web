import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  logoutSession: vi.fn(),
}));

import { getPlatformCaptchaConfig, resetPlatformCaptchaConfigCache } from "./api";
import { ApiProblem } from "@/lib/api/problem";

describe("platform captcha config (defensive across backend generations)", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    resetPlatformCaptchaConfigCache();
  });

  it("uses the platform-plane endpoint when it answers", async () => {
    apiRequestMock.mockResolvedValueOnce({
      enabled: true,
      mode: "always",
      provider: "turnstile",
      siteKey: "site-1",
    });
    await expect(getPlatformCaptchaConfig()).resolves.toEqual({
      enabled: true,
      mode: "always",
      provider: "turnstile",
      siteKey: "site-1",
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    expect(apiRequestMock).toHaveBeenCalledWith("/platform/auth/captcha-config", { auth: "none" });
  });

  it("platform enabled:false is authoritative — no tenant fallback", async () => {
    apiRequestMock.mockResolvedValueOnce({ enabled: false, mode: "off", provider: null, siteKey: null });
    await expect(getPlatformCaptchaConfig()).resolves.toMatchObject({ enabled: false });
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to the tenant-plane config when the platform endpoint is absent", async () => {
    apiRequestMock
      .mockRejectedValueOnce(new Error("404"))
      .mockResolvedValueOnce({ enabled: true, mode: "onSuspicious", provider: "hcaptcha", siteKey: "site-2" });
    await expect(getPlatformCaptchaConfig()).resolves.toMatchObject({
      enabled: true,
      provider: "hcaptcha",
    });
    expect(apiRequestMock).toHaveBeenNthCalledWith(2, "/identity/auth/captcha-config", { auth: "none" });
  });

  it("falls back when the platform answer has an unusable shape", async () => {
    apiRequestMock
      .mockResolvedValueOnce({ unexpected: true })
      .mockResolvedValueOnce({ enabled: false, mode: "off" });
    const cfg = await getPlatformCaptchaConfig();
    expect(cfg).toMatchObject({ enabled: false });
    expect(cfg.unavailable).toBeUndefined();
    expect(apiRequestMock).toHaveBeenCalledTimes(2);
  });


  it("both failing means config-unavailable (not safely disabled), never a throw", async () => {
    apiRequestMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    await expect(getPlatformCaptchaConfig()).resolves.toEqual({
      enabled: false,
      mode: "off",
      provider: null,
      siteKey: null,
      unavailable: true,
    });
  });

  it("network failure skips the tenant fallback and cools down (backend down)", async () => {
    apiRequestMock.mockRejectedValue(
      new ApiProblem(0, "network.server_unreachable", "We could not reach the server."),
    );
    await expect(getPlatformCaptchaConfig()).resolves.toMatchObject({ enabled: false });
    // One refused request, not two; remounts inside the cooldown fetch nothing.
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    await expect(getPlatformCaptchaConfig()).resolves.toMatchObject({ enabled: false });
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
  });
});

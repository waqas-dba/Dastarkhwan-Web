import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Final auth review 2026-12-23 (Lane B): captcha state honesty and
 * anonymous-refresh console noise. Mock API only.
 */

const apiRequestMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, apiRequest: apiRequestMock };
});

import {
  captchaNotice,
  resetCaptchaConfigCache,
  useCaptcha,
} from "./captcha";
import { isGoogleVisibleForConfig } from "./googleApi";
import { EMPTY_RUNTIME_CONFIG } from "@/lib/runtimeConfig";

beforeEach(() => {
  vi.clearAllMocks();
  resetCaptchaConfigCache();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("captcha states are distinct and never lock out", () => {
  it("server-disabled is disabled, with no notice and no block", async () => {
    apiRequestMock.mockResolvedValue({ enabled: false, mode: "off", provider: null, siteKey: null });
    const { result } = renderHook(() => useCaptcha());
    await waitFor(() => expect(result.current.status).toBe("disabled"));
    act(() => result.current.require());
    expect(result.current.blocked).toBe(false);
    expect(captchaNotice(result.current)).toBeNull();
  });

  it("config failure is config-unavailable, not safely disabled", async () => {
    apiRequestMock.mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useCaptcha());
    await waitFor(() => expect(result.current.status).toBe("config-unavailable"));
    expect(result.current.config?.unavailable).toBe(true);
    act(() => result.current.require());
    expect(result.current.blocked).toBe(false);
    expect(captchaNotice(result.current)).toMatch(/could not load the security-check settings/i);
  });

  it("enabled without usable provider/key is provider-unavailable", async () => {
    apiRequestMock.mockResolvedValue({ enabled: true, mode: "always", provider: null, siteKey: null });
    const { result } = renderHook(() => useCaptcha());
    await waitFor(() => expect(result.current.status).toBe("provider-unavailable"));
    expect(result.current.showWidget).toBe(false);
    expect(result.current.blocked).toBe(false);
    expect(captchaNotice(result.current)).toMatch(/not set up on this page/i);
  });

  it("unknown provider is provider-unavailable, never a dead widget", async () => {
    apiRequestMock.mockResolvedValue({ enabled: true, mode: "always", provider: "mystery", siteKey: "k" });
    const { result } = renderHook(() => useCaptcha());
    await waitFor(() => expect(result.current.status).toBe("provider-unavailable"));
    expect(result.current.blocked).toBe(false);
  });

  it("required widget blocks until solved; load failure unblocks with retry", async () => {
    apiRequestMock.mockResolvedValue({ enabled: true, mode: "always", provider: "turnstile", siteKey: "k" });
    const { result } = renderHook(() => useCaptcha());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.showWidget).toBe(true);
    expect(result.current.blocked).toBe(true);
    act(() => result.current.onWidgetFailed());
    expect(result.current.status).toBe("load-failed");
    expect(result.current.blocked).toBe(false);
    expect(captchaNotice(result.current)).toMatch(/could not load/i);
    act(() => result.current.retryWidget());
    expect(result.current.status).toBe("ready");
    expect(result.current.blocked).toBe(true);
    act(() => result.current.setToken("tok"));
    expect(result.current.blocked).toBe(false);
  });
});

describe("Google born-dark (owner ruling 2026-12-23)", () => {
  it("default runtime config renders no Google button anywhere", () => {
    expect(EMPTY_RUNTIME_CONFIG.googleEnabled).toBe(false);
    expect(isGoogleVisibleForConfig("localhost", EMPTY_RUNTIME_CONFIG)).toBe(false);
    expect(
      isGoogleVisibleForConfig("localhost", {
        ...EMPTY_RUNTIME_CONFIG,
        googleEnabled: true,
        googleClientId: "",
      }),
    ).toBe(false);
  });
});

import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LoginPage } from "./pages";
import PlatformLoginPage from "../platform/PlatformLoginPage";
import { platformMfaSetupWithToken } from "../platform/api";

/** Master auth audit 2026-12-22 (lane 3) regressions:
 *  - login must not promise plan selection at registration (binding:
 *    registration, plan selection and publication are separate);
 *  - password visibility toggle exposes its pressed state;
 *  - a stale mistyped authenticator code on the platform login view
 *    must not silently block the enrollment-token view (no code field
 *    there to show the error on);
 *  - authenticator code input keeps digits only, max 6. */
vi.mock("./api", () => ({
  activateEmployee: vi.fn(async () => undefined),
  changePassword: vi.fn(async () => undefined),
  forgotPassword: vi.fn(async () => undefined),
  login: vi.fn(async () => undefined),
  logout: vi.fn(async () => true),
  register: vi.fn(async () => undefined),
  resendVerification: vi.fn(async () => undefined),
  resetPassword: vi.fn(async () => undefined),
  verifyEmail: vi.fn(async () => undefined),
}));

vi.mock("../platform/api", () => ({
  getPlatformCaptchaConfig: vi.fn(async () => ({
    enabled: false,
    mode: "off",
    provider: null,
    siteKey: null,
  })),
  platformLogin: vi.fn(async () => ({})),
  platformMfaSetup: vi.fn(async () => ({})),
  platformMfaSetupWithToken: vi.fn(async () => ({
    enrollmentUri: "otpauth://totp/Dastarkhwan:staff@example.com?secret=" + "JBSWY3DP" + "EHPK3PXP" + "&issuer=Dastarkhwan",
    manualEntryKey: "JBSWY3DP" + "EHPK3PXP",
  })),
  platformMfaConfirm: vi.fn(async () => ({ accessToken: "platform-token" })),
  adoptPlatformSession: vi.fn((result: { accessToken?: string } | null | undefined) =>
    Boolean(result?.accessToken),
  ),
}));

vi.mock("@/lib/api/client", () => ({
  probeTenantSession: vi.fn(async () => "rejected"),
  probePlatformSession: vi.fn(async () => "rejected"),
  apiRequest: vi.fn(async () => {
    throw new Error("no network in test");
  }),
}));

vi.mock("@/lib/theme/ThemeToggle", () => ({ ThemeToggle: () => null }));

const captchaOff = vi.hoisted(() => () => ({
  useCaptcha: () => ({
    config: { enabled: false, mode: "off" },
    status: "disabled",
    required: false,
    widgetFailed: false,
    onWidgetFailed: () => undefined,
    retryWidget: () => undefined,
    showWidget: false,
    token: null,
    require: () => undefined,
    reset: () => undefined,
    setToken: () => undefined,
    blocked: false,
    resetKey: 0,
  }),
  CaptchaWidget: () => null,
  captchaNotice: () => null,
}));
vi.mock("./captcha", captchaOff);

const mockedSetupWithToken = vi.mocked(platformMfaSetupWithToken);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("master auth audit lane 3", () => {
  it("login register link makes no plan-selection claim", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Create your account" })).toBeTruthy();
    expect(screen.queryByText(/choose your plan/i)).toBeNull();
  });

  it("password toggle exposes pressed state and switches type", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    const hide = screen.getByRole("button", { name: "Hide password" });
    expect(hide.getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Password") as HTMLInputElement).type).toBe("text");
  });

  it("stale mistyped code does not block the enrollment-token view", async () => {
    render(
      <MemoryRouter initialEntries={["/platform/login"]}>
        <PlatformLoginPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Email/), {
      target: { value: "staff@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery" },
    });
    // Mistyped (too short) code left behind on the login view.
    fireEvent.change(screen.getByLabelText(/Authenticator code/), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "I have an enrollment token" }));
    fireEvent.change(screen.getByLabelText(/Enrollment token/), {
      target: { value: "enrollment-token-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    await waitFor(() => expect(mockedSetupWithToken).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Set up your authenticator app/)).toBeTruthy();
  });

  it("authenticator code input keeps digits only, at most 6", () => {
    render(
      <MemoryRouter initialEntries={["/platform/login"]}>
        <PlatformLoginPage />
      </MemoryRouter>,
    );
    const code = screen.getByLabelText(/Authenticator code/) as HTMLInputElement;
    fireEvent.change(code, { target: { value: "12 34-5678" } });
    expect(code.value).toBe("123456");
    expect(code.getAttribute("autocomplete")).toBe("one-time-code");
  });
});

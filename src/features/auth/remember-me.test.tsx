import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { LoginPage } from "./pages";
import { login } from "./api";
import PlatformLoginPage from "../platform/PlatformLoginPage";
import { platformLogin, platformMfaConfirm } from "../platform/api";
import { apiRequest } from "@/lib/api/client";
import { setPlatformToken, setTenantSession } from "@/lib/auth/session";

// "Remember me on this device" (owner directive 2026-12-13): both sign-in
// forms show the checkbox ticked by default; the choice rides the login
// request as `rememberMe` (true = persistent refresh cookie, false =
// session-only). On the platform form the choice made at the password
// step must also ride the MFA confirm call, because confirm is what
// issues the signed-in token after enrollment.
vi.mock("./api", () => ({
  activateEmployee: vi.fn(async () => undefined),
  changePassword: vi.fn(async () => undefined),
  forgotPassword: vi.fn(async () => undefined),
  login: vi.fn(async () => undefined),
  logout: vi.fn(async () => undefined),
  register: vi.fn(async () => undefined),
  resendVerification: vi.fn(async () => undefined),
  resetPassword: vi.fn(async () => undefined),
  verifyEmail: vi.fn(async () => undefined),
}));

vi.mock("../platform/api", () => ({
  // Platform login reads its captcha config on mount (L5); disabled here
  // so no widget renders, matching the captchaOff mock below.
  getPlatformCaptchaConfig: vi.fn(async () => ({ enabled: false, mode: "off", provider: null, siteKey: null })),
  platformLogin: vi.fn(async () => ({ accessToken: "platform-token" })),
  platformMfaSetup: vi.fn(async () => ({})),
  platformMfaConfirm: vi.fn(async () => ({ accessToken: "platform-token" })),
  adoptPlatformSession: vi.fn((result: { accessToken?: string } | null | undefined) =>
    Boolean(result?.accessToken),
  ),
}));

// Captcha config (and any other direct call) fails closed in tests: no
// widget renders, exactly like an unreadable config in the browser.
vi.mock("@/lib/api/client", () => ({
  probeTenantSession: vi.fn(async () => "rejected"),
  probePlatformSession: vi.fn(async () => "rejected"),
  apiRequest: vi.fn(async () => {
    throw new Error("no network in test");
  }),
}));

vi.mock("@/lib/theme/ThemeToggle", () => ({
  ThemeToggle: () => null,
}));

// No captcha widget in these tests (config off), and no async config
// fetch settling after render.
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
vi.mock("@/features/auth/captcha", captchaOff);

const mockedLogin = vi.mocked(login);
const mockedPlatformLogin = vi.mocked(platformLogin);
const mockedPlatformMfaConfirm = vi.mocked(platformMfaConfirm);
const mockedApiRequest = vi.mocked(apiRequest);

beforeEach(() => {
  vi.clearAllMocks();
  mockedLogin.mockImplementation(async () => undefined as never);
  mockedPlatformLogin.mockImplementation(async () => ({ accessToken: "platform-token" }));
  mockedPlatformMfaConfirm.mockImplementation(async () => ({ accessToken: "platform-token" }));
  mockedApiRequest.mockImplementation(async () => {
    throw new Error("no network in test");
  });
});

afterEach(() => {
  setTenantSession(null);
  setPlatformToken(null);
});

function renderTenantLogin() {
  return render(
    <MemoryRouter initialEntries={["/login"]}>
      <LoginPage />
    </MemoryRouter>,
  );
}

function renderPlatformLogin() {
  return render(
    <MemoryRouter initialEntries={["/platform/login"]}>
      <PlatformLoginPage />
    </MemoryRouter>,
  );
}

describe("tenant login remember-me", () => {
  it("renders the checkbox ticked by default with its label and helper", () => {
    renderTenantLogin();
    const checkbox = screen.getByLabelText(/Remember me on this device/);
    expect(checkbox).toBeInstanceOf(HTMLInputElement);
    expect(checkbox).toHaveAttribute("type", "checkbox");
    expect(checkbox).toBeChecked();
    expect(
      screen.getByText(/Stay signed in on this phone or computer\. Untick to sign out when you close the browser\./),
    ).toBeInTheDocument();
  });

  it("clicking the label row toggles the checkbox", () => {
    renderTenantLogin();
    const checkbox = screen.getByLabelText(/Remember me on this device/);
    const label = checkbox.closest("label");
    expect(label).not.toBeNull();
    fireEvent.click(label!);
    expect(checkbox).not.toBeChecked();
    fireEvent.click(label!);
    expect(checkbox).toBeChecked();
  });

  it("submits rememberMe=true when left ticked", async () => {
    const { container } = renderTenantLogin();
    fireEvent.change(container.querySelector("#identifier")!, {
      target: { value: "owner@example.com" },
    });
    fireEvent.change(container.querySelector("#password")!, {
      target: { value: "correct horse battery" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(mockedLogin).toHaveBeenCalledTimes(1));
    expect(mockedLogin).toHaveBeenCalledWith(
      "owner@example.com",
      "correct horse battery",
      undefined,
      true,
    );
  });

  it("submits rememberMe=false when unticked", async () => {
    const { container } = renderTenantLogin();
    fireEvent.change(container.querySelector("#identifier")!, {
      target: { value: "0300 1234567" },
    });
    fireEvent.change(container.querySelector("#password")!, {
      target: { value: "correct horse battery" },
    });
    fireEvent.click(screen.getByLabelText(/Remember me on this device/));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(mockedLogin).toHaveBeenCalledTimes(1));
    expect(mockedLogin).toHaveBeenCalledWith(
      "0300 1234567",
      "correct horse battery",
      undefined,
      false,
    );
  });
});

describe("platform login remember-me", () => {
  it("renders the checkbox ticked by default with its label", () => {
    renderPlatformLogin();
    const checkbox = screen.getByLabelText(/Remember me on this device/);
    expect(checkbox).toHaveAttribute("type", "checkbox");
    expect(checkbox).toBeChecked();
  });

  it("clicking the label row toggles the checkbox", () => {
    renderPlatformLogin();
    const checkbox = screen.getByLabelText(/Remember me on this device/);
    fireEvent.click(checkbox.closest("label")!);
    expect(checkbox).not.toBeChecked();
  });

  it("submits rememberMe=true when left ticked", async () => {
    const { container } = renderPlatformLogin();
    fireEvent.change(container.querySelector("#pl-email")!, {
      target: { value: "staff@example.com" },
    });
    fireEvent.change(container.querySelector("#pl-password")!, {
      target: { value: "correct horse battery" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(mockedPlatformLogin).toHaveBeenCalledTimes(1));
    expect(mockedPlatformLogin).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "staff@example.com",
        password: "correct horse battery",
        rememberMe: true,
      }),
    );
  });

  it("submits rememberMe=false when unticked, and carries it into MFA confirm", async () => {
    // Enrollment pending: login answers with an enrollment URI instead of
    // a token, so the signed-in token (and cookie) come from confirm.
    mockedPlatformLogin.mockImplementation(async () => ({
      enrollmentUri: "otpauth://totp/Dastarkhwan:staff?secret=" + "JBSWY3DP" + "EHPK3PXP",
    }));
    const { container } = renderPlatformLogin();
    fireEvent.change(container.querySelector("#pl-email")!, {
      target: { value: "staff@example.com" },
    });
    fireEvent.change(container.querySelector("#pl-password")!, {
      target: { value: "correct horse battery" },
    });
    fireEvent.click(screen.getByLabelText(/Remember me on this device/));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const codeInput = await screen.findByLabelText(/Code from the app/);
    expect(mockedPlatformLogin).toHaveBeenCalledWith(
      expect.objectContaining({ rememberMe: false }),
    );
    fireEvent.change(codeInput, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign in" }));
    await waitFor(() => expect(mockedPlatformMfaConfirm).toHaveBeenCalledTimes(1));
    expect(mockedPlatformMfaConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "staff@example.com",
        code: "123456",
        rememberMe: false,
      }),
    );
  });
});

describe("login request payloads (real api modules)", () => {
  it("tenant login posts rememberMe to /identity/auth/login", async () => {
    const actual = await vi.importActual<typeof import("./api")>("./api");
    mockedApiRequest.mockImplementation(
      async () => ({ accessToken: "t", user: { id: "u1" } }) as never,
    );
    await actual.login("owner@example.com", "pw", undefined, false);
    expect(mockedApiRequest).toHaveBeenCalledWith(
      "/identity/auth/login",
      expect.objectContaining({
        body: { email: "owner@example.com", password: "pw", rememberMe: false },
      }),
    );
    await actual.login("owner@example.com", "pw", "captcha-token", true);
    expect(mockedApiRequest).toHaveBeenLastCalledWith(
      "/identity/auth/login",
      expect.objectContaining({
        body: {
          email: "owner@example.com",
          password: "pw",
          captchaToken: "captcha-token",
          rememberMe: true,
        },
      }),
    );
  });

  it("platform login and MFA confirm post rememberMe to their endpoints", async () => {
    const actual = await vi.importActual<typeof import("../platform/api")>("../platform/api");
    mockedApiRequest.mockImplementation(async () => ({ accessToken: "t" }) as never);
    await actual.platformLogin({
      email: "staff@example.com",
      password: "pw",
      rememberMe: false,
    });
    expect(mockedApiRequest).toHaveBeenCalledWith(
      "/platform/auth/login",
      expect.objectContaining({
        body: { email: "staff@example.com", password: "pw", rememberMe: false },
      }),
    );
    await actual.platformMfaConfirm({
      email: "staff@example.com",
      password: "pw",
      code: "123456",
      rememberMe: true,
    });
    expect(mockedApiRequest).toHaveBeenLastCalledWith(
      "/platform/auth/mfa/confirm",
      expect.objectContaining({
        body: {
          email: "staff@example.com",
          password: "pw",
          code: "123456",
          rememberMe: true,
        },
      }),
    );
  });
});

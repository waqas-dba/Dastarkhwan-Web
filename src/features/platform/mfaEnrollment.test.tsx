import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PlatformLoginPage from "./PlatformLoginPage";
import { platformLogin, platformMfaSetup, platformMfaSetupWithToken } from "./api";
import { apiRequest, refreshPlatformSession } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { setPlatformToken } from "@/lib/auth/session";

/**
 * Platform MFA enrollment honesty:
 * - 409 already-enrolled (backend returns it only after password +
 *   platform session, or password + enrollment token, are proven) gets
 *   a plain "already set up — ask another platform owner to reset"
 *   message instead of the generic setup failure.
 * - Other setup failures stay generic (no account-state leak).
 * - A QR that cannot be encoded says so (role=alert) and the setup key
 *   remains usable by hand.
 * - An expired platform access token (10 min) must not strand setup:
 *   /platform/auth/mfa/* is a credential path with no 401 refresh-retry,
 *   so platformMfaSetup refreshes the cookie session first when the
 *   in-memory token is expired/unknown-expiry.
 */
vi.mock("./api", () => ({
  getPlatformCaptchaConfig: vi.fn(async () => ({
    enabled: false,
    mode: "off",
    provider: null,
    siteKey: null,
  })),
  platformLogin: vi.fn(async () => ({})),
  platformMfaSetup: vi.fn(async () => ({})),
  platformMfaSetupWithToken: vi.fn(async () => ({})),
  platformMfaConfirm: vi.fn(async () => ({ accessToken: "platform-token" })),
  adoptPlatformSession: vi.fn((result: { accessToken?: string } | null | undefined) =>
    Boolean(result?.accessToken),
  ),
}));

vi.mock("@/lib/api/client", () => ({
  probePlatformSession: vi.fn(async () => "rejected"),
  apiRequest: vi.fn(async () => ({})),
  refreshPlatformSession: vi.fn(async () => true),
  logoutSession: vi.fn(async () => true),
}));

vi.mock("@/lib/theme/ThemeToggle", () => ({
  ThemeToggle: () => null,
}));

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
vi.mock("@/features/auth/captcha", captchaOff);

const mockedLogin = vi.mocked(platformLogin);
const mockedSetup = vi.mocked(platformMfaSetup);
const mockedSetupWithToken = vi.mocked(platformMfaSetupWithToken);
const mockedApiRequest = vi.mocked(apiRequest);
const mockedRefresh = vi.mocked(refreshPlatformSession);

const alreadyEnrolled = () =>
  new ApiProblem(409, "conflict", "Platform MFA is already enabled. Contact another platform owner to reset it.");

function renderPage(route = "/platform/login") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <PlatformLoginPage />
    </MemoryRouter>,
  );
}

function fillCredentials(container: HTMLElement) {
  fireEvent.change(container.querySelector("#pl-email")!, {
    target: { value: "staff@example.com" },
  });
  fireEvent.change(container.querySelector("#pl-password")!, {
    target: { value: "correct horse battery" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedLogin.mockImplementation(async () => ({}));
  mockedSetup.mockImplementation(async () => ({}));
  mockedSetupWithToken.mockImplementation(async () => ({}));
  mockedApiRequest.mockImplementation(async () => ({}) as never);
  mockedRefresh.mockImplementation(async () => true);
});

afterEach(() => {
  setPlatformToken(null);
});

describe("already-enrolled 409", () => {
  it("signed-in setup: plain already-set-up message, not the generic failure", async () => {
    mockedSetup.mockRejectedValue(alreadyEnrolled());
    const { container } = renderPage("/platform/login?setup=1");
    fillCredentials(container);
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/authenticator is already set up/i);
    expect(alert).toHaveTextContent(/another platform owner/i);
    expect(alert).toHaveTextContent(/reset/i);
    expect(alert).not.toHaveTextContent(/password alone is not enough/i);
  });

  it("enrollment-token setup: same plain message (token + password already proven)", async () => {
    mockedSetupWithToken.mockRejectedValue(alreadyEnrolled());
    const { container } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "I have an enrollment token" }));
    fillCredentials(container);
    fireEvent.change(container.querySelector("#pl-token")!, {
      target: { value: "enrollment-token-value" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/authenticator is already set up/i);
    expect(alert).toHaveTextContent(/another platform owner/i);
  });

  it("non-409 setup failure stays generic — no already-enrolled leak", async () => {
    mockedSetup.mockRejectedValue(new ApiProblem(401, "auth.invalid_credentials", "Invalid credentials."));
    const { container } = renderPage("/platform/login?setup=1");
    fillCredentials(container);
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Setup could not start/i);
    expect(alert).not.toHaveTextContent(/already set up/i);
  });
});

describe("QR encoding failure", () => {
  it("shows a plain role=alert message and keeps the setup key", async () => {
    // >415 bytes exceeds the vendored QR encoder's capacity, so
    // qrSvgPath throws; the secret must still be shown for manual entry.
    const uri = `otpauth://totp/Dastarkhwan:staff?secret=${"JBSWY3DP" + "EHPK3PXP"}&issuer=${"x".repeat(500)}`;
    mockedLogin.mockImplementation(async () => ({ enrollmentUri: uri }));
    const { container } = renderPage();
    fillCredentials(container);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/QR code could not be shown/i);
    expect(alert).toHaveTextContent(/setup key/i);
    // Key stays hidden until deliberately revealed.
    expect(screen.queryByText(/JBSW Y3DP EHPK 3PXP/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show setup key" }));
    expect(screen.getByText(/JBSW Y3DP EHPK 3PXP/)).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /QR code/i })).not.toBeInTheDocument();
  });

  it("normal enrollment URI still renders the QR image with no alert", async () => {
    mockedLogin.mockImplementation(async () => ({
      enrollmentUri: "otpauth://totp/Dastarkhwan:staff?secret=" + "JBSWY3DP" + "EHPK3PXP" + "&issuer=Dastarkhwan",
    }));
    const { container } = renderPage();
    fillCredentials(container);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("img", { name: /QR code/i })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("manual-entry key (manualEntryKey contract)", () => {
  function stubClipboard() {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    return writeText;
  }

  it("shows and copies manualEntryKey, not a secret parsed from the URI", async () => {
    const writeText = stubClipboard();
    // URI secret deliberately differs: if the page still parsed the
    // URI, the AAAA key would show/copy instead of manualEntryKey.
    mockedSetup.mockImplementation(async () => ({
      enrollmentUri:
        "otpauth://totp/Dastarkhwan:staff?secret=" + "AAAAAAAAAAAAAAAA" + "&issuer=Dastarkhwan",
      manualEntryKey: "JBSWY3DP" + "EHPK3PXQ",
    }));
    const { container } = renderPage("/platform/login?setup=1");
    fillCredentials(container);
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show setup key" }));
    expect(await screen.findByText("JBSW Y3DP EHPK 3PXQ")).toBeInTheDocument();
    expect(screen.queryByText(/AAAA/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("JBSWY3DP" + "EHPK3PXQ"));
    expect(await screen.findByRole("button", { name: "Setup key copied" })).toBeInTheDocument();
    // Never stored: the one-time secret must not land in web storage.
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("older backend without manualEntryKey: falls back to the URI secret", async () => {
    const writeText = stubClipboard();
    mockedSetupWithToken.mockImplementation(async () => ({
      enrollmentUri:
        "otpauth://totp/Dastarkhwan:staff?secret=" + "JBSWY3DP" + "EHPK3PXP" + "&issuer=Dastarkhwan",
      manualEntryKey: null,
    }));
    const { container } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "I have an enrollment token" }));
    fillCredentials(container);
    fireEvent.change(container.querySelector("#pl-token")!, {
      target: { value: "enrollment-token-value" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show setup key" }));
    expect(await screen.findByText("JBSW Y3DP EHPK 3PXP")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("JBSWY3DP" + "EHPK3PXP"));
  });
});

describe("expired platform token during setup (real api module)", () => {
  it("refreshes the cookie session before the setup call when the token is expired", async () => {
    const actual = await vi.importActual<typeof import("./api")>("./api");
    setPlatformToken("expired-token", {
      accessTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    mockedApiRequest.mockImplementation(
      async () => ({ enrollmentUri: "otpauth://x", manualEntryKey: "JBSWY3DP" + "EHPK3PXP" }) as never,
    );
    const result = await actual.platformMfaSetup({
      email: "staff@example.com",
      password: "pw",
      rememberMe: true,
    });
    expect(result.enrollmentUri).toBe("otpauth://x");
    expect(result.manualEntryKey).toBe("JBSWY3DP" + "EHPK3PXP");
    expect(mockedRefresh).toHaveBeenCalledTimes(1);
    expect(mockedApiRequest).toHaveBeenCalledTimes(1);
    expect(mockedApiRequest).toHaveBeenCalledWith(
      "/platform/auth/mfa/setup",
      expect.objectContaining({ auth: "platform" }),
    );
    // Refresh first, setup second — the setup attempt itself is never
    // replayed (captcha/password proof spent exactly once).
    expect(mockedRefresh.mock.invocationCallOrder[0]).toBeLessThan(
      mockedApiRequest.mock.invocationCallOrder[0]!,
    );
  });

  it("still attempts setup once when refresh fails (old token may yet be accepted)", async () => {
    const actual = await vi.importActual<typeof import("./api")>("./api");
    setPlatformToken("expired-token", {
      accessTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    mockedRefresh.mockImplementation(async () => false);
    mockedApiRequest.mockImplementation(async () => ({ enrollmentUri: "otpauth://x" }) as never);
    await actual.platformMfaSetup({ email: "staff@example.com", password: "pw", rememberMe: true });
    expect(mockedRefresh).toHaveBeenCalledTimes(1);
    expect(mockedApiRequest).toHaveBeenCalledTimes(1);
  });

  it("does not refresh when the token is still valid, or when there is no token", async () => {
    const actual = await vi.importActual<typeof import("./api")>("./api");
    mockedApiRequest.mockImplementation(async () => ({}) as never);
    setPlatformToken("live-token", {
      accessTokenExpiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
    await actual.platformMfaSetup({ email: "staff@example.com", password: "pw", rememberMe: true });
    setPlatformToken(null);
    await actual.platformMfaSetup({ email: "staff@example.com", password: "pw", rememberMe: true });
    expect(mockedRefresh).not.toHaveBeenCalled();
    expect(mockedApiRequest).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledTimes(2));
  });
});

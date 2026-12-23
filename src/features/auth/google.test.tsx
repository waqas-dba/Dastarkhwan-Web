import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { EMPTY_RUNTIME_CONFIG, type RuntimeConfig } from "@/lib/runtimeConfig";
import { ApiProblem } from "@/lib/api/problem";
import { GoogleSignInButton } from "./googleButton";
import {
  buildGoogleStartUrl,
  completeGoogleSignUp,
  fetchGooglePending,
  googleOutcomeMessage,
  isGoogleSignInVisible,
  safeGoogleStartPath,
} from "./googleApi";
import { GoogleCompletePage, LoginPage } from "./pages";

// Google sign-in FE: visibility is host x config (never a fake button),
// the start redirect carries intent/remember-me/safe returnTo, return
// outcomes speak plain words, and mobile completion validates like
// registration with enumeration-safe errors.

vi.mock("./googleApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./googleApi")>();
  return { ...actual, completeGoogleSignUp: vi.fn(), fetchGooglePending: vi.fn() };
});

vi.mock("@/lib/api/client", () => ({
  probeTenantSession: vi.fn(async () => "rejected"),
  apiRequest: vi.fn(async () => {
    throw new Error("no network in test");
  }),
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
vi.mock("./captcha", captchaOff);

const mockedComplete = vi.mocked(completeGoogleSignUp);
const mockedPending = vi.mocked(fetchGooglePending);
const CLIENT_ID = "1234567890-abcdef.apps.googleusercontent.com";
const enabledConfig: RuntimeConfig = {
  ...EMPTY_RUNTIME_CONFIG,
  platformHosts: ["dastarkhwan.pk"],
  googleEnabled: true,
  googleClientId: CLIENT_ID,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedPending.mockResolvedValue({
    email: "a@gmail.com",
    displayName: "Ahmed Khan",
    emailConfirmedByGoogle: true,
  });
});

describe("visibility matrix (host x config)", () => {
  const base = {
    platformHosts: ["dastarkhwan.pk"],
    enabled: true,
    clientId: CLIENT_ID,
  };
  it.each([
    ["dastarkhwan.pk", base, true],
    ["localhost", base, true],
    ["www.myrestaurant.pk", base, false],
    ["unknown.example.pk", base, false],
    ["dastarkhwan.pk", { ...base, enabled: false }, false],
    ["dastarkhwan.pk", { ...base, clientId: "" }, false],
    // No platform hosts configured: an unknown host is custom-tolerant
    // and must not get a button Google cannot serve.
    ["unknown.example.pk", { ...base, platformHosts: [] }, false],
  ])("%s -> %s", (hostname, input, expected) => {
    expect(isGoogleSignInVisible({ hostname, ...input })).toBe(expected);
  });

  it("renders the official button only when visible, full width", () => {
    const { rerender } = render(
      <GoogleSignInButton
        intent="login"
        rememberMe
        configOverride={enabledConfig}
        hostnameOverride="dastarkhwan.pk"
      />,
    );
    const button = screen.getByRole("button", { name: /Continue with Google/ });
    expect(button.className).toContain("w-full");
    expect(button.className).toContain("min-h-touchlg");
    expect(screen.getByText("or")).toBeTruthy();

    rerender(
      <GoogleSignInButton
        intent="login"
        rememberMe
        configOverride={enabledConfig}
        hostnameOverride="www.myrestaurant.pk"
      />,
    );
    expect(screen.queryByRole("button", { name: /Continue with Google/ })).toBeNull();

    rerender(
      <GoogleSignInButton
        intent="login"
        rememberMe
        configOverride={{ ...enabledConfig, googleEnabled: false }}
        hostnameOverride="dastarkhwan.pk"
      />,
    );
    expect(screen.queryByRole("button", { name: /Continue with Google/ })).toBeNull();
  });

  it("tap navigates to start with intent, remember-me and safe returnTo, then shows loading", () => {
    const onNavigate = vi.fn();
    render(
      <GoogleSignInButton
        intent="login"
        rememberMe={() => false}
        returnTo="https://evil.example.com/steal"
        configOverride={enabledConfig}
        hostnameOverride="dastarkhwan.pk"
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Continue with Google/ }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    const url = new URL(onNavigate.mock.calls[0]![0], "https://dastarkhwan.pk");
    expect(url.pathname).toBe("/identity/auth/google/start");
    expect(url.searchParams.get("intent")).toBe("login");
    expect(url.searchParams.get("rememberMe")).toBe("false");
    // Open-redirect values never ride the start URL.
    expect(url.searchParams.get("returnTo")).toBe("/app");
    expect(screen.getByRole("button", { name: /Opening Google/ })).toBeTruthy();
  });

  it("buildGoogleStartUrl keeps an allowlisted returnTo", () => {
    const url = new URL(
      buildGoogleStartUrl({ intent: "register", rememberMe: true, returnTo: "/onboarding" }),
      "https://dastarkhwan.pk",
    );
    expect(url.searchParams.get("returnTo")).toBe("/onboarding");
    expect(url.searchParams.get("intent")).toBe("register");
  });

  it("safeGoogleStartPath only follows same-origin start paths", () => {
    expect(safeGoogleStartPath("/identity/auth/google/start?intent=link")).toBe(
      "/identity/auth/google/start?intent=link",
    );
    expect(safeGoogleStartPath("https://evil.example.com/identity/auth/google/start")).toBeNull();
    expect(safeGoogleStartPath("/identity/auth/login")).toBeNull();
    expect(safeGoogleStartPath(null)).toBeNull();
    // A start path carrying bearer state (or anything extra) is refused.
    expect(
      safeGoogleStartPath("/identity/auth/google/start?intent=link&linkState=x"),
    ).toBeNull();
    expect(safeGoogleStartPath("/identity/auth/google/start?intent=login")).toBeNull();
  });
});

describe("cancel / failure / guidance copy", () => {
  it("plain words, no internal detail", () => {
    expect(googleOutcomeMessage("cancelled")?.text).toContain("cancelled");
    expect(googleOutcomeMessage("cancelled")?.text).toContain("email and password");
    expect(googleOutcomeMessage("failed")?.text).toContain("did not work");
    expect(googleOutcomeMessage("link-needed")?.text).toContain(
      "An account with this email already exists",
    );
    expect(googleOutcomeMessage("link-needed")?.text).toContain("Settings");
    expect(googleOutcomeMessage("something-else")).toBeNull();
    expect(googleOutcomeMessage(null)).toBeNull();
  });

  it("login page shows the cancelled note and keeps password sign-in", async () => {
    render(
      <MemoryRouter initialEntries={["/login?google=cancelled"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Google sign-in was cancelled/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it("login page shows existing-email linking guidance", async () => {
    render(
      <MemoryRouter initialEntries={["/login?google=link-needed"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(
      await screen.findByText(/An account with this email already exists/),
    ).toBeTruthy();
  });

  it("login page shows the linked note (link success lands here, sessions revoked)", async () => {
    render(
      <MemoryRouter initialEntries={["/login?google=linked"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(
      await screen.findByText(/Google is connected. You can now sign in with Google/),
    ).toBeTruthy();
  });
});

describe("mobile completion", () => {
  function renderComplete() {
    return render(
      <MemoryRouter initialEntries={["/google/complete"]}>
        <Routes>
          <Route path="/google/complete" element={<GoogleCompletePage />} />
          <Route path="/onboarding" element={<p>Onboarding step one</p>} />
          <Route path="/register" element={<p>Register page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("validates the Pakistani mobile at the field, like registration", async () => {
    renderComplete();
    fireEvent.change(await screen.findByLabelText(/Mobile number/), {
      target: { value: "12345" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    expect(
      await screen.findByText("Use a Pakistani mobile number, like 0300 1234567"),
    ).toBeTruthy();
    expect(mockedComplete).not.toHaveBeenCalled();
  });

  it("empty mobile asks for the number", async () => {
    renderComplete();
    fireEvent.click(await screen.findByRole("button", { name: /Finish creating/ }));
    expect(await screen.findByText("Please write your mobile number")).toBeTruthy();
    expect(mockedComplete).not.toHaveBeenCalled();
  });

  it("success lands in onboarding (plan selection still ahead, no auto-trial)", async () => {
    mockedComplete.mockResolvedValue({
      outcome: "signed-in",
      emailConfirmationRequired: false,
      rememberMe: true,
      accessToken: "token",
      user: { id: "u1", email: "a@gmail.com", displayName: "A" },
      returnTo: "/app",
    } as never);
    renderComplete();
    expect(await screen.findByText(/Google confirmed/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Mobile number/), {
      target: { value: "0300 1234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    expect(await screen.findByText("Onboarding step one")).toBeTruthy();
    expect(mockedComplete).toHaveBeenCalledWith("0300 1234567", undefined);
  });

  it("check-email outcome reuses the confirmation state", async () => {
    mockedComplete.mockResolvedValue({
      outcome: "check-email",
      emailConfirmationRequired: true,
      rememberMe: true,
      returnTo: null,
    });
    renderComplete();
    fireEvent.change(await screen.findByLabelText(/Mobile number/), {
      target: { value: "03001234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    expect(await screen.findByText("Please check your email")).toBeTruthy();
  });

  it("duplicate detail error is enumeration-safe", async () => {
    mockedComplete.mockRejectedValue(
      new ApiProblem(409, "auth.google_completion_conflict", "mobile already registered"),
    );
    renderComplete();
    fireEvent.change(await screen.findByLabelText(/Mobile number/), {
      target: { value: "03001234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("could not finish creating your account");
    expect(alert.textContent).not.toContain("already registered");
    expect(alert.textContent).not.toContain("mobile already");
  });

  it("expired pending step says start again, plainly", async () => {
    mockedComplete.mockRejectedValue(
      new ApiProblem(400, "auth.google_pending_expired", "expired"),
    );
    renderComplete();
    fireEvent.change(await screen.findByLabelText(/Mobile number/), {
      target: { value: "03001234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    expect(await screen.findByText("This took too long")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    await waitFor(() => expect(screen.getByText("Register page")).toBeTruthy());
  });

  it("pending without a Google name asks for the name and sends it", async () => {
    mockedPending.mockResolvedValue({
      email: "owner@shop.example",
      displayName: null,
      emailConfirmedByGoogle: false,
    });
    mockedComplete.mockResolvedValue({
      outcome: "signed-in",
      emailConfirmationRequired: false,
      rememberMe: true,
      accessToken: "token",
      user: { id: "u1", email: "owner@shop.example", displayName: "Ahmed Khan" },
      returnTo: null,
    } as never);
    renderComplete();
    // Untrusted email: never claim Google confirmed it.
    expect(await screen.findByText(/Your Google email/)).toBeTruthy();
    expect(screen.queryByText(/Google confirmed/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Mobile number/), {
      target: { value: "03001234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    expect(await screen.findByText("Please write your name")).toBeTruthy();
    expect(mockedComplete).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Your full name/), {
      target: { value: "Ahmed Khan" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Finish creating/ }));
    expect(await screen.findByText("Onboarding step one")).toBeTruthy();
    expect(mockedComplete).toHaveBeenCalledWith("03001234567", "Ahmed Khan");
  });

  it("expired pending on load says start again without a form", async () => {
    mockedPending.mockRejectedValue(
      new ApiProblem(400, "auth.google_pending_expired", "expired"),
    );
    renderComplete();
    expect(await screen.findByText("This took too long")).toBeTruthy();
    expect(screen.queryByLabelText(/Mobile number/)).toBeNull();
  });
});

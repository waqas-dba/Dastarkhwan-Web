import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResendVerification,
  VerifyEmailPage,
} from "./pages";
import PlatformLoginPage from "../platform/PlatformLoginPage";
import {
  forgotPassword,
  login,
  register as registerApi,
  resendVerification,
  verifyEmail,
} from "./api";
import { adoptPlatformSession } from "../platform/api";
import { authProblemMessage } from "./messages";
import { probePlatformSession, probeTenantSession } from "@/lib/api/client";
import { setPlatformToken, setTenantSession } from "@/lib/auth/session";

/**
 * Auth UX redesign 2026-12-22 regressions:
 *  - known verification destination is READ-ONLY (no editable textbox,
 *    no change-email action — owner ruling), resend posts the known
 *    address, then a client cooldown gates repeat taps;
 *  - unknown destination keeps an editable "Email you signed up with";
 *  - verify-email splits transient (retry same link) from dead link;
 *  - forgot sent-state echoes, cools down, and offers wrong-email exit;
 *  - login shows ONE primary banner;
 *  - platform setup key hidden until reveal, copy fallback when the
 *    clipboard is unavailable, confirm echoes identity + pending;
 *  - one auth error mapper, exact codes, platform stays generic.
 */
vi.mock("./api", () => ({
  activateEmployee: vi.fn(async () => undefined),
  changePassword: vi.fn(async () => undefined),
  forgotPassword: vi.fn(async () => undefined),
  login: vi.fn(async () => undefined),
  logout: vi.fn(async () => true),
  register: vi.fn(async () => ({ message: "ok" })),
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
    enrollmentUri:
      "otpauth://totp/Dastarkhwan:staff@example.com?secret=" + "JBSWY3DP" + "EHPK3PXP" + "&issuer=Dastarkhwan",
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

const captchaRequire = vi.hoisted(() => vi.fn());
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
    require: captchaRequire,
    reset: () => undefined,
    setToken: () => undefined,
    blocked: false,
    resetKey: 0,
  }),
  CaptchaWidget: () => null,
  captchaNotice: () => null,
}));
vi.mock("./captcha", captchaOff);

const mockedResend = vi.mocked(resendVerification);
const mockedForgot = vi.mocked(forgotPassword);
const mockedVerify = vi.mocked(verifyEmail);
const mockedLogin = vi.mocked(login);
const mockedRegister = vi.mocked(registerApi);
const mockedAdopt = vi.mocked(adoptPlatformSession);
const mockedProbeTenant = vi.mocked(probeTenantSession);
const mockedProbePlatform = vi.mocked(probePlatformSession);

beforeEach(() => {
  vi.clearAllMocks();
  captchaRequire.mockClear();
  mockedResend.mockImplementation(async () => undefined);
  mockedForgot.mockImplementation(async () => undefined);
  mockedVerify.mockImplementation(async () => undefined);
  mockedLogin.mockImplementation(async () => undefined as never);
  mockedRegister.mockImplementation(async () => ({ message: "ok" }) as never);
  mockedAdopt.mockImplementation((result) => Boolean(result?.accessToken));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ResendVerification field state", () => {
  it("known address: read-only, no textbox, resend posts the known address", async () => {
    render(<ResendVerification knownEmail="owner@shop.example" />);
    expect(screen.getByText("owner@shop.example")).toBeInTheDocument();
    expect(screen.getByText(/Email not confirmed yet/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/change email/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send the email again" }));
    await waitFor(() =>
      expect(mockedResend).toHaveBeenCalledWith("owner@shop.example"),
    );
    expect(
      await screen.findByText(/If this email still needs confirming/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Sent —/)).not.toBeInTheDocument();
  });

  it("cooldown gates repeat taps, then resend-again works", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ResendVerification knownEmail="owner@shop.example" />);
    fireEvent.click(screen.getByRole("button", { name: "Send the email again" }));
    const waiting = await screen.findByRole("button", {
      name: /Send again in \d+ seconds/,
    });
    expect(waiting).toBeDisabled();
    fireEvent.click(waiting);
    expect(mockedResend).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(31_000);
    });
    // Interval stops at zero instead of ticking for the screen's life.
    expect(vi.getTimerCount()).toBe(0);
    const again = await screen.findByRole("button", { name: "Send the email again" });
    expect(again).not.toBeDisabled();
    fireEvent.click(again);
    await waitFor(() => expect(mockedResend).toHaveBeenCalledTimes(2));
  });

  it("unknown address: editable, labelled 'Email you signed up with'", async () => {
    render(<ResendVerification />);
    const input = screen.getByLabelText("Email you signed up with");
    fireEvent.change(input, { target: { value: "owner@shop.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the email again" }));
    await waitFor(() =>
      expect(mockedResend).toHaveBeenCalledWith("owner@shop.example"),
    );
  });
});

describe("register", () => {
  it("terms sit above the submit button they govern", () => {
    render(
      <MemoryRouter initialEntries={["/register"]}>
        <RegisterPage />
      </MemoryRouter>,
    );
    const terms = screen.getByRole("link", { name: "Terms" });
    const submit = screen.getByRole("button", { name: "Create my account" });
    expect(
      terms.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("inputs disable while submitting; check-email echoes the SUBMITTED address; start-again clears email/mobile/password with plain guidance", async () => {
    let resolveRegister: (v: { message: string }) => void = () => undefined;
    mockedRegister.mockImplementation(
      () =>
        new Promise((r) => {
          resolveRegister = r as typeof resolveRegister;
        }) as never,
    );
    const { container } = render(
      <MemoryRouter initialEntries={["/register"]}>
        <RegisterPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Your full name"), {
      target: { value: "Ahmed Khan" },
    });
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "owner@shop.example" },
    });
    fireEvent.change(screen.getByLabelText(/Mobile number/), {
      target: { value: "0300 1234567" },
    });
    fireEvent.change(container.querySelector("#password")!, {
      target: { value: "correct-horse-10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
    await screen.findByRole("button", { name: "Please wait…" });
    expect(screen.getByLabelText("Email address")).toBeDisabled();
    expect(screen.getByLabelText(/Mobile number/)).toBeDisabled();
    expect(container.querySelector("#password")).toBeDisabled();
    await act(async () => resolveRegister({ message: "ok" }));
    expect(
      await screen.findByRole("heading", { name: "Please check your email" }),
    ).toHaveFocus();
    expect(screen.getByText("owner@shop.example")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Start again with the right email" }),
    );
    expect(
      await screen.findByText(/may already be registered/),
    ).toBeInTheDocument();
    expect((screen.getByLabelText("Email address") as HTMLInputElement).value).toBe("");
    expect(
      (screen.getByLabelText(/Mobile number/) as HTMLInputElement).value,
    ).toBe("");
    expect((container.querySelector("#password") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Your full name") as HTMLInputElement).value).toBe(
      "Ahmed Khan",
    );
  });

  it("staff copy says the manager creates the account — no self-signup", () => {
    render(
      <MemoryRouter initialEntries={["/register"]}>
        <RegisterPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Your manager will create your account/)).toBeInTheDocument();
    expect(screen.queryByText(/Staff:.*sign up/)).not.toBeInTheDocument();
  });
});

describe("verify-email failure split", () => {
  function renderVerify() {
    return render(
      <MemoryRouter initialEntries={["/verify-email?token=<redacted>"]}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }
  it("network failure offers retrying the SAME link, and it can then succeed", async () => {
    mockedVerify
      .mockRejectedValueOnce(
        new ApiProblem(0, "network.server_unreachable", "We could not reach the server."),
      )
      .mockImplementation(async () => undefined);
    renderVerify();
    expect(
      await screen.findByText("We could not check this link"),
    ).toBeInTheDocument();
    expect(screen.queryByText("This link did not work")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try this link again" }));
    expect(await screen.findByText("Email confirmed")).toBeInTheDocument();
    expect(mockedVerify).toHaveBeenCalledTimes(2);
  });
  it("refused link offers a new link with the unknown-address field", async () => {
    mockedVerify.mockRejectedValue(
      new ApiProblem(400, "auth.invalid_token", "Invalid token."),
    );
    renderVerify();
    expect(await screen.findByText("This link did not work")).toBeInTheDocument();
    expect(screen.getByLabelText("Email you signed up with")).toBeInTheDocument();
  });
});

describe("forgot-password sent state", () => {
  it("echoes the address, cools down, wrong-email exit returns prefilled", async () => {
    render(
      <MemoryRouter initialEntries={["/forgot-password"]}>
        <ForgotPasswordPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "owner@shop.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText("owner@shop.example")).toBeInTheDocument();
    // State transition moves focus to the new heading.
    expect(screen.getByRole("heading", { name: "Check your email" })).toHaveFocus();
    await waitFor(() =>
      expect(mockedForgot).toHaveBeenCalledWith("owner@shop.example", undefined),
    );
    expect(
      screen.getByRole("button", { name: /Send again in \d+ seconds/ }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: /Wrong email\? Use a different email/ }),
    );
    expect(
      (screen.getByLabelText("Email address") as HTMLInputElement).value,
    ).toBe("owner@shop.example");
  });
});

describe("login failure is visible (P1-1 regression)", () => {
  function renderLogin() {
    return render(
      <MemoryRouter initialEntries={["/login?expired=1"]}>
        <LoginPage />
      </MemoryRouter>,
    );
  }
  async function submitLogin() {
    const { container } = renderLogin();
    fireEvent.change(screen.getByLabelText(/Email or mobile number/), {
      target: { value: "owner@shop.example" },
    });
    fireEvent.change(container.querySelector("#password")!, {
      target: { value: "wrong-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    return container;
  }

  it("wrong password shows the generic message as an alert, replacing the URL note", async () => {
    mockedLogin.mockRejectedValue(
      new ApiProblem(401, "auth.invalid_credentials", "Invalid credentials."),
    );
    await submitLogin();
    const alert = await screen.findByText(/Email\/mobile or password is not correct/);
    expect(alert.closest('[role="alert"]')).not.toBeNull();
    // One-banner rule: the live failure outranks the expired note.
    expect(screen.queryByText(/Your session ended/)).not.toBeInTheDocument();
  });

  it("locked/inactive codes stay generic — no account-state oracle (M3)", async () => {
    // The backend folds lockout into invalid_credentials and never
    // emits account_inactive at login; even if either code arrived,
    // the sign-in failure must read exactly like a wrong password.
    mockedLogin.mockRejectedValue(
      new ApiProblem(403, "auth.account_locked", "Locked."),
    );
    await submitLogin();
    expect(
      await screen.findByText(/Email\/mobile or password is not correct/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/locked|not active/i)).not.toBeInTheDocument();
  });

  it("captcha_failed shows the security-check message and reveals the widget", async () => {
    mockedLogin.mockRejectedValue(
      new ApiProblem(403, "auth.captcha_failed", "Captcha failed."),
    );
    await submitLogin();
    expect(await screen.findByText(/security check/)).toBeInTheDocument();
    expect(captchaRequire).toHaveBeenCalled();
  });

  it("rate limit and network failures are visible too", async () => {
    mockedLogin.mockRejectedValueOnce(new ApiProblem(429, "http.429", "x"));
    await submitLogin();
    expect(await screen.findByText(/Too many tries/)).toBeInTheDocument();
  });

  it("inputs disable while the sign-in request is in flight", async () => {
    let rejectLogin: (e: unknown) => void = () => undefined;
    mockedLogin.mockImplementation(
      () =>
        new Promise((_r, rej) => {
          rejectLogin = rej;
        }) as never,
    );
    const container = await submitLogin();
    await screen.findByRole("button", { name: "Please wait…" });
    expect(screen.getByLabelText(/Email or mobile number/)).toBeDisabled();
    expect(container.querySelector("#password")).toBeDisabled();
    await act(async () =>
      rejectLogin(new ApiProblem(0, "network.server_unreachable", "We could not reach the server.")),
    );
    expect(await screen.findByText(/could not reach the server/)).toBeInTheDocument();
  });

  it("needs-verification: alert role on the message line only, not the form", async () => {
    mockedLogin.mockRejectedValue(
      new ApiProblem(403, "auth.email_not_confirmed", "Not confirmed."),
    );
    await submitLogin();
    const alert = await screen.findByText(/Please confirm your email first/);
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert.querySelector("button")).toBeNull();
    expect(alert.querySelector("form")).toBeNull();
    // Known address read-only + resend still offered.
    expect(screen.getByText("owner@shop.example")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Send the email again" }),
    ).toBeInTheDocument();
  });
});

describe("login banner stacking", () => {
  it("shows one primary banner when several URL notes are present", () => {
    render(
      <MemoryRouter initialEntries={["/login?expired=1&changed=1&deleted=1"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Password changed/)).toBeInTheDocument();
    expect(screen.queryByText(/Your session ended/)).not.toBeInTheDocument();
    expect(screen.queryByText(/account has been closed/)).not.toBeInTheDocument();
  });
});

describe("platform setup key + confirm identity", () => {
  async function reachConfirm() {
    render(
      <MemoryRouter initialEntries={["/platform/login"]}>
        <PlatformLoginPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "I have an enrollment token" }));
    fireEvent.change(screen.getByLabelText(/Email/), {
      target: { value: "staff@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "correct horse battery" },
    });
    fireEvent.change(screen.getByLabelText(/Enrollment token/), {
      target: { value: "token-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start authenticator setup" }));
    await screen.findByRole("heading", { name: "Confirm your authenticator" });
  }

  it("confirm echoes staff email read-only + pending status; key hidden until reveal", async () => {
    await reachConfirm();
    expect(screen.getByText("staff@example.com")).toBeInTheDocument();
    expect(screen.getByText(/Authenticator: not set up yet/)).toBeInTheDocument();
    expect(screen.getByText(/Keep this key secret/)).toBeInTheDocument();
    expect(screen.queryByText(/JBSW Y3DP/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show setup key" }));
    expect(screen.getByText(/JBSW Y3DP EHPK 3PXP/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide setup key" }));
    expect(screen.queryByText(/JBSW Y3DP/)).not.toBeInTheDocument();
  });

  it("copy with no clipboard reveals the key and says to copy by hand", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    await reachConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
    expect(await screen.findByText(/copy it by\s*hand/)).toBeInTheDocument();
    expect(screen.getByText(/JBSW Y3DP EHPK 3PXP/)).toBeInTheDocument();
  });

  it("enrolled Continue that cannot adopt the session says so and offers sign-in again", async () => {
    mockedAdopt.mockReturnValue(false);
    await reachConfirm();
    fireEvent.change(screen.getByLabelText(/Code from the app/), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Authenticator set up" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue to the platform" }));
    expect(
      await screen.findByText(/could not finish signing you in here/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(
      await screen.findByRole("heading", { name: "Platform sign-in" }),
    ).toBeInTheDocument();
  });

  it("copy rejection also falls back instead of failing silently", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) },
      configurable: true,
    });
    await reachConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Copy setup key" }));
    expect(await screen.findByText(/Copying did not work here/)).toBeInTheDocument();
  });
});

describe("authProblemMessage", () => {
  it("platform stays generic for tenant-named account states", () => {
    const e = new ApiProblem(403, "auth.email_not_confirmed", "x");
    expect(authProblemMessage(e, "platform").action).toBe("generic");
    expect(authProblemMessage(e, "tenant").action).toBe("verify-email");
  });
  it("exact-code matching: a lookalike code does not inherit captcha copy", () => {
    const e = new ApiProblem(400, "auth.captcha_required_later", "x");
    expect(authProblemMessage(e, "tenant").action).toBe("generic");
    const real = new ApiProblem(400, "auth.captcha_required", "x");
    expect(authProblemMessage(real, "tenant", { captchaEnabled: true }).action).toBe(
      "captcha",
    );
  });
  it("platform session-expired keeps its precise instruction", () => {
    const e = new ApiProblem(401, "auth.session_expired", "x");
    const mapped = authProblemMessage(e, "platform");
    expect(mapped.action).toBe("session-expired");
    expect(mapped.message).toMatch(/sign in again, then start authenticator setup/);
  });
  it("catalogue code validation.failed maps to validation with the field reason", () => {
    const e = new ApiProblem(400, "validation.failed", "Password is too short.", [], [
      { field: "newPassword", message: "Password is too short." },
    ]);
    const mapped = authProblemMessage(e, "tenant", {
      fallback: "This link did not work.",
    });
    expect(mapped.action).toBe("validation");
    expect(mapped.message).toMatch(/Password is too short/);
    expect(authProblemMessage(e, "platform").action).toBe("validation");
  });
  it("catalogue code auth.captcha_failed maps to captcha on both surfaces", () => {
    const e = new ApiProblem(403, "auth.captcha_failed", "Captcha failed.");
    expect(
      authProblemMessage(e, "tenant", { captchaEnabled: true }).action,
    ).toBe("captcha");
    expect(
      authProblemMessage(e, "platform", { captchaEnabled: true }).action,
    ).toBe("captcha");
  });
  it("locked/inactive map to the generic credential message on both surfaces (M3)", () => {
    const generic = authProblemMessage(
      new ApiProblem(401, "auth.invalid_credentials", "x"),
      "tenant",
    );
    for (const code of ["auth.account_locked", "auth.account_inactive"]) {
      for (const surface of ["tenant", "platform"] as const) {
        const mapped = authProblemMessage(new ApiProblem(403, code, "x"), surface);
        expect(mapped.action).toBe("generic");
        expect(mapped.message).not.toMatch(/locked|not active/i);
        if (surface === "tenant") expect(mapped.message).toBe(generic.message);
      }
    }
  });
  it("one rate-limit copy on both surfaces", () => {
    const e = new ApiProblem(429, "http.429", "x");
    expect(authProblemMessage(e, "tenant").message).toBe(
      authProblemMessage(e, "platform").message,
    );
  });
});

describe("P2-1: anonymous login pages fire no silent refresh", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setTenantSession(null);
    setPlatformToken(null);
    mockedProbeTenant.mockClear();
    mockedProbePlatform.mockClear();
  });
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setTenantSession(null);
    setPlatformToken(null);
  });

  it("tenant login with no hint: no probe", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(mockedProbeTenant).not.toHaveBeenCalled();
  });

  it("tenant login with a hint: restore probe runs", () => {
    localStorage.setItem("dk_signed_in", "1");
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(mockedProbeTenant).toHaveBeenCalledTimes(1);
  });

  it("platform login with no hint: no probe", () => {
    render(
      <MemoryRouter initialEntries={["/platform/login"]}>
        <PlatformLoginPage />
      </MemoryRouter>,
    );
    expect(mockedProbePlatform).not.toHaveBeenCalled();
  });

  it("platform login with a hint: restore probe runs", () => {
    sessionStorage.setItem("dk_platform_signed_in", "1");
    render(
      <MemoryRouter initialEntries={["/platform/login"]}>
        <PlatformLoginPage />
      </MemoryRouter>,
    );
    expect(mockedProbePlatform).toHaveBeenCalledTimes(1);
  });
});

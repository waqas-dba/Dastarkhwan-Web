import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ChangePasswordPage, LoginPage } from "./pages";
import { probeTenantSession } from "@/lib/api/client";
import { setTenantSession } from "@/lib/auth/session";

/** D-04: reload on /change-password waits for the boot cookie probe
 *  before redirecting to /login. D-06: auth touch targets stay
 *  >=44px until lg. */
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
vi.mock("@/features/auth/captcha", captchaOff);

const mockedProbe = vi.mocked(probeTenantSession);

beforeEach(() => {
  vi.clearAllMocks();
  setTenantSession(null);
});
afterEach(() => {
  setTenantSession(null);
});

function renderChangePassword() {
  return render(
    <MemoryRouter initialEntries={["/change-password"]}>
      <Routes>
        <Route path="/change-password" element={<ChangePasswordPage />} />
        <Route path="/login" element={<div>Login screen</div>} />
        <Route path="/app" element={<div>Workspace</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ChangePasswordPage boot probe (D-04)", () => {
  it("waits for the probe instead of bouncing to login on first render", async () => {
    let resolveProbe: (outcome: "ok") => void = () => undefined;
    mockedProbe.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        }),
    );
    renderChangePassword();
    expect(screen.getByText(/Checking your sign-in/)).toBeInTheDocument();
    expect(screen.queryByText("Login screen")).not.toBeInTheDocument();
    // Probe adopts the must-change session: the form appears, no login.
    await act(async () => {
      setTenantSession({
        accessToken: "tok",
        user: { id: "u1", email: "a@b.c", mustChangePassword: true },
      });
      resolveProbe("ok");
    });
    expect(
      await screen.findByRole("heading", { name: "Choose your own password" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Password you were given/)).toBeInTheDocument();
    expect(screen.queryByText("Login screen")).not.toBeInTheDocument();
  });

  it("definitive probe rejection redirects to login", async () => {
    mockedProbe.mockResolvedValue("rejected");
    renderChangePassword();
    expect(await screen.findByText("Login screen")).toBeInTheDocument();
  });

  it("transient probe shows plain server-down + retry, never login", async () => {
    mockedProbe
      .mockResolvedValueOnce("transient")
      .mockResolvedValueOnce("rejected");
    renderChangePassword();
    expect(await screen.findByText(/cannot reach the server/i)).toBeInTheDocument();
    expect(screen.queryByText("Login screen")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Login screen")).toBeInTheDocument();
  });
});

describe("auth touch targets (D-06)", () => {
  it("login links, password toggle and remember-me stay 44px until lg", async () => {
    mockedProbe.mockResolvedValue("rejected");
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    const forgot = await screen.findByRole("link", {
      name: /Forgot your password/,
    });
    for (const el of [
      forgot,
      screen.getByRole("link", { name: /Create your account/ }),
      screen.getByRole("button", { name: "Show password" }),
      screen.getByText("Remember me on this device").closest("label"),
    ]) {
      expect(el?.className).toContain("min-h-touch");
      expect(el?.className).toContain("lg:min-h-control");
      expect(el?.className).not.toContain("sm:min-h-control");
    }
    expect(
      screen.getByRole("button", { name: "Show password" }).className,
    ).toContain("lg:min-w-10");
  });
});

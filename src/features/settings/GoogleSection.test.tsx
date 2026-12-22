import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  EMPTY_RUNTIME_CONFIG,
  resetRuntimeConfigForTests,
  setRuntimeConfigSnapshot,
} from "@/lib/runtimeConfig";
import { ApiProblem } from "@/lib/api/problem";
import {
  beginGoogleLink,
  disconnectGoogle,
  fetchGoogleStatus,
} from "@/features/auth/googleApi";
import { GoogleSection } from "./GoogleSection";

// Settings Google row: connected/connect/disconnect with password
// re-entry, unlink guard when Google is the only credential, and no
// row at all when Google is not configured for this host.

vi.mock("@/features/auth/googleApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/googleApi")>();
  return {
    ...actual,
    fetchGoogleStatus: vi.fn(),
    beginGoogleLink: vi.fn(),
    disconnectGoogle: vi.fn(),
  };
});

// The boot loader would overwrite the test snapshot; pin it to the
// snapshot the test set (the real loader is covered in
// runtimeConfig.test.ts).
vi.mock("@/lib/runtimeConfigLoad", async () => {
  const { runtimeConfigSnapshot } = await import("@/lib/runtimeConfig");
  return { loadRuntimeConfig: async () => runtimeConfigSnapshot() };
});

const mockedStatus = vi.mocked(fetchGoogleStatus);
const mockedLink = vi.mocked(beginGoogleLink);
const mockedDisconnect = vi.mocked(disconnectGoogle);
const CLIENT_ID = "1234567890-abcdef.apps.googleusercontent.com";

function enableGoogle() {
  setRuntimeConfigSnapshot({
    ...EMPTY_RUNTIME_CONFIG,
    platformHosts: ["localhost"],
    googleEnabled: true,
    googleClientId: CLIENT_ID,
  });
}

function renderSection(onNavigate = vi.fn(), entry = "/app/settings", hostnameOverride?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/app/settings" element={<GoogleSection onNavigate={onNavigate} hostnameOverride={hostnameOverride} />} />
          <Route path="/login" element={<p>Login page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onNavigate;
}

beforeEach(() => {
  vi.clearAllMocks();
  enableGoogle();
});

afterEach(() => {
  resetRuntimeConfigForTests();
});

describe("GoogleSection", () => {
  it("renders nothing when Google is not configured and not linked", async () => {
    resetRuntimeConfigForTests();
    mockedStatus.mockResolvedValue({
      enabled: false,
      linked: false,
      connected: false,
      email: null,
      linkedAtUtc: null,
      hasPassword: true,
    });
    renderSection();
    await waitFor(() => expect(mockedStatus).toHaveBeenCalled());
    expect(screen.queryByText("Google sign-in")).toBeNull();
  });

  it("flag off but linked: Disconnect stays visible and works", async () => {
    // Runtime config says Google off (flag killed); the account
    // is still linked, so the row must offer Disconnect.
    setRuntimeConfigSnapshot({
      ...EMPTY_RUNTIME_CONFIG,
      platformHosts: ["localhost"],
      googleEnabled: false,
      googleClientId: "",
    });
    mockedStatus.mockResolvedValue({
      enabled: false,
      linked: true,
      connected: true,
      email: "owner@gmail.com",
      linkedAtUtc: "2026-12-21T00:00:00Z",
      hasPassword: true,
    });
    mockedDisconnect.mockResolvedValue({ connected: false, sessionsRevoked: true });
    renderSection();
    expect(await screen.findByText(/Google sign-in is turned off right now/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Google" }));
    fireEvent.change(await screen.findByLabelText("Your password"), {
      target: { value: "my-password-1" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Disconnect Google" }).at(-1)!,
    );
    await waitFor(() => expect(mockedDisconnect).toHaveBeenCalledWith("my-password-1"));
    expect(await screen.findByText("Login page")).toBeTruthy();
  });

  it("connected: shows the Google email and disconnects with password re-entry", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: true,
      connected: true,
      email: "owner@gmail.com",
      linkedAtUtc: "2026-12-21T00:00:00Z",
      hasPassword: true,
    });
    mockedDisconnect.mockResolvedValue({ connected: false, sessionsRevoked: true });
    renderSection();
    expect(await screen.findByText(/Google connected/)).toBeTruthy();
    expect(screen.getByText(/owner@gmail.com/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect Google" }));
    const dialog = await screen.findByRole("dialog", { name: /Disconnect Google/ });
    expect(dialog.textContent).toContain("sign you out everywhere");
    fireEvent.change(screen.getByLabelText("Your password"), {
      target: { value: "my-password-1" },
    });
    const confirm = screen.getAllByRole("button", { name: "Disconnect Google" }).at(-1)!;
    fireEvent.click(confirm);
    await waitFor(() => expect(mockedDisconnect).toHaveBeenCalledWith("my-password-1"));
    // Unlink revokes every session: lands back on login.
    expect(await screen.findByText("Login page")).toBeTruthy();
  });

  it("unlink guard: Google-only account cannot disconnect until a password is set", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: true,
      connected: true,
      email: "owner@gmail.com",
      linkedAtUtc: "2026-12-21T00:00:00Z",
      hasPassword: false,
    });
    renderSection();
    expect(
      await screen.findByText(/Google is your only way to sign in/),
    ).toBeTruthy();
    const button = screen.getByRole("button", { name: "Disconnect Google" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("link", { name: "Set a password" })).toBeTruthy();
  });

  it("not connected: connect proves the password, then continues to Google start", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: false,
      connected: false,
      email: null,
      linkedAtUtc: null,
      hasPassword: true,
    });
    mockedLink.mockResolvedValue({
      startUrl: "/identity/auth/google/start?intent=link",
    });
    const onNavigate = renderSection();
    expect(await screen.findByText(/Google not connected/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Connect Google" }));
    expect(await screen.findByRole("dialog", { name: /Connect Google/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your password"), {
      target: { value: "my-password-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Google" }));
    await waitFor(() => expect(mockedLink).toHaveBeenCalledWith("my-password-1"));
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith("/identity/auth/google/start?intent=link"),
    );
  });

  it("wrong password keeps the dialog open with plain words", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: false,
      connected: false,
      email: null,
      linkedAtUtc: null,
      hasPassword: true,
    });
    mockedLink.mockRejectedValue(
      new ApiProblem(400, "auth.wrong_current_password", "bad password"),
    );
    const onNavigate = renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "Connect Google" }));
    fireEvent.change(await screen.findByLabelText("Your password"), {
      target: { value: "wrong-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue to Google" }));
    expect(await screen.findByText(/That password was not accepted/)).toBeTruthy();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("status failure is a plain error with retry, never a fake row", async () => {
    mockedStatus.mockRejectedValue(new ApiProblem(500, "server.error", "boom"));
    renderSection();
    expect(
      await screen.findByText(/Google sign-in status could not be loaded/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect Google" })).toBeNull();
  });

  it("C-1: off platform host, linked account can still Disconnect", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: true,
      connected: true,
      email: "owner@gmail.com",
      linkedAtUtc: "2026-12-21T00:00:00Z",
      hasPassword: true,
    });
    mockedDisconnect.mockResolvedValue({ connected: false, sessionsRevoked: true });
    renderSection(vi.fn(), "/app/settings", "www.myrestaurant.pk");
    expect(await screen.findByText(/Google connected/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect Google" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Google" }));
    fireEvent.change(await screen.findByLabelText("Your password"), {
      target: { value: "my-password-1" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Disconnect Google" }).at(-1)!,
    );
    await waitFor(() => expect(mockedDisconnect).toHaveBeenCalledWith("my-password-1"));
    expect(await screen.findByText("Login page")).toBeTruthy();
  });

  it("C-1: off platform host, unlinked account gets no row and no Connect", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: false,
      connected: false,
      email: null,
      linkedAtUtc: null,
      hasPassword: true,
    });
    renderSection(vi.fn(), "/app/settings", "www.myrestaurant.pk");
    await waitFor(() => expect(mockedStatus).toHaveBeenCalled());
    expect(screen.queryByText("Google sign-in")).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect Google" })).toBeNull();
  });

  it("link-failed return note shows in settings", async () => {
    mockedStatus.mockResolvedValue({
      enabled: true,
      linked: true,
      connected: true,
      email: "owner@gmail.com",
      linkedAtUtc: "2026-12-21T00:00:00Z",
      hasPassword: true,
    });
    renderSection(vi.fn(), "/app/settings?google=link-failed");
    expect(
      await screen.findByText(/Google could not be connected just now/),
    ).toBeTruthy();
  });
});

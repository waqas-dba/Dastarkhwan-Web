import { describe, expect, it, vi, beforeEach } from "vitest";
import { apiRequest } from "@/lib/api/client";
import { adoptSession } from "./api";
import {
  completeGoogleSignUp,
  disconnectGoogle,
  fetchGooglePending,
  fetchGoogleStatus,
  beginGoogleLink,
} from "./googleApi";

// Wire-contract tests against the exact BE shapes
// (CoreKit.Identity.Contracts/GoogleSignInModels.cs, reconciled
// 2026-12-21): /complete is outcome-based, not a bare LoginResponse.

vi.mock("@/lib/api/client", () => ({ apiRequest: vi.fn() }));
vi.mock("./api", () => ({ adoptSession: vi.fn() }));

const mockedRequest = vi.mocked(apiRequest);
const mockedAdopt = vi.mocked(adoptSession);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("googleApi wire contracts", () => {
  it("pending: GET with completion cookie only", async () => {
    mockedRequest.mockResolvedValue({
      email: "a@gmail.com",
      displayName: null,
      emailConfirmedByGoogle: false,
    });
    await expect(fetchGooglePending()).resolves.toEqual({
      email: "a@gmail.com",
      displayName: null,
      emailConfirmedByGoogle: false,
    });
    expect(mockedRequest).toHaveBeenCalledWith("/identity/auth/google/pending", {
      auth: "none",
      noRefreshRetry: true,
    });
  });

  it("complete signed-in: adopts session with echoed rememberMe", async () => {
    const user = { id: "u1", email: "a@gmail.com", displayName: "A" };
    mockedRequest.mockResolvedValue({
      outcome: "signed-in",
      emailConfirmationRequired: false,
      rememberMe: false,
      accessToken: "token",
      accessTokenExpiresAt: "2026-12-21T01:00:00Z",
      user,
      returnTo: "/app",
    });
    const res = await completeGoogleSignUp("03001234567");
    expect(mockedRequest).toHaveBeenCalledWith("/identity/auth/google/complete", {
      auth: "none",
      noRefreshRetry: true,
      body: { mobile: "03001234567" },
    });
    expect(mockedAdopt).toHaveBeenCalledWith(
      { accessToken: "token", accessTokenExpiresAt: "2026-12-21T01:00:00Z", user },
      false,
      true,
    );
    expect(res).toMatchObject({ outcome: "signed-in", returnTo: "/app", rememberMe: false });
  });

  it("complete sends displayName only when given", async () => {
    mockedRequest.mockResolvedValue({
      outcome: "check-email",
      emailConfirmationRequired: true,
      rememberMe: true,
      accessToken: null,
      user: null,
      returnTo: null,
    });
    await completeGoogleSignUp("03001234567", " Ahmed Khan ");
    expect(mockedRequest).toHaveBeenCalledWith(
      "/identity/auth/google/complete",
      expect.objectContaining({ body: { mobile: "03001234567", displayName: "Ahmed Khan" } }),
    );
  });

  it("complete check-email: no session adopted", async () => {
    mockedRequest.mockResolvedValue({
      outcome: "check-email",
      emailConfirmationRequired: true,
      rememberMe: true,
      accessToken: null,
      accessTokenExpiresAt: null,
      user: null,
      returnTo: null,
    });
    await expect(completeGoogleSignUp("03001234567")).resolves.toEqual({
      outcome: "check-email",
      emailConfirmationRequired: true,
      rememberMe: true,
      returnTo: null,
    });
    expect(mockedAdopt).not.toHaveBeenCalled();
  });

  it("complete signed-in without token/user refuses, never fakes a session", async () => {
    mockedRequest.mockResolvedValue({
      outcome: "signed-in",
      emailConfirmationRequired: false,
      rememberMe: true,
      accessToken: null,
      user: null,
      returnTo: null,
    });
    // auth.google_bad_response is client-synthesised (never a backend
    // code) — see catalogue in lib/api/problem.ts.
    await expect(completeGoogleSignUp("03001234567")).rejects.toMatchObject({
      code: "auth.google_bad_response",
    });
    expect(mockedAdopt).not.toHaveBeenCalled();
  });

  it("status/link/unlink hit exact routes and shapes", async () => {
    mockedRequest
      .mockResolvedValueOnce({
        enabled: true,
        linked: true,
        connected: true,
        email: "a@gmail.com",
        linkedAtUtc: "2026-12-21T00:00:00Z",
        hasPassword: false,
      })
      .mockResolvedValueOnce({
        startUrl: "/identity/auth/google/start?intent=link",
      })
      .mockResolvedValueOnce({ connected: false, sessionsRevoked: true });

    await expect(fetchGoogleStatus()).resolves.toMatchObject({
      linked: true,
      connected: true,
      linkedAtUtc: "2026-12-21T00:00:00Z",
      hasPassword: false,
    });
    // No authorizationUrl / bearer state in the link response.
    await expect(beginGoogleLink("pw")).resolves.toEqual({
      startUrl: "/identity/auth/google/start?intent=link",
    });
    await expect(disconnectGoogle("pw")).resolves.toEqual({
      connected: false,
      sessionsRevoked: true,
    });
    expect(mockedRequest.mock.calls.map((c) => c[0])).toEqual([
      "/identity/auth/google/status",
      "/identity/auth/google/link",
      "/identity/auth/google/link",
    ]);
    expect(mockedRequest.mock.calls[2]?.[1]).toMatchObject({
      method: "DELETE",
      body: { password: "pw" },
    });
  });
});

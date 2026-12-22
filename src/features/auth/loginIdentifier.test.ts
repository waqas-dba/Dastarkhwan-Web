import { beforeEach, describe, expect, it, vi } from "vitest";
import { login } from "./api";
import { apiRequest } from "@/lib/api/client";

/** The sign-in identifier (email OR Pakistani mobile, D-044) rides the
 *  wire in the `email` field exactly as typed: normalisation is the
 *  server's job (canonical email/mobile matching), so login() must
 *  never lowercase, trim-rewrite or re-spell it (e.g. 0300… -> +92…)
 *  on the client — a client-side rewrite that disagreed with the
 *  server's canonical form would lock people out. rememberMe defaults
 *  to true when the caller omits it (owner login-persistence ruling
 *  2026-12-12). Explicit rememberMe/captcha payloads are pinned in
 *  remember-me.test.tsx; this file pins only the unchanged identifier
 *  and the default. */
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async () => ({ accessToken: "t", user: { id: "u1" } })),
  logoutSession: vi.fn(async () => true),
}));

const mockedApi = vi.mocked(apiRequest);

beforeEach(() => {
  vi.clearAllMocks();
  mockedApi.mockResolvedValue({ accessToken: "t", user: { id: "u1" } } as never);
});

describe("login identifier is sent unchanged", () => {
  it.each([
    // Email case variants: the server matches case-insensitively;
    // the client sends the typed case verbatim.
    "owner@example.com",
    "Owner@Example.COM",
    "OWNER@EXAMPLE.COM",
    // Pakistani mobile spellings the login schema accepts.
    "03001234567",
    "0300 1234567",
    "+923001234567",
    "923001234567",
  ])("posts %s verbatim in the email field, rememberMe defaulting true", async (identifier) => {
    await login(identifier, "pw");
    expect(mockedApi).toHaveBeenCalledTimes(1);
    expect(mockedApi).toHaveBeenCalledWith("/identity/auth/login", {
      auth: "none",
      noRefreshRetry: true,
      body: { email: identifier, password: "pw", rememberMe: true },
    });
  });
});

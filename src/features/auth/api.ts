import { apiRequest } from "@/lib/api/client";
import { setSelectedBranchId } from "@/lib/branch/branchState";
import { clearClientSessionData, getTenantSession, setTenantSession, type SessionUser } from "@/lib/auth/session";

export interface LoginResponse {
  accessToken: string;
  accessTokenExpiresAt?: string;
  /** The refresh token itself travels ONLY in the HttpOnly `dk_refresh`
   *  cookie — it is never in this body and never stored by the client. */
  user: SessionUser;
}

function adoptSession(res: LoginResponse): LoginResponse {
  // switch-tenant answers with a bare token (no user object): keep the
  // signed-in user rather than wiping the session's identity.
  const user = res.user ?? getTenantSession()?.user;
  if (user) {
    setTenantSession({
      accessToken: res.accessToken,
      accessTokenExpiresAt: res.accessTokenExpiresAt,
      user,
    });
  }
  return res;
}

/** POST /identity/auth/login — identifier is email OR Pakistani mobile (D-044).
 *  Every failure returns the same generic auth.invalid_credentials.
 *  `rememberMe` (default true, owner login-persistence ruling 2026-12-12)
 *  chooses the refresh cookie's lifetime server-side: true = persistent
 *  HttpOnly cookie surviving a browser restart, false = session-only
 *  cookie dropped when the browser closes. The password is sent once,
 *  here, and never stored by the client. */
export async function login(
  identifier: string,
  password: string,
  captchaToken?: string,
  rememberMe: boolean = true,
): Promise<LoginResponse> {
  const res = await apiRequest<LoginResponse>("/identity/auth/login", {
    auth: "none",
    noRefreshRetry: true,
    body: captchaToken
      ? { email: identifier, password, captchaToken, rememberMe }
      : { email: identifier, password, rememberMe },
  });
  return adoptSession(res);
}

/** GET /identity/auth/me — the signed-in user's current record. The session
 *  user only ever comes from login/refresh payloads, so screens that show
 *  account details refresh it from here instead of trusting a stale copy. */
export async function fetchMe(): Promise<SessionUser> {
  return apiRequest<SessionUser>("/identity/auth/me");
}

/** PUT /identity/auth/me/profile — self-service display-name edit (D-146A).
 *  Email is immutable and the mobile is a login identifier, so neither is
 *  editable here. Returns the updated user. */
export async function updateProfile(displayName: string): Promise<SessionUser> {
  return apiRequest<SessionUser>("/identity/auth/me/profile", {
    method: "PUT",
    body: { displayName },
  });
}

export async function register(input: {
  displayName: string;
  email: string;
  mobile: string;
  password: string;
}): Promise<{ message: string }> {
  return apiRequest("/identity/auth/register", { auth: "none", body: input });
}

export async function verifyEmail(token: string): Promise<void> {
  await apiRequest("/identity/auth/verify-email", { auth: "none", body: { token } });
}

export async function resendVerification(email: string): Promise<void> {
  await apiRequest("/identity/auth/resend-verification", { auth: "none", body: { email } });
}

export async function sendVerification(): Promise<void> {
  await apiRequest("/identity/auth/send-verification", { body: {} });
}

export async function forgotPassword(email: string, returnTo?: "platform"): Promise<void> {
  await apiRequest("/identity/auth/forgot-password", {
    auth: "none",
    body: returnTo ? { email, returnTo } : { email },
  });
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await apiRequest("/identity/auth/reset-password", { auth: "none", body: { token, newPassword } });
}

/** POST /identity/auth/activate-employee (D-154) — redeem the one-time
 *  activation link an owner/manager shared: sets the password, confirms
 *  the email. No auto-login; the employee signs in afterwards. */
export async function activateEmployee(token: string, newPassword: string): Promise<void> {
  await apiRequest("/identity/auth/activate-employee", {
    auth: "none",
    body: { token, newPassword },
  });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest("/identity/auth/change-password", { body: { currentPassword, newPassword } });
}

/** Logout relies on the `dk_refresh` cookie (sent automatically with
 *  credentials: include) — the server clears the cookie. No body token. */
export async function logout(): Promise<void> {
  try {
    await apiRequest("/identity/auth/logout", {
      noRefreshRetry: true,
      body: {},
    });
  } catch {
    /* signing out locally must always succeed */
  }
  setTenantSession(null);
  clearClientSessionData();
}

/** POST /identity/auth/switch-tenant — the server re-issues tokens for the
 *  chosen tenant; the caller must clear the query cache afterwards. */
export async function switchTenant(tenantId: string): Promise<LoginResponse> {
  const res = await apiRequest<LoginResponse>("/identity/auth/switch-tenant", {
    body: { tenantId },
  });
  // The old business's branch selection must not leak into the new one; the
  // branch provider revalidates against the new business's branches.
  setSelectedBranchId(null);
  return adoptSession(res);
}

export interface AccountDeletionRequest {
  id: string;
  userId: string;
  /** 0 = Pending, 1 = Executed, 2 = Cancelled (numeric enum). */
  status: number;
  requestedAtUtc: string;
}

/** Filing this request deactivates the account and revokes every session
 *  immediately (AccountDeletionService) — the caller must clear the local
 *  session and send the user to a public page on success. The password
 *  is required again (step-up): a stolen signed-in session alone cannot
 *  file deletion. */
export async function requestAccountDeletion(password: string): Promise<AccountDeletionRequest> {
  return apiRequest<AccountDeletionRequest>("/identity/auth/account-deletion-request", {
    body: { password },
  });
}

/** GET own deletion request; 404 when none was ever filed. */
export async function fetchAccountDeletionRequest(): Promise<AccountDeletionRequest | null> {
  try {
    return await apiRequest<AccountDeletionRequest>("/identity/auth/account-deletion-request");
  } catch (e) {
    if ((e as { status?: number })?.status === 404) return null;
    throw e;
  }
}

/** DELETE own pending deletion request. Cancelling stops the deletion;
 *  it does not by itself switch a deactivated account back on. */
export async function cancelAccountDeletion(): Promise<AccountDeletionRequest> {
  return apiRequest<AccountDeletionRequest>("/identity/auth/account-deletion-request", {
    method: "DELETE",
  });
}

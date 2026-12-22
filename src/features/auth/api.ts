import { apiRequest, logoutSession } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { setSelectedBranchId } from "@/lib/branch/branchState";
import { getSessionTenantId, getTenantSession, mergeSessionUser, setPlatformMustChangePassword, setTenantSession, type SessionUser } from "@/lib/auth/session";
// Phone-alerts hooks load lazily: the push client must not ride the
// customer first-load entry chunk (bundle budget) for a settings-only
// capability. The sign-out pre-step is best-effort and time-boxed
// (D-02): a failed/hung chunk or deregister call must never block
// logout, password change or account deletion.
async function deregisterPushForSignOut(): Promise<void> {
  try {
    await (await import("@/lib/push/deregisterForSignOut")).deregisterPushBestEffort("tenant");
  } catch {
    /* D-02: never block logout / change / deletion on push */
  }
}

export interface LoginResponse {
  accessToken: string;
  accessTokenExpiresAt?: string;
  /** The refresh token itself travels ONLY in the HttpOnly `dk_refresh`
   *  cookie — it is never in this body and never stored by the client. */
  user: SessionUser;
}

/** The one session-adoption path: password login, switch-tenant and
 *  Google completion all land here, so push-binding revoke-on-other-
 *  user and the missing-user refusal apply identically. */
export function adoptSession(res: LoginResponse, rememberMe?: boolean, credentialSignIn = false): LoginResponse {
  // switch-tenant answers with a bare token (no user object): keep the
  // signed-in user rather than wiping the session's identity (and keep
  // a known mustChangePassword when the payload omits it).
  const user = mergeSessionUser(res.user, getTenantSession()?.user);
  if (!user || !res.accessToken) {
    // Never fabricate a blank identity and never pretend sign-in
    // completed: without a user the guards, mustChangePassword routing
    // and account screens would all lie. The refresh cookie the server
    // set can still be probed on the next load, where refresh carries
    // the user (or /me supplies it).
    // Client-only code (catalogue: lib/api/problem.ts) — never a
    // backend errorCode.
    throw new ApiProblem(
      502,
      "auth.missing_user",
      "Sign-in did not complete. Please try again.",
    );
  }
  setTenantSession(
    {
      accessToken: res.accessToken,
      accessTokenExpiresAt: res.accessTokenExpiresAt,
      user,
    },
    { rememberMe, credentialSignIn },
  );
  // Shared device: retry a pending revoke (offline logout) and, if
  // this phone's alerts were last set up by a different person or
  // business, revoke that binding now — before any opt-in. The new
  // person opts in fresh; nothing carries over, and a failed revoke
  // keeps its pending hint for the next session.
  void import("@/lib/push/pushClient")
    .then((m) =>
      m.revokePushBindingForOtherUser("tenant", user.id, getSessionTenantId()),
    )
    .catch(() => undefined);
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
  return adoptSession(res, rememberMe, true);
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
  // The server revokes every session on success, so this phone's alert
  // binding is deregistered first, while the session can authorise it.
  await deregisterPushForSignOut();
  await apiRequest("/identity/auth/change-password", { body: { currentPassword, newPassword } });
  // N-01: the one-time password is changed — clear the platform
  // must-change flag on success (only on success) so the platform
  // login/shell stop routing back to the tenant change-password
  // flow. Without this the platform-first recovery journey loops.
  setPlatformMustChangePassword(false);
}

/** Logout relies on the `dk_refresh` cookie (sent automatically with
 *  credentials: include) — the server clears the cookie. No body token.
 *  Local sign-out always succeeds; the return value says whether the
 *  SERVER confirmed it. False must be surfaced: the cookie may still
 *  be live, and the pending-logout marker makes the next load retry
 *  the logout instead of silently resurrecting the session. */
export async function logout(): Promise<boolean> {
  // Shared-device safety: this phone stops getting the outgoing
  // person's alerts regardless of who signs in next.
  await deregisterPushForSignOut();
  return logoutSession("tenant");
}

/** POST /identity/auth/switch-tenant — the server re-issues tokens for the
 *  chosen tenant; the caller must clear the query cache afterwards. */
export async function switchTenant(tenantId: string): Promise<LoginResponse> {
  // A phone gets alerts for one business at a time: deregister the old
  // business's binding before switching to a DIFFERENT business,
  // regardless of whether alerts are turned on there afterwards. The
  // bootstrap scope switch (unscoped sign-in token -> first business)
  // is not a business change and must not kill this phone's alerts.
  const currentTenantId = getSessionTenantId();
  if (currentTenantId && currentTenantId !== tenantId) {
    await deregisterPushForSignOut();
  }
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
  await deregisterPushForSignOut();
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

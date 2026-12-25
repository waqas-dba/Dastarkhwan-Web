/**
 * B9 (UX-048): plain-language audit labels. Backend audit vocabularies
 * are dotted codes (identity.*, access.*, subscription operations);
 * an admin should read what happened, not decode it. Known codes get
 * a plain sentence fragment; anything unknown is humanised (prefix
 * dropped, underscores spaced) rather than shown raw — and the raw
 * code stays available as the element title in the UI.
 */

const IDENTITY_LABELS: Record<string, string> = {
  "identity.login_succeeded": "Signed in",
  "identity.login_failed": "Sign-in failed",
  "identity.login_locked": "Sign-in refused — account locked",
  "identity.lockout_triggered": "Account locked after failed sign-ins",
  "identity.credential_change_rejected": "Password change refused",
  "identity.password_reset_completed": "Password reset completed",
  "identity.refresh_token_reuse_detected": "Old session token replayed — sessions revoked",
  "identity.platform_mfa_enrollment_started": "Authenticator setup started",
  "identity.platform_mfa_enrollment_confirmed": "Authenticator setup confirmed",
  "identity.platform_mfa_reset": "Authenticator reset by admin",
  "identity.platform_mfa_lockout_triggered": "Authenticator locked after wrong codes",
  "identity.platform_token_revoked": "Platform session signed out",
  "identity.platform_mfa_enrollment_initiated": "Authenticator setup invited",
  "identity.platform_mfa_enrollment_token_expired": "Authenticator setup link expired",
  "identity.platform_mfa_enrollment_token_revoked": "Authenticator setup link revoked",
  "identity.account_deletion_requested": "Account deletion requested",
  "identity.account_deletion_executed": "Account deletion carried out",
  "identity.account_deletion_cancelled": "Account deletion cancelled",
  "identity.admin_user_created": "User account created by admin",
  "identity.admin_user_updated": "User account updated by admin",
  "identity.admin_user_deleted": "User account deleted by admin",
  "identity.admin_password_reset": "Password reset by admin",
  "identity.employee_account_provisioned": "Employee account created",
  "identity.employee_activation_reissued": "Employee activation link reissued",
  "identity.employee_account_activated": "Employee account activated",
  "identity.employee_details_updated": "Employee details updated",
  "identity.profile_updated": "Own profile name updated",
};

const ACCESS_LABELS: Record<string, string> = {
  "access.role_created": "Role created",
  "access.role_updated": "Role updated",
  "access.role_permissions_changed": "Role permissions changed",
  "access.role_deleted": "Role deleted",
  "access.roles_assigned": "Roles assigned",
  "access.roles_revoked": "Roles removed",
  "access.user_removed": "User removed from scope",
  "access.scope_provisioned": "Access scope set up",
  "access.scope_removed": "Access scope removed",
  "access.member_added": "Platform member added",
  "access.member_revoked": "Platform member removed",
};

const SUBSCRIPTION_LABELS: Record<string, string> = {
  "subscription.assigned": "Plan assigned",
  "subscription.requested": "Plan requested",
  "subscription.cancelled": "Subscription cancelled",
  "subscription.cancellation_requested": "Cancellation requested",
  "subscription.cancellation_scheduled": "Cancellation scheduled",
  "subscription.cancellation_undone": "Cancellation undone",
  "subscription.expired": "Subscription expired",
  "subscription.suspended": "Subscription suspended",
  "subscription.reactivated": "Subscription reactivated",
  "subscription.trial_extended": "Trial extended",
  "subscription.grace_extended": "Grace period extended",
  "subscription.overrides_updated": "Plan overrides updated",
  "subscription.plan_change_requested": "Plan change requested",
  "subscription.plan_change_cancelled": "Plan change cancelled",
  "subscription.plan_change_blocked": "Plan change blocked",
  "subscription.plan_changed": "Plan changed",
  "subscription.renewal_requested": "Renewal requested",
  "subscription.renewal_blocked": "Renewal blocked",
  "subscription.payment_activated": "Payment activated the plan",
  "payment.submitted": "Payment submitted for review",
  "payment.recorded": "Cash payment recorded",
  "payment.withdrawn": "Payment withdrawn",
  "payment.expired": "Payment expired",
  "payment.sla_warning": "Payment waiting too long for review",
  "invoice.settled": "Invoice settled",
  "invoice.voided": "Invoice voided",
  "invoice.reissued": "Invoice reissued",
  "plan.created": "Plan created",
  "plan.draft_created": "Plan draft created",
  "plan.draft_updated": "Plan draft updated",
  "plan.version_published": "Plan version published",
  "feature.created": "Feature created",
  "feature.updated": "Feature updated",
  "feature.deleted": "Feature deleted",
  "commission.platform_rate_set": "Standard commission rate set",
  "commission.platform_rate_cleared": "Standard commission rate cleared",
  "commission.tenant_rate_set": "Shop commission rate set",
  "commission.tenant_rate_cleared": "Shop commission rate cleared",
  "commission.branch_rate_set": "Branch commission rate set",
  "commission.branch_rate_cleared": "Branch commission rate cleared",
  "commission.enabled": "Commission switched on (Shadow/Live)",
  "commission.disabled": "Commission switched off",
  "commission.exception_recovered": "Commission order fixed",
  "commission.exception_waived": "Commission order waived",
  "commission.exception_auto_closed": "Commission order fixed automatically",
  "commission.adjustment_created": "Commission correction added",
  "commission.statement_issued": "Commission bill made",
  "commission.invoice_issued": "Commission invoice issued",
  "commission.credit_converted": "Stranded commission credit paid back",
  "payment_instruction.upserted": "Payment instructions saved",
  "payment_instruction.deleted": "Payment instructions deleted",
};

/** Filter options for each audit tab: [code, plain label]. */
export const IDENTITY_EVENT_OPTIONS = Object.entries(IDENTITY_LABELS);
export const ACCESS_ACTION_OPTIONS = Object.entries(ACCESS_LABELS);
export const SUBSCRIPTION_OPERATION_OPTIONS = Object.entries(SUBSCRIPTION_LABELS);

function humanise(code: string): string {
  const tail = code.includes(".") ? code.slice(code.indexOf(".") + 1) : code;
  const words = tail.replace(/[._]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : code;
}

export function identityEventLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return IDENTITY_LABELS[code] ?? humanise(code);
}

export function accessActionLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return ACCESS_LABELS[code] ?? humanise(code);
}

export function subscriptionOperationLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return SUBSCRIPTION_LABELS[code] ?? humanise(code);
}

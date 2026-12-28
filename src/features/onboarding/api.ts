import { apiRequest } from "@/lib/api/client";
import type { AssignmentResult } from "@/features/subscription/api";

/** OB-03 derived readiness (additive on /onboarding/status): the backend
 *  computes setup state fresh from module data — no stored step, no
 *  client-trusted progress. setupComplete and tradingNow are separate
 *  verdicts (closed at night never un-completes setup); both are null in
 *  branch_partial scope. Older backends omit readiness entirely. */
export interface OnboardingRequirement {
  key: string;
  state: "satisfied" | "missing" | "pending_review" | "not_applicable" | "blocked" | string;
  label: string;
  missingCodes: string[];
  detail?: string | null;
}

export interface OnboardingReadiness {
  tenantId?: string | null;
  tenantStatus?: string | null;
  scope: "tenant" | "branch_partial" | string;
  setupComplete?: boolean | null;
  tradingNow?: boolean | null;
  nextStep?: string | null;
  requirements: OnboardingRequirement[];
  warnings: { code: string; message: string }[];
  plan?: {
    entitled: boolean;
    effectiveStatus?: string | null;
    state?: string | null;
    invoiceOutstanding?: boolean | null;
    paymentPendingReview?: boolean | null;
  } | null;
  branches: {
    branchId: string;
    name: string;
    isMain: boolean;
    status: string;
    missingCodes: string[];
    channels?: { channel: string; configured: boolean; isOpen: boolean; isEligible: boolean }[] | null;
  }[];
}

export interface OnboardingStatus {
  stage: string;
  emailConfirmed: boolean;
  preferredTenantId?: string | null;
  tenants: { id: string; name: string; status: string | number; isOwner: boolean }[];
  readiness?: OnboardingReadiness | null;
}

/** POST /onboarding/business response. There is NO user object — the caller
 *  must keep the signed-in user when adopting the fresh token.
 *  The default plan is assigned by the platform (merchant never
 *  selects one): assignmentState/subscriptionStatus/amountDue/
 *  periodEndsAtUtc/message carry the assigned-plan truth, and
 *  assignment is not payment (a paid default starts Pending). */
export interface CreateBusinessResult extends AssignmentResult {
  tenantId: string;
  name: string;
  subscriptionStarted: boolean;
  planName?: string | null;
  accessToken?: string;
  accessTokenExpiresAt?: string;
}

export const onboardingApi = {
  status: () => apiRequest<OnboardingStatus>("/onboarding/status"),
  /** Creates the business (tenant) and re-issues tokens for it. If the response
   *  carries fresh tokens they must be adopted by the caller. */
  createBusiness: (name: string) =>
    apiRequest<CreateBusinessResult>("/onboarding/business", { method: "POST", body: { name } }),
};

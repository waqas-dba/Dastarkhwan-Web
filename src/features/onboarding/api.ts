import { apiRequest } from "@/lib/api/client";

export interface OnboardingStatus {
  stage: string;
  emailConfirmed: boolean;
  preferredTenantId?: string | null;
  tenants: { id: string; name: string; status: string | number; isOwner: boolean }[];
}

/** POST /onboarding/business response. There is NO user object — the caller
 *  must keep the signed-in user when adopting the fresh token.
 *  `subscriptionStarted` is best-effort on the server and may be false. */
export interface CreateBusinessResult {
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

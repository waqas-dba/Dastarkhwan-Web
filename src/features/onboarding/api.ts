import { apiRequest } from "@/lib/api/client";

export interface OnboardingStatus {
  stage: string;
  emailConfirmed: boolean;
  preferredTenantId?: string | null;
  tenants: { id: string; name: string; status: string | number; isOwner: boolean }[];
}

export const onboardingApi = {
  status: () => apiRequest<OnboardingStatus>("/onboarding/status"),
  /** Creates the business (tenant) and re-issues tokens for it. If the response
   *  carries fresh tokens they must be adopted by the caller. */
  createBusiness: (name: string) =>
    apiRequest<Record<string, unknown>>("/onboarding/business", { method: "POST", body: { name } }),
};

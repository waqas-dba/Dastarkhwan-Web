import { apiRequest } from "@/lib/api/client";

export type CustomerPolicyKind = "PrivacyPolicy" | "OrderingTerms";

export interface PublishedCustomerPolicy {
  versionId: string;
  version: number;
  content: string;
  contentSha256: string;
  publishedAtUtc: string;
}

export interface CustomerPolicyManagementDocument {
  kind: CustomerPolicyKind;
  draftContent: string | null;
  draftUpdatedAtUtc: string | null;
  published: PublishedCustomerPolicy | null;
  hasDraftChanges: boolean;
}

export interface CustomerPolicyManagement {
  privacyPolicy: CustomerPolicyManagementDocument;
  orderingTerms: CustomerPolicyManagementDocument;
}

const enc = encodeURIComponent;

export function getCustomerPolicies(): Promise<CustomerPolicyManagement> {
  return apiRequest<CustomerPolicyManagement>("/store/customer-policies");
}

export function saveCustomerPolicyDraft(kind: CustomerPolicyKind, content: string): Promise<CustomerPolicyManagementDocument> {
  return apiRequest<CustomerPolicyManagementDocument>(`/store/customer-policies/${enc(kind)}/draft`, { method: "PUT", body: { content } });
}

export function publishCustomerPolicy(kind: CustomerPolicyKind): Promise<CustomerPolicyManagementDocument> {
  return apiRequest<CustomerPolicyManagementDocument>(`/store/customer-policies/${enc(kind)}/publish`, { method: "POST", body: {} });
}

export function getPublicCustomerPolicy(slug: string, kind: CustomerPolicyKind, signal?: AbortSignal): Promise<PublishedCustomerPolicy> {
  const publicName = kind === "PrivacyPolicy" ? "privacy" : "terms";
  return apiRequest<PublishedCustomerPolicy>(`/s/${enc(slug)}/policies/${publicName}`, { auth: "none", signal });
}

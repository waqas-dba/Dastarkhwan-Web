import { apiRequest } from "@/lib/api/client";

/** Tab/route name for a policy kind. This string is only ever the
 *  URL segment and the editor's own tab identity — it is NOT what
 *  the API sends back (see CustomerPolicyWireKind). */
export type CustomerPolicyKind = "PrivacyPolicy" | "OrderingTerms";

/** How `kind` actually arrives on the wire: the backend enum has no
 *  string converter, so management/publish/version/public JSON
 *  carries 0 (Privacy Policy) or 1 (Ordering Terms). Never route or
 *  merge a document by this value — merge by the known tab kind the
 *  request was made for, so a privacy document can never land in
 *  the Ordering Terms slot. */
export type CustomerPolicyWireKind = 0 | 1;

/** Draft stamp the API sends when no draft row exists yet. Always a
 *  string, never null; sending it back as `expectedConcurrencyStamp`
 *  keeps the first save conflict-checked instead of last-write-wins. */
export const NO_DRAFT_CONCURRENCY_STAMP =
  "00000000-0000-0000-0000-000000000000";

/** One published version of a shop policy. The public DTO carries no
 *  internal version id — consent binds to (and resets on) the content
 *  hash, which is also the identity the order snapshot records. */
export interface PublishedCustomerPolicy {
  version: number;
  content: string;
  contentSha256: string;
  publishedAtUtc: string;
}

/** Public slug read: the published version plus its numeric wire kind. */
export interface PublicCustomerPolicy extends PublishedCustomerPolicy {
  kind: CustomerPolicyWireKind;
}

/** Publish outcome. `unchanged` is the identical-content no-op: the
 *  draft already equals the current published text, so no new
 *  version was minted and customers keep seeing `version`. */
export interface PublishCustomerPolicyResult extends PublishedCustomerPolicy {
  kind: CustomerPolicyWireKind;
  unchanged: boolean;
  draftConcurrencyStamp: string;
}

/** Management read of one historical version's full content. */
export interface CustomerPolicyVersion extends PublishedCustomerPolicy {
  kind: CustomerPolicyWireKind;
  isCurrent: boolean;
}

/** One row of the publication history (content is fetched per version
 *  on demand, never in the management list). `isCurrent` marks the
 *  version customers see now; after unpublish no row is current. */
export interface CustomerPolicyHistoryEntry {
  version: number;
  contentSha256: string;
  publishedAtUtc: string;
  isCurrent: boolean;
}

export interface CustomerPolicyManagementDocument {
  kind: CustomerPolicyWireKind;
  draftContent: string | null;
  draftUpdatedAtUtc: string | null;
  /** Optimistic-concurrency stamp of the saved draft; sent back as
   *  `expectedConcurrencyStamp` so a second editor's save is a plain
   *  409 `store.policy_conflict`, never a silent overwrite. The
   *  all-zero Guid string when no draft row exists yet. */
  draftConcurrencyStamp: string;
  /** True when the saved draft differs from the published version
   *  (or nothing is published yet and a draft exists). */
  hasDraftChanges: boolean;
  published: PublishedCustomerPolicy | null;
  history: CustomerPolicyHistoryEntry[];
}

export interface CustomerPolicyManagement {
  privacyPolicy: CustomerPolicyManagementDocument;
  orderingTerms: CustomerPolicyManagementDocument;
}

const enc = encodeURIComponent;

export function getCustomerPolicies(): Promise<CustomerPolicyManagement> {
  return apiRequest<CustomerPolicyManagement>("/store/customer-policies");
}

export function saveCustomerPolicyDraft(
  kind: CustomerPolicyKind,
  content: string,
  expectedConcurrencyStamp: string = NO_DRAFT_CONCURRENCY_STAMP,
): Promise<CustomerPolicyManagementDocument> {
  return apiRequest<CustomerPolicyManagementDocument>(
    `/store/customer-policies/${enc(kind)}/draft`,
    { method: "PUT", body: { content, expectedConcurrencyStamp } },
  );
}

/** Publishes the saved draft as the next version. Publishing text
 *  identical to the current version is a no-op (`unchanged: true`):
 *  the current published version comes back and no new version is
 *  minted. */
export function publishCustomerPolicy(
  kind: CustomerPolicyKind,
  expectedConcurrencyStamp: string = NO_DRAFT_CONCURRENCY_STAMP,
): Promise<PublishCustomerPolicyResult> {
  return apiRequest<PublishCustomerPolicyResult>(
    `/store/customer-policies/${enc(kind)}/publish`,
    { method: "POST", body: { expectedConcurrencyStamp } },
  );
}

/** Takes the policy offline: customers stop seeing it (footer link
 *  and checkout consent gate switch off) while history is kept and
 *  any version can be restored. 409 `store.policy_not_published`
 *  when nothing is published. */
export function unpublishCustomerPolicy(
  kind: CustomerPolicyKind,
): Promise<CustomerPolicyManagementDocument> {
  return apiRequest<CustomerPolicyManagementDocument>(
    `/store/customer-policies/${enc(kind)}/unpublish`,
    { method: "POST", body: {} },
  );
}

/** Makes a previous version the live one again. */
export function restoreCustomerPolicy(
  kind: CustomerPolicyKind,
  version: number,
): Promise<CustomerPolicyManagementDocument> {
  return apiRequest<CustomerPolicyManagementDocument>(
    `/store/customer-policies/${enc(kind)}/restore`,
    { method: "POST", body: { version } },
  );
}

/** Full content of one historical version, for the admin history view. */
export function getCustomerPolicyVersion(
  kind: CustomerPolicyKind,
  version: number,
): Promise<CustomerPolicyVersion> {
  return apiRequest<CustomerPolicyVersion>(
    `/store/customer-policies/${enc(kind)}/versions/${version}`,
  );
}

export function getPublicCustomerPolicy(slug: string, kind: CustomerPolicyKind, signal?: AbortSignal): Promise<PublicCustomerPolicy> {
  const publicName = kind === "PrivacyPolicy" ? "privacy" : "terms";
  return apiRequest<PublicCustomerPolicy>(`/s/${enc(slug)}/policies/${publicName}`, { auth: "none", signal });
}

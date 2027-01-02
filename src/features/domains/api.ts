import { apiRequest } from "@/lib/api/client";
import { toPage } from "@/lib/utils";

/**
 * Tenant custom-domains API (contract audit 02, B1/B2):
 *   GET    /store/domains                 → StoreDomainDto[] (NO verification)
 *   POST   /store/domains        { host } → { domain, verification }
 *          The TXT proof exists ONLY in this response (hash-only storage) —
 *          callers must keep and show it; it can never be fetched again.
 *   POST   /store/domains/{id}/verify     → StoreDomainDto
 *   POST   /store/domains/{id}/primary    → StoreDomainDto
 *   DELETE /store/domains/{id}
 * Status is the numeric enum Pending=0, Verified=1, Active=2 on the wire.
 */

export interface DomainVerification {
  recordType: string; // "TXT"
  recordName: string;
  recordValue: string;
}

export interface DomainDto {
  id: string;
  host: string;
  /** Numeric on the wire (0 Pending, 1 Verified, 2 Active); string tolerated. */
  status: string | number;
  isPrimary?: boolean;
  /** Set when this host was the main address before: it now sends
   *  customers to the current main address (server 301). */
  formerPrimaryAtUtc?: string | null;
  createdAtUtc?: string | null;
  verifiedAtUtc?: string | null;
  /** Pending registrations expire (7 days); null once verified/active. */
  pendingExpiresAtUtc?: string | null;
  /** Q-08 serving truth + ownership revalidation (additive). */
  isServing?: boolean;
  notServingReason?: string | null;
  lastOwnershipCheckAtUtc?: string | null;
  ownershipCheckFailedSinceUtc?: string | null;
}

/** POST /store/domains response — the one and only sight of the TXT proof. */
export interface CreateDomainResult {
  domain: DomainDto;
  verification: DomainVerification;
}

const base = "/store/domains";

export const domainsApi = {
  listDomains: async (): Promise<DomainDto[]> => {
    const raw = await apiRequest<unknown>(base);
    if (Array.isArray(raw)) return raw as DomainDto[];
    return toPage<DomainDto>((raw ?? {}) as Record<string, unknown>).items;
  },
  addDomain: (host: string) =>
    apiRequest<CreateDomainResult>(base, { method: "POST", body: { host } }),
  verifyDomain: (id: string) =>
    apiRequest<DomainDto>(`${base}/${id}/verify`, { method: "POST", body: {} }),
  setPrimaryDomain: (id: string) =>
    apiRequest<DomainDto>(`${base}/${id}/primary`, { method: "POST", body: {} }),
  deleteDomain: (id: string) =>
    apiRequest<void>(`${base}/${id}`, { method: "DELETE" }),
};

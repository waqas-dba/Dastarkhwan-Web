import { apiRequest } from "@/lib/api/client";
import { toPage } from "@/lib/utils";

/**
 * Tenant custom-domains API — FIXED Phase-8 contract:
 *   GET    /store/domains                 → list
 *   POST   /store/domains        { host } → { id, host, status, verification }
 *   POST   /store/domains/{id}/verify
 *   POST   /store/domains/{id}/primary
 *   DELETE /store/domains/{id}
 */

export interface DomainVerification {
  recordType: string; // "TXT"
  recordName: string;
  recordValue: string;
}

export interface DomainDto {
  id: string;
  host: string;
  status: string;
  isPrimary?: boolean;
  verification?: DomainVerification | null;
  createdAtUtc?: string | null;
}

const base = "/store/domains";

export const domainsApi = {
  listDomains: async (): Promise<DomainDto[]> => {
    const raw = await apiRequest<unknown>(base);
    if (Array.isArray(raw)) return raw as DomainDto[];
    return toPage<DomainDto>((raw ?? {}) as Record<string, unknown>).items;
  },
  addDomain: (host: string) =>
    apiRequest<DomainDto>(base, { method: "POST", body: { host } }),
  verifyDomain: (id: string) =>
    apiRequest<DomainDto>(`${base}/${id}/verify`, { method: "POST", body: {} }),
  setPrimaryDomain: (id: string) =>
    apiRequest<DomainDto>(`${base}/${id}/primary`, { method: "POST", body: {} }),
  deleteDomain: (id: string) =>
    apiRequest<void>(`${base}/${id}`, { method: "DELETE" }),
};

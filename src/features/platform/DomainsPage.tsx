import { useQuery } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import { ErrorState, PageHeader } from "@/components/shared";
import { Skeleton } from "@/components/ui/misc";
import { DomainStatusBadge } from "@/features/domains/DomainStatusBadge";
import { listPlatformDomains } from "./api";
import { TableShell, pick, str, tdCls, thCls } from "./shared";

/** Platform oversight of tenant custom domains (Phase 8) — read-only.
 *  Tenants add/verify/remove their own addresses in their shop settings;
 *  staff only watch status here. */
export default function PlatformDomainsPage() {
  const domains = useQuery({
    queryKey: ["platform", "domains"],
    queryFn: listPlatformDomains,
  });

  return (
    <div>
      <PageHeader
        title="Domains"
        subtitle="Custom web addresses tenants have connected to their shops. Read-only — tenants manage these themselves."
      />
      {domains.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : domains.isError ? (
        <ErrorState message="Could not load domains." onRetry={() => void domains.refetch()} />
      ) : (domains.data?.items ?? []).length === 0 ? (
        <div className="rounded-xl border border-dashed border-strong/50 bg-surface p-6 text-center">
          <Globe className="mx-auto mb-2 h-8 w-8 text-muted" aria-hidden />
          <p className="text-base text-ink">No custom domains yet.</p>
          <p className="mt-1 text-sm text-muted">
            When a tenant connects their own address, it will appear here.
          </p>
        </div>
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Web address</th>
              <th className={thCls}>Store</th>
              <th className={thCls}>Tenant</th>
              <th className={thCls}>Status</th>
            </tr>
          </thead>
          <tbody>
            {(domains.data?.items ?? []).map((d, i) => (
              <tr key={str(pick(d, "id")) !== "—" ? str(pick(d, "id")) : `row-${i}`} className="border-b border-line/60">
                <td className={`${tdCls} font-medium`}>
                  <bdi>{str(pick(d, "host", "domain", "hostname"))}</bdi>
                  {pick(d, "isPrimary") === true ? (
                    <span className="ms-2 text-xs font-semibold text-brand-deep">Main</span>
                  ) : null}
                </td>
                <td className={tdCls}>{str(pick(d, "storeName", "store"))}</td>
                <td className={tdCls}>{str(pick(d, "tenantName", "tenant"))}</td>
                <td className={tdCls}>
                  <DomainStatusBadge status={pick(d, "status")} />
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}

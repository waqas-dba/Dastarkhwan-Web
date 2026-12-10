import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Globe } from "lucide-react";
import { ErrorState, PageHeader } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { listPlatformDomains } from "./api";
import { domainStatusView, shortId } from "./contract";
import { TableShell, tdCls, thCls } from "./shared";

/** Platform oversight of tenant custom domains — read-only. Row carries
 *  storeSlug + tenantId (no store/tenant names) and a NUMERIC status (P-14);
 *  the badge is mapped here because the shared domain helper only matched
 *  string names. */
export default function PlatformDomainsPage() {
  const domains = useQuery({ queryKey: ["platform", "domains"], queryFn: listPlatformDomains });
  const items = domains.data?.items ?? [];
  return (
    <div>
      <PageHeader title="Domains" subtitle="Custom web addresses tenants have connected to their shops. Read-only — tenants manage these themselves." />
      {domains.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading">
          <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
        </div>
      ) : domains.isError ? (
        <ErrorState message="Could not load domains." onRetry={() => void domains.refetch()} />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-strong/50 bg-surface p-6 text-center">
          <Globe className="mx-auto mb-2 h-8 w-8 text-muted" aria-hidden />
          <p className="text-base text-ink">No custom domains yet.</p>
          <p className="mt-1 text-sm text-muted">When a tenant connects their own address, it will appear here.</p>
        </div>
      ) : (
        <TableShell>
          <thead><tr className="border-b border-line">
            <th className={thCls}>Web address</th><th className={thCls}>Store</th><th className={thCls}>Tenant</th>
            <th className={thCls}>Status</th><th className={thCls}>Added</th>
          </tr></thead>
          <tbody>
            {items.map((d) => {
              const view = domainStatusView(d.status);
              return (
                <tr key={d.id} className="border-b border-line/60">
                  <td className={`${tdCls} font-medium`}>
                    <bdi>{d.host}</bdi>
                    {d.isPrimary ? <span className="ms-2 text-xs font-semibold text-brand-deep">Main</span> : null}
                  </td>
                  <td className={tdCls}>{d.storeSlug}</td>
                  <td className={tdCls}><Link className="font-mono text-xs text-brand underline" to={`/platform/tenants/${d.tenantId}`}>{shortId(d.tenantId)}</Link></td>
                  <td className={tdCls}><Badge tone={view.tone}>{view.label}</Badge>
                    {d.verifiedAtUtc ? <span className="block text-xs text-muted">Verified {formatDate(d.verifiedAtUtc)}</span> : null}</td>
                  <td className={tdCls}>{formatDate(d.createdAtUtc)}</td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}

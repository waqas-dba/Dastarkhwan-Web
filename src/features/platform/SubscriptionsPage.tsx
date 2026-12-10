import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate, pkr } from "@/lib/format";
import { listTenantSubscriptions } from "./api";
import { billingCycleName, subscriptionStatusName } from "./contract";
import { TableShell, TenantCell, tdCls, thCls, useTenantNames } from "./shared";

/** Every tenant subscription. The DTO has tenantId only (P-7) — names are
 *  joined from the tenants list, honest short id as fallback. */
export default function SubscriptionsPage() {
  const query = useQuery({ queryKey: ["platform", "subscriptions"], queryFn: listTenantSubscriptions });
  const names = useTenantNames();
  const items = query.data?.items ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="Subscriptions" subtitle="One row per business. Open a tenant to assign plans, overrides and payments." />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Subscriptions could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="No subscriptions yet" />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th><th className={thCls}>Plan</th><th className={thCls}>Status</th>
              <th className={thCls}>Price</th><th className={thCls}>Period ends</th>
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}><TenantCell tenantId={s.tenantId} names={names} /></td>
                <td className={tdCls}>{s.planName} <span className="text-muted">v{s.planVersion} · {billingCycleName(s.billingCycle)}</span></td>
                <td className={tdCls}><Badge tone="brand">{subscriptionStatusName(s.status)}</Badge></td>
                <td className={tdCls}>{pkr(s.agreedPrice)} <span className="text-muted">{s.currency}</span></td>
                <td className={tdCls}>{formatDate(s.currentPeriodEndsAtUtc ?? s.trialEndsAtUtc ?? undefined)}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}

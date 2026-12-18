import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money } from "@/features/subscription/model";
import { Select } from "@/components/ui/input";
import { listTenantSubscriptions } from "./api";
import { billingCycleName, subscriptionStatusName } from "./contract";
import { Pager, TableShell, TenantCell, tdCls, thCls } from "./shared";
import { ShowMeHow } from "@/features/tutorials/Tutorials";

/** Every subscription EPISODE (current and past — the backend list is not
 *  one row per business); tenantName rides the DTO (D-146C). Lane D. */
const STATUSES = ["Pending", "Trialing", "Active", "PastDue", "Suspended", "Expired", "Cancelled"] as const;
export default function SubscriptionsPage() {
  const query = useQuery({ queryKey: ["platform", "subscriptions"], queryFn: listTenantSubscriptions });
  const [statusFilter, setStatusFilter] = useState("");
  const all = query.data?.items ?? [];
  const items = statusFilter ? all.filter((s) => subscriptionStatusName(s.status) === statusFilter) : all;
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;
  const pageItems = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <div className="space-y-4">
      <PageHeader title="Subscriptions" subtitle="Every subscription episode, newest first — a business that subscribed again appears more than once. Open a tenant to assign plans, overrides and payments." />
      <ShowMeHow section="platform-subscriptions" />
      <label className="flex items-center gap-2 text-sm">
        Status
        <Select aria-label="Filter by status" className="w-auto" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
        </Select>
      </label>
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Subscriptions could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={statusFilter ? "No subscriptions with this status" : "No subscriptions yet"} />
      ) : (
        <>
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th><th className={thCls}>Plan</th><th className={thCls}>Status</th>
              <th className={thCls}>Price</th><th className={thCls}>Period ends</th>
            </tr>
          </thead>
          <tbody>
            {pageItems.map((s) => (
              <tr key={s.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}><TenantCell tenantId={s.tenantId} tenantName={s.tenantName} /></td>
                <td className={tdCls}>{s.planName} <span className="text-muted">v{s.planVersion} · {billingCycleName(s.billingCycle)}</span></td>
                <td className={tdCls}><Badge tone="brand">{subscriptionStatusName(s.status)}</Badge></td>
                <td className={tdCls}>{money(s.agreedPrice, s.currency)}<span className="block text-xs text-muted">{billingCycleName(s.billingCycle) === "Annual" ? "per year (365 days)" : "per month (30 days)"}</span></td>
                <td className={tdCls}>
                  {subscriptionStatusName(s.status) === "Trialing"
                    ? <>Trial ends {formatDate(s.trialEndsAtUtc ?? s.currentPeriodEndsAtUtc ?? undefined)}</>
                    : formatDate(s.currentPeriodEndsAtUtc ?? undefined)}
                  {s.pendingPlanName ? (
                    <span className="block text-xs text-muted">Changing to {s.pendingPlanName} at renewal</span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
        <Pager page={page} pageSize={PAGE_SIZE} totalCount={items.length} onPage={setPage} noun="subscriptions" />
        </>
      )}
    </div>
  );
}

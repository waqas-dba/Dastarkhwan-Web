import { CalendarClock } from "lucide-react";
import { useState } from "react";
import { EmptyState, ErrorState, ListCard, PageHeader, Pager, TableShell, tdCls, thCls } from "@/components/shared";
import { useQuery } from "@tanstack/react-query";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { money, subscriptionStatusLabel } from "@/features/subscription/model";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { listTenantSubscriptions } from "./api";
import { billingCycleName, subscriptionStatusName } from "./contract";
import { TenantCell } from "./shared";

/** Every subscription EPISODE (current and past — the backend list is not
 *  one row per business); tenantName rides the DTO (D-146C). Lane D. */
const STATUSES = ["Pending", "Trialing", "Active", "PastDue", "Suspended", "Expired", "Cancelled"] as const;
export default function SubscriptionsPage() {
  const [statusFilter, setStatusFilter] = useState("");
  const [sort, setSort] = useState<"newest" | "endingSoon">("newest");
  const query = useQuery({
    queryKey: ["platform", "subscriptions", sort],
    queryFn: () => listTenantSubscriptions(sort),
  });
  const all = query.data?.items ?? [];
  const filtered = statusFilter ? all.filter((s) => subscriptionStatusName(s.status) === statusFilter) : all;
  const items =
    sort === "endingSoon"
      ? [...filtered].sort((a, b) => {
          const da = a.trialEndsAtUtc ?? a.currentPeriodEndsAtUtc ?? "9999";
          const db = b.trialEndsAtUtc ?? b.currentPeriodEndsAtUtc ?? "9999";
          return da.localeCompare(db);
        })
      : filtered;
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;
  const pageItems = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <div className="space-y-4">
      <PageHeader icon={<CalendarClock />} title="Subscriptions" subtitle="Every subscription episode — open a business to assign plans, overrides and payments." />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <label className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">
          Status
          <Select aria-label="Filter by status" className="w-full sm:w-auto" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {STATUSES.map((st) => <option key={st} value={st}>{subscriptionStatusLabel(st)}</option>)}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">
          Sort
          <Select aria-label="Sort subscriptions" className="w-full sm:w-auto" value={sort} onChange={(e) => { setSort(e.target.value as "newest" | "endingSoon"); setPage(1); }}>
            <option value="newest">Newest first</option>
            <option value="endingSoon">Ending soonest</option>
          </Select>
        </label>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Subscriptions could not be loaded." onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState kind={statusFilter ? "filtered" : "waiting"} title={statusFilter ? "No subscriptions with this status" : "No subscriptions yet"} body={statusFilter ? "Clear the status filter to see every subscription." : "Subscriptions will appear here when a business is given its plan."} action={statusFilter ? <Button variant="outline" onClick={() => { setStatusFilter(""); setPage(1); }}>Clear filter</Button> : undefined} />
      ) : (
        <>
        <ul className="space-y-2 md:hidden">
          {pageItems.map((s) => (
            <ListCard key={s.id} as="li" divide={false} className="p-3">
              <p className="flex flex-wrap items-center gap-2 font-medium"><TenantCell tenantId={s.tenantId} tenantName={s.tenantName} /><Badge tone="brand">{subscriptionStatusLabel(s.status)}</Badge></p>
              <p className="text-sm text-muted">{s.planName} v{s.planVersion} · {billingCycleName(s.billingCycle)} · {money(s.agreedPrice, s.currency)}</p>
              <p className="text-sm text-muted">{subscriptionStatusName(s.status) === "Trialing" ? "Trial ends " + formatDate(s.trialEndsAtUtc ?? s.currentPeriodEndsAtUtc ?? undefined) : "Period ends " + formatDate(s.currentPeriodEndsAtUtc ?? undefined)}{s.pendingPlanName ? s.pendingChangeAwaitingAdminAcceptance ? " · Upgrade to " + s.pendingPlanName + " waiting for acceptance (nothing to pay)" : (s.pendingChangeDirection ?? "").toLowerCase() === "upgrade" ? " · Upgrade to " + s.pendingPlanName + " waiting for payment" : " · Changing to " + s.pendingPlanName + " at renewal" : ""}</p>
            </ListCard>
          ))}
        </ul>
        <TableShell className="hidden md:block">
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
                <td className={tdCls}><Badge tone="brand">{subscriptionStatusLabel(s.status)}</Badge></td>
                <td className={tdCls}>{money(s.agreedPrice, s.currency)}<span className="block text-xs text-muted">{billingCycleName(s.billingCycle) === "Annual" ? "per year (365 days)" : "per month (30 days)"}</span></td>
                <td className={tdCls}>
                  {subscriptionStatusName(s.status) === "Trialing"
                    ? <>Trial ends {formatDate(s.trialEndsAtUtc ?? s.currentPeriodEndsAtUtc ?? undefined)}</>
                    : formatDate(s.currentPeriodEndsAtUtc ?? undefined)}
                  {s.pendingPlanName ? (
                    <span className="block text-xs text-muted">
                      {s.pendingChangeAwaitingAdminAcceptance
                        ? <>Upgrade to {s.pendingPlanName} <Badge tone="warning">Waiting for acceptance</Badge></>
                        : (s.pendingChangeDirection ?? "").toLowerCase() === "upgrade"
                          ? `Upgrade to ${s.pendingPlanName} waiting for payment`
                          : `Changing to ${s.pendingPlanName} at renewal`}
                    </span>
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

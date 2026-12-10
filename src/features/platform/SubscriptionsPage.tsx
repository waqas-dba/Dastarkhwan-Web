import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { listTenantSubscriptions } from "./api";
import { TableShell, pick, str, tdCls, thCls } from "./shared";

/** Every tenant subscription. Actions live on the tenant detail page. */
export default function SubscriptionsPage() {
  const query = useQuery({ queryKey: ["platform", "subscriptions"], queryFn: listTenantSubscriptions });

  return (
    <div className="space-y-4">
      <PageHeader title="Subscriptions" subtitle="One row per business. Open a tenant to assign plans, overrides and payments." />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Subscriptions could not be loaded." onRetry={() => void query.refetch()} />
      ) : (query.data?.items ?? []).length === 0 ? (
        <EmptyState title="No subscriptions yet" />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Tenant</th>
              <th className={thCls}>Plan</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>Period ends</th>
              <th className={thCls}>Open</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.items ?? []).map((s, i) => {
              const tenantId = str(pick(s, "tenantId", "tenant", "id"));
              return (
                <tr key={`${tenantId}-${i}`} className="border-b border-line/60 last:border-0">
                  <td className={`${tdCls} font-medium`}>{str(pick(s, "tenantName", "tenant", "name"))}</td>
                  <td className={tdCls}>{str(pick(s, "planName", "plan", "planCode"))}</td>
                  <td className={tdCls}>
                    <Badge tone="brand">{str(pick(s, "status", "state"))}</Badge>
                  </td>
                  <td className={tdCls}>
                    {formatDate(
                      str(pick(s, "currentPeriodEndsAtUtc", "periodEndsAtUtc", "endsAtUtc")) === "—"
                        ? undefined
                        : String(pick(s, "currentPeriodEndsAtUtc", "periodEndsAtUtc", "endsAtUtc")),
                    )}
                  </td>
                  <td className={tdCls}>
                    {tenantId !== "—" ? (
                      <Link to={`/platform/tenants/${tenantId}`} className="font-medium text-brand underline">
                        Manage
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}

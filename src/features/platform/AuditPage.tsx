import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { listAccessAudit, listSubscriptionAudit, type AuditEntryDto } from "./api";
import { TableShell, pick, str, tdCls, thCls } from "./shared";

function AuditTable({ rows }: { rows: AuditEntryDto[] }) {
  if (rows.length === 0) return <EmptyState title="No audit entries" />;
  return (
    <TableShell>
      <thead>
        <tr className="border-b border-line">
          <th className={thCls}>When</th>
          <th className={thCls}>Action</th>
          <th className={thCls}>By</th>
          <th className={thCls}>Tenant</th>
          <th className={thCls}>Detail</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a, i) => (
          <tr key={String(pick(a, "id") ?? i)} className="border-b border-line/60 last:border-0">
            <td className={tdCls}>
              {formatDateTime(
                str(pick(a, "createdAtUtc", "occurredAtUtc", "timestampUtc")) === "—"
                  ? undefined
                  : String(pick(a, "createdAtUtc", "occurredAtUtc", "timestampUtc")),
              )}
            </td>
            <td className={`${tdCls} font-medium`}>{str(pick(a, "action", "event", "type"))}</td>
            <td className={tdCls}>{str(pick(a, "actorEmail", "actor", "performedBy", "userEmail"))}</td>
            <td className={tdCls}>{str(pick(a, "tenantName", "tenantId"))}</td>
            <td className={tdCls}>{str(pick(a, "detail", "description", "summary"))}</td>
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}

/** Audit trails: subscription changes and platform access changes, in tabs. */
export default function AuditPage() {
  const [tab, setTab] = useState<"subscriptions" | "access">("subscriptions");
  const subs = useQuery({ queryKey: ["platform", "audit", "subscriptions"], queryFn: listSubscriptionAudit });
  const access = useQuery({ queryKey: ["platform", "audit", "access"], queryFn: listAccessAudit });
  const active = tab === "subscriptions" ? subs : access;

  return (
    <div className="space-y-4">
      <PageHeader title="Audit" subtitle="Who changed what, and when. This record cannot be edited." />
      <div className="flex gap-2" role="tablist" aria-label="Audit type">
        <Button size="sm" variant={tab === "subscriptions" ? "primary" : "outline"} onClick={() => setTab("subscriptions")}>
          Subscription audit
        </Button>
        <Button size="sm" variant={tab === "access" ? "primary" : "outline"} onClick={() => setTab("access")}>
          Access audit
        </Button>
      </div>
      {active.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : active.isError ? (
        <ErrorState message="Audit entries could not be loaded." onRetry={() => void active.refetch()} />
      ) : (
        <AuditTable rows={active.data?.items ?? []} />
      )}
    </div>
  );
}

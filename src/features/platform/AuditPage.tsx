import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { listAccessAudit, listSubscriptionAudit } from "./api";
import { shortId } from "./contract";
import { TableShell, tdCls, thCls } from "./shared";

/** P-12: each tab maps its own DTO fields — subscription audit has
 *  operation/actorId/reason/occurredAtUtc; access audit has
 *  action/actorUserId/actorType/details/occurredAt. */
export default function AuditPage() {
  const [tab, setTab] = useState<"subscriptions" | "access">("subscriptions");
  const subs = useQuery({ queryKey: ["platform", "audit", "subscriptions"], queryFn: listSubscriptionAudit, enabled: tab === "subscriptions" });
  const access = useQuery({ queryKey: ["platform", "audit", "access"], queryFn: listAccessAudit, enabled: tab === "access" });
  const active = tab === "subscriptions" ? subs : access;
  return (
    <div className="space-y-4">
      <PageHeader title="Audit" subtitle="Who changed what, and when. This record cannot be edited." />
      <div className="flex gap-2" role="tablist" aria-label="Audit type">
        <Button size="sm" variant={tab === "subscriptions" ? "primary" : "outline"} onClick={() => setTab("subscriptions")}>Subscription audit</Button>
        <Button size="sm" variant={tab === "access" ? "primary" : "outline"} onClick={() => setTab("access")}>Access audit</Button>
      </div>
      {active.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : active.isError ? (
        <ErrorState message="Audit entries could not be loaded." onRetry={() => void active.refetch()} />
      ) : tab === "subscriptions" ? (
        (subs.data?.items ?? []).length === 0 ? <EmptyState title="No audit entries" /> : (
          <TableShell>
            <thead><tr className="border-b border-line">
              <th className={thCls}>When</th><th className={thCls}>Operation</th><th className={thCls}>By</th>
              <th className={thCls}>Tenant</th><th className={thCls}>Reason / entity</th>
            </tr></thead>
            <tbody>
              {(subs.data?.items ?? []).map((a) => (
                <tr key={a.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>{formatDateTime(a.occurredAtUtc)}</td>
                  <td className={`${tdCls} font-medium`}>{a.operation}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{shortId(a.actorId)}</td>
                  <td className={tdCls}>{a.tenantId ? <Link className="font-mono text-xs text-brand underline" to={`/platform/tenants/${a.tenantId}`}>{shortId(a.tenantId)}</Link> : "—"}</td>
                  <td className={tdCls}>{a.reason ?? "—"}<span className="block text-xs text-muted">{a.entityType} · {shortId(a.entityId)}</span></td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )
      ) : (access.data?.items ?? []).length === 0 ? <EmptyState title="No audit entries" /> : (
        <TableShell>
          <thead><tr className="border-b border-line">
            <th className={thCls}>When</th><th className={thCls}>Action</th><th className={thCls}>By</th><th className={thCls}>Detail</th>
          </tr></thead>
          <tbody>
            {(access.data?.items ?? []).map((a) => (
              <tr key={a.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}>{formatDateTime(a.occurredAt)}</td>
                <td className={`${tdCls} font-medium`}>{a.action}</td>
                <td className={tdCls}><span className="font-mono text-xs">{shortId(a.actorUserId)}</span>
                  <span className="block text-xs text-muted">{a.actorType}{a.actorSource ? ` · ${a.actorSource}` : ""}</span></td>
                <td className={tdCls}>{a.details ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}

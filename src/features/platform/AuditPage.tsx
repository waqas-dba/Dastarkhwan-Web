import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { listAccessAudit, listSubscriptionAudit } from "./api";
import { shortId } from "./contract";
import { P, usePlatformAccess } from "./platformAccess";
import { TableShell, tdCls, thCls } from "./shared";

/** P-12: each tab maps its own DTO fields — subscription audit has
 *  operation/actorId/reason/occurredAtUtc; access audit has
 *  action/actorUserId/actorType/details/occurredAt. */
const PAGE = 50;

export default function AuditPage() {
  const { can } = usePlatformAccess();
  // Each tab is a different backend permission; a role holding only one
  // sees only that tab (and never fires the refused request).
  const canSubs = can(P.subscriptionsAudit);
  const canAccess = can(P.accessAuditRead);
  const canOpenTenant = can(P.supportRead);
  const [tab, setTab] = useState<"subscriptions" | "access">(canSubs ? "subscriptions" : "access");
  const [shown, setShown] = useState(PAGE);
  const subs = useQuery({ queryKey: ["platform", "audit", "subscriptions"], queryFn: listSubscriptionAudit, enabled: tab === "subscriptions" && canSubs });
  const access = useQuery({ queryKey: ["platform", "audit", "access"], queryFn: listAccessAudit, enabled: tab === "access" && canAccess });
  const active = tab === "subscriptions" ? subs : access;
  return (
    <div className="space-y-4">
      <PageHeader title="Audit" subtitle="Who changed what, and when. This record cannot be edited." />
      <div className="flex gap-2" role="tablist" aria-label="Audit type">
        {canSubs ? <Button size="sm" variant={tab === "subscriptions" ? "primary" : "outline"} onClick={() => { setTab("subscriptions"); setShown(PAGE); }}>Subscription audit</Button> : null}
        {canAccess ? <Button size="sm" variant={tab === "access" ? "primary" : "outline"} onClick={() => { setTab("access"); setShown(PAGE); }}>Access audit</Button> : null}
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
              {(subs.data?.items ?? []).slice(0, shown).map((a) => (
                <tr key={a.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>{formatDateTime(a.occurredAtUtc)}</td>
                  <td className={`${tdCls} font-medium`}>{a.operation}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{shortId(a.actorId)}</td>
                  <td className={tdCls}>{a.tenantId ? (canOpenTenant ? <Link className="font-mono text-xs text-brand underline" to={`/platform/tenants/${a.tenantId}`}>{shortId(a.tenantId)}</Link> : <span className="font-mono text-xs">{shortId(a.tenantId)}</span>) : "—"}</td>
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
            {(access.data?.items ?? []).slice(0, shown).map((a) => (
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
      {active.data && active.data.items.length > shown ? (
        <div className="flex items-center justify-between text-sm text-muted">
          <span>Showing {shown} of {active.data.totalCount} entries, newest first.</span>
          <Button size="sm" variant="outline" onClick={() => setShown((n) => n + PAGE)}>Show more</Button>
        </div>
      ) : active.data && active.data.items.length > 0 ? (
        <p className="text-sm text-muted">{active.data.items.length} of {active.data.totalCount} entr{active.data.totalCount === 1 ? "y" : "ies"} loaded, newest first.</p>
      ) : null}
    </div>
  );
}

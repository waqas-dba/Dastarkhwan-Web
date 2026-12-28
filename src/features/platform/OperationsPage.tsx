import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, PageHeader, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { getOperationsHealth } from "./api";
import { listPlatformModules } from "./featureFlags";
import { operationsSummary } from "./contract";

/** P-13: the real payload is {outboxes:[{module,pendingCount,failedCount}],
 *  subscriptionLifecycle:{...}} — there is no overall status or checks list. */
export default function OperationsPage() {
  const query = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth });
  const data = query.data;
  const summary = operationsSummary(data);
  const life = data?.subscriptionLifecycle;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Operations"
        subtitle="Are background messages stuck, and is the subscription lifecycle keeping up? Counts only — message contents are never shown here."
        action={
          <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            {query.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />
      <ModuleInventory />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError || !data ? (
        <ErrorState message="Health could not be loaded." onRetry={() => void query.refetch()} />
      ) : (
        <>
          <SectionCard title="Overall status" action={<Activity className="h-5 w-5 text-muted" aria-hidden />}>
            <Badge tone={summary.tone}>{summary.label}</Badge>
            <p className="mt-2 text-sm text-muted">
              {summary.pending} message(s) waiting to be delivered · {summary.failed} failed (delivery stopped).
            </p>
          </SectionCard>
          <SectionCard title="Background messages (outboxes)">
            {(data.outboxes ?? []).length === 0 ? (
              <EmptyState inCard kind="waiting" title="No background message queues reported" body="When a part of the system reports a message queue, it will appear here with its waiting and failed counts." />
            ) : (
            <TableShell>
              <thead><tr className="border-b border-line">
                <th className={thCls}>Module</th><th className={thCls}>Waiting</th><th className={thCls}>Failed</th>
              </tr></thead>
              <tbody>
                {data.outboxes.map((o) => (
                  <tr key={o.module} className="border-b border-line/60 last:border-0">
                    <td className={`${tdCls} font-medium`}>{o.module}</td>
                    <td className={tdCls}>{o.pendingCount}</td>
                    <td className={tdCls}>{o.failedCount > 0 ? <Badge tone="danger">{o.failedCount}</Badge> : "0"}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            )}
          </SectionCard>
          <SectionCard title="Subscription lifecycle">
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">Last sweep</dt>
                <dd className="font-medium">{life?.lastSweepAtUtc ? formatDateTime(life.lastSweepAtUtc) : "None yet in this process"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Records processed</dt>
                <dd className="font-medium">{life?.lastProcessedCount ?? "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Last sweep result</dt>
                <dd>{life?.lastSweepSucceeded == null ? "—" : life.lastSweepSucceeded
                  ? <Badge tone="success">Succeeded</Badge>
                  : <Badge tone="danger">Failed{life.lastFailureKind ? ` (${life.lastFailureKind})` : ""}</Badge>}</dd></div>
            </dl>
          </SectionCard>
        </>
      )}
    </div>
  );
}

/** VER-03 module inventory (GET /platform/modules, read under the
 *  same platform.support.read that opens this page): the parts of the
 *  system as registered in the running build. Its own query, so a
 *  health failure never hides it and its failure never hides health.
 *  There is no per-module version — all parts ship together in one
 *  release (the release line is on the Overview). */
function ModuleInventory() {
  const modules = useQuery({
    queryKey: ["platform", "modules"],
    queryFn: listPlatformModules,
  });
  return (
    <SectionCard title="Parts of the system (modules)">
      <p className="mb-2 text-sm text-muted">
        Every part ships together in one release — there is no separate version per part.
      </p>
      {modules.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : modules.isError ? (
        <ErrorState message="The module list could not be loaded." onRetry={() => void modules.refetch()} />
      ) : (modules.data ?? []).length === 0 ? (
        <EmptyState kind="waiting" title="No modules reported" body="When the running system reports its parts, they will be listed here." />
      ) : (
        <TableShell>
          <thead><tr className="border-b border-line">
            <th className={thCls}>Module</th><th className={thCls}>Data area</th>
            <th className={thCls}>Database context</th><th className={thCls}>Contracts</th>
          </tr></thead>
          <tbody>
            {(modules.data ?? []).map((m) => (
              <tr key={m.module} className="border-b border-line/60 last:border-0">
                <td className={`${tdCls} font-medium`}>{m.module}</td>
                <td className={`${tdCls} font-mono text-xs`}>{m.schema}</td>
                <td className={`${tdCls} font-mono text-xs`}>{m.dbContext}</td>
                <td className={`${tdCls} font-mono text-xs`}>{m.contracts}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </SectionCard>
  );
}

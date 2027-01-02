import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, PageHeader, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { getOperationsHealth } from "./api";
import { ServerBanner, stateBadge, useServerState, type ServerState } from "./ServerStatus";
import { listPlatformModules } from "./featureFlags";
import {
  formatMediaBytes, formatMediaPercent, mediaProviderLabel, mediaTenantStatusLabel,
  mediaWarningView, operationsSummary, parseMediaHealth,
} from "./contract";

/** P-13: the real payload is {outboxes:[{module,pendingCount,failedCount}],
 *  subscriptionLifecycle:{...}} — there is no overall status or checks list. */
export default function OperationsPage() {
  const query = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth });
  const probe = useServerState();
  const serverState: ServerState = probe.isLoading ? "checking" : (probe.data ?? "unknown");
  const data = query.data;
  const summary = operationsSummary(data);
  const life = data?.subscriptionLifecycle;
  return (
    <div className="space-y-4">
      <PageHeader icon={<Activity />}
        title="Server"
        subtitle="Is Dastarkhwan running? Checked every minute. Private — platform admin only. Unknown is never shown as healthy."
        action={
          <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            {query.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />
      <ServerBanner state={serverState} checkedAt={probe.dataUpdatedAt || undefined} />
      <p className="rounded-card border border-line bg-surface px-4 py-3 text-sm" role="note">
        {serverState === "working" ? <><b>Next: nothing to do.</b> We check again every minute.</>
          : serverState === "problem" ? <><b>Next: check the database first.</b> Customer menus may still open, but orders cannot be saved.</>
          : serverState === "unknown" ? <><b>Next: check if the whole server or internet is down.</b> No news can mean the server stopped — do not assume all is fine. Same-server checks cannot prove the whole server is alive; an outside ping check is still needed.</>
          : <><b>Next: wait for the check.</b> Checking is not healthy until the server answers.</>}
      </p>
      <SectionCard title="Services">
        <p className="mb-2 text-sm text-muted">Each part in plain words — from the live readiness check. Parts we cannot check say Not checked, never green.</p>
        <ul className="divide-y divide-line text-sm">
          {([
            ["Customer ordering", "Menus open, customers can order"],
            ["Shop management", "Owners and staff can sign in and work"],
            ["Backend application", "The program that saves orders and bills"],
            ["Database", "Where shops, menus and orders are saved"],
            ["Table QR menus", "Guests scan and order at tables"],
          ] as const).map(([name, desc]) => (
            <li key={name} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1"><b className="block">{name}</b><span className="text-xs text-muted">{desc}</span></span>
              {stateBadge(serverState)}
            </li>
          ))}
          {([
            ["Email sending", "Sign-in, bills and alert emails"],
            ["Backups & restore test", "A backup counts only when checked — never assumed good"],
            ["Security certificate (SSL)", "Days left before it expires"],
            ["Disk / memory / processor", "Server space and power"],
          ] as const).map(([name, desc]) => (
            <li key={name} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1"><b className="block">{name}</b><span className="text-xs text-muted">{desc}</span></span>
              <Badge tone="neutral">Not checked</Badge>
            </li>
          ))}
        </ul>
      </SectionCard>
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
          <SectionCard title="App version">
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">Version</dt><dd className="font-medium">{data.build?.version ?? "Not reported"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Build</dt><dd className="font-medium">{data.build?.commit ?? "Not reported"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Built</dt><dd className="font-medium">{data.build?.builtAtUtc ? formatDateTime(data.build.builtAtUtc) : "Not reported"}</dd></div>
            </dl>
          </SectionCard>
          <MediaDashboard raw={data.media} />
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

/** Centralized-media storage dashboard. Configured quota (the limit
 *  set for media) and free disk space (what the VPS disk has left)
 *  are different numbers and are labelled as such. A null global
 *  quota reads "Not configured" (the BE's real state) and the rest
 *  of the trio with it; a configured quota with null remaining/
 *  percent/warning, and absent/malformed values, read "Could not
 *  check" — never zero, never "Not configured". */
function MediaDashboard({ raw }: { raw: unknown }) {
  const media = parseMediaHealth(raw);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const tenants = useMemo(() => media?.tenants ?? [], [media]);
  const statuses = useMemo(
    () => [...new Set(tenants.map((t) => mediaTenantStatusLabel(t.status)))],
    [tenants],
  );
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (statusFilter !== "all" && mediaTenantStatusLabel(t.status) !== statusFilter) return false;
      if (!q) return true;
      // Store name only — the raw tenant GUID is never shown or searched.
      return [t.storeName ?? "Shop", mediaTenantStatusLabel(t.status)]
        .join(" ").toLowerCase().includes(q);
    });
  }, [tenants, search, statusFilter]);

  if (!media) {
    return (
      <SectionCard title="Media storage">
        <p className="text-sm text-muted" role="status">
          Media storage could not be checked just now. No numbers are shown rather than
          guessing — refresh to try again.
        </p>
      </SectionCard>
    );
  }

  const warning = mediaWarningView(media.warningLevel);
  const rows: [string, string][] = [
    ["Storage provider", mediaProviderLabel(media.provider)],
    ["Media used (all shops)", formatMediaBytes(media.totalBytes)],
    ["Configured media limit (global quota)", formatMediaBytes(media.globalQuotaBytes, "Not configured")],
    ["Remaining under the configured limit", formatMediaBytes(media.remainingBytes, "Not configured")],
    ["Configured limit used", formatMediaPercent(media.percentUsed, "Not configured")],
    ["Files stored", media.fileCount == null ? "Could not check" : String(Math.round(media.fileCount))],
    ["Public pictures", formatMediaBytes(media.publicBytes)],
    ["Private files (payment receipts)", formatMediaBytes(media.privateBytes)],
    ["Shops with media", media.tenantCount == null ? "Could not check" : String(Math.round(media.tenantCount))],
    ["Largest shop", formatMediaBytes(media.largestTenantBytes)],
    ["Limit per shop (configured quota)", formatMediaBytes(media.quotaBytesPerTenant)],
    ["Free space on the server disk", formatMediaBytes(media.diskFreeBytes)],
    ["Total server disk", formatMediaBytes(media.diskTotalBytes)],
    ["Biggest single upload", formatMediaBytes(media.maxUploadBytes)],
    ["Supported formats", media.supportedFormats.length ? media.supportedFormats.join(", ") : "Could not check"],
  ];

  return (
    <SectionCard title="Media storage">
      <p className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={warning.tone}>{warning.label}</Badge>
        <span className="text-muted">
          The configured media limit is the cap set for media; free disk space is what the
          server disk itself has left. They are not the same number.
        </span>
      </p>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted">{label}</dt>
            <dd className="text-end font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      <h3 className="mb-1 mt-4 text-sm font-bold">Media by shop</h3>
      {media.tenants === null ? (
        <p className="text-sm text-muted" role="status">
          Shop-by-shop media numbers could not be checked just now. That does not mean
          shops use no media — refresh to try again.
        </p>
      ) : tenants.length === 0 ? (
        <p className="text-sm text-muted" role="status">
          No shops yet — when a shop stores media, it will appear here.
        </p>
      ) : (
        <>
          <div className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <label htmlFor="media-tenant-search" className="mb-1 block text-sm font-semibold text-ink">
                Search shops
              </label>
              <Input
                id="media-tenant-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Shop name"
              />
            </div>
            <div>
              <label htmlFor="media-tenant-status" className="mb-1 block text-sm font-semibold text-ink">
                Status
              </label>
              <Select
                id="media-tenant-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All statuses</option>
                {statuses.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </Select>
            </div>
          </div>
          <p className="mb-2 text-sm text-muted" role="status">
            Showing {visible.length} of {tenants.length} shops
          </p>
          {visible.length === 0 ? (
            <p className="text-sm text-muted">No shops match that search.</p>
          ) : (
            <TableShell>
              <thead><tr className="border-b border-line">
                <th className={thCls}>Shop</th><th className={thCls}>Used</th>
                <th className={thCls}>Quota</th><th className={thCls}>Remaining</th>
                <th className={thCls}>Used %</th><th className={thCls}>Status</th>
              </tr></thead>
              <tbody>
                {visible.map((t) => (
                  <tr key={t.tenantId} className="border-b border-line/60 last:border-0">
                    <td className={`${tdCls} font-medium`}>{t.storeName ?? "Shop"}</td>
                    <td className={tdCls}>{formatMediaBytes(t.usedBytes)}</td>
                    <td className={tdCls}>{formatMediaBytes(t.quotaBytes)}</td>
                    <td className={tdCls}>{formatMediaBytes(t.remainingBytes)}</td>
                    <td className={tdCls}>{formatMediaPercent(t.percentUsed)}</td>
                    <td className={tdCls}>{mediaTenantStatusLabel(t.status)}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </>
      )}
    </SectionCard>
  );
}

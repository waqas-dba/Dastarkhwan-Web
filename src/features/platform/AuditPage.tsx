import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import {
  listAccessAuditPage,
  listIdentityAuditPage,
  listSubscriptionAuditPage,
  type TenantDto,
} from "./api";
import { shortId } from "./contract";
import { TenantPicker } from "./pickers";
import { P, usePlatformAccess } from "./platformAccess";
import { Pager, TableShell, pick, str, tdCls, thCls } from "./shared";

/**
 * Audit trails, one tab per backend permission — a role holding only one
 * sees only that tab and never fires a refused request:
 *   subscriptions  platform.subscriptions.audit (optional tenant filter)
 *   access         access.audit.read
 *   identity       identity.users.read (sign-ins, lockouts, password/MFA
 *                  and admin account actions)
 * Every tab pages on the server with an honest total; nothing is fetched
 * whole and sliced, and no older page is unreachable.
 */
const PAGE_SIZE = 50;
type Tab = "subscriptions" | "access" | "identity";

export default function AuditPage() {
  const { can } = usePlatformAccess();
  const canSubs = can(P.subscriptionsAudit);
  const canAccess = can(P.accessAuditRead);
  const canIdentity = can(P.usersRead);
  const canOpenTenant = can(P.supportRead);
  const canSearchTenants = can(P.tenantsPlatform);
  const firstTab: Tab = canSubs ? "subscriptions" : canAccess ? "access" : "identity";
  const [tab, setTab] = useState<Tab>(firstTab);
  const [page, setPage] = useState(1);
  const [tenantFilter, setTenantFilter] = useState<TenantDto | null>(null);

  const subs = useQuery({
    queryKey: ["platform", "audit", "subscriptions", page, tenantFilter?.id ?? ""],
    queryFn: () => listSubscriptionAuditPage(page, PAGE_SIZE, tenantFilter?.id),
    enabled: tab === "subscriptions" && canSubs,
  });
  const access = useQuery({
    queryKey: ["platform", "audit", "access", page],
    queryFn: () => listAccessAuditPage(page, PAGE_SIZE),
    enabled: tab === "access" && canAccess,
  });
  const identity = useQuery({
    queryKey: ["platform", "audit", "identity", page],
    queryFn: () => listIdentityAuditPage(page, PAGE_SIZE),
    enabled: tab === "identity" && canIdentity,
  });
  const active = tab === "subscriptions" ? subs : tab === "access" ? access : identity;
  const total = active.data?.totalCount ?? 0;

  function switchTab(next: Tab) {
    setTab(next);
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit"
        subtitle="Who changed what, and when. This record cannot be edited. Newest first."
      />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Audit type">
        {canSubs ? (
          <Button
            size="sm"
            role="tab"
            aria-selected={tab === "subscriptions"}
            variant={tab === "subscriptions" ? "primary" : "outline"}
            onClick={() => switchTab("subscriptions")}
          >
            Subscription audit
          </Button>
        ) : null}
        {canAccess ? (
          <Button
            size="sm"
            role="tab"
            aria-selected={tab === "access"}
            variant={tab === "access" ? "primary" : "outline"}
            onClick={() => switchTab("access")}
          >
            Access audit
          </Button>
        ) : null}
        {canIdentity ? (
          <Button
            size="sm"
            role="tab"
            aria-selected={tab === "identity"}
            variant={tab === "identity" ? "primary" : "outline"}
            onClick={() => switchTab("identity")}
          >
            Sign-in &amp; account audit
          </Button>
        ) : null}
      </div>

      {tab === "subscriptions" && canSearchTenants ? (
        <TenantPicker
          idPrefix="audit-tenant"
          label="Only this business"
          optional
          helper="Leave empty to see every business."
          value={tenantFilter}
          onChange={(t) => {
            setTenantFilter(t);
            setPage(1);
          }}
        />
      ) : null}

      {active.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading audit entries">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : active.isError ? (
        <ErrorState
          message="Audit entries could not be loaded."
          onRetry={() => void active.refetch()}
        />
      ) : tab === "subscriptions" ? (
        (subs.data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No audit entries"
            body={tenantFilter ? `Nothing recorded for ${tenantFilter.name} yet.` : undefined}
          />
        ) : (
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>When</th>
                <th className={thCls}>Operation</th>
                <th className={thCls}>By</th>
                <th className={thCls}>Tenant</th>
                <th className={thCls}>Reason / entity</th>
              </tr>
            </thead>
            <tbody>
              {(subs.data?.items ?? []).map((a) => (
                <tr key={a.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>{formatDateTime(a.occurredAtUtc)}</td>
                  <td className={`${tdCls} font-medium`}>{a.operation}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{shortId(a.actorId)}</td>
                  <td className={tdCls}>
                    {a.tenantId ? (
                      canOpenTenant ? (
                        <Link
                          className="font-mono text-xs text-brand underline"
                          to={`/platform/tenants/${a.tenantId}`}
                        >
                          {shortId(a.tenantId)}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs">{shortId(a.tenantId)}</span>
                      )
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className={tdCls}>
                    {a.reason ?? "—"}
                    <span className="block text-xs text-muted">
                      {a.entityType} · {shortId(a.entityId)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )
      ) : tab === "access" ? (
        (access.data?.items ?? []).length === 0 ? (
          <EmptyState title="No audit entries" />
        ) : (
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>When</th>
                <th className={thCls}>Action</th>
                <th className={thCls}>By</th>
                <th className={thCls}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {(access.data?.items ?? []).map((a) => (
                <tr key={a.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>{formatDateTime(a.occurredAt)}</td>
                  <td className={`${tdCls} font-medium`}>{a.action}</td>
                  <td className={tdCls}>
                    <span className="font-mono text-xs">{shortId(a.actorUserId)}</span>
                    <span className="block text-xs text-muted">
                      {a.actorType}
                      {a.actorSource ? ` · ${a.actorSource}` : ""}
                    </span>
                  </td>
                  <td className={tdCls}>{a.details ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )
      ) : (identity.data?.items ?? []).length === 0 ? (
        <EmptyState title="No audit entries" />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>When</th>
              <th className={thCls}>Action</th>
              <th className={thCls}>Account</th>
              <th className={thCls}>Detail</th>
            </tr>
          </thead>
          <tbody>
            {(identity.data?.items ?? []).map((a, i) => {
              const when = str(pick(a, "occurredAtUtc", "occurredAt", "createdAtUtc", "createdAt"));
              const actor = str(pick(a, "actorUserId", "actorId", "userId"));
              return (
                <tr
                  key={str(pick(a, "id")) === "—" ? i : str(pick(a, "id"))}
                  className="border-b border-line/60 last:border-0"
                >
                  <td className={tdCls}>{when === "—" ? "—" : formatDateTime(when)}</td>
                  <td className={`${tdCls} font-medium`}>
                    {str(pick(a, "action", "operation", "eventType", "type"))}
                  </td>
                  <td className={`${tdCls} font-mono text-xs`}>
                    {actor === "—" ? "—" : shortId(actor)}
                  </td>
                  <td className={tdCls}>{str(pick(a, "details", "detail", "reason"))}</td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      {!active.isLoading && !active.isError ? (
        <Pager page={page} pageSize={PAGE_SIZE} totalCount={total} onPage={setPage} noun="entries" />
      ) : null}
    </div>
  );
}

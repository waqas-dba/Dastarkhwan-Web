import { useState } from "react";
import { EmptyState, ErrorState, PageHeader, Pager, TableShell, tdCls, thCls } from "@/components/shared";
import { useQuery } from "@tanstack/react-query";
import { TabPanel, Tabs, type TabItem } from "@/components/ui/tabs";
import { CircleUserRound, KeyRound, Wallet, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import {
  listAccessAuditPage,
  listIdentityAuditPage,
  listSubscriptionAuditPage,
  type PlatformUserDto,
  type TenantDto,
} from "./api";
import {
  ACCESS_ACTION_OPTIONS, IDENTITY_EVENT_OPTIONS, SUBSCRIPTION_OPERATION_OPTIONS,
  accessActionLabel, identityEventLabel, subscriptionOperationLabel,
} from "./auditLabels";
import { shortId } from "./contract";
import { TenantPicker, UserPicker } from "./pickers";
import { P, usePlatformAccess } from "./platformAccess";
import { TenantCell } from "./shared";

/**
 * Audit trails, one tab per backend permission — a role holding only one
 * sees only that tab and never fires a refused request:
 *   subscriptions  platform.subscriptions.audit (optional tenant filter)
 *   access         access.audit.read
 *   identity       identity.users.read (sign-ins, lockouts, password/MFA
 *                  and admin account actions)
 * Every tab pages on the server with an honest total; nothing is fetched
 * whole and sliced, and no older page is unreachable. B9 (UX-048):
 * plain action labels (raw code in the title), plain actor names from
 * the backend with short-id fallback, tenant name deep-links, and a
 * server-side filter per tab (operation / action / event + account).
 */
const PAGE_SIZE = 50;
type Tab = "subscriptions" | "access" | "identity";

export default function AuditPage() {
  const { can } = usePlatformAccess();
  const canSubs = can(P.subscriptionsAudit);
  const canAccess = can(P.accessAuditRead);
  const canIdentity = can(P.usersRead);
  const canSearchTenants = can(P.tenantsPlatform);
  const firstTab: Tab = canSubs ? "subscriptions" : canAccess ? "access" : "identity";
  const [tab, setTab] = useState<Tab>(firstTab);
  const [page, setPage] = useState(1);
  const [tenantFilter, setTenantFilter] = useState<TenantDto | null>(null);
  const [operationFilter, setOperationFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [userFilter, setUserFilter] = useState<PlatformUserDto | null>(null);

  const subs = useQuery({
    queryKey: ["platform", "audit", "subscriptions", page, tenantFilter?.id ?? "", operationFilter],
    queryFn: () => listSubscriptionAuditPage(page, PAGE_SIZE, tenantFilter?.id, operationFilter || undefined),
    enabled: tab === "subscriptions" && canSubs,
  });
  const access = useQuery({
    queryKey: ["platform", "audit", "access", page, actionFilter],
    queryFn: () => listAccessAuditPage(page, PAGE_SIZE, actionFilter || undefined),
    enabled: tab === "access" && canAccess,
  });
  const identity = useQuery({
    queryKey: ["platform", "audit", "identity", page, userFilter?.id ?? "", eventFilter],
    queryFn: () => listIdentityAuditPage(page, PAGE_SIZE, userFilter?.id, eventFilter || undefined),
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
      <PageHeader icon={<ScrollText />}
        title="Audit"
        subtitle="Who changed what, and when. This record cannot be edited. Newest first."
      />
      <Tabs
        idPrefix="audit"
        label="Audit type"
        variant="app"
        className="mb-2"
        items={
          [
            canSubs ? { value: "subscriptions", label: "Subscription audit", shortLabel: "Plans", icon: Wallet } : null,
            canAccess ? { value: "access", label: "Access audit", shortLabel: "Access", icon: KeyRound } : null,
            canIdentity ? { value: "identity", label: "Sign-in & account audit", shortLabel: "Sign-in", icon: CircleUserRound } : null,
          ].filter(Boolean) as TabItem<Tab>[]
        }
        value={tab}
        onChange={switchTab}
      />

      <TabPanel idPrefix="audit" value={tab} className="space-y-4">
      {tab === "subscriptions" ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {canSearchTenants ? (
            <div className="flex-1">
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
            </div>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            What happened
            <Select aria-label="Filter by operation" className="w-auto" value={operationFilter}
              onChange={(e) => { setOperationFilter(e.target.value); setPage(1); }}>
              <option value="">Everything</option>
              {SUBSCRIPTION_OPERATION_OPTIONS.map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </Select>
          </label>
        </div>
      ) : tab === "access" ? (
        <label className="flex items-center gap-2 text-sm">
          What happened
          <Select aria-label="Filter by action" className="w-auto" value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); setPage(1); }}>
            <option value="">Everything</option>
            {ACCESS_ACTION_OPTIONS.map(([code, label]) => (
              <option key={code} value={code}>{label}</option>
            ))}
          </Select>
        </label>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <UserPicker
              idPrefix="audit-user"
              label="Only this account"
              optional
              helper="Leave empty to see every account."
              value={userFilter}
              onChange={(u) => { setUserFilter(u); setPage(1); }}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            What happened
            <Select aria-label="Filter by event" className="w-auto" value={eventFilter}
              onChange={(e) => { setEventFilter(e.target.value); setPage(1); }}>
              <option value="">Everything</option>
              {IDENTITY_EVENT_OPTIONS.map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </Select>
          </label>
        </div>
      )}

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
            kind={tenantFilter || operationFilter ? "filtered" : "waiting"}
            title="No audit entries"
            body={
              tenantFilter
                ? `Nothing recorded for ${tenantFilter.name} with these filters. Clear the filters to see every entry.`
                : operationFilter
                  ? "Nothing recorded for this kind of change. Clear the filters to see every entry."
                  : "Subscription changes will be recorded here when they happen."
            }
            action={
              tenantFilter || operationFilter ? (
                <Button variant="outline" onClick={() => { setTenantFilter(null); setOperationFilter(""); setPage(1); }}>
                  Clear filters
                </Button>
              ) : undefined
            }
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
                  <td className={`${tdCls} font-medium`} title={a.operation}>
                    {subscriptionOperationLabel(a.operation)}
                  </td>
                  <td className={tdCls}>
                    {a.actorName ?? (
                      <span className="font-mono text-xs" title={a.actorId ?? undefined}>
                        {shortId(a.actorId)}
                      </span>
                    )}
                  </td>
                  <td className={tdCls}>
                    <TenantCell tenantId={a.tenantId} tenantName={a.tenantName} tab="activity" />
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
          <EmptyState
            kind={actionFilter ? "filtered" : "waiting"}
            title="No audit entries"
            body={actionFilter ? "Nothing recorded for this kind of action. Clear the filter to see every entry." : "Recorded actions will appear here when they happen."}
            action={actionFilter ? <Button variant="outline" onClick={() => { setActionFilter(""); setPage(1); }}>Clear filters</Button> : undefined}
          />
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
                  <td className={`${tdCls} font-medium`} title={a.action}>
                    {accessActionLabel(a.action)}
                  </td>
                  <td className={tdCls}>
                    {a.actorName ?? (
                      <span className="font-mono text-xs" title={a.actorUserId ?? undefined}>
                        {shortId(a.actorUserId)}
                      </span>
                    )}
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
        <EmptyState
          kind={userFilter || eventFilter ? "filtered" : "waiting"}
          title="No audit entries"
          body={
            userFilter
              ? "Nothing recorded for this account with these filters. Clear the filters to see every entry."
              : eventFilter
                ? "Nothing recorded for this kind of action. Clear the filters to see every entry."
                : "Recorded actions will appear here when they happen."
          }
          action={
            userFilter || eventFilter ? (
              <Button variant="outline" onClick={() => { setUserFilter(null); setEventFilter(""); setPage(1); }}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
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
            {(identity.data?.items ?? []).map((a) => (
              <tr key={a.id} className="border-b border-line/60 last:border-0">
                <td className={tdCls}>{formatDateTime(a.occurredAtUtc)}</td>
                <td className={`${tdCls} font-medium`} title={a.eventType}>
                  {identityEventLabel(a.eventType)}
                </td>
                <td className={tdCls}>
                  {a.userDisplayName || a.userEmail ? (
                    <>
                      <span className="font-medium">{a.userDisplayName ?? a.userEmail}</span>
                      {a.userDisplayName && a.userEmail
                        ? <span className="block text-xs text-muted">{a.userEmail}</span> : null}
                    </>
                  ) : (
                    <span className="font-mono text-xs" title={a.userId ?? undefined}>
                      {shortId(a.userId)}
                    </span>
                  )}
                  {a.actorDisplayName ? (
                    <span className="block text-xs text-muted">by {a.actorDisplayName}</span>
                  ) : null}
                </td>
                <td className={tdCls}>
                  {a.detail && !a.detail.startsWith("actor:") ? a.detail : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      {!active.isLoading && !active.isError ? (
        <Pager page={page} pageSize={PAGE_SIZE} totalCount={total} onPage={setPage} noun="entries" />
      ) : null}
      </TabPanel>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Tabs } from "@/components/ui/tabs";
import { useBranch } from "@/lib/branch/BranchContext";
import { resolveBranchIdParam } from "@/lib/branch/branchScope";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Bike, Check, ChefHat, Crown, History, KeyRound, Lock, Plus, Search, ShieldCheck, Users, UtensilsCrossed, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  ErrorState,
  Field,
  PageHeader,
  SuccessNote,
  problemMessage, SectionCard } from "@/components/shared";
import { PERM, PERMISSIONS } from "@/lib/permissions";
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import { useCurrentTenant, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { teamApi, type AuditEntryDto, type RoleDto } from "./api";
import { EmployeesSection } from "./EmployeesSection";
import { useKitchenBoardAccess } from "@/features/subscription/kitchenAccess";
import { usePlanGate } from "@/features/subscription/gate";
import { FilterChip, TeamPager } from "./TeamPager";
import {
  ACTIVITY_KIND_FILTERS,
  activityDayLabel,
  activityKind,
  auditActionLabel,
  canAssignRole,
  canEditRole,
  isOwnerRole,
  offerablePermissions,
  paginate,
  personLabel,
  roleIdsFromResponse,
  toggleRoleId,
} from "./model";

/**
 * Manage employees (D-154): the employee lifecycle (add, edit, branch/job,
 * deactivate, activate, remove, activation links, per-branch plan limits)
 * lives in EmployeesSection; this page keeps the Roles & access editor and
 * Recent activity below it, permission-true as before.
 */
export default function TeamPage() {
  const tenant = useCurrentTenant();
  const { access, canTenant, isLoading: accessLoading } = usePermissions();
  const queryClient = useQueryClient();
  const tenantId = tenant?.tenantId ?? "";

  const canReadRoles = canTenant(PERM.accessRolesRead);
  const roles = useQuery({
    queryKey: ["access", "roles"],
    queryFn: teamApi.roles,
    enabled: canReadRoles,
  });

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editingRole, setEditingRole] = useState<RoleDto | null>(null);
  const [assignFor, setAssignFor] = useState<{ userId: string; name: string } | null>(null);
  const [deleteRole, setDeleteRole] = useState<RoleDto | null>(null);

  // Levels of access: whole-business jobs are the owner's alone; business
  // and branch managers give branch jobs only.
  const canAssignWholeBusiness =
    !!access?.isOwner &&
    canTenant(PERM.accessAssignmentsManage) &&
    canTenant(PERM.accessRolesRead) &&
    canTenant(PERM.accessAssignmentsRead);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["access", "roles"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "user-roles"] });
    await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "employees"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "my-branches"] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error && !(e as { code?: string }).code ? e.message : problemMessage(e));
    }
  };

  const [searchParams, setSearchParams] = useSearchParams();
  const branchCtx = useBranch();
  const branchOptions = (branchCtx.branches ?? []).map((b) => ({ id: b.branchId, name: b.name }));
  const paramBranchId = searchParams.get("branchId") ?? undefined;
  // Stale ?branchId=: at one branch it resolves to that branch;
  // unknown against the authorized list it is dropped (whole team),
  // never a ghost filter. No param stays whole-team (no fixed branch
  // is invented in the URL).
  const fixedBranchId = paramBranchId
    ? (resolveBranchIdParam(paramBranchId, branchOptions) ?? undefined)
    : undefined;
  const fixedBranchName = (branchCtx.branches ?? []).find((b) => b.branchId === fixedBranchId)?.name;
  const onlyBranch = branchOptions.length === 1 ? branchOptions[0]! : null;
  useEffect(() => {
    if (!paramBranchId || branchOptions.length === 0) return;
    if (paramBranchId === fixedBranchId) return;
    const next = new URLSearchParams(searchParams);
    if (fixedBranchId) next.set("branchId", fixedBranchId);
    else next.delete("branchId");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramBranchId, fixedBranchId, branchOptions.length]);
  const canSeeActivity = canTenant(PERM.accessAuditRead) || canTenant(PERM.tenantsAuditRead);
  // Kitchen hint: people hold a kitchen job but the plan does not
  // include the kitchen board — say so where jobs are managed.
  const kitchenAccess = useKitchenBoardAccess(true, false);
  const planGate = usePlanGate();
  const planChip = planGate.state === "loading" ? null
    : planGate.entitled
      ? `${planGate.subscription?.planName ?? "Active"} plan`
      : "No active plan";
  const branchReadIds = (access?.branches ?? [])
    .filter((b) => b.permissions.includes(PERM.accessAssignmentsRead)).map((b) => b.branchId);
  const canSeeEmployees = canTenant(PERM.tenantsMembersRead) || branchReadIds.length > 0;
  const isManagerScope = !access?.isOwner && !canTenant(PERM.tenantsMembersRead) && branchReadIds.length > 0;
  const managerBranchNames = branchOptions.filter((b) => branchReadIds.includes(b.id)).map((b) => b.name);
  const kitchenJobPeople = (roles.data ?? [])
    .filter((r) => r.permissions?.includes(PERM.kitchenView))
    .reduce((n, r) => n + (r.memberCount ?? 0), 0);
  const teamTabs = [
    { value: "employees", label: "Employees", shortLabel: "Staff", icon: Users },
    ...(canReadRoles ? [{ value: "jobs", label: "Roles & access", shortLabel: "Roles", icon: KeyRound }] : []),
    ...(canSeeActivity ? [{ value: "activity", label: "Activity", icon: History }] : []),
  ];
  const requestedTab = searchParams.get("tab");
  const teamTab = teamTabs.some((t) => t.value === requestedTab) ? requestedTab! : "employees";
  const setTeamTab = (tab: string) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "employees") next.delete("tab"); else next.set("tab", tab);
    setSearchParams(next);
  };

  if (!tenantId) return <ErrorState message="We could not find your business. Please sign in again." />;

  const planLocked = planGate.state !== "loading" && !planGate.entitled;
  const staffLocked = !!access && !accessLoading && !canSeeEmployees && !canReadRoles && !canSeeActivity;
  const scopeChip = onlyBranch
    ? onlyBranch.name
    : fixedBranchId
      ? `${fixedBranchName ?? "One branch"} only`
      : isManagerScope
        ? `Your branches: ${managerBranchNames.join(", ")}`
        : "Whole business — every branch";
  return (
    <div>
      <PageHeader
        title="Team"
        icon={<Users aria-hidden />}
        chip={<>{scopeChip}{planChip ? <span className="ms-1.5 rounded-badge bg-warm px-1.5 py-0.5 text-muted">{planChip}</span> : null}</>}
        below={
          <p className="text-sm text-muted">
            <b className="text-brand-deep">1</b> Add the person{"  "}→{"  "}
            <b className="text-brand-deep">2</b> Choose their job{"  "}→{"  "}
            <b className="text-brand-deep">3</b> Share their activation link. They set their own
            password — never share yours.
          </p>
        }
      />
      {planLocked ? (
        <TeamLock
          title={access?.isOwner ? "Team is locked — no active plan" : "Team is locked"}
          body={access?.isOwner
            ? "Your people and jobs are saved — nothing is deleted. Pay the bill and the team works again exactly as before."
            : "Ask the owner to pay the bill. Your job and access are saved — nothing is deleted."}
          action={canTenant(PERM.subscriptionView) ? (
            <Link to="/app/subscription" className="inline-flex min-h-touch items-center rounded-control bg-brand px-4 font-semibold text-on-brand lg:min-h-button">
              Pay bill
            </Link>
          ) : null}
        />
      ) : staffLocked ? (
        <TeamLock
          title="Team is for the owner and managers"
          body={`People, jobs and access are managed by the owner and branch managers. ${
            canTenant(PERM.kitchenView) && kitchenAccess.notIncluded
              ? "Your plan does not include the Kitchen board — cooking is done from Orders."
              : canTenant(PERM.kitchenView)
                ? "Your work is the cooking queue in Orders."
                : "Your work is in Orders."
          }`}
          action={<Link to="/app/orders" className="inline-flex min-h-touch items-center rounded-control bg-brand px-4 font-semibold text-on-brand lg:min-h-button">Go to Orders</Link>}
        />
      ) : (
      <>
      <Tabs
        idPrefix="team"
        label="Team sections"
        variant="app"
        className="mb-2"
        actions={
          fixedBranchId && !onlyBranch ? (
            <Link className="inline-flex min-h-touch items-center rounded-control px-2.5 text-sm font-semibold text-brand hover:bg-brand-soft lg:min-h-button" to="/app/team">
              Show the whole team
            </Link>
          ) : undefined
        }
        items={teamTabs}
        value={teamTab}
        onChange={setTeamTab}
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <div id="team-employees" className="scroll-mt-16" hidden={teamTab !== "employees"}>
      <EmployeesSection
        tenantId={tenantId}
        fixedBranchId={fixedBranchId}
        fixedBranchName={fixedBranchName}
        canAssignWholeBusiness={canAssignWholeBusiness}
        onAssignWholeBusiness={(userId, name) => setAssignFor({ userId, name })}
        jobsSummary={roles.data ? { count: roles.data.length, names: roles.data.map((r) => roleLabel(r.name)) } : null}
      />
      </div>

      {canReadRoles ? (
        <SectionCard id="team-jobs" hidden={teamTab !== "jobs"} className="scroll-mt-16" ariaLabel="Roles & access">
          <p className="mb-3 flex items-start gap-2 rounded-card bg-warm px-3.5 py-2.5 text-sm leading-relaxed text-muted" role="note">
            <KeyRound className="mt-0.5 h-4.5 w-4.5 shrink-0 text-brand" aria-hidden style={{height:18,width:18}} />
            <span><b className="text-ink">A role is a job.</b> It says what a person may do, and where.
            Whole-business jobs work at every branch; branch jobs work only at the branch you give
            them for. You can never give a job more than you can do yourself.</span>
          </p>
          {kitchenAccess.notIncluded && kitchenJobPeople > 0 ? (
            <p className="mb-3 flex items-start gap-2 rounded-card border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm leading-relaxed" role="note">
              <ChefHat className="mt-0.5 shrink-0 text-warning" aria-hidden style={{height:18,width:18}} />
              <span><b>{kitchenJobPeople} {kitchenJobPeople === 1 ? "person has" : "people have"} the Kitchen job, but your plan does not include the Kitchen board.</b>{" "}
              They will not see that screen — cooking can still be done from Orders.{" "}
              <Link className="font-semibold text-brand underline" to="/app/subscription">See plans</Link> in Plan &amp; bills.</span>
            </p>
          ) : null}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold">Jobs in this business</h2>
            {roles.data ? <span className="rounded-badge bg-warm px-2 py-0.5 text-xs font-semibold text-muted">{roles.data.length} jobs</span> : null}
            <span className="ms-auto">
              {canTenant(PERM.accessRolesManage) ? (
                <Button size="sm" onClick={() => setEditingRole({ id: "", name: "", description: "", permissions: [], memberCount: 0, concurrencyStamp: "" })}>
                  <Plus className="h-4 w-4" aria-hidden /> New job
                </Button>
              ) : (
                <span className="rounded-badge bg-warning/15 px-2.5 py-1 text-xs font-semibold text-warning">View only — only the owner changes jobs</span>
              )}
            </span>
          </div>
          {roles.isLoading ? <SkeletonPage /> : null}
          {roles.isError ? <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} /> : null}
          {roles.isSuccess && roles.data.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted"><b className="block text-ink">No jobs yet</b>Jobs will show here once your team is set up.</p>
          ) : null}
          <ul className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {(roles.data ?? []).map((r) => {
              const facts = jobFacts(r);
              const Icon = facts.icon;
              const editable = canTenant(PERM.accessRolesManage) && canEditRole(r.permissions, access?.permissions ?? []) && !isOwnerRole(r);
              const custom = !JOB_FACTS[r.name];
              return (
                <li key={r.id} className="flex flex-col overflow-hidden rounded-card border border-line bg-surface">
                  <div className="flex items-center gap-2.5 bg-brand-soft px-3.5 py-2.5">
                    <span aria-hidden className="grid h-9.5 w-9.5 shrink-0 place-items-center rounded-control bg-surface text-brand-deep" style={{height:38,width:38}}>
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block break-words font-bold leading-tight">{roleLabel(r.name)}</span>
                      <span className="block text-[13px] text-muted">{facts.scope} · {r.memberCount} {r.memberCount === 1 ? "person" : "people"}</span>
                    </span>
                  </div>
                  <ul className="flex-1 space-y-1 px-3.5 py-2.5 text-sm leading-snug">
                    {facts.can.map((c) => (
                      <li key={c} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden /><span>{c}</span></li>
                    ))}
                    {facts.cant.map((c) => (
                      <li key={c} className="flex gap-2"><X className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden /><span>Cannot: {c}</span></li>
                    ))}
                    {custom && r.permissions.length > 4 ? (
                      <li className="ps-6 text-[13px] text-muted">+{r.permissions.length - 4} more — open Change to see all</li>
                    ) : null}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2 border-t border-line px-3.5 py-2.5">
                    <span className="min-w-32 flex-1 text-[13px] text-muted max-lg:basis-full">
                      {isOwnerRole(r)
                        ? "The Owner job cannot be deleted or turned off."
                        : canTenant(PERM.accessRolesManage) && !canEditRole(r.permissions, access?.permissions ?? [])
                          ? "This job can do things you cannot, so only someone who can do them can change it."
                          : facts.foot ?? ""}
                    </span>
                    {editable ? (
                      <Button size="sm" variant="outline" className="max-lg:flex-1" onClick={() => setEditingRole(r)}>
                        Change what they can do
                      </Button>
                    ) : null}
                    {editable && custom ? (
                      <Button size="sm" variant="outlineDanger" className="max-lg:flex-1"
                        onClick={() => r.memberCount > 0
                          ? setErr(`Delete only when no one has this job — move its ${r.memberCount} ${r.memberCount === 1 ? "person" : "people"} first.`)
                          : setDeleteRole(r)}>
                        Delete
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </SectionCard>
      ) : null}

      {canSeeActivity && tenantId ? (
        <div hidden={teamTab !== "activity"}>
        <ActivitySection
          tenantId={tenantId}
          showAccess={canTenant(PERM.accessAuditRead)}
          showTenant={canTenant(PERM.tenantsAuditRead)}
        />
        </div>
      ) : null}

      </>
      )}

      {editingRole ? (
        <RoleEditor
          role={editingRole}
          myPermissions={access?.permissions ?? []}
          onClose={() => setEditingRole(null)}
          onSaved={(ok) => {
            setEditingRole(null);
            void run(async () => undefined, ok);
          }}
          onError={setErr}
        />
      ) : null}

      {assignFor ? (
        <AssignRoles
          userId={assignFor.userId}
          personName={assignFor.name}
          roles={roles.data ?? []}
          rolesLoaded={roles.isSuccess}
          rolesError={roles.isError ? problemMessage(roles.error) : null}
          myPermissions={access?.permissions ?? []}
          onClose={() => setAssignFor(null)}
          onSaved={() => {
            setAssignFor(null);
            void run(async () => undefined, "Jobs updated.");
          }}
          onError={setErr}
        />
      ) : null}

      <ConfirmDialog
        open={deleteRole !== null}
        title={`Delete the job "${deleteRole ? roleLabel(deleteRole.name) : ""}"?`}
        body="Nobody has this job. Deleting it cannot be undone."
        confirmLabel="Delete job"
        destructive
        onClose={() => setDeleteRole(null)}
        onConfirm={() => {
          const r = deleteRole;
          setDeleteRole(null);
          if (r) void run(() => teamApi.deleteRole(r.id), "Job deleted.");
        }}
      />
    </div>
  );
}


function TeamLock({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <SectionCard ariaLabel={title} className="mx-auto mt-6 max-w-xl text-center">
      <span aria-hidden className="mx-auto mb-3 grid h-13 w-13 place-items-center rounded-card bg-warning/15 text-warning" style={{height:52,width:52}}>
        <Lock className="h-6 w-6" />
      </span>
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </SectionCard>
  );
}

/** Prototype job cards: known jobs carry their plain can/cannot lines;
 *  a custom job lists its real permissions (never invented lines). */
const JOB_FACTS: Record<string, { icon: LucideIcon; scope: string; can: string[]; cant: string[]; foot?: string }> = {
  Owner: { icon: Crown, scope: "Whole business", can: ["Everything — plan, bills, all branches", "Add and change every job"], cant: [], foot: "The Owner job cannot be deleted or turned off." },
  Manager: { icon: ShieldCheck, scope: "Whole business", can: ["Run the whole business day to day", "Menu, orders, tables and team jobs"], cant: ["Plan & bills, shop settings"] },
  "Business Manager": { icon: ShieldCheck, scope: "Whole business", can: ["Run the whole business day to day", "Menu, orders, tables and team jobs"], cant: ["Plan & bills, shop settings"] },
  "Branch Manager": { icon: ShieldCheck, scope: "Assigned branches only", can: ["Run their branches — orders, menu, prices here", "Add Cashier, Waiter and Kitchen at their branches"], cant: ["Plan & bills, other branches", "Adding another manager"], foot: "Only the owner can change this job." },
  Cashier: { icon: Banknote, scope: "One branch", can: ["Take orders, collect cash, print bills", "See today's collected money"], cant: ["Menu prices, team, plan & bills"] },
  Waiter: { icon: UtensilsCrossed, scope: "One branch", can: ["Tables, dine-in orders, bill asked", "See the menu"], cant: ["Money totals, prices, team"] },
  Kitchen: { icon: ChefHat, scope: "One branch", can: ["Cooking queue — accept and mark ready", "Mark a food sold out for today"], cant: ["Prices, money, customer numbers"] },
};
function jobFacts(role: RoleDto) {
  const known = JOB_FACTS[role.name];
  if (known) return known;
  const labels = role.permissions
    .map((perm) => PERMISSIONS.find((x) => x.name === perm)?.label)
    .filter((x): x is string => !!x);
  return {
    icon: /deliver|rider/i.test(role.name) ? Bike : KeyRound,
    scope: "One branch · your own job",
    can: labels.length ? labels.slice(0, 4) : [roleDescription(role) || "No permissions yet"],
    cant: [] as string[],
    foot: "Made by you — change or delete any time.",
  };
}

/** "Who changed what" — the tenant-visible audit trails. */
function ActivitySection({ tenantId, showAccess, showTenant }: { tenantId: string; showAccess: boolean; showTenant: boolean }) {
  // Server-paged per source (50/page); filters/search run over loaded
  // pages and "Show older" loads the next server page — counts shown
  // are for loaded changes, never presented as all-time totals.
  const access = useInfiniteQuery({
    queryKey: ["access", "audit", "pages"],
    queryFn: ({ pageParam }) => teamApi.accessAudit(pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.reduce((n, pg) => n + pg.items.length, 0) < last.totalCount ? pages.length + 1 : undefined,
    enabled: showAccess,
  });
  const tenant = useInfiniteQuery({
    queryKey: ["tenants", tenantId, "audit", "pages"],
    queryFn: ({ pageParam }) => teamApi.tenantAudit(tenantId, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      pages.reduce((n, pg) => n + pg.items.length, 0) < last.totalCount ? pages.length + 1 : undefined,
    enabled: showTenant,
  });
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<string>("all");
  const [who, setWho] = useState("all");
  const [time, setTime] = useState("month");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const { user } = useTenantSession(); const me = user?.id;
  type Row = { id: string; what: string; when: string; who: string; actorId?: string | null; details: string; source: string; kind: string; kindLabel: string };
  const rows: Row[] = [];
  const push = (items: AuditEntryDto[] | undefined, source: string) => {
    for (const e of items ?? []) {
      const k = activityKind(e.action);
      rows.push({
        id: `${source}-${e.id}`, what: auditActionLabel(e.action), when: e.occurredAt ?? "",
        who: e.actorName?.trim() || (e.actorUserId ? personLabel(e.actorUserId) : ""),
        actorId: e.actorUserId, details: e.details ?? "", source, kind: k.kind, kindLabel: k.label,
      });
    }
  };
  push(access.data?.pages.flatMap((pg) => pg.items), "Team & jobs");
  push(tenant.data?.pages.flatMap((pg) => pg.items), "Business");
  rows.sort((a, b) => (a.when < b.when ? 1 : -1));
  const cutoff = time === "today" ? Date.now() - 86400000
    : time === "week" ? Date.now() - 7 * 86400000
    : time === "month" ? Date.now() - 30 * 86400000 : 0;
  const q = search.trim().toLowerCase();
  const filtered = rows.filter((r) =>
    (kind === "all" || r.kind === kind) &&
    (who === "all" || (who === "me" ? r.actorId === me : r.actorId !== me)) &&
    (!cutoff || new Date(r.when).getTime() >= cutoff) &&
    (!q || `${r.who} ${r.what} ${r.details} ${r.source}`.toLowerCase().includes(q)));
  const paged = paginate(filtered, page, perPage);
  const loadFailed = (showAccess && access.isError) || (showTenant && tenant.isError);
  const loading = (showAccess && access.isLoading) || (showTenant && tenant.isLoading);
  const hasMore = (showAccess && access.hasNextPage) || (showTenant && tenant.hasNextPage);
  const fetchingMore = access.isFetchingNextPage || tenant.isFetchingNextPage;
  const clear = () => { setSearch(""); setKind("all"); setWho("all"); setTime("month"); setPage(1); };
  let lastDay = "";
  return (
    <SectionCard ariaLabel="Activity" className="mt-2">
      <p className="mb-3 flex items-start gap-2 rounded-card bg-warm px-3.5 py-2.5 text-sm leading-relaxed text-muted" role="note">
        <History className="mt-0.5 shrink-0 text-brand" aria-hidden style={{height:18,width:18}} />
        <span><b className="text-ink">Who changed what in the team.</b> Last 1 month first, so this
        page stays fast. Older changes are kept safe — choose “All time” and show older, one page at a time.</span>
      </p>
      <div className="mb-2.5 grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:items-center">
        <div className="relative col-span-2 min-w-0 lg:min-w-52 lg:flex-1">
          <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Search person or change" placeholder="Search person or change…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="min-h-touch ps-10 lg:min-h-10" />
        </div>
        <Select aria-label="Who" value={who} onChange={(e) => { setWho(e.target.value); setPage(1); }}
          className="min-h-touch w-full min-w-0 lg:min-h-10 lg:w-auto">
          <option value="all">Anyone</option><option value="me">Me</option><option value="others">Others</option>
        </Select>
        <Select aria-label="Time" value={time} onChange={(e) => { setTime(e.target.value); setPage(1); }}
          className="min-h-touch w-full min-w-0 lg:min-h-10 lg:w-auto">
          <option value="today">Today</option><option value="week">Last 7 days</option>
          <option value="month">Last 1 month</option><option value="all">All time — load older</option>
        </Select>
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by change">
        {ACTIVITY_KIND_FILTERS.map((f) => (
          <FilterChip key={f.kind} active={kind === f.kind}
            count={f.kind === "all" ? rows.length : rows.filter((r) => r.kind === f.kind).length}
            onClick={() => { setKind(f.kind); setPage(1); }}>{f.label}</FilterChip>
        ))}
      </div>
      {loadFailed ? (
        <ErrorState message="Some activity could not load." onRetry={() => {
          if (showAccess) void access.refetch();
          if (showTenant) void tenant.refetch();
        }} />
      ) : null}
      {loading ? <p className="text-sm text-muted">Loading activity…</p>
      : filtered.length === 0 && !loadFailed ? (
        <div className="py-6 text-center text-sm text-muted">
          <b className="block text-ink">No changes match</b>
          Try a wider time or clear the filters.
          <div className="mt-3"><Button variant="outline" size="sm" onClick={clear}>Clear filters</Button></div>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line">
            {paged.rows.map((r) => {
              const day = activityDayLabel(r.when);
              const showDay = day !== lastDay; lastDay = day;
              return (
                <li key={r.id}>
                  {showDay ? <p className="bg-warm px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wide text-brand-deep">{day}</p> : null}
                  <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-control bg-brand-soft text-brand-deep">
                      <History className="h-4.5 w-4.5" style={{height:18,width:18}} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-snug">
                        {r.who ? `${r.who} · ` : ""}{r.what}{" "}
                        <span className={`rounded-badge px-1.5 py-0.5 text-[11px] font-bold ${r.kind === "off" ? "bg-danger/10 text-danger" : r.kind === "job" || r.kind === "role" ? "bg-warning/15 text-warning" : "bg-brand-soft text-brand-deep"}`}>{r.kindLabel}</span>
                      </span>
                      <span className="block break-words text-[13px] text-muted">
                        {[r.details, r.source, r.when ? new Date(r.when).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" }) : ""].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <TeamPager label="Activity pages" total={paged.total} page={paged.page} perPage={perPage}
            from={paged.from} to={paged.to} onPage={setPage}
            onPerPage={(n) => { setPerPage(n); setPage(1); }} />
        </>
      )}
      {hasMore ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={fetchingMore} onClick={() => {
            if (showAccess && access.hasNextPage) void access.fetchNextPage();
            if (showTenant && tenant.hasNextPage) void tenant.fetchNextPage();
          }}>{fetchingMore ? "Loading…" : "Show older activity"}</Button>
          <span className="text-[13px] text-muted">Search and counts cover loaded changes — show older to search further back.</span>
        </div>
      ) : rows.length > 0 && !loading ? (
        <p className="mt-3 text-sm text-muted">That is all the activity we have.</p>
      ) : null}
    </SectionCard>
  );
}

function RoleEditor({
  role,
  myPermissions,
  onClose,
  onSaved,
  onError,
}: {
  role: RoleDto;
  myPermissions: string[];
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string | null) => void;
}) {
  const catalogue = useQuery({ queryKey: ["access", "permissions"], queryFn: teamApi.permissions });
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const [perms, setPerms] = useState<string[]>(role.permissions);
  const [roleStamp, setRoleStamp] = useState(role.concurrencyStamp);
  const [dialogErr, setDialogErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = !role.id;
  // T-2: the Owner job cannot be renamed or re-permissioned; only its
  // description may change.
  const isOwner = !isNew && isOwnerRole(role);

  // The backend catalogue is scope-filtered and authoritative: when it
  // loads, offer exactly it (a static union could offer a permission the
  // server will refuse). The static labels only name/group them; before
  // load / on error the editor says so and Save stays closed.
  // Unenforced permissions (catalogue isEnforced:false; sales.*/products.*
  // in the fallback list) are never offered as working toggles; existing
  // grants stay in `perms` and are preserved on save, just not shown or
  // editable here. billing.view is enforced (customers/reports) and shows.
  const allPerms = useMemo(
    () => offerablePermissions(catalogue.data ?? []),
    [catalogue.data],
  );
  const catalogueReady = catalogue.isSuccess;
  const labelFor = (name_: string) =>
    PERMISSIONS.find((p) => p.name === name_)?.label ??
    catalogue.data?.find((p) => p.name === name_)?.description ??
    name_;
  const groupFor = (name_: string) => PERMISSIONS.find((p) => p.name === name_)?.group ?? "More";
  const groups = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of allPerms) {
      const g = groupFor(p);
      map.set(g, [...(map.get(g) ?? []), p]);
    }
    return [...map.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allPerms, catalogue.data]);

  const save = async () => {
    onError(null);
    setBusy(true);
    try {
      if (isNew) {
        // T-1: one call — create carries the permissions.
        await teamApi.createRole({
          name: name.trim(),
          description: description.trim() || null,
          permissions: perms,
        });
        onSaved("Job created.");
      } else if (isOwner) {
        await teamApi.updateRole(role.id, {
          name: role.name,
          description: description.trim(),
          concurrencyStamp: role.concurrencyStamp,
        });
        onSaved("Job updated.");
      } else {
        // T-1: a changing update rotates the stamp — thread the FRESH stamp
        // from the update response into set-permissions. T-8: empty string
        // clears the description (null would mean "unchanged").
        const updated = await teamApi.updateRole(role.id, {
          name: name.trim(),
          description: description.trim(),
          concurrencyStamp: roleStamp,
        });
        setRoleStamp(updated.concurrencyStamp);
        await teamApi.setRolePermissions(role.id, perms, updated.concurrencyStamp);
        onSaved("Job updated.");
      }
    } catch (e) {
      // Keep the dialog (and the ticked permissions) on failure, and show
      // the error inside the dialog so it is never hidden behind the backdrop.
      const text = problemMessage(e);
      setDialogErr(text);
      onError(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title={isNew ? "New job (role)" : `Change job: ${roleLabel(role.name)}`}
      wide
      footer={
        <Button
          className="w-full"
          disabled={!name.trim() || busy || (!isOwner && !catalogueReady)}
          onClick={() => void save()}
        >
          Save job
        </Button>
      }
    >
      {dialogErr ? (
        <p role="alert" className="mb-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
          {dialogErr}
        </p>
      ) : null}
      <Field
        label="Job name"
        htmlFor="roleName"
        helper={isOwner ? "The Owner job cannot be renamed." : undefined}
      >
        <Input
          id="roleName"
          value={name}
          maxLength={100}
          disabled={isOwner}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Senior waiter"
        />
      </Field>
      <Field label="What is this job?" htmlFor="roleDesc" optional>
        <Input id="roleDesc" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {isOwner ? (
        <p className="text-sm text-muted">
          The Owner job always has every permission and cannot be changed. You can change its
          description above. To give or take owner powers, use Make owner / Remove owner on the
          person.
        </p>
      ) : (
        <>
          <p className="mb-1 font-semibold">{isNew ? "New job — what may they do?" : "What may this person do?"}</p>
          <p className="mb-2 text-sm text-muted">Turn on only what this job needs. Anything off stays hidden for them — not shown disabled.</p>
          {catalogue.isLoading ? <p className="mb-2 text-sm text-muted">Loading…</p> : null}
          {catalogue.isError ? (
            <div className="mb-2">
              <ErrorState message={problemMessage(catalogue.error)} onRetry={() => void catalogue.refetch()} />
            </div>
          ) : null}
          {allPerms.some((perm) => !myPermissions.includes(perm)) ? (
            <p className="mb-2 text-sm text-muted">
              You can only give things you may do yourself — the others are locked.
            </p>
          ) : null}
          <div className="max-h-[40vh] space-y-4 overflow-auto pe-1">
            {groups.map(([group, names]) => (
              <fieldset key={group}>
                <legend className="mb-1 text-sm font-semibold text-muted">{group}</legend>
                {names.map((p) => {
                  const locked = !myPermissions.includes(p);
                  const on = perms.includes(p);
                  return (
                  <div key={p} className="flex min-h-touch items-center gap-3 border-b border-line py-1.5 last:border-0">
                    <span className="min-w-0 flex-1 break-words text-sm">
                      <span title={p}>{labelFor(p)}</span>
                      {locked ? <span className="text-muted"> (you do not have this)</span> : null}
                    </span>
                    <span className="shrink-0 text-center">
                      <button type="button" role="switch" aria-checked={on} aria-label={labelFor(p)}
                        disabled={locked}
                        onClick={() => setPerms((s) => (on ? s.filter((x) => x !== p) : [...s, p]))}
                        className={`relative block h-8 w-13 rounded-badge transition disabled:opacity-45 ${on ? "bg-brand" : "bg-line"}`} style={{width:52}}>
                        <span aria-hidden className={`absolute top-1 h-6 w-6 rounded-badge bg-surface shadow transition-all ${on ? "start-6" : "start-1"}`} style={on ? {insetInlineStart:24} : undefined} />
                      </button>
                      <span className="mt-0.5 block text-[11px] font-bold text-muted">{on ? "On" : "Off"}</span>
                    </span>
                  </div>
                  );
                })}
              </fieldset>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}

function AssignRoles({
  userId,
  personName,
  roles,
  rolesLoaded,
  rolesError,
  myPermissions,
  onClose,
  onSaved,
  onError,
}: {
  userId: string;
  personName: string;
  roles: RoleDto[];
  rolesLoaded: boolean;
  rolesError: string | null;
  myPermissions: string[];
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string | null) => void;
}) {
  const current = useQuery({ queryKey: ["access", "user-roles", userId], queryFn: () => teamApi.userRoles(userId) });
  const [selected, setSelected] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const initial = useMemo(() => roleIdsFromResponse(current.data), [current.data]);
  const value = selected ?? initial;
  // T-4: the Owner job is never assigned here — ownership (flag + role) moves
  // only via Make/Remove owner. An existing Owner assignment stays in `value`
  // untouched so saving other jobs cannot strip it.
  const assignable = roles.filter((r) => !isOwnerRole(r));
  const hasOwnerJob = roles.some((r) => isOwnerRole(r) && value.includes(r.id));
  const someLocked = assignable.some((r) => !canAssignRole(r.permissions, myPermissions));
  // T-5: Save only once BOTH the role list and current assignments loaded —
  // saving from an unloaded dialog would replace jobs with an empty set.
  const ready = rolesLoaded && current.isSuccess;
  return (
    <Dialog open onClose={onClose} title="Give jobs to this person"
        footer={
      <Button
        className="mt-4 w-full"
        disabled={!ready || busy}
        onClick={() => {
          setBusy(true);
          void teamApi
            .setUserRoles(userId, value)
            .then(onSaved)
            .catch((e: unknown) => {
              // Keep the dialog open so the ticks are not lost.
              onError(problemMessage(e));
            })
            .finally(() => setBusy(false));
        }}
      >
        Save jobs
      </Button>
        }
      >
      <p className="mb-3 text-sm text-muted">
        {personName}
        <span className="block">Tick every whole-business job this person should have. These work at every branch. Branch jobs are changed on the person or the branch.</span>
        {hasOwnerJob ? (
          <span className="block">This person is an owner. Owner powers are changed with Make owner / Remove owner, not here.</span>
        ) : null}
        {someLocked ? (
          <span className="block">You can only give jobs you could do yourself — jobs that can do more than you are locked.</span>
        ) : null}
      </p>
      {rolesError ? <ErrorState message={rolesError} /> : null}
      {(current.isLoading || !rolesLoaded) && !rolesError ? <p className="text-sm text-muted">Loading their jobs…</p> : null}
      {current.isError ? (
        <ErrorState message={problemMessage(current.error)} onRetry={() => void current.refetch()} />
      ) : null}
      {assignable.map((r) => {
        const locked = !canAssignRole(r.permissions, myPermissions);
        return (
          <label key={r.id} className="flex min-h-touch items-center gap-2">
            <input
              type="checkbox"
              className="h-5 w-5"
              disabled={locked || !ready}
              checked={value.includes(r.id)}
              onChange={(e) => setSelected(toggleRoleId(value, r.id, e.target.checked))}
            />
            <span className="min-w-0 break-words">
              {roleLabel(r.name)}
              {locked ? <span className="text-sm text-muted"> (more than you may give)</span> : null}
              {roleDescription(r) ? <span className="block text-sm text-muted">{roleDescription(r)}</span> : null}
            </span>
          </label>
        );
      })}
    </Dialog>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Tabs } from "@/components/ui/tabs";
import { useBranch } from "@/lib/branch/BranchContext";
import { resolveBranchIdParam } from "@/lib/branch/branchScope";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, KeyRound, Plus, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { teamApi, type AuditEntryDto, type RoleDto } from "./api";
import { EmployeesSection } from "./EmployeesSection";
import { useKitchenBoardAccess } from "@/features/subscription/kitchenAccess";
import {
  auditActionLabel,
  canAssignRole,
  canEditRole,
  isOwnerRole,
  offerablePermissions,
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
  const { access, canTenant } = usePermissions();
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

  return (
    <div>
      <PageHeader
        title="Team"
        subtitle={
          onlyBranch
            ? "Add employees, choose their job, and share their activation link. Your plan sets how many employees this branch may have."
            : "Add employees, choose their branch and job, and share their activation link. Each branch has an employee limit from your plan."
        }
        scope={
          onlyBranch
            ? `Show branch: ${onlyBranch.name}`
            : fixedBranchId
              ? `Show branch: ${fixedBranchName ?? "one branch"} only`
              : "Whole business — every branch"
        }
      />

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
      {kitchenAccess.notIncluded && kitchenJobPeople > 0 ? (
        <p className="mb-4 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-ink" role="note">
          {kitchenJobPeople} {kitchenJobPeople === 1 ? "person has" : "people have"} a kitchen
          job, but your plan does not include the Kitchen board, so they will not see that
          screen. Cooking can still be done from Orders.{" "}
          <Link className="font-semibold text-brand underline" to="/app/subscription">
            See plans in Plan &amp; bills
          </Link>
        </p>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      <div id="team-employees" className="scroll-mt-16" hidden={teamTab !== "employees"}>
      <EmployeesSection
        tenantId={tenantId}
        fixedBranchId={fixedBranchId}
        fixedBranchName={fixedBranchName}
        canAssignWholeBusiness={canAssignWholeBusiness}
        onAssignWholeBusiness={(userId, name) => setAssignFor({ userId, name })}
      />
      </div>

      {canReadRoles ? (
        <SectionCard id="team-jobs" hidden={teamTab !== "jobs"} className="scroll-mt-16" ariaLabel="Roles & access">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="h-5 w-5 text-brand" aria-hidden /> Roles &amp; access
            </h2>
            {canTenant(PERM.accessRolesManage) ? (
              <Button
                size="sm"
                onClick={() =>
                  setEditingRole({ id: "", name: "", description: "", permissions: [], memberCount: 0, concurrencyStamp: "" })
                }
              >
                <Plus className="h-4 w-4" aria-hidden /> New job
              </Button>
            ) : null}
          </div>
          <p className="mb-3 text-sm text-muted">
            A role is a job: it says what a person may do. Whole-business jobs work at every branch; branch
            jobs (Branch Manager, Cashier, Waiter, Kitchen) work only at the branch you give
            them for.
          </p>
          {roles.isLoading ? <SkeletonPage /> : null}
          {roles.isError ? (
            <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} />
          ) : null}
          <ul className="space-y-2">
            {(roles.data ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2">
                <span className="min-w-0">
                  <span className="break-words font-semibold">{roleLabel(r.name)}</span>{" "}
                  <span className="text-sm text-muted">
                    {r.memberCount} {r.memberCount === 1 ? "person" : "people"}
                  </span>
                  {roleDescription(r) ? (
                    <span className="block break-words text-sm text-muted">{roleDescription(r)}</span>
                  ) : null}
                </span>
                {canTenant(PERM.accessRolesManage) ? (
                  <span className="flex flex-wrap items-center gap-2">
                    {canEditRole(r.permissions, access?.permissions ?? []) ? (
                      <Button size="sm" variant="outline" onClick={() => setEditingRole(r)}>
                        Change
                      </Button>
                    ) : (
                      <span className="text-sm text-muted">
                        This job can do things you cannot, so only someone who can do them can change it.
                      </span>
                    )}
                    {isOwnerRole(r) ? (
                      <span className="text-sm text-muted">The Owner job cannot be deleted.</span>
                    ) : !canEditRole(r.permissions, access?.permissions ?? []) ? (
                      <span className="text-sm text-muted">Only someone who can do everything in this job can delete it.</span>
                    ) : r.memberCount > 0 ? (
                      <span className="text-sm text-muted">
                        Remove this job from {r.memberCount} {r.memberCount === 1 ? "person" : "people"} first to delete it.
                      </span>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setDeleteRole(r)}>
                        Delete
                      </Button>
                    )}
                  </span>
                ) : null}
              </li>
            ))}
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

/** "Who changed what" — the tenant-visible audit trails. */
function ActivitySection({ tenantId, showAccess, showTenant }: { tenantId: string; showAccess: boolean; showTenant: boolean }) {
  // Real paging (50/page per source) — Show older fetches the next page
  // instead of silently slicing page 1.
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
  const rows: { id: string; what: string; when: string; who: string; details: string; source: string }[] = [];
  const push = (items: AuditEntryDto[] | undefined, source: string) => {
    for (const e of items ?? []) {
      rows.push({
        id: `${source}-${e.id}`,
        what: auditActionLabel(e.action),
        when: e.occurredAt ?? "",
        who: e.actorUserId ? personLabel(e.actorUserId) : "",
        details: e.details ?? "",
        source,
      });
    }
  };
  push(access.data?.pages.flatMap((pg) => pg.items), "Team & jobs");
  push(tenant.data?.pages.flatMap((pg) => pg.items), "Business");
  rows.sort((a, b) => (a.when < b.when ? 1 : -1));
  const loadFailed = (showAccess && access.isError) || (showTenant && tenant.isError);
  const loading = (showAccess && access.isLoading) || (showTenant && tenant.isLoading);
  return (
    <SectionCard ariaLabel="Recent activity" className="mt-6">
      <h2 className="mb-2 text-base font-semibold">Recent activity</h2>
      <p className="mb-3 text-sm text-muted">The latest changes to your team, jobs and business — so you can always see who changed what.</p>
      {loadFailed ? (
        <ErrorState
          message="Some activity could not load."
          onRetry={() => {
            if (showAccess) void access.refetch();
            if (showTenant) void tenant.refetch();
          }}
        />
      ) : null}
      {loading ? (
        <p className="text-sm text-muted">Loading activity…</p>
      ) : rows.length === 0 && !loadFailed ? (
        <p className="text-sm text-muted">Nothing to show yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.what}</span>{" "}
              <span className="text-muted">
                · {r.source}
                {r.when ? ` · ${new Date(r.when).toLocaleString("en-PK")}` : ""}
                {r.who ? ` · by ${r.who}` : ""}
              </span>
              {r.details ? <span className="block break-words text-muted">{r.details}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {(showAccess && access.hasNextPage) || (showTenant && tenant.hasNextPage) ? (
        <Button
          variant="outline"
          className="mt-3 min-h-touch lg:min-h-control"
          disabled={access.isFetchingNextPage || tenant.isFetchingNextPage}
          onClick={() => {
            if (showAccess && access.hasNextPage) void access.fetchNextPage();
            if (showTenant && tenant.hasNextPage) void tenant.fetchNextPage();
          }}
        >
          {access.isFetchingNextPage || tenant.isFetchingNextPage ? "Loading…" : "Show older activity"}
        </Button>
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
          <p className="mb-2 font-semibold">What may this person do?</p>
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
                  return (
                  <label key={p} className="flex min-h-touch items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      disabled={locked}
                      checked={perms.includes(p)}
                      onChange={(e) => setPerms((s) => (e.target.checked ? [...s, p] : s.filter((x) => x !== p)))}
                    />
                    <span className="min-w-0 break-words">
                      <span title={p}>{labelFor(p)}</span>
                      {locked ? <span className="text-sm text-muted"> (you do not have this)</span> : null}
                    </span>
                  </label>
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

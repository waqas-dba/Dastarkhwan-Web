import { useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  AccessDeniedState,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { PERM, PERMISSIONS } from "@/lib/permissions";
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import { useBranch } from "@/lib/branch/BranchContext";
import { useCurrentTenant, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import {
  teamApi,
  type AuditEntryDto,
  type MemberDto,
  type MemberLookupDto,
  type RoleDto,
} from "./api";
import { BranchStaffSection, ChangeBranchRolesDialog, LookupPreview } from "./BranchStaff";
import {
  auditActionLabel,
  canAssignRole,
  canEditRole,
  isOwnerRole,
  memberLabel,
  personLabel,
  roleIdsFromResponse,
  toggleRoleId,
} from "./model";

/** Branch staff composition cap: one staff call per branch. Businesses with
 *  more branches than this still get the full people list; branch jobs are
 *  shown for the first branches and the page says so (no silent truncation). */
const STAFF_BRANCH_CAP = 20;

interface BranchAssignment {
  branchId: string;
  branchName: string;
  roles: { id: string; name: string }[];
}

export default function TeamPage() {
  const tenant = useCurrentTenant();
  const { access, canTenant, canInBranch } = usePermissions();
  const branchCtx = useBranch();
  const queryClient = useQueryClient();
  const tenantId = tenant?.tenantId ?? "";
  const { user: me } = useTenantSession();

  const canReadMembers = canTenant(PERM.tenantsMembersRead);
  const canReadRoles = canTenant(PERM.accessRolesRead);
  const members = useQuery({
    queryKey: ["tenants", tenantId, "members"],
    queryFn: () => teamApi.members(tenantId),
    enabled: !!tenantId && canReadMembers,
  });
  const roles = useQuery({
    queryKey: ["access", "roles"],
    queryFn: teamApi.roles,
    enabled: canReadRoles,
  });
  const memberList = useMemo(() => members.data?.items ?? [], [members.data]);
  const memberRoles = useQueries({
    queries: memberList.map((m) => ({
      queryKey: ["access", "user-roles", m.userId],
      queryFn: () => teamApi.userRoles(m.userId),
      enabled: canTenant(PERM.accessAssignmentsRead),
    })),
  });
  const staffBranches = branchCtx.branches.slice(0, STAFF_BRANCH_CAP);
  const branchStaff = useQueries({
    queries: staffBranches.map((b) => ({
      queryKey: ["access", "branch-staff", b.branchId],
      queryFn: () => teamApi.branchStaff(b.branchId),
      enabled: canReadMembers && canInBranch(PERM.accessAssignmentsRead, b.branchId),
      retry: false,
    })),
  });
  const staffStamp = branchStaff.map((q) => q.dataUpdatedAt).join(",");
  const assignmentsByUser = useMemo(() => {
    const map = new Map<string, BranchAssignment[]>();
    staffBranches.forEach((b, i) => {
      for (const person of branchStaff[i]?.data ?? []) {
        const list = map.get(person.userId) ?? [];
        list.push({ branchId: b.branchId, branchName: b.name, roles: person.roles });
        map.set(person.userId, list);
      }
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffStamp, branchCtx.branches]);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [detailFor, setDetailFor] = useState<MemberDto | null>(null);
  const [editingRole, setEditingRole] = useState<RoleDto | null>(null);
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [removeMemberId, setRemoveMemberId] = useState<string | null>(null);
  const [ownerToggle, setOwnerToggle] = useState<{ userId: string; makeOwner: boolean } | null>(null);
  const [deleteRole, setDeleteRole] = useState<RoleDto | null>(null);

  const canAssign =
    canTenant(PERM.accessAssignmentsManage) &&
    canTenant(PERM.accessRolesRead) &&
    canTenant(PERM.accessAssignmentsRead);
  const ownerCount = memberList.filter((m) => m.isOwner).length;
  const roleName = (id: string) => (roles.data ?? []).find((r) => r.id === id)?.name;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "members"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "roles"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "user-roles"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "branch-staff"] });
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

  if (!tenantId) return <ErrorState message="We could not find your business. Please sign in again." />;

  // Branch-only view: a branch manager sees the people at their branch, not
  // the whole business list, roles editor or audit.
  if (!canReadMembers && !canReadRoles) {
    const branch = branchCtx.selectedBranch;
    return (
      <div>
        <PageHeader
          title="Your team"
          subtitle={
            branch
              ? `The people who work at ${branch.name}, and their jobs there.`
              : "The people at your branch, and their jobs there."
          }
        />
        {branchCtx.isLoading ? (
          <SkeletonPage />
        ) : branch ? (
          <BranchStaffSection branchId={branch.branchId} branchName={branch.name} tenantId={tenantId} />
        ) : (
          <AccessDeniedState
            title="No branch yet"
            body="You are not assigned to any branch yet. Ask the owner to add you to a branch."
          />
        )}
      </div>
    );
  }

  const visibleMembers = memberList.filter((m) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      memberLabel(m).toLowerCase().includes(q) ||
      (m.email ?? "").toLowerCase().includes(q) ||
      (m.mobile ?? "").toLowerCase().includes(q);
    const matchesBranch =
      !branchFilter ||
      (assignmentsByUser.get(m.userId) ?? []).some((a) => a.branchId === branchFilter);
    return matchesSearch && matchesBranch;
  });

  return (
    <div>
      <PageHeader
        title="Your team"
        subtitle="The people who work in your business. A job says what a person may do — at one branch, at a few branches, or in the whole business."
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {canReadMembers ? (
        <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Team members">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Users className="h-5 w-5 text-brand" aria-hidden /> People
            </h2>
            {canTenant(PERM.tenantsMembersManage) ? (
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> Add a person
              </Button>
            ) : null}
          </div>
          <p className="mb-3 text-sm text-muted">
            To add someone: ask them to sign up first with their email and mobile and confirm
            their email. Then add them here by their email or mobile number and choose their
            branch and job. There is no invite message yet, so please tell them yourself.
          </p>
          <div className="mb-3 flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
              <Input
                aria-label="Find a person"
                placeholder="Find a person by name, email or mobile…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="ps-10"
              />
            </div>
            {branchCtx.branches.length > 1 ? (
              <Select
                aria-label="Show people at one branch"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="max-w-[220px]"
              >
                <option value="">All branches</option>
                {branchCtx.branches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>{b.name}</option>
                ))}
              </Select>
            ) : null}
          </div>
          {branchCtx.branches.length > STAFF_BRANCH_CAP ? (
            <p className="mb-3 text-sm text-muted" role="note">
              Branch jobs are shown for the first {STAFF_BRANCH_CAP} branches. Open a branch to
              see its people.
            </p>
          ) : null}
          {members.isLoading ? <SkeletonPage /> : null}
          {members.isError ? (
            <ErrorState message={problemMessage(members.error)} onRetry={() => void members.refetch()} />
          ) : null}
          <ul className="space-y-3">
            {visibleMembers.map((m) => {
              const i = memberList.indexOf(m);
              const isMe = !!me && me.id === m.userId;
              const jobsKnown = canTenant(PERM.accessAssignmentsRead) && memberRoles[i]?.isSuccess;
              const jobIds = jobsKnown ? roleIdsFromResponse(memberRoles[i]?.data) : null;
              const branchJobs = assignmentsByUser.get(m.userId) ?? [];
              const hasAnyJob = (jobIds?.length ?? 0) > 0 || branchJobs.some((a) => a.roles.length > 0);
              return (
                <li key={m.userId} className="rounded-xl border border-line p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="font-semibold">
                        {isMe && me?.displayName ? me.displayName : memberLabel(m)}
                      </span>{" "}
                      {isMe ? <Badge tone="info">You</Badge> : null}{" "}
                      {m.isOwner ? <Badge tone="brand">Owner</Badge> : null}
                      <span className="block text-sm text-muted">
                        {[m.email, m.mobile].filter(Boolean).join(" · ")}
                        {m.email || m.mobile ? " · " : ""}
                        Joined {new Date(m.joinedAt).toLocaleDateString("en-PK")}
                      </span>
                    </span>
                    <Button size="sm" variant="outline" onClick={() => setDetailFor(m)}>
                      View &amp; change
                    </Button>
                  </div>
                  {jobIds !== null && jobIds.length > 0 ? (
                    <span className="mt-2 flex flex-wrap items-center gap-1">
                      <span className="text-sm text-muted">Whole business:</span>
                      {jobIds.map((id) => (
                        <Badge key={id}>{roleLabel(roleName(id) ?? "Job")}</Badge>
                      ))}
                    </span>
                  ) : null}
                  {branchJobs.map((a) => (
                    <span key={a.branchId} className="mt-1 flex flex-wrap items-center gap-1">
                      <span className="text-sm text-muted">{a.branchName}:</span>
                      {a.roles.length > 0 ? (
                        a.roles.map((r) => <Badge key={r.id}>{roleLabel(r.name)}</Badge>)
                      ) : (
                        <span className="text-sm text-warning">no job at this branch yet</span>
                      )}
                    </span>
                  ))}
                  {jobsKnown && !hasAnyJob ? (
                    <span className="mt-1 block text-sm text-warning">
                      No job yet — they cannot do anything until you give them a job.
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {members.data && memberList.length === 0 ? (
            <EmptyState title="Only you so far" body="Add your team so they can help with orders." />
          ) : null}
          {members.data && memberList.length > 0 && visibleMembers.length === 0 ? (
            <EmptyState title="No person matches" body="Try a different name, email, mobile or branch." />
          ) : null}
        </section>
      ) : null}

      {canReadRoles ? (
        <section className="rounded-xl border border-line bg-surface p-5" aria-label="Roles">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <ShieldCheck className="h-5 w-5 text-brand" aria-hidden /> Jobs (roles)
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
            A job says what a person may do. Whole-business jobs work at every branch; branch
            jobs (Branch Manager, Cashier, Waiter, Kitchen) work only at the branch you give
            them for.
          </p>
          {roles.isLoading ? <SkeletonPage /> : null}
          {roles.isError ? (
            <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} />
          ) : null}
          <ul className="space-y-2">
            {(roles.data ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                <span className="min-w-0">
                  <span className="font-semibold">{roleLabel(r.name)}</span>{" "}
                  <span className="text-sm text-muted">
                    {r.memberCount} {r.memberCount === 1 ? "person" : "people"}
                  </span>
                  {roleDescription(r) ? (
                    <span className="block text-sm text-muted">{roleDescription(r)}</span>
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
        </section>
      ) : null}

      {(canTenant(PERM.accessAuditRead) || canTenant(PERM.tenantsAuditRead)) && tenantId ? (
        <ActivitySection
          tenantId={tenantId}
          showAccess={canTenant(PERM.accessAuditRead)}
          showTenant={canTenant(PERM.tenantsAuditRead)}
        />
      ) : null}

      {addOpen ? (
        <AddEmployeeDialog
          tenantId={tenantId}
          onClose={() => setAddOpen(false)}
          onDone={(ok) => {
            setAddOpen(false);
            void run(async () => undefined, ok);
          }}
        />
      ) : null}

      {detailFor ? (
        <EmployeeDetail
          member={detailFor}
          isMe={!!me && me.id === detailFor.userId}
          branchJobs={assignmentsByUser.get(detailFor.userId) ?? []}
          canAssignWholeBusiness={canAssign}
          onAssignWholeBusiness={() => setAssignFor(detailFor.userId)}
          canManageMembers={canTenant(PERM.tenantsMembersManage)}
          callerIsOwner={!!access?.isOwner}
          ownerCount={ownerCount}
          onOwnerToggle={(makeOwner) => setOwnerToggle({ userId: detailFor.userId, makeOwner })}
          onRemoveFromBusiness={() => setRemoveMemberId(detailFor.userId)}
          onChanged={(ok) => void run(async () => undefined, ok)}
          onClose={() => setDetailFor(null)}
        />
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
          userId={assignFor}
          personName={(() => {
            const m = memberList.find((x) => x.userId === assignFor);
            return m ? memberLabel(m) : personLabel(assignFor);
          })()}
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
        open={removeMemberId !== null}
        title="Remove this person from the business?"
        body="They will no longer be able to work in your business at any branch. Their past work stays in your records."
        confirmLabel="Remove person"
        destructive
        onClose={() => setRemoveMemberId(null)}
        onConfirm={() => {
          const uid = removeMemberId;
          setRemoveMemberId(null);
          setDetailFor(null);
          if (uid)
            void run(async () => {
              try {
                await teamApi.removeMember(tenantId, uid);
              } catch (e) {
                throw new Error(
                  `${problemMessage(e)} If this is the last owner, make someone else an owner first.`,
                );
              }
            }, "Person removed from the business.");
        }}
      />
      <ConfirmDialog
        open={ownerToggle !== null}
        title={ownerToggle?.makeOwner ? "Make this person an owner?" : "Remove owner from this person?"}
        body={
          ownerToggle?.makeOwner
            ? "An owner can do everything in the whole business, including adding and removing people and changing the plan and bills. Only do this for someone you fully trust."
            : "They will stay on the team with their jobs, but they will no longer have owner powers. The last owner cannot be removed — make someone else an owner first."
        }
        confirmLabel={ownerToggle?.makeOwner ? "Make owner" : "Remove owner"}
        destructive={!ownerToggle?.makeOwner}
        onClose={() => setOwnerToggle(null)}
        onConfirm={() => {
          const t = ownerToggle;
          setOwnerToggle(null);
          if (t)
            void run(
              () => teamApi.setOwner(tenantId, t.userId, t.makeOwner),
              t.makeOwner ? "They are now an owner." : "Owner removed.",
            );
        }}
      />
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

/**
 * Add-employee flow (standard pattern): email/mobile → lookup preview →
 * branch(es) + job per branch (and/or a whole-business job) → summary →
 * confirm. Adding to the business happens first when needed, then each
 * branch job; a partial failure says exactly what worked and can be retried
 * without duplicating what already succeeded.
 */
function AddEmployeeDialog({
  tenantId,
  onClose,
  onDone,
}: {
  tenantId: string;
  onClose: () => void;
  onDone: (ok: string) => void;
}) {
  const branchCtx = useBranch();
  const { canTenant, canInBranch } = usePermissions();
  const [identifier, setIdentifier] = useState("");
  const [lookup, setLookup] = useState<MemberLookupDto | null>(null);
  const [branchRoles, setBranchRoles] = useState<Record<string, string>>({});
  const [wholeBusinessRoleId, setWholeBusinessRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [doneSteps, setDoneSteps] = useState<string[]>([]);
  const [failedSteps, setFailedSteps] = useState<string[]>([]);

  const branches = branchCtx.branches.slice(0, STAFF_BRANCH_CAP);
  const branchRoleQueries = useQueries({
    queries: branches.map((b) => ({
      queryKey: ["access", "branch-roles", b.branchId],
      queryFn: () => teamApi.branchRoles(b.branchId),
      enabled: !!lookup?.found && lookup.emailConfirmed,
      retry: false,
    })),
  });
  const tenantRoles = useQuery({
    queryKey: ["access", "roles"],
    queryFn: teamApi.roles,
    enabled: !!lookup?.found && lookup.emailConfirmed && canTenant(PERM.accessRolesRead),
  });
  const canAssignWholeBusiness =
    canTenant(PERM.accessAssignmentsManage) && canTenant(PERM.accessRolesRead);
  const selectedBranches = branches.filter((b) => branchRoles[b.branchId]);
  const ready =
    !!lookup?.found &&
    lookup.emailConfirmed &&
    (selectedBranches.length > 0 || !!wholeBusinessRoleId);

  const doLookup = async () => {
    setBusy(true);
    setErr(null);
    setLookup(null);
    setDoneSteps([]);
    setFailedSteps([]);
    try {
      setLookup(await teamApi.lookupMember(tenantId, identifier.trim()));
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!lookup?.userId) return;
    const userId = lookup.userId;
    setBusy(true);
    setErr(null);
    const done: string[] = [];
    const failed: string[] = [];
    // Retry-safe: membership add is skipped once the person is a member
    // (lookup said so, or a previous attempt already added them).
    if (!lookup.isAlreadyMember && !doneSteps.includes("member")) {
      try {
        await teamApi.addMember(tenantId, userId, false);
        done.push("member");
      } catch (e) {
        setFailedSteps(["Adding them to the business"]);
        setErr(problemMessage(e));
        setBusy(false);
        return;
      }
    }
    if (wholeBusinessRoleId && !doneSteps.includes("whole")) {
      try {
        const current = roleIdsFromResponse(await teamApi.userRoles(userId).catch(() => []));
        await teamApi.setUserRoles(userId, [...new Set([...current, wholeBusinessRoleId])]);
        done.push("whole");
      } catch {
        failed.push("Whole-business job");
      }
    }
    for (const b of selectedBranches) {
      const step = `branch:${b.branchId}`;
      if (doneSteps.includes(step)) continue;
      try {
        await teamApi.setBranchUserRoles(b.branchId, userId, [branchRoles[b.branchId] as string]);
        done.push(step);
      } catch {
        failed.push(`Job at ${b.name}`);
      }
    }
    const allDone = [...doneSteps, ...done];
    setDoneSteps(allDone);
    setFailedSteps(failed);
    setBusy(false);
    if (failed.length === 0) {
      onDone(
        lookup.isAlreadyMember
          ? "Jobs given. They can start work now."
          : "Person added and jobs given. They can start work now.",
      );
    } else {
      setErr(
        `Some parts worked and some did not. Not done yet: ${failed.join(", ")}. Press Try again — what already worked will not be repeated.`,
      );
    }
  };

  const personName = lookup?.displayName?.trim() || identifier.trim();
  return (
    <Dialog open onClose={onClose} title="Add a person" wide>
      <p className="mb-3 text-sm text-muted">
        Ask them to sign up first with their email and mobile and confirm their email. There is
        no invite message yet, so please tell them yourself.
      </p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <Field label="Their email or mobile number" htmlFor="add-identifier">
        <Input
          id="add-identifier"
          value={identifier}
          onChange={(e) => {
            setIdentifier(e.target.value);
            setLookup(null);
          }}
          placeholder="e.g. ali@example.com or 0300 1234567"
          autoComplete="off"
        />
      </Field>
      <Button variant="outline" className="mb-3 w-full" disabled={busy || !identifier.trim()} onClick={() => void doLookup()}>
        {busy && !lookup ? "Checking…" : "Check this person"}
      </Button>
      {lookup ? <LookupPreview lookup={lookup} identifier={identifier.trim()} /> : null}

      {lookup?.found && lookup.emailConfirmed ? (
        <>
          <p className="mb-2 font-semibold">Where will {personName} work?</p>
          {branches.length === 0 ? (
            <p className="mb-3 text-sm text-muted">
              No branches yet. You can still give a whole-business job below.
            </p>
          ) : null}
          <ul className="space-y-3">
            {branches.map((b, i) => {
              const roleQuery = branchRoleQueries[i];
              const chosen = branchRoles[b.branchId] ?? "";
              const canManageHere = canInBranch(PERM.accessAssignmentsManage, b.branchId);
              return (
                <li key={b.branchId} className="rounded-lg border border-line p-3">
                  <label className="flex min-h-touch items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      disabled={!canManageHere}
                      checked={!!chosen}
                      onChange={(e) =>
                        setBranchRoles((s) => ({ ...s, [b.branchId]: e.target.checked ? (roleQuery?.data?.[0]?.id ?? "") : "" }))
                      }
                    />
                    <span className="font-medium">{b.name}</span>
                    {!canManageHere ? (
                      <span className="text-sm text-muted">(you cannot give jobs here)</span>
                    ) : null}
                  </label>
                  {chosen || branchRoles[b.branchId] !== undefined ? (
                    roleQuery?.isError ? (
                      <ErrorState message={problemMessage(roleQuery.error)} onRetry={() => void roleQuery.refetch()} />
                    ) : (
                      <Select
                        aria-label={`Job at ${b.name}`}
                        value={chosen}
                        onChange={(e) => setBranchRoles((s) => ({ ...s, [b.branchId]: e.target.value }))}
                        className="mt-1 w-full"
                      >
                        <option value="">Choose a job…</option>
                        {(roleQuery?.data ?? []).map((r) => (
                          <option key={r.id} value={r.id}>{roleLabel(r.name)}</option>
                        ))}
                      </Select>
                    )
                  ) : null}
                  {chosen ? (
                    <p className="mt-1 text-sm text-muted">
                      {roleDescription(
                        (roleQuery?.data ?? []).find((r) => r.id === chosen) ?? { name: "" },
                      )}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {canAssignWholeBusiness ? (
            <div className="mt-3">
              <Field
                label="Whole-business job (optional)"
                htmlFor="add-whole-role"
                helper="Works at every branch. Most staff only need a branch job above."
              >
                <Select
                  id="add-whole-role"
                  value={wholeBusinessRoleId}
                  onChange={(e) => setWholeBusinessRoleId(e.target.value)}
                >
                  <option value="">No whole-business job</option>
                  {(tenantRoles.data ?? [])
                    .filter((r) => !isOwnerRole(r))
                    .map((r) => (
                      <option key={r.id} value={r.id}>{roleLabel(r.name)}</option>
                    ))}
                </Select>
              </Field>
            </div>
          ) : null}
          {ready ? (
            <div className="mb-3 rounded-lg bg-brand-soft px-3 py-2 text-sm" role="status">
              <p className="font-semibold">Check before you confirm:</p>
              <ul className="list-disc ps-5">
                {!lookup.isAlreadyMember ? <li>{personName} joins this business.</li> : null}
                {selectedBranches.map((b) => (
                  <li key={b.branchId}>
                    {roleLabel(
                      (branchRoleQueries[branches.indexOf(b)]?.data ?? []).find(
                        (r) => r.id === branchRoles[b.branchId],
                      )?.name ?? "Job",
                    )}{" "}
                    at {b.name}
                  </li>
                ))}
                {wholeBusinessRoleId ? (
                  <li>
                    {roleLabel((tenantRoles.data ?? []).find((r) => r.id === wholeBusinessRoleId)?.name ?? "Job")}{" "}
                    for the whole business
                  </li>
                ) : null}
              </ul>
            </div>
          ) : (
            <p className="mb-3 text-sm text-muted">Choose at least one branch and job.</p>
          )}
          <Button className="w-full" disabled={busy || !ready} onClick={() => void confirm()}>
            {busy ? "Please wait…" : failedSteps.length > 0 ? "Try again" : "Confirm"}
          </Button>
        </>
      ) : null}
    </Dialog>
  );
}

/** One person's assignments and the changes an authorized person may make. */
function EmployeeDetail({
  member,
  isMe,
  branchJobs,
  canAssignWholeBusiness,
  onAssignWholeBusiness,
  canManageMembers,
  callerIsOwner,
  ownerCount,
  onOwnerToggle,
  onRemoveFromBusiness,
  onChanged,
  onClose,
}: {
  member: MemberDto;
  isMe: boolean;
  branchJobs: BranchAssignment[];
  canAssignWholeBusiness: boolean;
  onAssignWholeBusiness: () => void;
  canManageMembers: boolean;
  callerIsOwner: boolean;
  ownerCount: number;
  onOwnerToggle: (makeOwner: boolean) => void;
  onRemoveFromBusiness: () => void;
  onChanged: (ok: string) => void;
  onClose: () => void;
}) {
  const branchCtx = useBranch();
  const { canInBranch } = usePermissions();
  const queryClient = useQueryClient();
  const [changeBranch, setChangeBranch] = useState<BranchAssignment | null>(null);
  const [removeBranch, setRemoveBranch] = useState<BranchAssignment | null>(null);
  const [addBranchId, setAddBranchId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const name = memberLabel(member);
  const otherBranches = branchCtx.branches.filter(
    (b) => !branchJobs.some((a) => a.branchId === b.branchId),
  );
  const addTarget = otherBranches.find((b) => b.branchId === addBranchId);

  return (
    <Dialog open onClose={onClose} title={name} wide>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <p className="mb-1 text-sm text-muted">
        {[member.email, member.mobile].filter(Boolean).join(" · ") || "No contact shown"}
      </p>
      <p className="mb-4 text-sm text-muted">
        Joined {new Date(member.joinedAt).toLocaleDateString("en-PK")}
        {member.isOwner ? " · Owner of this business" : ""}
        {isMe ? " · This is you" : ""}
      </p>

      <h3 className="mb-2 font-semibold">Branch jobs</h3>
      {branchJobs.length === 0 ? (
        <p className="mb-3 text-sm text-muted">No branch job yet.</p>
      ) : (
        <ul className="mb-3 space-y-2">
          {branchJobs.map((a) => (
            <li key={a.branchId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
              <span>
                <span className="font-medium">{a.branchName}</span>{" "}
                {a.roles.map((r) => (
                  <Badge key={r.id}>{roleLabel(r.name)}</Badge>
                ))}
                {a.roles.length === 0 ? <span className="text-sm text-warning">no job yet</span> : null}
              </span>
              {canInBranch(PERM.accessAssignmentsManage, a.branchId) && !member.isOwner ? (
                <span className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setChangeBranch(a)}>
                    Change job
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoveBranch(a)}>
                    Remove from branch
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {otherBranches.length > 0 && !member.isOwner ? (
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Add to another branch" htmlFor="detail-add-branch">
              <Select id="detail-add-branch" value={addBranchId} onChange={(e) => setAddBranchId(e.target.value)}>
                <option value="">Choose a branch…</option>
                {otherBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>{b.name}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Button
            variant="outline"
            disabled={!addTarget}
            onClick={() =>
              addTarget &&
              setChangeBranch({ branchId: addTarget.branchId, branchName: addTarget.name, roles: [] })
            }
          >
            Choose job
          </Button>
        </div>
      ) : null}

      <h3 className="mb-2 font-semibold">Whole business</h3>
      <div className="flex flex-wrap gap-2">
        {canAssignWholeBusiness && !member.isOwner ? (
          <Button size="sm" variant="outline" onClick={onAssignWholeBusiness}>
            Whole-business jobs
          </Button>
        ) : null}
        {canManageMembers && callerIsOwner && !isMe && !(member.isOwner && ownerCount <= 1) ? (
          <Button size="sm" variant="ghost" onClick={() => onOwnerToggle(!member.isOwner)}>
            {member.isOwner ? "Remove owner" : "Make owner"}
          </Button>
        ) : null}
        {member.isOwner && ownerCount <= 1 ? (
          <span className="text-sm text-muted">
            The last owner cannot be removed — make someone else an owner first.
          </span>
        ) : null}
        {canManageMembers && !isMe && (!member.isOwner || (callerIsOwner && ownerCount > 1)) ? (
          <Button size="sm" variant="ghost" onClick={onRemoveFromBusiness}>
            Remove from business
          </Button>
        ) : null}
      </div>

      {changeBranch ? (
        <ChangeBranchRolesDialog
          branchId={changeBranch.branchId}
          branchName={changeBranch.branchName}
          userId={member.userId}
          personName={name}
          currentRoleIds={changeBranch.roles.map((r) => r.id)}
          onClose={() => setChangeBranch(null)}
          onSaved={() => {
            setChangeBranch(null);
            void queryClient.invalidateQueries({ queryKey: ["access", "branch-staff"] });
            onChanged("Job updated.");
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removeBranch !== null}
        title="Remove from this branch?"
        body={`They will no longer work at ${removeBranch?.branchName ?? "this branch"}. They stay in the business and at any other branch.`}
        confirmLabel="Remove from branch"
        destructive
        onClose={() => setRemoveBranch(null)}
        onConfirm={() => {
          const target = removeBranch;
          setRemoveBranch(null);
          if (!target) return;
          void teamApi
            .setBranchUserRoles(target.branchId, member.userId, [])
            .then(async () => {
              await queryClient.invalidateQueries({ queryKey: ["access", "branch-staff"] });
              onChanged("Removed from this branch.");
            })
            .catch((e: unknown) => setErr(problemMessage(e)));
        }}
      />
    </Dialog>
  );
}

/** "Who changed what" — the tenant-visible audit trails. */
function ActivitySection({ tenantId, showAccess, showTenant }: { tenantId: string; showAccess: boolean; showTenant: boolean }) {
  const access = useQuery({
    queryKey: ["access", "audit"],
    queryFn: teamApi.accessAudit,
    enabled: showAccess,
  });
  const tenant = useQuery({
    queryKey: ["tenants", tenantId, "audit"],
    queryFn: () => teamApi.tenantAudit(tenantId),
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
  push(access.data?.items, "Team & jobs");
  push(tenant.data?.items, "Business");
  rows.sort((a, b) => (a.when < b.when ? 1 : -1));
  const loadFailed = (showAccess && access.isError) || (showTenant && tenant.isError);
  const loading = (showAccess && access.isLoading) || (showTenant && tenant.isLoading);
  return (
    <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Recent activity">
      <h2 className="mb-2 text-lg font-semibold">Recent activity</h2>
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
          {rows.slice(0, 30).map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.what}</span>{" "}
              <span className="text-muted">
                · {r.source}
                {r.when ? ` · ${new Date(r.when).toLocaleString("en-PK")}` : ""}
                {r.who ? ` · by ${r.who}` : ""}
              </span>
              {r.details ? <span className="block text-muted">{r.details}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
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
  const [busy, setBusy] = useState(false);
  const isNew = !role.id;
  // T-2: the Owner job cannot be renamed or re-permissioned; only its
  // description may change.
  const isOwner = !isNew && isOwnerRole(role);

  // The backend catalogue is scope-filtered and authoritative: when it
  // loads, offer exactly it (a static union could offer a permission the
  // server will refuse). The static labels only name/group them; before
  // load / on error the editor says so and Save stays closed.
  const allPerms = useMemo(
    () =>
      [...new Set((catalogue.data ?? []).map((p) => p.name))]
        // G-16: legacy grants are not offered; keep one visible only if
        // this role already has it, so it can be unticked.
        .filter((name_) => !PERMISSIONS.find((p) => p.name === name_)?.legacy || perms.includes(name_))
        .sort(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
          concurrencyStamp: role.concurrencyStamp,
        });
        await teamApi.setRolePermissions(role.id, perms, updated.concurrencyStamp);
        onSaved("Job updated.");
      }
    } catch (e) {
      // Keep the dialog (and the ticked permissions) on failure.
      onError(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={isNew ? "New job (role)" : `Change job: ${roleLabel(role.name)}`} wide>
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
      <Button
        className="mt-4 w-full"
        disabled={!name.trim() || busy || (!isOwner && !catalogueReady)}
        onClick={() => void save()}
      >
        Save job
      </Button>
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
    <Dialog open onClose={onClose} title="Give jobs to this person">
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
            <span>
              {roleLabel(r.name)}
              {locked ? <span className="text-sm text-muted"> (more than you may give)</span> : null}
              {roleDescription(r) ? <span className="block text-sm text-muted">{roleDescription(r)}</span> : null}
            </span>
          </label>
        );
      })}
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
    </Dialog>
  );
}

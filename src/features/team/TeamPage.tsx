import { useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { PERMISSIONS } from "@/lib/permissions";
import { useCurrentTenant, usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { teamApi, type AuditEntryDto, type RoleDto } from "./api";
import {
  auditActionLabel,
  canAssignRole,
  canEditRole,
  isOwnerRole,
  normalizeAccountNumber,
  memberLabel,
  personLabel,
  roleIdsFromResponse,
  toggleRoleId,
} from "./model";

export default function TeamPage() {
  const tenant = useCurrentTenant();
  const { access, can } = usePermissions();
  const queryClient = useQueryClient();
  const tenantId = tenant?.tenantId ?? "";
  const members = useQuery({
    queryKey: ["tenants", tenantId, "members"],
    queryFn: () => teamApi.members(tenantId),
    enabled: !!tenantId && can("tenants.members.read"),
  });
  const roles = useQuery({ queryKey: ["access", "roles"], queryFn: teamApi.roles, enabled: can("access.roles.read") });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newUserId, setNewUserId] = useState("");
  const [editingRole, setEditingRole] = useState<RoleDto | null>(null);
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [removeMemberId, setRemoveMemberId] = useState<string | null>(null);
  const [ownerToggle, setOwnerToggle] = useState<{ userId: string; makeOwner: boolean } | null>(null);
  const [deleteRole, setDeleteRole] = useState<RoleDto | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const { user: me } = useTenantSession();
  // Each person's jobs, joined from the per-user roles endpoint. Only asked
  // for when this user may read assignments (owner + manager).
  const memberList = members.data?.items ?? [];
  const memberRoles = useQueries({
    queries: memberList.map((m) => ({
      queryKey: ["access", "user-roles", m.userId],
      queryFn: () => teamApi.userRoles(m.userId),
      enabled: can("access.assignments.read"),
    })),
  });
  const roleName = (id: string) => (roles.data ?? []).find((r) => r.id === id)?.name;
  // T-5: assigning replaces a person's jobs wholesale, so it is only offered
  // when the caller can also READ the role list and current assignments —
  // otherwise the dialog would open empty and Save would strip every job.
  const canAssign =
    can("access.assignments.manage") && can("access.roles.read") && can("access.assignments.read");
  const ownerCount = memberList.filter((m) => m.isOwner).length;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "members"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "roles"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "user-roles"] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  if (!tenantId) return <ErrorState message="We could not find your business. Please sign in again." />;

  return (
    <div>
      <PageHeader
        title="Your team"
        subtitle="The people who work in your shop, and what each person is allowed to do. Everyone here works for the whole shop — a job (role) says what they may do. Managers can run the menu and daily work for the whole shop."
      />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {!can("tenants.members.read") && !can("access.roles.read") ? (
        <EmptyState title="You cannot see the team" body="Your job does not include looking at team members or jobs. Ask the owner if you need this." />
      ) : null}

      {can("tenants.members.read") ? (
      <section className="mb-6 rounded-xl border border-line bg-surface p-5" aria-label="Team members">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Users className="h-5 w-5 text-brand" aria-hidden /> People
          </h2>
          {can("tenants.members.manage") ? (
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> Add a person
            </Button>
          ) : null}
        </div>
        <p className="mb-3 text-sm text-muted">
          To add someone: ask them to sign up first with their email and mobile, then paste their
          account number here (they see it in their Settings, under &quot;Your account number&quot;)
          and give them a job. There is no invite message yet, so please tell them yourself.
        </p>
        {!can("tenants.members.manage") && can("access.assignments.manage") ? (
          <p className="mb-3 text-sm text-muted">
            Only the owner can add or remove people. You can give jobs to people already on the team.
          </p>
        ) : null}
        {members.isLoading ? <SkeletonPage /> : null}
        {members.isError ? <ErrorState message={problemMessage(members.error)} onRetry={() => void members.refetch()} /> : null}
        <ul className="divide-y divide-line">
          {memberList.map((m, i) => {
            const isMe = !!me && me.id === m.userId;
            // T-9: only claim "no job" when the assignments read actually
            // succeeded — a loading/errored query means unknown, not none.
            const jobsKnown = can("access.assignments.read") && memberRoles[i]?.isSuccess;
            const jobIds = jobsKnown ? roleIdsFromResponse(memberRoles[i]?.data) : null;
            return (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="min-w-0 break-words">
                  <span className="font-semibold">
                    {isMe && me?.displayName ? me.displayName : memberLabel(m)}
                  </span>{" "}
                  {isMe ? <Badge tone="info">You</Badge> : null}{" "}
                  {m.isOwner ? <Badge tone="brand">Owner</Badge> : null}
                  <span className="block text-sm text-muted">
                    {m.email ? <>{m.email}{m.mobile ? <> · {m.mobile}</> : null} · </> : null}
                    Joined {new Date(m.joinedAt).toLocaleDateString("en-PK")} ·{" "}
                    <bdi className="break-all font-mono text-xs">{m.userId}</bdi>
                  </span>
                  {jobIds !== null ? (
                    jobIds.length > 0 ? (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {jobIds.map((id) => (
                          <Badge key={id}>{roleName(id) ?? "Job"}</Badge>
                        ))}
                      </span>
                    ) : (
                      <span className="mt-1 block text-sm text-warning">
                        No job yet — they cannot do anything until you give them a job.
                      </span>
                    )
                  ) : null}
                </span>
                <span className="flex flex-wrap gap-2">
                  {canAssign ? (
                    <Button size="sm" variant="outline" onClick={() => setAssignFor(m.userId)}>
                      Give a job (role)
                    </Button>
                  ) : null}
                  {/* T-6: ownership changes additionally require the CALLER to
                      be an owner server-side; the last owner cannot lose it. */}
                  {can("tenants.members.manage") && access?.isOwner && !isMe && !(m.isOwner && ownerCount <= 1) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setOwnerToggle({ userId: m.userId, makeOwner: !m.isOwner })}
                    >
                      {m.isOwner ? "Remove owner" : "Make owner"}
                    </Button>
                  ) : null}
                  {/* Backend: an owner may remove another owner when more
                      than one owner remains; the last owner never. */}
                  {can("tenants.members.manage") && !isMe && (!m.isOwner || (access?.isOwner && ownerCount > 1)) ? (
                    <Button size="sm" variant="ghost" onClick={() => setRemoveMemberId(m.userId)}>
                      Remove
                    </Button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
        {members.data && members.data.items.length === 0 ? <EmptyState title="Only you so far" body="Add your team so they can help with orders." /> : null}
      </section>
      ) : null}

      {can("access.roles.read") ? (
      <section className="rounded-xl border border-line bg-surface p-5" aria-label="Roles">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ShieldCheck className="h-5 w-5 text-brand" aria-hidden /> Jobs (roles)
          </h2>
          {can("access.roles.manage") ? (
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
        <p className="mb-3 text-sm text-muted">A job says what a person may do — for example a Waiter can take orders at tables but cannot see bills. Your account starts with ready-made jobs: Owner, Manager, Cashier, Waiter and Kitchen.</p>
        {roles.isLoading ? <p className="text-sm text-muted">Loading jobs…</p> : null}
        {roles.isError ? <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} /> : null}
        <ul className="space-y-2">
          {(roles.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
              <span>
                <span className="font-semibold">{r.name}</span>{" "}
                <span className="text-sm text-muted">{r.memberCount} people · {r.permissions.length} permissions</span>
                {r.description ? <span className="block text-sm text-muted">{r.description}</span> : null}
              </span>
              {can("access.roles.manage") ? (
                <span className="flex flex-wrap items-center gap-2">
                  {canEditRole(r.permissions, access?.permissions ?? []) ? (
                    <Button size="sm" variant="outline" onClick={() => setEditingRole(r)}>
                      Change
                    </Button>
                  ) : (
                    <span className="text-sm text-muted">
                      This job has permissions you do not have, so only someone with them can change it.
                    </span>
                  )}
                  {/* T-2: the Owner job can never be deleted, and a job people
                      still hold is refused (409) — say what to do instead. */}
                  {isOwnerRole(r) ? (
                    <span className="text-sm text-muted">The Owner job cannot be deleted.</span>
                  ) : !canEditRole(r.permissions, access?.permissions ?? []) ? (
                    <span className="text-sm text-muted">Only someone with all its permissions can delete it.</span>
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

      {(can("access.audit.read") || can("tenants.audit.read")) && tenantId ? (
        <ActivitySection tenantId={tenantId} showAccess={can("access.audit.read")} showTenant={can("tenants.audit.read")} />
      ) : null}

      <Dialog open={addOpen} onClose={() => setAddOpen(false)} title="Add a person">
        <ol className="mb-4 list-decimal space-y-1 ps-5 text-sm text-muted">
          <li>Ask them to sign up first with their email and mobile, and confirm their email.</li>
          <li>Ask them for their account number — it is in their Settings.</li>
          <li>Paste it here, then give them a job so they can start work.</li>
        </ol>
        <Field
          label="Their account number"
          htmlFor="newUserId"
          helper="It looks like 3fa85f64-5717-4562-b3fc-2c963f66afa6. An email or mobile number will not work here."
          error={addError ?? undefined}
        >
          <Input
            id="newUserId"
            value={newUserId}
            onChange={(e) => {
              setNewUserId(e.target.value);
              setAddError(null);
            }}
            placeholder="Paste their account number"
          />
        </Field>
        <Button
          className="w-full"
          disabled={!newUserId.trim()}
          onClick={() => {
            const userId = normalizeAccountNumber(newUserId);
            if (!userId) {
              setAddError(
                "That does not look like an account number. Please copy the full number from their Settings — it has letters, numbers and dashes.",
              );
              return;
            }
            if (memberList.some((m) => m.userId.toLowerCase() === userId)) {
              setAddError("This person is already on your team.");
              return;
            }
            void run(
              async () => {
                await teamApi.addMember(tenantId, userId, false);
                setAddOpen(false);
                setNewUserId("");
                if (canAssign) setAssignFor(userId);
              },
              // T-9: only promise the give-a-job step when it can open.
              canAssign
                ? "Person added. Now give them a job (role) so they can work."
                : "Person added. Someone who can manage jobs needs to give them a job before they can work.",
            );
          }}
        >
          Add person
        </Button>
      </Dialog>

      {editingRole ? (
        <RoleEditor
          role={editingRole}
          myPermissions={access?.permissions ?? []}
          onClose={() => setEditingRole(null)}
          onSaved={(ok) => {
            setEditingRole(null);
            void run(async () => undefined, ok);
            void refresh();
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
        title="Remove this person?"
        body="They will no longer be able to work in your restaurant. Their past work stays in your records."
        confirmLabel="Remove person"
        destructive
        onClose={() => setRemoveMemberId(null)}
        onConfirm={() => {
          const uid = removeMemberId;
          setRemoveMemberId(null);
          if (uid) void run(() => teamApi.removeMember(tenantId, uid), "Person removed.");
        }}
      />
      <ConfirmDialog
        open={ownerToggle !== null}
        title={ownerToggle?.makeOwner ? "Make this person an owner?" : "Remove owner from this person?"}
        body={
          ownerToggle?.makeOwner
            ? "An owner can do everything in the shop, including adding and removing people and changing the plan and bills. Only do this for someone you fully trust."
            : "They will stay on the team with their jobs, but they will no longer have owner powers."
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
        title={`Delete the job "${deleteRole?.name ?? ""}"?`}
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

/** "Who changed what" — the tenant-visible audit trails (GET /access/audit and
 *  GET /tenants/{id}/audit). Both DTOs carry { action, actorUserId, details,
 *  occurredAt } (T-7). */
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
      {rows.length === 0 && !loadFailed ? (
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
    <Dialog open onClose={onClose} title={isNew ? "New job (role)" : `Change job: ${role.name}`} wide>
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
          {catalogue.isLoading ? <p className="mb-2 text-sm text-muted">Loading permissions…</p> : null}
          {catalogue.isError ? (
            <div className="mb-2">
              <ErrorState message={problemMessage(catalogue.error)} onRetry={() => void catalogue.refetch()} />
            </div>
          ) : null}
          {allPerms.some((perm) => !myPermissions.includes(perm)) ? (
            <p className="mb-2 text-sm text-muted">
              You can only give permissions you have yourself — the others are locked.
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
                      {labelFor(p)} <span className="text-xs text-muted">({p})</span>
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
        {personName} · <bdi className="break-all font-mono text-xs">{userId}</bdi>
        <span className="block">Tick every job this person should have. Jobs work for the whole shop.</span>
        {hasOwnerJob ? (
          <span className="block">This person is an owner. Owner powers are changed with Make owner / Remove owner, not here.</span>
        ) : null}
        {someLocked ? (
          <span className="block">You can only give jobs you could do yourself — jobs with more permissions than yours are locked.</span>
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
              {r.name}
              {locked ? <span className="text-sm text-muted"> (more permissions than you have)</span> : null}
              {r.description ? <span className="block text-sm text-muted">{r.description}</span> : null}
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

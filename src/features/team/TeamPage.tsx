import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Field, PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { PERMISSIONS } from "@/lib/permissions";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { teamApi, type RoleDto } from "./api";

export default function TeamPage() {
  const tenant = useCurrentTenant();
  const { can } = usePermissions();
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

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "members"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "roles"] });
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
      <PageHeader title="Team" subtitle="The people who work in your restaurant, and what each person is allowed to do." />
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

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
          A person must first create their own free account with their email and mobile. Then add them here using their account number (they can see it in their account settings) and give them a job below.
        </p>
        {members.isLoading ? <SkeletonPage /> : null}
        {members.isError ? <ErrorState message={problemMessage(members.error)} onRetry={() => void members.refetch()} /> : null}
        <ul className="divide-y divide-line">
          {(members.data?.items ?? []).map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span>
                <bdi className="font-mono text-sm">{m.userId}</bdi>{" "}
                {m.isOwner ? <Badge tone="brand">Owner</Badge> : null}
              </span>
              <span className="flex gap-2">
                {can("access.assignments.manage") ? (
                  <Button size="sm" variant="outline" onClick={() => setAssignFor(m.userId)}>
                    Give a job (role)
                  </Button>
                ) : null}
                {can("tenants.members.manage") && !m.isOwner ? (
                  <Button size="sm" variant="ghost" onClick={() => setRemoveMemberId(m.userId)}>
                    Remove
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {members.data && members.data.items.length === 0 ? <EmptyState title="Only you so far" body="Add your team so they can help with orders." /> : null}
      </section>

      <section className="rounded-xl border border-line bg-surface p-5" aria-label="Roles">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ShieldCheck className="h-5 w-5 text-brand" aria-hidden /> Jobs (roles)
          </h2>
          {can("access.roles.manage") ? (
            <Button
              size="sm"
              onClick={() => setEditingRole({ id: "", name: "", description: "", permissions: [], memberCount: 0 })}
            >
              <Plus className="h-4 w-4" aria-hidden /> New job
            </Button>
          ) : null}
        </div>
        <p className="mb-3 text-sm text-muted">A job says what a person may do — for example a Waiter can take orders at tables but cannot see bills. Your account starts with ready-made jobs: Owner, Manager, Cashier, Waiter and Kitchen.</p>
        <ul className="space-y-2">
          {(roles.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
              <span>
                <span className="font-semibold">{r.name}</span>{" "}
                <span className="text-sm text-muted">{r.memberCount} people · {r.permissions.length} permissions</span>
                {r.description ? <span className="block text-sm text-muted">{r.description}</span> : null}
              </span>
              {can("access.roles.manage") ? (
                <Button size="sm" variant="outline" onClick={() => setEditingRole(r)}>
                  Change
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {(can("access.audit.read") || can("tenants.audit.read")) && tenantId ? (
        <ActivitySection tenantId={tenantId} showAccess={can("access.audit.read")} showTenant={can("tenants.audit.read")} />
      ) : null}

      <Dialog open={addOpen} onClose={() => setAddOpen(false)} title="Add a person">
        <Field label="Their account number" htmlFor="newUserId" helper="They find it in their own account settings after signing up.">
          <Input id="newUserId" value={newUserId} onChange={(e) => setNewUserId(e.target.value)} placeholder="e.g. 3fa85f64-…" />
        </Field>
        <Button
          className="w-full"
          disabled={!newUserId.trim()}
          onClick={() =>
            void run(async () => {
              await teamApi.addMember(tenantId, newUserId.trim(), false);
              setAddOpen(false);
              setNewUserId("");
            }, "Person added. Now give them a job (role) so they can work.")
          }
        >
          Add person
        </Button>
      </Dialog>

      {editingRole ? (
        <RoleEditor
          role={editingRole}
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
          roles={roles.data ?? []}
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
    </div>
  );
}

/** "Who changed what" — the tenant-visible audit trails (GET /access/audit and
 *  GET /tenants/{id}/audit). Entry shapes are rendered defensively: the plain
 *  fields (what happened, when, who) are picked when present. */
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
  const pick = (e: Record<string, unknown>, keys: string[]): string => {
    for (const k of keys) {
      const v = e[k];
      if (typeof v === "string" && v) return v;
      if (typeof v === "number") return String(v);
    }
    return "";
  };
  const rows: { id: string; what: string; when: string; who: string; source: string }[] = [];
  const push = (items: unknown, source: string) => {
    for (const raw of (items as Record<string, unknown>[] | undefined) ?? []) {
      rows.push({
        id: `${source}-${pick(raw, ["id"]) || rows.length}`,
        what: pick(raw, ["action", "eventType", "type", "description", "summary"]) || "Change",
        when: pick(raw, ["occurredAtUtc", "createdAt", "timestampUtc", "atUtc"]),
        who: pick(raw, ["actorUserId", "userId", "actor", "performedBy"]),
        source,
      });
    }
  };
  push(access.data?.items, "Team & jobs");
  push(tenant.data?.items, "Business");
  rows.sort((a, b) => (a.when < b.when ? 1 : -1));
  return (
    <section className="mt-6 rounded-xl border border-line bg-surface p-5" aria-label="Recent activity">
      <h2 className="mb-2 text-lg font-semibold">Recent activity</h2>
      <p className="mb-3 text-sm text-muted">The latest changes to your team, jobs and business — so you can always see who changed what.</p>
      {rows.length === 0 ? (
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
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RoleEditor({
  role,
  onClose,
  onSaved,
  onError,
}: {
  role: RoleDto;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string | null) => void;
}) {
  const catalogue = useQuery({ queryKey: ["access", "permissions"], queryFn: teamApi.permissions });
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const [perms, setPerms] = useState<string[]>(role.permissions);
  const isNew = !role.id;

  const allPerms = useMemo(() => {
    const fromApi = (catalogue.data ?? []).map((p) => p.name);
    const known = new Set([...fromApi, ...PERMISSIONS.map((p) => p.name)]);
    return [...known].sort();
  }, [catalogue.data]);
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
    try {
      if (isNew) {
        const created = await teamApi.createRole({ name: name.trim(), description: description || null });
        await teamApi.setRolePermissions(created.id, perms);
        onSaved("Job created.");
      } else {
        await teamApi.updateRole(role.id, { name: name.trim(), description: description || null, concurrencyStamp: role.concurrencyStamp });
        await teamApi.setRolePermissions(role.id, perms);
        onSaved("Job updated.");
      }
    } catch (e) {
      onError(problemMessage(e));
      onClose();
    }
  };

  return (
    <Dialog open onClose={onClose} title={isNew ? "New job (role)" : `Change job: ${role.name}`} wide>
      <Field label="Job name" htmlFor="roleName">
        <Input id="roleName" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Senior waiter" />
      </Field>
      <Field label="What is this job?" htmlFor="roleDesc" optional>
        <Input id="roleDesc" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <p className="mb-2 font-semibold">What may this person do?</p>
      <div className="max-h-[40vh] space-y-4 overflow-auto pe-1">
        {groups.map(([group, names]) => (
          <fieldset key={group}>
            <legend className="mb-1 text-sm font-semibold text-muted">{group}</legend>
            {names.map((p) => (
              <label key={p} className="flex min-h-touch items-center gap-2">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={perms.includes(p)}
                  onChange={(e) => setPerms((s) => (e.target.checked ? [...s, p] : s.filter((x) => x !== p)))}
                />
                <span>
                  {labelFor(p)} <span className="text-xs text-muted">({p})</span>
                </span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <Button className="mt-4 w-full" disabled={!name.trim()} onClick={() => void save()}>
        Save job
      </Button>
    </Dialog>
  );
}

function AssignRoles({
  userId,
  roles,
  onClose,
  onSaved,
  onError,
}: {
  userId: string;
  roles: RoleDto[];
  onClose: () => void;
  onSaved: () => void;
  onError: (msg: string | null) => void;
}) {
  const current = useQuery({ queryKey: ["access", "user-roles", userId], queryFn: () => teamApi.userRoles(userId) });
  const [selected, setSelected] = useState<string[] | null>(null);
  const initial = useMemo(() => {
    const data = current.data;
    if (!data) return [];
    if (data.roleIds) return data.roleIds;
    return (data.roles ?? []).map((r) => r.id);
  }, [current.data]);
  const value = selected ?? initial;
  return (
    <Dialog open onClose={onClose} title="Give jobs to this person">
      <p className="mb-3 text-sm text-muted">
        Person <bdi className="font-mono">{userId}</bdi>
      </p>
      {roles.map((r) => (
        <label key={r.id} className="flex min-h-touch items-center gap-2">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={value.includes(r.id)}
            onChange={(e) => setSelected(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))}
          />
          {r.name}
        </label>
      ))}
      <Button
        className="mt-4 w-full"
        onClick={() =>
          void teamApi
            .setUserRoles(userId, value)
            .then(onSaved)
            .catch((e: unknown) => {
              onError(problemMessage(e));
              onClose();
            })
        }
      >
        Save jobs
      </Button>
    </Dialog>
  );
}

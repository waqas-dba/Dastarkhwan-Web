import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import {
  addMember,
  createRole,
  deleteRole,
  getMember,
  getUserRoles,
  listPlatformPermissions,
  listRoles,
  removeMember,
  setRolePermissions,
  setUserRoles,
  updateRole,
} from "./api";
import { Card, Feedback, TableShell, errText, tdCls, thCls } from "./shared";

function groupOf(permission: string): string {
  const head = permission.split(".").slice(0, 2).join(".");
  return head || "Other";
}

/** Platform access control: roles with a checkbox permission editor, plus
 *  platform membership (add / look up / remove by user id) and per-user roles. */
export default function MembersPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; destructive?: boolean; run: () => void } | null>(null);

  const roles = useQuery({ queryKey: ["platform", "access", "roles"], queryFn: listRoles });
  const permissions = useQuery({ queryKey: ["platform", "access", "permissions"], queryFn: listPlatformPermissions });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setConfirm(null);
    void qc.invalidateQueries({ queryKey: ["platform", "access"] });
  }
  function failed(e: unknown) {
    setError(errText(e));
    setConfirm(null);
  }

  // --- Role create / edit / delete ------------------------------------------
  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const createMut = useMutation({
    mutationFn: () => createRole({ name: roleName, description: roleDesc || undefined }),
    onSuccess: () => {
      setRoleName("");
      setRoleDesc("");
      done("Role created.");
    },
    onError: failed,
  });
  const [editId, setEditId] = useState("");
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const updateMut = useMutation({
    // P-4: the loaded role's concurrencyStamp is required by the backend.
    mutationFn: () => {
      const role = (roles.data?.items ?? []).find((r) => r.id === editId);
      if (!role?.concurrencyStamp) throw new Error("This role changed — reload and try again.");
      return updateRole(editId, { name: editName, description: editDesc || undefined, concurrencyStamp: role.concurrencyStamp });
    },
    onSuccess: () => done("Role updated."),
    onError: (e) => { failed(e); void qc.invalidateQueries({ queryKey: ["platform", "access", "roles"] }); },
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteRole(id),
    onSuccess: () => done("Role deleted."),
    onError: failed,
  });

  // --- Permission editor ------------------------------------------------------
  const [permRoleId, setPermRoleId] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const permRole = (roles.data?.items ?? []).find((r) => r.id === permRoleId);
  function openEditor(roleId: string) {
    const role = (roles.data?.items ?? []).find((r) => r.id === roleId);
    const current = role?.permissions ?? [];
    setChecked(new Set(current.map(String)));
    setPermRoleId(roleId);
  }
  const permGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const p of permissions.data ?? []) {
      const g = groupOf(p);
      groups.set(g, [...(groups.get(g) ?? []), p]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [permissions.data]);
  const savePermsMut = useMutation({
    mutationFn: () => {
      if (!permRole?.concurrencyStamp) throw new Error("This role changed — reload and try again.");
      return setRolePermissions(permRoleId, [...checked], permRole.concurrencyStamp);
    },
    onSuccess: () => done("Role permissions saved."),
    onError: (e) => { failed(e); void qc.invalidateQueries({ queryKey: ["platform", "access", "roles"] }); },
  });

  // --- Members ------------------------------------------------------------------
  const [memberUserId, setMemberUserId] = useState("");
  const [memberInfo, setMemberInfo] = useState<{ userId: string; isMember: boolean } | null>(null);
  const addMemberMut = useMutation({
    mutationFn: () => addMember(memberUserId.trim()),
    onSuccess: () => done("Platform member added."),
    onError: failed,
  });
  const lookupMut = useMutation({
    mutationFn: () => getMember(memberUserId.trim()),
    onSuccess: (data) => setMemberInfo(data),
    onError: failed,
  });
  const removeMemberMut = useMutation({
    mutationFn: () => removeMember(memberUserId.trim()),
    onSuccess: () => {
      setMemberInfo(null);
      done("Platform member removed.");
    },
    onError: failed,
  });

  // --- Per-user role assignment ---------------------------------------------------
  const [assignUserId, setAssignUserId] = useState("");
  const [assignChecked, setAssignChecked] = useState<Set<string>>(new Set());
  const loadUserRolesMut = useMutation({
    mutationFn: () => getUserRoles(assignUserId.trim()),
    onSuccess: (ids) => setAssignChecked(new Set(ids)),
    onError: failed,
  });
  const saveUserRolesMut = useMutation({
    mutationFn: () => setUserRoles(assignUserId.trim(), [...assignChecked]),
    onSuccess: () => done("User roles saved."),
    onError: failed,
  });

  return (
    <div className="space-y-4">
      <PageHeader title="Members & roles" subtitle="Who on the platform team can do what. Changes apply on the person's next request." />
      <Feedback success={success} error={error} />

      <Card title="Roles">
        {roles.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : roles.isError ? (
          <ErrorState message="Roles could not be loaded." onRetry={() => void roles.refetch()} />
        ) : (roles.data?.items ?? []).length === 0 ? (
          <EmptyState title="No roles yet" />
        ) : (
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>Role</th>
                <th className={thCls}>Description</th>
                <th className={thCls}>Permissions</th>
                <th className={thCls}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(roles.data?.items ?? []).map((r) => {
                const perms = r.permissions ?? [];
                return (
                  <tr key={r.id} className="border-b border-line/60 last:border-0">
                    <td className={`${tdCls} font-medium`}>{r.name}</td>
                    <td className={tdCls}>{r.description ?? "—"}</td>
                    <td className={tdCls}>{perms.length}{r.memberCount != null ? <span className="block text-xs text-muted">{r.memberCount} member(s)</span> : null}</td>
                    <td className={tdCls}>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => openEditor(r.id)}>
                          Permissions
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditId(r.id);
                            setEditName(r.name);
                            setEditDesc(r.description ?? "");
                          }}
                        >
                          Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() =>
                            setConfirm({
                              title: "Delete this role?",
                              body: `The role "${r.name}" will be deleted. People who had it lose those permissions.`,
                              label: "Delete role",
                              destructive: true,
                              run: () => deleteMut.mutate(r.id),
                            })
                          }
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        )}

        <form
          className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            createMut.mutate();
          }}
        >
          <Field label="New role name" htmlFor="mb-role-name">
            <Input id="mb-role-name" value={roleName} onChange={(e) => setRoleName(e.target.value)} required />
          </Field>
          <Field label="Description" htmlFor="mb-role-desc" optional>
            <Input id="mb-role-desc" value={roleDesc} onChange={(e) => setRoleDesc(e.target.value)} />
          </Field>
          <Button type="submit" disabled={createMut.isPending || !roleName.trim()}>
            Create role
          </Button>
        </form>

        {editId ? (
          <form
            className="mt-2 grid grid-cols-1 gap-2 rounded-lg bg-brand-soft/50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              updateMut.mutate();
            }}
          >
            <Field label="Role name" htmlFor="mb-edit-name">
              <Input id="mb-edit-name" value={editName} onChange={(e) => setEditName(e.target.value)} required />
            </Field>
            <Field label="Description" htmlFor="mb-edit-desc" optional>
              <Input id="mb-edit-desc" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" disabled={updateMut.isPending}>
                Save
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditId("")}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </Card>

      {permRole ? (
        <Card
          title={`Permissions: ${permRole.name}`}
          action={
            <Button size="sm" disabled={savePermsMut.isPending} onClick={() => savePermsMut.mutate()}>
              Save permissions
            </Button>
          }
        >
          {permissions.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : permissions.isError ? (
            <p className="text-sm text-muted">The permission list could not be loaded.</p>
          ) : (
            <div className="space-y-4">
              {permGroups.map(([group, perms]) => (
                <fieldset key={group}>
                  <legend className="mb-1 text-sm font-semibold text-ink">{group}</legend>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {perms.map((p) => (
                      <label key={p} className="flex min-h-touch items-center gap-2 rounded-lg px-2 text-sm text-ink hover:bg-brand-soft/50">
                        <input
                          type="checkbox"
                          className="h-4 w-4 shrink-0"
                          checked={checked.has(p)}
                          onChange={(e) =>
                            setChecked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(p);
                              else next.delete(p);
                              return next;
                            })
                          }
                        />
                        <span className="font-mono text-xs">{p}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      <Card title="Platform members">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
          <Field label="User ID" htmlFor="mb-user-id" helper="The account's user id from the Users page.">
            <Input id="mb-user-id" value={memberUserId} onChange={(e) => setMemberUserId(e.target.value)} />
          </Field>
          <Button disabled={!memberUserId.trim() || addMemberMut.isPending} onClick={() => addMemberMut.mutate()}>
            Add member
          </Button>
          <Button variant="outline" disabled={!memberUserId.trim() || lookupMut.isPending} onClick={() => lookupMut.mutate()}>
            Look up
          </Button>
          <Button
            variant="destructive"
            disabled={!memberUserId.trim()}
            onClick={() =>
              setConfirm({
                title: "Remove this platform member?",
                body: "They will immediately lose platform access. Their account itself is not deleted.",
                label: "Remove member",
                destructive: true,
                run: () => removeMemberMut.mutate(),
              })
            }
          >
            Remove
          </Button>
        </div>
        {memberInfo ? (
          <p className="mt-3 text-sm text-ink" role="status">
            {memberInfo.isMember
              ? "This user is a platform member."
              : "This user is not a platform member."}
          </p>
        ) : null}
      </Card>

      <Card title="Roles for one user">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label="User ID" htmlFor="mb-assign-user">
            <Input id="mb-assign-user" value={assignUserId} onChange={(e) => setAssignUserId(e.target.value)} />
          </Field>
          <Button variant="outline" disabled={!assignUserId.trim() || loadUserRolesMut.isPending} onClick={() => loadUserRolesMut.mutate()}>
            Load their roles
          </Button>
        </div>
        <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
          {(roles.data?.items ?? []).map((r) => (
            <label key={r.id} className="flex min-h-touch items-center gap-2 rounded-lg px-2 text-sm text-ink hover:bg-brand-soft/50">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={assignChecked.has(r.id)}
                onChange={(e) =>
                  setAssignChecked((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(r.id);
                    else next.delete(r.id);
                    return next;
                  })
                }
              />
              {r.name}
            </label>
          ))}
        </div>
        <Button className="mt-3" size="sm" disabled={!assignUserId.trim() || saveUserRolesMut.isPending} onClick={() => saveUserRolesMut.mutate()}>
          Save user roles
        </Button>
      </Card>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        destructive={confirm?.destructive}
        busy={deleteMut.isPending || removeMemberMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}

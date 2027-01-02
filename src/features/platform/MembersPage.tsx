import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Tabs } from "@/components/ui/tabs";
import { KeyRound, Users, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import {
  addMember,
  createPlatformStaff,
  createRole,
  deleteRole,
  getMember,
  getUserRoles,
  listPlatformMembers,
  listPlatformPermissions,
  listRoles,
  removeMember,
  setRolePermissions,
  setUserRoles,
  updateRole,
} from "./api";
import {
  P,
  isEnforcedPermission,
  isGuid,
  permissionPlainName,
  roleDescriptionError,
  roleNameError,
  usePlatformAccess,
} from "./platformAccess";
import { UserPicker, userLabel } from "./pickers";
import type { CreatePlatformStaffResult, PlatformUserDto } from "./api";
import { Feedback, errText } from "./shared";
import { isCommonPassword } from "./contract";
import { normalizeWhatsAppDigits } from "@/lib/whatsapp";

const MEMBERS_PAGE_SIZE = 100; // matches listPlatformMembers pageSize

function groupOf(permission: string): string {
  const head = permission.split(".").slice(0, 2).join(".");
  return head || "Other";
}

/** Next-step lines after staff creation, with truthful verification
 *  copy owned here (final-auth review M2). The backend's
 *  `verificationEmailSent` means queued (M2 fix cycle), never
 *  delivered — so no server wording is rendered verbatim here: the
 *  verification line is rebuilt from the structured flags and stays
 *  conditional whatever the flag semantics, while the other server
 *  messages (password change, MFA, ready) pass through unchanged. */
function staffNextStepMessages(
  nextSteps: CreatePlatformStaffResult["nextSteps"],
): string[] {
  const rest = nextSteps.messages.filter(
    (m) => !/verification email/i.test(m),
  );
  if (!nextSteps.emailVerificationRequired) return rest;
  const verification = nextSteps.verificationEmailSent
    ? "They must verify their email before signing in. A verification link is on its way; if it does not arrive, ask them to use resend-verification on the sign-in page."
    : "Their email is not verified and the verification email could not be queued just now. Ask them to use resend-verification on the sign-in page.";
  return [verification, ...rest];
}

/** Platform access control: staff list + one-step staff creation
 *  (account + membership + roles), roles with a checkbox permission
 *  editor, membership by user id (support fallback), per-user roles.
 *  Every section is permission-true against its endpoint's exact gates. */
export default function MembersPage() {
  const { can } = usePlatformAccess();
  const canRolesRead = can(P.rolesRead);
  const canRolesManage = can(P.rolesManage);
  const canAssignmentsRead = can(P.assignmentsRead);
  const canAssignmentsManage = can(P.assignmentsManage);
  const canMembersManage = can(P.membersManage);
  const canUsersRead = can(P.usersRead);
  const canUsersCreate = can(P.usersCreate);
  // GET /platform/access/members needs BOTH assignments.read and users.read.
  const canListMembers = canAssignmentsRead && canUsersRead;
  // POST /platform/staff needs users.create + members.manage +
  // assignments.manage (and roles.read to offer role choices honestly).
  const canCreateStaff = canUsersCreate && canMembersManage && canAssignmentsManage;
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; destructive?: boolean; run: () => void } | null>(null);

  const roles = useQuery({ queryKey: ["platform", "access", "roles"], queryFn: listRoles, enabled: canRolesRead });
  const permissions = useQuery({ queryKey: ["platform", "access", "permissions"], queryFn: listPlatformPermissions, enabled: canRolesRead });
  const [memberSearch, setMemberSearch] = useState("");
  const [memberPage, setMemberPage] = useState(1);
  const members = useQuery({
    queryKey: ["platform", "access", "members", memberSearch.trim(), memberPage],
    queryFn: () =>
      listPlatformMembers({
        search: memberSearch.trim() || undefined,
        page: memberPage,
        pageSize: MEMBERS_PAGE_SIZE,
      }),
    enabled: canListMembers,
  });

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
  const newRoleError = roleNameError(roleName) ?? roleDescriptionError(roleDesc);
  const createMut = useMutation({
    mutationFn: () => createRole({ name: roleName.trim(), description: roleDesc.trim() || undefined }),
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
  const editRoleError = roleNameError(editName) ?? roleDescriptionError(editDesc);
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
  // Unenforced permissions (catalogue isEnforced:false; sales.*/products.*
  // in the fallback list) are never offered as toggles here. billing.view
  // is enforced now (customers/reports) and is offerable again. The
  // catalogue flag wins wherever the backend sends it.
  const catalogueFlags = useMemo(
    () => new Map((permissions.data ?? []).map((p) => [p.name, p.isEnforced])),
    [permissions.data],
  );
  const enforced = (name: string) => isEnforcedPermission(name, catalogueFlags.get(name));
  const permGroups = useMemo(() => {
    const groups = new Map<string, { name: string; description?: string | null }[]>();
    for (const p of permissions.data ?? []) {
      if (!isEnforcedPermission(p.name, p.isEnforced)) continue;
      const g = groupOf(p.name);
      groups.set(g, [...(groups.get(g) ?? []), p]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [permissions.data]);
  const hiddenUnenforced = (permissions.data ?? []).filter(
    (p) => !isEnforcedPermission(p.name, p.isEnforced),
  ).length;
  const savePermsMut = useMutation({
    mutationFn: () => {
      if (!permRole?.concurrencyStamp) throw new Error("This role changed — reload and try again.");
      // Strip any legacy unenforced permissions the role still carries:
      // they grant nothing, and saving is how they leave the role.
      return setRolePermissions(
        permRoleId,
        [...checked].filter(enforced),
        permRole.concurrencyStamp,
      );
    },
    onSuccess: () => done("Role permissions saved."),
    onError: (e) => { failed(e); void qc.invalidateQueries({ queryKey: ["platform", "access", "roles"] }); },
  });

  // --- Staff creation (one orchestrated call) ----------------------------------
  const [staffEmail, setStaffEmail] = useState("");
  const [staffMobile, setStaffMobile] = useState("");
  const [staffName, setStaffName] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffRoleIds, setStaffRoleIds] = useState<Set<string>>(new Set());
  const [staffNextSteps, setStaffNextSteps] = useState<string[] | null>(null);
  const staffErrors: Record<string, string> = {};
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(staffEmail.trim()))
    staffErrors.email = "Write a valid email address.";
  // Mirror the backend exactly (CreateUserRequestValidator on the
  // create leg + endpoint MobileValidator.Normalize): Pakistani mobile
  // in 03…/923…/+923… spelling (normalizeWhatsAppDigits is the same
  // rule), display name max 200 trimmed, PasswordPolicy length /
  // not-the-email / common-password denylist.
  if (!staffMobile.trim()) staffErrors.mobile = "A mobile number is required.";
  else if (normalizeWhatsAppDigits(staffMobile) === null)
    staffErrors.mobile =
      "Enter a valid Pakistani mobile number, for example 0300 1234567.";
  if (staffName.trim().length > 200)
    staffErrors.name = "The display name is too long (max 200 characters).";
  if (staffPassword.length < 10 || staffPassword.length > 256)
    staffErrors.password = "The password must be 10 to 256 characters long.";
  if (staffPassword && staffPassword.trim().toLowerCase() === staffEmail.trim().toLowerCase())
    staffErrors.password = "The password must not be the same as the email address.";
  else if (staffPassword && isCommonPassword(staffPassword))
    staffErrors.password =
      "That password is too common. Choose a less predictable password.";
  if (staffRoleIds.size === 0) staffErrors.roles = "Choose at least one role for this staff member.";
  // A role ticked, then made beyond-subset (or deleted) by a refetch,
  // must not stay checked-and-submitted into a guaranteed 403: prune
  // the selection whenever the role list changes (R2-FE-05).
  useEffect(() => {
    const items = roles.data?.items;
    if (!items) return;
    setStaffRoleIds((prev) => {
      const next = new Set(
        [...prev].filter((id) => {
          const role = items.find((r) => r.id === id);
          return !!role && !(role.permissions ?? []).some((perm) => !can(perm));
        }),
      );
      return next.size === prev.size ? prev : next;
    });
    // can() identity changes per render; the prune is idempotent and
    // only writes state when something was actually dropped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles.data]);
  const createStaffMut = useMutation({
    mutationFn: () =>
      createPlatformStaff({
        email: staffEmail.trim(),
        mobile: staffMobile.trim(),
        displayName: staffName.trim() || undefined,
        password: staffPassword,
        roleIds: [...staffRoleIds],
      }),
    onSuccess: (result) => {
      setStaffNextSteps(staffNextStepMessages(result.nextSteps));
      setStaffPassword("");
      setStaffEmail("");
      setStaffMobile("");
      setStaffName("");
      setStaffRoleIds(new Set());
      done(
        result.createdAccount
          ? "Staff member created."
          : "Existing account added as staff.",
      );
    },
    onError: failed,
  });

  // --- Members ------------------------------------------------------------------
  const [memberUserId, setMemberUserId] = useState("");
  const [memberPicked, setMemberPicked] = useState<PlatformUserDto | null>(null);
  const [assignPicked, setAssignPicked] = useState<PlatformUserDto | null>(null);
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
  const removeMemberByIdMut = useMutation({
    mutationFn: (userId: string) => removeMember(userId),
    onSuccess: () => done("Platform member removed."),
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
  // Save is replace-all on the backend: never allow it before this exact
  // user's current roles were loaded, or an empty checkbox set wipes them.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const loadUserRolesMut = useMutation({
    mutationFn: (targetId?: string) => getUserRoles((targetId ?? assignUserId).trim()),
    onSuccess: (ids, targetId) => {
      const resolvedId = (targetId ?? assignUserId).trim();
      setAssignChecked(new Set(ids));
      setLoadedFor(resolvedId);
    },
    onError: failed,
  });
  const saveUserRolesMut = useMutation({
    mutationFn: () => setUserRoles(assignUserId.trim(), [...assignChecked]),
    onSuccess: () => { setLoadedFor(null); done("User roles saved."); },
    onError: failed,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  // Permission-true tabs: a roles-only reader must not land on an empty
  // Staff tab (and vice versa) — only tabs with content this role may
  // open are offered, defaulting to the first of them.
  const canSeeStaffTab = canListMembers || canMembersManage || canAssignmentsRead;
  const canSeeRolesTab = canRolesRead;
  const membersTab =
    searchParams.get("tab") === "roles" && canSeeRolesTab
      ? "roles"
      : canSeeStaffTab
        ? "staff"
        : "roles";
  const setMembersTab = (tab: string) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "staff") next.delete("tab"); else next.set("tab", tab);
    setSearchParams(next);
  };

  return (
    <div className="space-y-4">
      <PageHeader icon={<ShieldCheck />} title="Staff & roles" subtitle="Who on the platform team can do what. Changes apply on the person's next request." />
      <Feedback success={success} error={error} />
      {canSeeStaffTab && canSeeRolesTab ? (
        <Tabs
          idPrefix="members"
          label="Staff and roles"
          variant="app"
          items={[
            { value: "staff", label: "Staff", icon: Users },
            { value: "roles", label: "Roles — what can each role do?", shortLabel: "Roles", icon: KeyRound },
          ]}
          value={membersTab}
          onChange={setMembersTab}
        />
      ) : null}

      {staffNextSteps ? (
        <SectionCard role="status" variant="stat" className="mb-0">
          <h2 className="mb-1 text-base font-semibold text-ink">Before they can sign in</h2>
          <ul className="list-disc space-y-1 ps-5 text-sm text-ink">
            {staffNextSteps.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </SectionCard>
      ) : null}

      <div hidden={membersTab !== "staff"} className="space-y-4">
      {canListMembers ? (
      <SectionCard title="Platform staff">
        <Field label="Search staff" htmlFor="mb-member-search" optional>
          <Input id="mb-member-search" value={memberSearch} onChange={(e) => { setMemberSearch(e.target.value); setMemberPage(1); }} placeholder="Name, email or mobile" />
        </Field>
        {members.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : members.isError ? (
          <ErrorState message="Staff could not be loaded." onRetry={() => void members.refetch()} />
        ) : (members.data?.items ?? []).length === 0 ? (
          <EmptyState kind={memberSearch.trim() ? "filtered" : "waiting"} title="No platform staff found" body={memberSearch.trim() ? "Clear the search to see every platform staff member." : "Platform staff will appear here when they are added."} action={memberSearch.trim() ? <Button variant="outline" onClick={() => { setMemberSearch(""); setMemberPage(1); }}>Clear search</Button> : undefined} />
        ) : (
          <TableShell>
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>Person</th>
                <th className={thCls}>Roles</th>
                <th className={thCls}>Account</th>
                <th className={thCls}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(members.data?.items ?? []).map((m) => (
                <tr key={m.userId} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{m.displayName || m.email || m.userId}</span>
                    <span className="block text-xs text-muted">{[m.email, m.mobile].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className={tdCls}>{m.roles.length ? m.roles.map((r) => r.name).join(", ") : "No role yet"}</td>
                  <td className={tdCls}>
                    {[m.isActive ? "Active" : "Deactivated", m.emailConfirmed ? "Email verified" : "Email not verified", m.mfaEnrolled ? "Authenticator on" : "No authenticator", m.mustChangePassword ? "Must change password" : null].filter(Boolean).join(" · ")}
                  </td>
                  <td className={tdCls}>
                    <div className="flex flex-wrap gap-2">
                      {canAssignmentsRead ? (
                        <Button size="sm" variant="outline" onClick={() => {
                          setAssignUserId(m.userId);
                          setAssignPicked(null);
                          setLoadedFor(null);
                          loadUserRolesMut.mutate(m.userId);
                          document.getElementById("assign-roles-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}>
                          Roles
                        </Button>
                      ) : null}
                      {canMembersManage ? (
                        <Button size="sm" variant="destructive" onClick={() => setConfirm({
                          title: "Remove this platform member?",
                          body: "They will immediately lose platform access. Their account itself is not deleted.",
                          label: "Remove member",
                          destructive: true,
                          run: () => removeMemberByIdMut.mutate(m.userId),
                        })}>
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
        {(members.data?.totalCount ?? 0) > 0 ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted" role="status">
              Showing {(memberPage - 1) * MEMBERS_PAGE_SIZE + 1}–
              {Math.min(memberPage * MEMBERS_PAGE_SIZE, members.data?.totalCount ?? 0)} of{" "}
              {members.data?.totalCount} staff
              {(members.data?.totalCount ?? 0) > MEMBERS_PAGE_SIZE
                ? " — search to narrow the list, or use Next."
                : ""}
            </p>
            {(members.data?.totalCount ?? 0) > MEMBERS_PAGE_SIZE ? (
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={memberPage <= 1} onClick={() => setMemberPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={memberPage * MEMBERS_PAGE_SIZE >= (members.data?.totalCount ?? 0)}
                  onClick={() => setMemberPage((p) => p + 1)}
                >
                  Next
                </Button>
              </span>
            ) : null}
          </div>
        ) : null}
      </SectionCard>
      ) : null}

      {/* Permission-true: without roles.read the role choices cannot be
          offered honestly, so the whole create card is hidden rather
          than shown with a dead submit (R2-FE-05). */}
      {canCreateStaff && canRolesRead ? (
      <SectionCard title="Add platform staff">
        <p className="mb-3 text-sm text-muted">
          One step creates the account, platform membership and roles, and sends the
          verification email. If the email already has an account, the missing parts are
          completed instead — roles are added, never removed.
        </p>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (Object.keys(staffErrors).length === 0) createStaffMut.mutate();
          }}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Field label="Email" htmlFor="mb-staff-email" error={staffEmail ? staffErrors.email : undefined}>
              <Input id="mb-staff-email" type="email" autoComplete="off" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} required />
            </Field>
            <Field label="Mobile" htmlFor="mb-staff-mobile" error={staffMobile ? staffErrors.mobile : undefined}>
              <Input id="mb-staff-mobile" type="tel" autoComplete="off" value={staffMobile} onChange={(e) => setStaffMobile(e.target.value)} required />
            </Field>
            <Field label="Name" htmlFor="mb-staff-name" optional error={staffName ? staffErrors.name : undefined}>
              <Input id="mb-staff-name" autoComplete="off" value={staffName} onChange={(e) => setStaffName(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="mb-staff-password" error={staffPassword ? staffErrors.password : undefined} helper="10 to 256 characters. Share it safely; they must change it and verify their email before signing in.">
              <Input id="mb-staff-password" type="password" autoComplete="new-password" value={staffPassword} onChange={(e) => setStaffPassword(e.target.value)} required />
            </Field>
          </div>
          <fieldset className="mt-2">
            <legend className="mb-1 text-sm font-semibold text-ink">Roles</legend>
            {roles.isLoading ? (
              <p className="text-sm text-muted" role="status">Loading roles…</p>
            ) : roles.isError ? (
              <div role="alert" className="rounded-control border border-danger/50 bg-danger/5 px-3 py-2 text-sm">
                <p className="mb-2">Roles could not be loaded, so staff cannot be added yet.</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void roles.refetch()}>
                  Try loading roles again
                </Button>
              </div>
            ) : (roles.data?.items ?? []).length === 0 ? (
              <p className="text-sm text-muted">No roles exist yet — create a role below first, then add staff.</p>
            ) : (
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {(roles.data?.items ?? []).map((r) => {
                  const beyondMine = (r.permissions ?? []).some((perm) => !can(perm));
                  return (
                    <label key={r.id} className="flex min-h-touch items-center gap-2 rounded-control px-2 text-sm text-ink hover:bg-brand-soft/50">
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0"
                        disabled={beyondMine}
                        checked={staffRoleIds.has(r.id)}
                        onChange={(e) => setStaffRoleIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(r.id); else next.delete(r.id);
                          return next;
                        })}
                      />
                      <span>{r.name}{beyondMine ? <span className="block text-xs text-muted">Holds permissions outside your own role — you cannot give it</span> : null}</span>
                    </label>
                  );
                })}
              </div>
            )}
            {staffErrors.roles && staffRoleIds.size === 0 ? (
              <p className="mt-1 text-sm text-muted">{staffErrors.roles}</p>
            ) : null}
          </fieldset>
          <Button className="mt-3" type="submit" disabled={createStaffMut.isPending || Object.keys(staffErrors).length > 0}>
            {createStaffMut.isPending ? "Adding…" : "Add staff member"}
          </Button>
        </form>
      </SectionCard>
      ) : null}

      </div>
      <div hidden={membersTab !== "roles"} className="space-y-4">
      {canRolesRead ? (
      <SectionCard title="Roles">
        {roles.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : roles.isError ? (
          <ErrorState inCard message="Roles could not be loaded." onRetry={() => void roles.refetch()} />
        ) : (roles.data?.items ?? []).length === 0 ? (
          <EmptyState kind="first-run" title="No roles yet" body="Create the first role to group what platform staff can do." />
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
                // B8: backend flags the built-in protected role
                // (isProtected) — name match only as old-backend fallback.
                const isBuiltIn = r.isProtected ?? r.name.trim().toLowerCase() === "administrator";
                return (
                  <tr key={r.id} className="border-b border-line/60 last:border-0">
                    <td className={`${tdCls} font-medium`}>{r.name}{isBuiltIn ? <span className="block text-xs font-normal text-muted">Built-in — managed by the system</span> : null}</td>
                    <td className={tdCls}>{r.description ?? "—"}</td>
                    <td className={tdCls}>{perms.filter(enforced).length}
                        {perms.some((perm) => !enforced(perm)) ? (
                          <span className="block text-xs text-muted">plus legacy permissions that grant nothing</span>
                        ) : null}
                        {r.memberCount != null ? <span className="block text-xs text-muted">{r.memberCount} member(s)</span> : null}</td>
                    <td className={tdCls}>
                      {canRolesManage && !isBuiltIn ? (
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
                          disabled={(r.memberCount ?? 0) > 0}
                          title={(r.memberCount ?? 0) > 0 ? "Remove this role from its members first" : undefined}
                          onClick={() =>
                            setConfirm({
                              title: "Delete this role?",
                              body: (r.memberCount ?? 0) > 0
                                ? `${r.memberCount} person(s) still hold "${r.name}" — the backend refuses to delete a role in use. Remove it from them first.`
                                : `The role "${r.name}" will be deleted. No one holds it.`,
                              label: "Delete role",
                              destructive: true,
                              run: () => deleteMut.mutate(r.id),
                            })
                          }
                        >
                          Delete
                        </Button>
                      </div>
                      ) : <span className="text-muted">Read only</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        )}

        {canRolesManage ? (
        <form
          className="mt-4 grid grid-cols-1 gap-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            createMut.mutate();
          }}
        >
          <Field label="New role name" htmlFor="mb-role-name" error={roleName ? roleNameError(roleName) ?? undefined : undefined}>
            <Input id="mb-role-name" value={roleName} onChange={(e) => setRoleName(e.target.value)} required maxLength={100} />
          </Field>
          <Field label="Description" htmlFor="mb-role-desc" optional error={roleDescriptionError(roleDesc) ?? undefined}>
            <Input id="mb-role-desc" value={roleDesc} onChange={(e) => setRoleDesc(e.target.value)} maxLength={500} />
          </Field>
          <Button type="submit" disabled={createMut.isPending || !!newRoleError}>
            Create role
          </Button>
        </form>
        ) : null}

        {editId ? (
          <form
            className="mt-2 grid grid-cols-1 gap-2 rounded-control bg-brand-soft/50 p-3 lg:grid-cols-[1fr_1fr_auto] lg:items-end"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              updateMut.mutate();
            }}
          >
            <Field label="Role name" htmlFor="mb-edit-name" error={roleNameError(editName) ?? undefined}>
              <Input id="mb-edit-name" value={editName} onChange={(e) => setEditName(e.target.value)} required maxLength={100} />
            </Field>
            <Field label="Description" htmlFor="mb-edit-desc" optional error={roleDescriptionError(editDesc) ?? undefined}>
              <Input id="mb-edit-desc" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} maxLength={500} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" disabled={updateMut.isPending || !!editRoleError}>
                {updateMut.isPending ? "Saving…" : "Save role"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditId("")}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </SectionCard>
      ) : null}

      {permRole && canRolesManage ? (
        <SectionCard
          title={`Permissions: ${permRole.name}`}
          action={
            <Button size="sm"
              disabled={savePermsMut.isPending || [...checked].filter(enforced).some((p) => !can(p)) || (permRole.permissions ?? []).filter(enforced).some((p) => !can(p))}
              title={[...checked].filter(enforced).some((p) => !can(p)) || (permRole.permissions ?? []).filter(enforced).some((p) => !can(p)) ? "This role holds permissions outside your own role — only an administrator holding them can change it" : undefined}
              onClick={() => savePermsMut.mutate()}>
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
              <p className="text-sm text-muted">
                You can only give permissions you hold yourself. Greyed-out permissions are outside
                your own role.
                {hiddenUnenforced > 0
                  ? ` ${hiddenUnenforced} legacy permission(s) that grant nothing are not shown.`
                  : ""}
                {(permRole.permissions ?? []).some((perm) => !enforced(perm))
                  ? " This role still carries some of those legacy permissions; saving removes them."
                  : ""}
              </p>
              {(permRole.permissions ?? []).filter(enforced).some((p) => !can(p)) ? (
                <p role="alert" className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
                  This role already holds permission(s) outside your own role, so you cannot change it — the
                  backend refuses the whole save. Ask an administrator who holds them.
                </p>
              ) : null}
              {permGroups.map(([group, perms]) => (
                <fieldset key={group}>
                  <legend className="mb-1 text-sm font-semibold text-ink">{group}</legend>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {perms.map((p) => (
                      <label key={p.name} className="flex min-h-touch items-center gap-2 rounded-control px-2 text-sm text-ink hover:bg-brand-soft/50">
                        <input
                          type="checkbox"
                          className="h-4 w-4 shrink-0"
                          disabled={!can(p.name)}
                          checked={checked.has(p.name)}
                          onChange={(e) =>
                            setChecked((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(p.name);
                              else next.delete(p.name);
                              return next;
                            })
                          }
                        />
                        <span>
                          {permissionPlainName(p.name, p.description)}
                          <span className="block font-mono text-xs text-muted">{p.name}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      </div>
      <div hidden={membersTab !== "staff"} className="space-y-4">
      {canMembersManage || canAssignmentsRead ? (
      <SectionCard title="Add or check a platform member">
        {canUsersRead ? (
          <UserPicker
            idPrefix="mb-member"
            label="Person"
            helper="Search by name, email or mobile and pick the exact person."
            value={memberPicked}
            onChange={(u) => {
              setMemberPicked(u);
              setMemberUserId(u?.id ?? "");
              setMemberInfo(null);
            }}
          />
        ) : null}
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-[1fr_auto_auto_auto] lg:items-end">
          {!canUsersRead ? (
          <Field label="User ID" htmlFor="mb-user-id" helper="Your role cannot search user accounts, so paste the exact user id. The identity cannot be checked here — double-check it first."
            error={memberUserId.trim() && !isGuid(memberUserId) ? "Enter the exact user id." : undefined}>
            <Input id="mb-user-id" value={memberUserId} onChange={(e) => setMemberUserId(e.target.value)} />
          </Field>
          ) : <span />}
          {canMembersManage ? (
          <Button disabled={!isGuid(memberUserId) || addMemberMut.isPending}
            onClick={() => setConfirm({
              title: memberPicked ? `Add ${userLabel(memberPicked)} as a platform member?` : "Add this platform member?",
              body: `${memberPicked ? `${userLabel(memberPicked)} (${memberPicked.email})` : "This user"} will be able to sign in to the platform portal. Give them a role below so they can do their work — membership alone opens no screens.`,
              label: "Add member",
              run: () => addMemberMut.mutate(),
            })}>
            Add member
          </Button>
          ) : null}
          {canAssignmentsRead ? (
          <Button variant="outline" disabled={!isGuid(memberUserId) || lookupMut.isPending} onClick={() => lookupMut.mutate()}>
            Look up
          </Button>
          ) : null}
          {canMembersManage ? (
          <Button
            variant="destructive"
            disabled={!isGuid(memberUserId)}
            onClick={() =>
              setConfirm({
                title: memberPicked ? `Remove ${userLabel(memberPicked)} from the platform?` : "Remove this platform member?",
                body: `${memberPicked ? `${userLabel(memberPicked)} (${memberPicked.email})` : "They"} will immediately lose platform access. Their account itself is not deleted.`,
                label: "Remove member",
                destructive: true,
                run: () => removeMemberMut.mutate(),
              })
            }
          >
            Remove
          </Button>
          ) : null}
        </div>
        {memberInfo ? (
          <p className="mt-3 text-sm text-ink" role="status">
            {memberInfo.isMember
              ? `${memberPicked ? userLabel(memberPicked) : "This user"} is a platform member.`
              : `${memberPicked ? userLabel(memberPicked) : "This user"} is not a platform member.`}
          </p>
        ) : null}
      </SectionCard>
      ) : null}

      {canAssignmentsRead || canAssignmentsManage ? (
      <div id="assign-roles-card" className="scroll-mt-16">
      <SectionCard title="Roles for one user">
        {canUsersRead ? (
          <UserPicker
            idPrefix="mb-assign"
            label="Person"
            helper="Search and pick the person, then load their current roles — saving replaces the whole set."
            value={assignPicked}
            onChange={(u) => {
              setAssignPicked(u);
              setAssignUserId(u?.id ?? "");
              setLoadedFor(null);
            }}
          />
        ) : null}
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-[1fr_auto] lg:items-end">
          {!canUsersRead ? (
          <Field label="User ID" htmlFor="mb-assign-user" helper="Your role cannot search user accounts, so paste the exact user id (or use Roles beside a person in the staff list). Load their current roles first — saving replaces the whole set."
            error={assignUserId.trim() && !isGuid(assignUserId) ? "Enter the exact user id." : undefined}>
            <Input id="mb-assign-user" value={assignUserId} onChange={(e) => { setAssignUserId(e.target.value); setLoadedFor(null); }} />
          </Field>
          ) : (
            <p className="text-sm text-muted">
              {assignPicked
                ? `Roles for ${userLabel(assignPicked)} (${assignPicked.email}).`
                : assignUserId
                  ? "A person was chosen from the staff list above."
                  : "Pick a person first."}
            </p>
          )}
          {canAssignmentsRead ? (
          <Button variant="outline" disabled={!isGuid(assignUserId) || loadUserRolesMut.isPending} onClick={() => loadUserRolesMut.mutate()}>
            Load their roles
          </Button>
          ) : null}
        </div>
        {!canRolesRead ? <p className="mt-2 text-sm text-muted">Your role cannot list roles, so role assignment is not available here.</p> : null}
        <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
          {(roles.data?.items ?? []).map((r) => {
            const beyondMine = (r.permissions ?? []).some((perm) => !can(perm));
            return (
              <label key={r.id} className="flex min-h-touch items-center gap-2 rounded-control px-2 text-sm text-ink hover:bg-brand-soft/50">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  disabled={beyondMine}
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
                <span>
                  {r.name}
                  {beyondMine ? (
                    <span className="block text-xs text-muted">
                      Holds permissions outside your own role — you cannot give it
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
        {canAssignmentsManage ? (
        <Button className="mt-3" size="sm"
          disabled={loadedFor !== assignUserId.trim() || saveUserRolesMut.isPending}
          title={loadedFor !== assignUserId.trim() ? "Load their current roles first" : undefined}
          onClick={() => setConfirm({
            title: assignPicked ? `Save roles for ${userLabel(assignPicked)}?` : "Save this user's roles?",
            body: `${assignPicked ? `${userLabel(assignPicked)}'s` : "Their"} platform permissions become exactly the ticked roles, from their next request.`,
            label: "Save roles",
            run: () => saveUserRolesMut.mutate(),
          })}>
          Save user roles
        </Button>
        ) : null}
      </SectionCard>
      </div>
      ) : null}

      </div>
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        destructive={confirm?.destructive}
        busy={
          deleteMut.isPending ||
          removeMemberMut.isPending ||
          removeMemberByIdMut.isPending ||
          addMemberMut.isPending ||
          saveUserRolesMut.isPending
        }
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}

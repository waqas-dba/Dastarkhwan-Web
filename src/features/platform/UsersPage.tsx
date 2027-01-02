import { useState } from "react";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, SectionCard, ListCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Search, ShieldOff, Trash2, Users } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { PasswordInput } from "@/features/auth/components";
import { P, usePlatformAccess } from "./platformAccess";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { Badge, Skeleton } from "@/components/ui/misc";
import { createUser, deleteUser, executeDeletion, getPlatformMe, getUser, listDeletionRequests, listUsers, resetUserMfa, updateUser, userMfaEnrollmentToken, type PlatformUserDto } from "./api";
import { Feedback, errText } from "./shared";
import { normalizeWhatsAppDigits } from "@/lib/whatsapp";
import { isCommonPassword, shortId } from "./contract";

/** All user accounts (platform view). Support actions: reset a user's MFA, or
 *  issue an MFA enrollment token. No impersonation — none exists. */
export default function UsersPage() {
  // Permission-true: the route needs identity.users.read; create needs
  // users.create, edits/deactivate/MFA actions users.update (MFA reset and
  // enrollment token also only ever apply to platform members, and never
  // to yourself — the backend refuses both), delete users.delete.
  const { can } = usePlatformAccess();
  const canCreate = can(P.usersCreate);
  const canUpdate = can(P.usersUpdate);
  const canDelete = can(P.usersDelete);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ email: string; token: string } | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [confirm, setConfirm] = useState<{ user: PlatformUserDto } | null>(null);

  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["platform", "auth", "me"], queryFn: getPlatformMe });
  const myId = me.data?.id ?? null;
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "deactivated">("all");
  const [page, setPage] = useState(1);
  const [deleteConfirm, setDeleteConfirm] = useState<PlatformUserDto | null>(null);
  const [deletionConfirm, setDeletionConfirm] = useState<string | null>(null);
  // Server-side search + paging (P-15): the list is never just page 1.
  const query = useQuery({
    queryKey: ["platform", "users", search.trim(), statusFilter, page],
    queryFn: () =>
      listUsers({
        search: search.trim() || undefined,
        isActive: statusFilter === "all" ? undefined : statusFilter === "active",
        page,
        pageSize: 50,
      }),
  });
  const deletions = useQuery({ queryKey: ["platform", "users", "deletion-requests"], queryFn: listDeletionRequests });
  // Resolve who each deletion request belongs to, so execution is never
  // confirmed against a bare id. A failed lookup falls back to short id.
  const deletionUsers = useQuery({
    queryKey: ["platform", "users", "deletion-request-users", (deletions.data ?? []).map((r) => r.userId).join(",")],
    queryFn: async () => {
      const entries = await Promise.all(
        (deletions.data ?? []).map(async (r) => {
          try {
            return [r.userId, await getUser(r.userId)] as const;
          } catch {
            return [r.userId, null] as const;
          }
        }),
      );
      return new Map<string, PlatformUserDto | null>(entries);
    },
    enabled: (deletions.data ?? []).length > 0,
  });
  const total = query.data?.totalCount ?? 0;
  function refreshUsers(msg: string) {
    setSuccess(msg); setError(null); setDeleteConfirm(null); setDeletionConfirm(null);
    void qc.invalidateQueries({ queryKey: ["platform", "users"] });
  }
  const activeMut = useMutation({
    mutationFn: (u: PlatformUserDto) => updateUser(u.id, { isActive: !u.isActive }),
    onSuccess: (_d, u) => refreshUsers(u.isActive ? "User deactivated." : "User reactivated."),
    onError: (e) => setError(errText(e)),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteUser(id),
    onSuccess: () => refreshUsers("User deleted."),
    onError: (e) => { setError(errText(e)); setDeleteConfirm(null); },
  });
  const executeDeletionMut = useMutation({
    mutationFn: (userId: string) => executeDeletion(userId),
    onSuccess: () => refreshUsers("Account deletion carried out."),
    onError: (e) => { setError(errText(e)); setDeletionConfirm(null); },
  });

  const resetMut = useMutation({
    mutationFn: (id: string) => resetUserMfa(id),
    onSuccess: () => {
      setSuccess("MFA reset. They sign in with email and password where an authenticator is optional, or set one up again where this server requires it.");
      setError(null);
      setConfirm(null);
    },
    onError: (e) => {
      setError(errText(e));
      setConfirm(null);
    },
  });

  const tokenMut = useMutation({
    // The backend answers with a BARE JSON string (the raw token).
    mutationFn: (user: PlatformUserDto) =>
      userMfaEnrollmentToken(user.id).then((token) => ({ user, token })),
    onSuccess: ({ user, token }) => {
      if (typeof token === "string" && token) {
        setIssuedToken({ email: user.email, token });
        setTokenCopied(false);
        setSuccess("Enrollment token issued. Copy it below and share it safely.");
        setError(null);
      } else {
        setIssuedToken(null);
        setSuccess(null);
        setError("The token was issued but could not be shown. Please issue a new one.");
      }
    },
    onError: (e) => setError(errText(e)),
  });

  const [formOpen, setFormOpen] = useState<"create" | PlatformUserDto | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [fEmail, setFEmail] = useState("");
  const [fMobile, setFMobile] = useState("");
  const [fName, setFName] = useState("");
  const [fPassword, setFPassword] = useState("");
  const [deactivateConfirm, setDeactivateConfirm] = useState<PlatformUserDto | null>(null);
  const isCreate = formOpen === "create";
  // Validate-first, mirroring CreateUserRequestValidator/PasswordPolicy:
  // email shape, mobile required, password 10–256, not the email, not common.
  const formErrors: Record<string, string> = {};
  if (isCreate && (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fEmail.trim()) || fEmail.trim().length > 320))
    formErrors.email = "Write a valid email address.";
  if (fName.trim().length > 200) formErrors.name = "The display name is too long (max 200 characters).";
  if (!fMobile.trim()) formErrors.mobile = "A mobile number is required.";
  else if (normalizeWhatsAppDigits(fMobile) === null)
    formErrors.mobile = "Enter a valid Pakistani mobile number, for example 0300 1234567.";
  if ((isCreate || fPassword) && (fPassword.length < 10 || fPassword.length > 256))
    formErrors.password = "The password must be 10 to 256 characters long.";
  if (fPassword && fPassword.trim().toLowerCase() === (isCreate ? fEmail : (formOpen as PlatformUserDto)?.email ?? "").trim().toLowerCase())
    formErrors.password = "The password must not be the same as the email address.";
  else if (fPassword && isCommonPassword(fPassword))
    formErrors.password = "That password is too common. Choose a less predictable password.";
  const saveUserMut = useMutation({
    mutationFn: () =>
      isCreate
        ? createUser({ email: fEmail.trim(), password: fPassword, mobile: fMobile.trim(), displayName: fName.trim() || undefined })
        : updateUser((formOpen as PlatformUserDto).id, {
            mobile: fMobile.trim(),
            displayName: fName.trim(),
            ...(fPassword ? { password: fPassword } : {}),
          }),
    onSuccess: () => { setFormOpen(null); setFormError(null); refreshUsers(isCreate ? "User created." : "User saved."); },
    onError: (e) => setFormError(errText(e)),
  });
  function openForm(target: "create" | PlatformUserDto) {
    setFormOpen(target);
    setFormError(null);
    setFEmail(target === "create" ? "" : target.email);
    setFMobile(target === "create" ? "" : target.mobile ?? "");
    setFName(target === "create" ? "" : target.displayName ?? "");
    setFPassword("");
  }

  return (
    <div className="space-y-4">
      <PageHeader icon={<Users />} title="Users" subtitle="Every account. Reset an authenticator only when the person has lost it."
        action={canCreate ? <Button size="sm" variant="outline" onClick={() => openForm("create")}>New user</Button> : undefined} />
      <Feedback success={success} error={error} />

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Search users" placeholder="Search by email, mobile or name" className="ps-9"
            value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <Select aria-label="Filter by account status" className="sm:w-48" value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value as typeof statusFilter); setPage(1); }}>
          <option value="all">All accounts</option>
          <option value="active">Active only</option>
          <option value="deactivated">Deactivated only</option>
        </Select>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Users could not be loaded." onRetry={() => void query.refetch()} />
      ) : (query.data?.items ?? []).length === 0 ? (
        <EmptyState kind="filtered" title="No users found" body="Clear the search and filter to see every user." action={<Button variant="outline" onClick={() => { setSearch(""); setStatusFilter("all"); setPage(1); }}>Clear filters</Button>} />
      ) : (
        <>
        {/* Mobile stacked cards (<768px) — desktop table below is unchanged. */}
        <ul className="space-y-3 md:hidden">
          {(query.data?.items ?? []).map((u) => (
            <ListCard key={u.id} as="li" divide={false} className="p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{u.displayName ?? u.email}</p>
                  <p className="truncate text-sm text-muted">{u.email}</p>
                  {u.mobile ? <p className="text-xs text-muted">{u.mobile}</p> : null}
                </div>
                {u.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Deactivated</Badge>}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {u.isPlatformMember ? <Badge tone="brand">Staff</Badge> : null}
                <Badge tone={u.mfaEnrolled ? "success" : "warning"}>MFA: {u.mfaEnrolled ? "On" : "Off"}</Badge>
                <Badge tone={u.emailConfirmed ? "success" : "warning"}>Email: {u.emailConfirmed ? "Yes" : "No"}</Badge>
              </div>
              <p className="mt-1.5 text-xs text-muted">Joined {formatDate(u.createdAt)}</p>
              {canUpdate || canDelete ? (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-line/60 pt-2.5">
                  {canUpdate ? (
                    <Button size="sm" variant="outline" onClick={() => openForm(u)}>Edit</Button>
                  ) : null}
                  {canUpdate && u.isPlatformMember ? (
                    <>
                      <Button size="sm" variant="outline"
                        disabled={tokenMut.isPending || u.id === myId}
                        title={u.id === myId ? "You cannot issue an enrollment token for your own account" : undefined}
                        onClick={() => tokenMut.mutate(u)}>
                        <KeyRound className="h-4 w-4" aria-hidden /> Token
                      </Button>
                      <Button size="sm" variant="destructive"
                        disabled={!u.mfaEnrolled || u.id === myId}
                        title={u.id === myId ? "You cannot reset your own authenticator" : u.mfaEnrolled ? undefined : "This user has no authenticator set up"}
                        onClick={() => setConfirm({ user: u })}>
                        <ShieldOff className="h-4 w-4" aria-hidden /> Reset MFA
                      </Button>
                    </>
                  ) : null}
                  {canUpdate ? (
                    <Button size="sm" variant="outline" disabled={activeMut.isPending}
                      onClick={() => (u.isActive ? setDeactivateConfirm(u) : activeMut.mutate(u))}>
                      {u.isActive ? "Deactivate" : "Reactivate"}
                    </Button>
                  ) : null}
                  {canDelete ? (
                    <Button size="sm" variant="ghost" onClick={() => setDeleteConfirm(u)}>
                      <Trash2 className="h-4 w-4 text-danger" aria-hidden /> Delete
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </ListCard>
          ))}
        </ul>
        <TableShell className="hidden md:block" minWidthClassName="min-w-[780px]">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>User</th>
              <th className={thCls}>Email / mobile</th>
              <th className={thCls}>Account</th>
              <th className={thCls}>Platform member</th>
              <th className={thCls}>Authenticator</th>
              <th className={thCls}>Email confirmed</th>
              <th className={thCls}>Joined</th>
              <th className={thCls}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.items ?? []).map((u) => (
              <tr key={u.id} className="border-b border-line/60 last:border-0">
                <td className={`${tdCls} font-medium`}>
                  {u.displayName ?? "—"}
                  <span className="block font-mono text-xs text-muted">{u.id}</span>
                </td>
                <td className={tdCls}>{u.email}
                  {u.mobile ? <span className="block text-xs text-muted">{u.mobile}</span> : null}</td>
                <td className={tdCls}>{u.isActive ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Deactivated</Badge>}</td>
                <td className={tdCls}>{u.isPlatformMember ? <Badge tone="brand">Staff</Badge> : <span className="text-muted">—</span>}</td>
                <td className={tdCls}>{u.mfaEnrolled ? <Badge tone="success">On</Badge> : <Badge tone="warning">Off</Badge>}</td>
                <td className={tdCls}>{u.emailConfirmed ? <Badge tone="success">Yes</Badge> : <Badge tone="warning">No</Badge>}</td>
                <td className={tdCls}>{formatDate(u.createdAt)}</td>
                <td className={tdCls}>
                  <div className="flex flex-wrap gap-2">
                    {canUpdate ? (
                      <Button size="sm" variant="outline" onClick={() => openForm(u)}>Edit</Button>
                    ) : null}
                    {canUpdate && u.isPlatformMember ? (<>
                      <Button size="sm" variant="outline"
                        disabled={tokenMut.isPending || u.id === myId}
                        title={u.id === myId ? "You cannot issue an enrollment token for your own account" : undefined}
                        onClick={() => tokenMut.mutate(u)}>
                        <KeyRound className="h-4 w-4" aria-hidden /> Enrollment token
                      </Button>
                      <Button size="sm" variant="destructive"
                        disabled={!u.mfaEnrolled || u.id === myId}
                        title={u.id === myId ? "You cannot reset your own authenticator" : u.mfaEnrolled ? undefined : "This user has no authenticator set up"}
                        onClick={() => setConfirm({ user: u })}>
                        <ShieldOff className="h-4 w-4" aria-hidden /> Reset authenticator
                      </Button>
                    </>) : null}
                    {canUpdate ? (
                      <Button size="sm" variant="outline" disabled={activeMut.isPending}
                        onClick={() => (u.isActive ? setDeactivateConfirm(u) : activeMut.mutate(u))}>
                        {u.isActive ? "Deactivate" : "Reactivate"}
                      </Button>
                    ) : null}
                    {canDelete ? (
                      <Button size="sm" variant="ghost" onClick={() => setDeleteConfirm(u)}>
                        <Trash2 className="h-4 w-4 text-danger" aria-hidden /> Delete
                      </Button>
                    ) : null}
                    {!canUpdate && !canDelete ? <span className="text-muted">Read only</span> : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
        </>
      )}

      <Pager page={page} pageSize={50} totalCount={total} onPage={setPage} noun="users" />

      <SectionCard title="Account deletion requests">
        {deletions.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : deletions.isError ? (
          <p className="text-sm text-muted">Deletion requests could not be loaded.</p>
        ) : (deletions.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">No one is waiting for account deletion.</p>
        ) : (
          <ul className="space-y-2">
            {(deletions.data ?? []).map((r) => {
              const who = deletionUsers.data?.get(r.userId);
              return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2 last:border-0">
                <span className="text-sm text-ink">
                  {who ? (
                    <>{who.displayName?.trim() || who.email} <span className="text-muted">({who.email}{who.mobile ? ` · ${who.mobile}` : ""})</span></>
                  ) : (
                    <>User <span className="font-mono text-xs">{shortId(r.userId)}</span></>
                  )}
                  <span className="block text-xs text-muted">Asked {formatDate(r.requestedAtUtc)} — account is deactivated until deletion is carried out.</span>
                </span>
                {canDelete ? (
                  <Button size="sm" variant="destructive" onClick={() => setDeletionConfirm(r.userId)}>
                    Carry out deletion
                  </Button>
                ) : <span className="text-sm text-muted">Waiting</span>}
              </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <ConfirmDialog
        open={!!deleteConfirm}
        title="Delete this user?"
        body={`The account ${deleteConfirm?.email ?? ""} will be deleted. This cannot be undone.`}
        confirmLabel="Delete user"
        destructive
        busy={deleteMut.isPending}
        onClose={() => setDeleteConfirm(null)}
        onConfirm={() => deleteConfirm && deleteMut.mutate(deleteConfirm.id)}
      />
      <ConfirmDialog
        open={!!deletionConfirm}
        title="Carry out this account deletion?"
        body={`${(() => { const who = deletionConfirm ? deletionUsers.data?.get(deletionConfirm) : null; return who ? `${who.displayName?.trim() || who.email} (${who.email})` : "This user"; })()} asked for their account to be deleted and it is already deactivated. Carrying this out deletes the account. This cannot be undone.`}
        confirmLabel="Delete account"
        destructive
        busy={executeDeletionMut.isPending}
        onClose={() => setDeletionConfirm(null)}
        onConfirm={() => deletionConfirm && executeDeletionMut.mutate(deletionConfirm)}
      />
      <ConfirmDialog
        open={!!confirm}
        title="Reset this user's authenticator?"
        body={`MFA for ${confirm ? confirm.user.email : "this user"} will be removed. Where an authenticator is optional they sign in with email and password only; where this server requires one, they set it up again at sign-in. Only do this after confirming who they are.`}
        confirmLabel="Reset authenticator"
        destructive
        busy={resetMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && resetMut.mutate(confirm.user.id)}
      />
      <ConfirmDialog
        open={!!deactivateConfirm}
        title="Deactivate this user?"
        body={`${deactivateConfirm?.email ?? "This user"} will no longer be able to sign in until reactivated.`}
        confirmLabel="Deactivate"
        destructive
        busy={activeMut.isPending}
        onClose={() => setDeactivateConfirm(null)}
        onConfirm={() => { if (deactivateConfirm) activeMut.mutate(deactivateConfirm); setDeactivateConfirm(null); }}
      />
      <Dialog open={!!formOpen} onClose={() => { setFormOpen(null); setFormError(null); }} title={isCreate ? "New user" : `Edit user: ${(formOpen as PlatformUserDto)?.email ?? ""}`}>
        <form onSubmit={(e) => { e.preventDefault(); setFormError(null); if (Object.keys(formErrors).length === 0) saveUserMut.mutate(); }}>
          {formError ? <div className="mb-3"><Feedback error={formError} /></div> : null}
          {isCreate ? (
            <Field label="Email" htmlFor="us-email" error={fEmail ? formErrors.email : undefined} helper="Permanent — the email cannot be changed later.">
              <Input id="us-email" type="email" value={fEmail} onChange={(e) => setFEmail(e.target.value)} required />
            </Field>
          ) : null}
          <Field label="Display name" htmlFor="us-name" optional error={fName ? formErrors.name : undefined}>
            <Input id="us-name" maxLength={200} value={fName} onChange={(e) => setFName(e.target.value)} />
          </Field>
          <Field label="Mobile" htmlFor="us-mobile" error={fMobile ? formErrors.mobile : undefined} helper="Required — also a login identifier, so it must be unique.">
            <Input id="us-mobile" inputMode="tel" value={fMobile} onChange={(e) => setFMobile(e.target.value)} required />
          </Field>
          <Field label={isCreate ? "Password" : "New password"} htmlFor="us-password" optional={!isCreate}
            error={fPassword ? formErrors.password : undefined}
            helper={isCreate ? "10 to 256 characters. Share it safely; the user can change it after signing in." : "Leave empty to keep the current password. Setting one ends all their sessions."}>
            <PasswordInput label={isCreate ? "Password" : "New password"} id="us-password" autoComplete="new-password" value={fPassword} onChange={(e) => setFPassword(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={saveUserMut.isPending || Object.keys(formErrors).length > 0}>
            {saveUserMut.isPending ? "Saving…" : isCreate ? "Create user" : "Save user"}
          </Button>
        </form>
      </Dialog>
      <Dialog open={!!issuedToken} onClose={() => setIssuedToken(null)} title={issuedToken ? `Enrollment token for ${issuedToken.email}` : "Enrollment token"}>
        {issuedToken ? (
          <div className="space-y-3">
            <p className="break-all rounded-control border border-line bg-page px-3 py-2 font-mono text-sm font-semibold text-ink">
              {issuedToken.token}
            </p>
            <p className="text-sm text-muted">
              Share it through a safe channel and ask them to use it soon — it expires. They enter it on the staff
              sign-in page under “I have an enrollment token”, together with their email and password.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(issuedToken.token).then(
                    () => setTokenCopied(true),
                    () => setTokenCopied(false),
                  );
                }}
              >
                <KeyRound className="h-4 w-4" aria-hidden /> {tokenCopied ? "Token copied" : "Copy token"}
              </Button>
              <Button variant="ghost" onClick={() => setIssuedToken(null)}>
                Close and hide
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Search, ShieldOff, Trash2 } from "lucide-react";
import { ConfirmDialog, EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { Badge, Skeleton } from "@/components/ui/misc";
import { apiRequest } from "@/lib/api/client";
import { deleteUser, executeDeletion, listDeletionRequests, listUsers, resetUserMfa, updateUser, type PlatformUserDto } from "./api";
import { Card, Feedback, TableShell, errText, tdCls, thCls } from "./shared";
import { shortId } from "./contract";

/** All user accounts (platform view). Support actions: reset a user's MFA, or
 *  issue an MFA enrollment token. No impersonation — none exists. */
export default function UsersPage() {
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ email: string; token: string } | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [confirm, setConfirm] = useState<{ user: PlatformUserDto } | null>(null);

  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [deleteConfirm, setDeleteConfirm] = useState<PlatformUserDto | null>(null);
  const [deletionConfirm, setDeletionConfirm] = useState<string | null>(null);
  // Server-side search + paging (P-15): the list is never just page 1.
  const query = useQuery({
    queryKey: ["platform", "users", search.trim(), page],
    queryFn: () => listUsers({ search: search.trim() || undefined, page, pageSize: 50 }),
  });
  const deletions = useQuery({ queryKey: ["platform", "users", "deletion-requests"], queryFn: listDeletionRequests });
  const total = query.data?.totalCount ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / 50));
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
      setSuccess("MFA reset. The user can sign in with email and password, and may set up an authenticator again if they want.");
      setError(null);
      setConfirm(null);
    },
    onError: (e) => {
      setError(errText(e));
      setConfirm(null);
    },
  });

  const tokenMut = useMutation({
    // The backend answers with a BARE JSON string (the raw token), not an
    // object — typing it as a dict meant the issued token was never shown.
    // Called directly rather than via ./api, which the platform area owns.
    mutationFn: (user: PlatformUserDto) =>
      apiRequest<string>(`/platform/users/${user.id}/mfa/enrollment-token`, {
        auth: "platform",
        body: {},
      }).then((token) => ({ user, token })),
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

  return (
    <div className="space-y-4">
      <PageHeader title="Users" subtitle="Every account. Use MFA reset only when the person has lost their authenticator." />
      <Feedback success={success} error={error} />
      {issuedToken ? (
        <div className="rounded-lg bg-brand-soft px-3 py-3" role="status">
          <p className="mb-1 text-sm font-semibold text-ink">
            Enrollment token for {issuedToken.email}
          </p>
          <p className="mb-2 break-all rounded-md bg-surface px-2 py-1.5 font-mono text-sm font-semibold text-ink">
            {issuedToken.token}
          </p>
          <p className="mb-2 text-sm text-muted">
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
              Hide token
            </Button>
          </div>
        </div>
      ) : null}

      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input aria-label="Search users" placeholder="Search by email, mobile or name" className="ps-9"
          value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Users could not be loaded." onRetry={() => void query.refetch()} />
      ) : (query.data?.items ?? []).length === 0 ? (
        <EmptyState title="No users found" />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>User</th>
              <th className={thCls}>Email / mobile</th>
              <th className={thCls}>Account</th>
              <th className={thCls}>Platform member</th>
              <th className={thCls}>Authenticator (MFA)</th>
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
                    <Button size="sm" variant="outline" disabled={tokenMut.isPending} onClick={() => tokenMut.mutate(u)}>
                      <KeyRound className="h-4 w-4" aria-hidden /> Enrollment token
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setConfirm({ user: u })}>
                      <ShieldOff className="h-4 w-4" aria-hidden /> Reset MFA
                    </Button>
                    <Button size="sm" variant="outline" disabled={activeMut.isPending} onClick={() => activeMut.mutate(u)}>
                      {u.isActive ? "Deactivate" : "Reactivate"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleteConfirm(u)}>
                      <Trash2 className="h-4 w-4 text-danger" aria-hidden /> Delete
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      <div className="flex items-center justify-between text-sm text-muted">
        <span>{total} user(s) · page {page} of {pageCount}</span>
        <span className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </span>
      </div>

      <Card title="Account deletion requests">
        {deletions.isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : deletions.isError ? (
          <p className="text-sm text-muted">Deletion requests could not be loaded.</p>
        ) : (deletions.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">No one is waiting for account deletion.</p>
        ) : (
          <ul className="space-y-2">
            {(deletions.data ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2 last:border-0">
                <span className="text-sm text-ink">
                  User <span className="font-mono text-xs">{shortId(r.userId)}</span>
                  <span className="block text-xs text-muted">Asked {formatDate(r.requestedAtUtc)} — account is deactivated until deletion is carried out.</span>
                </span>
                <Button size="sm" variant="destructive" onClick={() => setDeletionConfirm(r.userId)}>
                  Carry out deletion
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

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
        body="The user asked for their account to be deleted and it is already deactivated. Carrying this out deletes the account. This cannot be undone."
        confirmLabel="Delete account"
        destructive
        busy={executeDeletionMut.isPending}
        onClose={() => setDeletionConfirm(null)}
        onConfirm={() => deletionConfirm && executeDeletionMut.mutate(deletionConfirm)}
      />
      <ConfirmDialog
        open={!!confirm}
        title="Reset this user's MFA?"
        body={`MFA for ${confirm ? confirm.user.email : "this user"} will be removed. They will sign in with email and password only, and may set up an authenticator again if they want. Only do this after confirming who they are.`}
        confirmLabel="Reset MFA"
        destructive
        busy={resetMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && resetMut.mutate(confirm.user.id)}
      />
    </div>
  );
}

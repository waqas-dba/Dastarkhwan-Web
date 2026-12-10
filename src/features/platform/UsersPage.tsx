import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { KeyRound, ShieldOff } from "lucide-react";
import { ConfirmDialog, EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/misc";
import { listUsers, resetUserMfa, userMfaEnrollmentToken, type PlatformUserDto } from "./api";
import { Feedback, TableShell, errText, pick, str, tdCls, thCls } from "./shared";

/** All user accounts (platform view). Support actions: reset a user's MFA, or
 *  issue an MFA enrollment token. No impersonation — none exists. */
export default function UsersPage() {
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenNote, setTokenNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ user: PlatformUserDto } | null>(null);

  const query = useQuery({ queryKey: ["platform", "users"], queryFn: listUsers });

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
    mutationFn: (id: string) => userMfaEnrollmentToken(id),
    onSuccess: (data) => {
      const token = pick(data, "token", "enrollmentToken", "enrollmentUri", "uri");
      setTokenNote(
        typeof token === "string" && token
          ? `Enrollment token issued: ${token}`
          : "Enrollment token issued. Share it with the user through a safe channel.",
      );
      setSuccess("Enrollment token issued.");
      setError(null);
    },
    onError: (e) => setError(errText(e)),
  });

  return (
    <div className="space-y-4">
      <PageHeader title="Users" subtitle="Every account. Use MFA reset only when the person has lost their authenticator." />
      <Feedback success={success} error={error} />
      {tokenNote ? (
        <p className="break-all rounded-lg bg-brand-soft px-3 py-2 font-mono text-xs text-ink" role="status">
          {tokenNote}
        </p>
      ) : null}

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
              <th className={thCls}>Email</th>
              <th className={thCls}>Platform member</th>
              <th className={thCls}>MFA</th>
              <th className={thCls}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.items ?? []).map((u) => (
              <tr key={u.id} className="border-b border-line/60 last:border-0">
                <td className={`${tdCls} font-medium`}>
                  {str(pick(u, "displayName", "name", "fullName"))}
                  <span className="block font-mono text-xs text-muted">{u.id}</span>
                </td>
                <td className={tdCls}>{str(pick(u, "email"))}</td>
                <td className={tdCls}>
                  {pick(u, "isPlatformMember", "platformMember", "isMember") === true ? <Badge tone="brand">Member</Badge> : "—"}
                </td>
                <td className={tdCls}>
                  {pick(u, "mfaEnabled", "twoFactorEnabled", "hasMfa") === true ? <Badge tone="success">On</Badge> : <Badge tone="warning">Off</Badge>}
                </td>
                <td className={tdCls}>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={tokenMut.isPending} onClick={() => tokenMut.mutate(u.id)}>
                      <KeyRound className="h-4 w-4" aria-hidden /> Enrollment token
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setConfirm({ user: u })}>
                      <ShieldOff className="h-4 w-4" aria-hidden /> Reset MFA
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      <ConfirmDialog
        open={!!confirm}
        title="Reset this user's MFA?"
        body={`MFA for ${confirm ? str(pick(confirm.user, "email", "displayName")) : "this user"} will be removed. They will sign in with email and password only, and may set up an authenticator again if they want. Only do this after confirming who they are.`}
        confirmLabel="Reset MFA"
        destructive
        busy={resetMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && resetMut.mutate(confirm.user.id)}
      />
    </div>
  );
}

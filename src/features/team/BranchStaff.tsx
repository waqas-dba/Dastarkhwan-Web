import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, problemMessage } from "@/components/shared";
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import { usePermissions } from "@/lib/auth/useSession";
import { teamApi } from "./api";
import {
  canAssignRole,
  canOfferAssignmentManagingRoleOnChange,
  employeeActorAccess,
  isAssignmentManagingRole,
  offerableBranchRoles,
  toggleRoleId,
} from "./model";

/**
 * Change a person's job(s) at one branch — plain-language role choices.
 * Branch jobs only: the Owner job is never offered here, jobs that can
 * do more than the caller (in this branch) are locked, not tickable, and
 * a branch-level caller is never offered an assignment-managing job
 * (Branch Manager or a renamed clone). If the person already holds such
 * a job, it stays visible locked and saving is blocked — only the owner
 * or store manager may change it.
 * The employee list itself lives in EmployeesSection (D-154).
 */
export function ChangeBranchRolesDialog({
  branchId,
  branchName,
  userId,
  personName,
  currentRoleIds,
  onClose,
  onSaved,
}: {
  branchId: string;
  branchName: string;
  userId: string;
  personName: string;
  currentRoleIds: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { access } = usePermissions();
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    retry: false,
  });
  const [selected, setSelected] = useState<string[]>(currentRoleIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Escalation lock against whole-business ∪ THIS branch permissions,
  // not whichever branch the shell happens to have selected.
  const myPermissions = [
    ...new Set([
      ...(access?.permissions ?? []),
      ...(access?.branches?.find((b) => b.branchId === branchId)?.permissions ?? []),
    ]),
  ];
  const canOfferAssignmentManaging = canOfferAssignmentManagingRoleOnChange(
    employeeActorAccess(access),
  );
  const branchRoles = offerableBranchRoles(roles.data ?? [], {
    canOfferAssignmentManaging,
    currentRoleIds,
  });
  const holdsLockedAssignmentRole =
    !canOfferAssignmentManaging &&
    branchRoles.some((r) => selected.includes(r.id) && isAssignmentManagingRole(r));
  return (
    <Dialog open onClose={onClose} title={`Job at ${branchName}`}
        footer={
      <Button
        className="mt-4 w-full"
        disabled={busy || !roles.isSuccess || holdsLockedAssignmentRole}
        onClick={() => {
          setBusy(true);
          setErr(null);
          void teamApi
            .setBranchUserRoles(branchId, userId, selected)
            .then(onSaved)
            .catch((e: unknown) => setErr(problemMessage(e)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Please wait…" : "Save job"}
      </Button>
        }
      >
      <p className="mb-3 text-sm text-muted">
        {personName} — tick every job they should have at this branch. It does not change their work
        at other branches.
      </p>
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {roles.isLoading ? <p className="text-sm text-muted">Loading jobs…</p> : null}
      {roles.isError ? (
        <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} />
      ) : null}
      {branchRoles.map((r) => {
        const assignmentLocked = !canOfferAssignmentManaging && isAssignmentManagingRole(r);
        const locked = assignmentLocked || !canAssignRole(r.permissions, myPermissions);
        return (
          <label key={r.id} className="flex min-h-touch items-start gap-2 py-1">
            <input
              type="checkbox"
              className="mt-1 h-5 w-5"
              disabled={locked}
              checked={selected.includes(r.id)}
              onChange={(e) => setSelected((s) => toggleRoleId(s, r.id, e.target.checked))}
            />
            <span>
              <span className="font-medium">{roleLabel(r.name)}</span>
              {assignmentLocked ? (
                <span className="text-sm text-muted">
                  {" "}
                  (only the owner or store manager may give or change this job)
                </span>
              ) : locked ? (
                <span className="text-sm text-muted"> (more than you may give)</span>
              ) : null}
              {roleDescription(r) ? (
                <span className="block text-sm text-muted">{roleDescription(r)}</span>
              ) : null}
            </span>
          </label>
        );
      })}
      {holdsLockedAssignmentRole ? (
        <p className="mt-3 text-sm font-medium text-warning" role="note">
          {personName} has a job that can give jobs to others. Only the owner or store manager may
          change their job at this branch.
        </p>
      ) : null}
    </Dialog>
  );
}

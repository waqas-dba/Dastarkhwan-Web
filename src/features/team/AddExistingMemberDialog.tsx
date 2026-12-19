import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { employeeApi, teamApi } from "./api";
import {
  assignableCandidates,
  canAddEmployee,
  canAssignRole,
  canOfferAssignmentManagingRoleOnChange,
  employeeActorAccess,
  employeeUsageState,
  filterAssignableMembers,
  memberLabel,
  offerableBranchRoles,
} from "./model";

/**
 * Add someone who already works in this business to THIS branch
 * (UX-034). A branch manager's employee list only shows people already
 * at their branch, so an existing employee from another branch (or
 * with no branch yet) had no path in — the assignable-members endpoint
 * (D-153 R-02) existed with no UI. This dialog is that path, for this
 * branch only: there is no branch picker, the list carries names only
 * (no email/mobile, nothing about other branches), and the job choice
 * follows the same rules as Change job — a branch-level caller is
 * never offered a job that can give jobs to others (Branch Manager or
 * a renamed clone), and jobs beyond what they hold are locked.
 * Adding a brand-new person stays the Add employee wizard; this never
 * creates an account. The per-branch employee limit is shown before
 * save and the server refusal (limit / peer manager) is surfaced in
 * plain words with the dialog left open.
 */
export function AddExistingMemberDialog({
  branchId,
  branchName,
  onClose,
  onSaved,
}: {
  branchId: string;
  branchName: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { access } = usePermissions();
  const { user: me } = useTenantSession();
  const actor = employeeActorAccess(access);
  const [search, setSearch] = useState("");
  const [userId, setUserId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const members = useQuery({
    queryKey: ["access", "assignable-members", branchId],
    queryFn: () => teamApi.assignableMembers(branchId),
    retry: false,
  });
  // Who already works here, read fresh: the assignment write replaces a
  // person's whole job set at the branch, so someone already here must
  // never be offered (Change job is their path). If this cannot load,
  // saving stays blocked rather than risking dropping their jobs.
  const staff = useQuery({
    queryKey: ["access", "branch-staff", branchId],
    queryFn: () => teamApi.branchStaff(branchId),
    retry: false,
  });
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    retry: false,
  });
  const usage = useQuery({
    queryKey: ["access", "branch-employee-usage", branchId],
    queryFn: () => employeeApi.employeeUsage(branchId),
    retry: false,
  });

  const candidates = assignableCandidates(members.data ?? [], {
    currentStaffIds: new Set((staff.data ?? []).map((s) => s.userId)),
    myUserId: me?.id,
  });
  const visible = filterAssignableMembers(candidates, search);
  const chosen = candidates.find((m) => m.userId === userId);
  // Escalation lock against whole-business ∪ THIS branch permissions,
  // not whichever branch the shell happens to have selected.
  const myPermissions = [
    ...new Set([
      ...(access?.permissions ?? []),
      ...(access?.branches?.find((b) => b.branchId === branchId)?.permissions ?? []),
    ]),
  ];
  const branchRoles = offerableBranchRoles(roles.data ?? [], {
    canOfferAssignmentManaging: canOfferAssignmentManagingRoleOnChange(actor),
  });
  const chosenRole = branchRoles.find((r) => r.id === roleId);
  const usageState = employeeUsageState(usage.data);
  const usageBlocked = usage.isSuccess && !canAddEmployee(usage.data);
  const ready = members.isSuccess && staff.isSuccess && roles.isSuccess;

  const save = () => {
    if (!chosen || !chosenRole) return;
    setBusy(true);
    setErr(null);
    void teamApi
      .setBranchUserRoles(branchId, chosen.userId, [chosenRole.id])
      .then(() =>
        onSaved(
          `${memberLabel(chosen)} now works at ${branchName} as ${roleLabel(chosenRole.name)}.`,
        ),
      )
      .catch((e: unknown) =>
        setErr(
          e instanceof ApiProblem && e.code === "access.denied"
            ? "You cannot add this person to this branch. Only the owner or store manager can do that."
            : problemMessage(e),
        ),
      )
      .finally(() => setBusy(false));
  };

  return (
    <Dialog open onClose={onClose} title={`Add existing employee to ${branchName}`} wide
        footer={
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" disabled={busy} onClick={onClose}>
          Go back
        </Button>
        <Button
          className="flex-1"
          disabled={busy || !ready || !chosen || !chosenRole || usageBlocked}
          onClick={save}
        >
          {busy ? "Please wait…" : `Add to ${branchName}`}
        </Button>
      </div>
        }
      >
      <p className="mb-3 text-sm text-muted">
        Choose someone who already works in this business. They will also work at {branchName} —
        their work at any other branch does not change. To add a brand-new person, use Add employee
        instead.
      </p>
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {members.isLoading || staff.isLoading ? (
        <p className="mb-3 text-sm text-muted">Loading people…</p>
      ) : null}
      {members.isError ? (
        <div className="mb-3">
          <ErrorState
            message={problemMessage(members.error)}
            onRetry={() => void members.refetch()}
          />
        </div>
      ) : null}
      {staff.isError ? (
        <div className="mb-3">
          <ErrorState message={problemMessage(staff.error)} onRetry={() => void staff.refetch()} />
        </div>
      ) : null}
      {roles.isError ? (
        <div className="mb-3">
          <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} />
        </div>
      ) : null}

      {ready && candidates.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          Everyone in this business already works at {branchName}. To add a brand-new person, use
          Add employee.
        </p>
      ) : null}

      {ready && candidates.length > 0 ? (
        <>
          <div className="relative mb-3">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input
              aria-label="Find a person"
              placeholder="Find by name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ps-10"
            />
          </div>
          {visible.length === 0 ? (
            <p className="mb-3 text-sm text-muted">No one matches that name.</p>
          ) : (
            <ul className="mb-4 max-h-56 space-y-2 overflow-y-auto">
              {visible.map((m) => (
                <li key={m.userId}>
                  <label className="flex min-h-touch cursor-pointer items-center gap-2 rounded-control border border-line px-3 py-2">
                    <input
                      type="radio"
                      name="add-existing-member"
                      className="h-5 w-5"
                      checked={userId === m.userId}
                      onChange={() => setUserId(m.userId)}
                    />
                    <span className="font-medium">{memberLabel(m)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}

          <div className="mb-2">
            <p className="mb-1 text-label text-ink">Job at {branchName}</p>
            <div>
              {branchRoles.length === 0 ? (
                <p className="text-sm text-muted">
                  No branch jobs are set up yet. Ask the owner to create a job first.
                </p>
              ) : null}
              <ul className="space-y-2">
                {branchRoles.map((r) => {
                  const locked = !canAssignRole(r.permissions, myPermissions);
                  return (
                    <li key={r.id}>
                      <label className="flex min-h-touch cursor-pointer items-start gap-2 rounded-control border border-line px-3 py-2">
                        <input
                          type="radio"
                          name="add-existing-role"
                          className="mt-1 h-5 w-5"
                          disabled={locked}
                          checked={roleId === r.id}
                          onChange={() => setRoleId(r.id)}
                        />
                        <span>
                          <span className="font-medium">{roleLabel(r.name)}</span>
                          {locked ? (
                            <span className="text-sm text-muted"> (more than you may give)</span>
                          ) : null}
                          {roleDescription(r) ? (
                            <span className="block text-sm text-muted">{roleDescription(r)}</span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </>
      ) : null}

      {usage.isSuccess && usageState === "available" && usage.data?.limit != null ? (
        <p className="mb-3 text-sm text-muted">
          {usage.data.used} of {usage.data.limit} employees at {branchName} on your plan.
        </p>
      ) : null}
      {usageBlocked ? (
        <p
          className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <span>
            {usageState === "not-configured"
              ? `Employees are not set up on your plan for ${branchName} yet, so nobody can be added here. Ask the owner about the plan under Plan & bills.`
              : `Your employee limit for ${branchName} has been reached, so nobody can be added here. Deactivate an employee at this branch, or ask the owner about a plan with more employees.`}
          </span>
        </p>
      ) : null}

    </Dialog>
  );
}

import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Plus, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  SuccessNote,
  problemMessage,
} from "@/components/shared";
import { PERM } from "@/lib/permissions";
import { roleLabel } from "@/lib/rolePresentation";
import { useBranch } from "@/lib/branch/BranchContext";
import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { employeeApi, teamApi, type EmployeeDto, type EmployeeUsageDto } from "./api";
import { AddEmployeeDialog, ActivationShareStep, type AddableBranch } from "./AddEmployeeFlow";
import { AddExistingMemberDialog } from "./AddExistingMemberDialog";
import { ChangeBranchRolesDialog } from "./BranchStaff";
import {
  canAddEmployee,
  canAddEmployeeAtBranch,
  canAddExistingMemberToBranch,
  canChangeBranchJob,
  canChangeEmployeeBranchJob,
  canManageMembers,
  canOfferAssignmentManagingRoleOnChange,
  canRemoveFromBranch,
  employeeActionAccess,
  employeeActorAccess,
  employeeEditPayload,
  employeeStatusLabel,
  employeeStatusTone,
  employeeUsageState,
  employeeUsageSummary,
  filterEmployees,
  knownOwnerCount,
  memberLabel,
  mobileWithheld,
  offerableBranchRoles,
  validateEmployeeEdit,
  type EmployeeActorAccess,
} from "./model";

/**
 * Manage employees (D-154): per-branch plan usage, the composed employee
 * list, and the full lifecycle — Add employee, Edit, change branch/job,
 * Remove from branch, Remove employee, Deactivate, Activate, new
 * activation link. Actions are permission-true by level of access:
 * - Owner: everything, every branch.
 * - Business (store) manager: every branch, branch jobs only.
 * - Branch manager: own branch only; for an employee who also works at
 *   another branch they may only remove them from their own branch —
 *   Edit / Deactivate stay with the owner or store manager and the screen
 *   says so in plain words. Whole-business Remove employee is never shown
 *   to a branch manager (backend: tenant members+assignments pair only).
 * Action visibility comes from the permission matrix in model.ts
 * (employeeActionAccess); the backend enforces the same rules.
 * In a branch's Employees tab (fixedBranchId) a branch manager also
 * gets Add existing employee (UX-034): staff someone who already works
 * in the business at their own branch only. Owner / store manager
 * screens are unchanged — they reach everyone through the full list.
 */
export function EmployeesSection({
  tenantId,
  fixedBranchId,
  fixedBranchName,
  canAssignWholeBusiness = false,
  onAssignWholeBusiness,
}: {
  tenantId: string;
  fixedBranchId?: string;
  fixedBranchName?: string;
  /** Whole-business jobs are the owner's alone (levels of access). */
  canAssignWholeBusiness?: boolean;
  onAssignWholeBusiness?: (userId: string, name: string) => void;
}) {
  const branchCtx = useBranch();
  const { access, canTenant, canInBranch } = usePermissions();
  const { user: me } = useTenantSession();
  const queryClient = useQueryClient();

  const canReadTenant = canTenant(PERM.tenantsMembersRead);
  const actor = employeeActorAccess(access);
  const callerIsOwner = actor.isOwner;

  const branches: AddableBranch[] = fixedBranchId
    ? [{ branchId: fixedBranchId, name: fixedBranchName ?? "Branch" }]
    : branchCtx.branches.map((b) => ({ branchId: b.branchId, name: b.name }));
  const readableBranches = branches.filter(
    (b) => canReadTenant || canInBranch(PERM.accessAssignmentsRead, b.branchId),
  );
  // Adding an employee: tenant level (members + assignments) or branch
  // manager of that branch — a tenant grant alone is not branch level, so
  // unioning tenant permissions here offered a dead Add flow. (Branch-job
  // changes are assignments.manage tenant-or-branch, decided per employee
  // in the detail dialog so peer managers are excluded.)
  const addableBranches = branches.filter((b) => canAddEmployeeAtBranch(actor, b.branchId));

  const [branchFilter, setBranchFilter] = useState<string>(
    fixedBranchId ?? branchCtx.selectedBranchId ?? "",
  );
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addExistingOpen, setAddExistingOpen] = useState(false);
  const [detailFor, setDetailFor] = useState<EmployeeDto | null>(null);

  // A branch-only manager always looks at one of their branches; the
  // whole-business list needs tenants.members.read.
  const effectiveBranchId = fixedBranchId
    ? fixedBranchId
    : canReadTenant
      ? branchFilter
      : readableBranches.some((b) => b.branchId === branchFilter)
        ? branchFilter
        : (readableBranches[0]?.branchId ?? "");
  const canReadList =
    !!tenantId &&
    (canReadTenant ||
      (!!effectiveBranchId && canInBranch(PERM.accessAssignmentsRead, effectiveBranchId)));

  const employees = useQuery({
    queryKey: ["tenants", tenantId, "employees", effectiveBranchId || "all"],
    queryFn: () => employeeApi.employees(tenantId, effectiveBranchId || undefined),
    enabled: canReadList,
    retry: false,
  });
  // Last-owner UI must never read the branch-filtered list (an owner at
  // another branch is invisible there). When a filter is on, read the
  // unfiltered list for the count; until it loads the count is unknown
  // and the server refusal decides.
  const unfilteredEmployees = useQuery({
    queryKey: ["tenants", tenantId, "employees", "all"],
    queryFn: () => employeeApi.employees(tenantId),
    enabled: !!tenantId && callerIsOwner && canReadTenant && !!effectiveBranchId,
    retry: false,
  });
  const usageBranches = effectiveBranchId
    ? branches.filter((b) => b.branchId === effectiveBranchId)
    : readableBranches.slice(0, 20);
  const usageQueries = useQueries({
    queries: usageBranches.map((b) => ({
      queryKey: ["access", "branch-employee-usage", b.branchId],
      queryFn: () => employeeApi.employeeUsage(b.branchId),
      enabled: canInBranch(PERM.accessAssignmentsRead, b.branchId),
      retry: false,
    })),
  });
  const filteredUsage = effectiveBranchId
    ? usageQueries[usageBranches.findIndex((b) => b.branchId === effectiveBranchId)]?.data
    : undefined;
  const addBlocked = !!effectiveBranchId && !!filteredUsage && !canAddEmployee(filteredUsage);
  const canAdd = addableBranches.length > 0;
  // Branch tab only, and only for a caller who cannot already reach
  // every employee (branch manager / assignments delegate) — the
  // picker is for this one branch, never a branch chooser.
  const canAddExisting =
    !!fixedBranchId && canAddExistingMemberToBranch(actor, fixedBranchId);
  const canSeePlan = canTenant(PERM.subscriptionView);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "employees"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "branch-employee-usage"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "branch-staff"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "assignable-members"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "my-branches"] });
    await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "members"] });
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

  const allEmployees = employees.data ?? [];
  const visible = filterEmployees(allEmployees, search);
  const ownerCount = effectiveBranchId
    ? knownOwnerCount(unfilteredEmployees.data)
    : knownOwnerCount(employees.data);

  if (!canReadTenant && readableBranches.length === 0 && !branchCtx.isLoading) {
    return (
      <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Employees">
        <EmptyState
          title="You cannot see employees"
          body="Your job does not include looking at employees. Ask the owner if you need this."
        />
      </section>
    );
  }

  return (
    <section className="mb-6 rounded-card border border-line bg-surface p-4" aria-label="Employees">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Users className="h-5 w-5 text-brand" aria-hidden /> Employees
          {fixedBranchName ? ` at ${fixedBranchName}` : ""}
        </h2>
        <span className="flex flex-wrap gap-2">
          {canAddExisting ? (
            <Button
              size="sm"
              variant="outline"
              disabled={addBlocked}
              onClick={() => setAddExistingOpen(true)}
              title={
                addBlocked ? "The employee limit for this branch has been reached" : undefined
              }
            >
              <Plus className="h-4 w-4" aria-hidden /> Add existing employee
            </Button>
          ) : null}
          {canAdd ? (
            <Button
              size="sm"
              disabled={addBlocked}
              onClick={() => setAddOpen(true)}
              title={
                addBlocked ? "The employee limit for this branch has been reached" : undefined
              }
            >
              <Plus className="h-4 w-4" aria-hidden /> Add employee
            </Button>
          ) : null}
        </span>
      </div>
      {addBlocked ? (
        <p className="mb-3 text-sm font-medium text-warning" role="note">
          You cannot add an employee at this branch right now — see the limit below.
        </p>
      ) : null}
      {msg ? (
        <div className="mb-3">
          <SuccessNote>{msg}</SuccessNote>
        </div>
      ) : null}
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}

      <EmployeeTutorial />

      {!fixedBranchId && branches.length > 1 ? (
        <div className="mb-3 flex flex-wrap gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input
              aria-label="Find an employee"
              placeholder="Find by name, email or mobile…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ps-10"
            />
          </div>
          <Select
            aria-label="Show employees at one branch"
            value={effectiveBranchId}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="max-w-[220px]"
          >
            {canReadTenant ? <option value="">All branches</option> : null}
            {readableBranches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <div className="relative mb-3">
          <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
          <Input
            aria-label="Find an employee"
            placeholder="Find by name, email or mobile…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ps-10"
          />
        </div>
      )}

      <div className="mb-4 space-y-3">
        {usageBranches.map((b, i) => (
          <EmployeeUsageCard
            key={b.branchId}
            branchName={b.name}
            usage={usageQueries[i]?.data}
            isLoading={usageQueries[i]?.isLoading ?? false}
            isError={usageQueries[i]?.isError ?? false}
            canSeePlan={canSeePlan}
          />
        ))}
      </div>

      {employees.isLoading || branchCtx.isLoading ? <SkeletonPage /> : null}
      {employees.isError ? (
        <ErrorState
          message={problemMessage(employees.error)}
          onRetry={() => void employees.refetch()}
        />
      ) : null}
      {employees.isSuccess && allEmployees.length === 0 ? (
        <EmptyState
          title="No employees yet"
          body={
            canAddExisting
              ? "Add a new employee, or add someone who already works in this business to this branch."
              : canAdd
                ? "Add your first employee. You will get a link to share so they can set their password."
                : "When employees are added, they will show here."
          }
        />
      ) : null}
      {employees.isSuccess && allEmployees.length > 0 && visible.length === 0 ? (
        <EmptyState title="No employee matches" body="Try a different name, email or mobile." />
      ) : null}

      <ul className="space-y-3">
        {visible.map((employee) => (
          <EmployeeCard
            key={employee.userId}
            employee={employee}
            isMe={!!me && me.id === employee.userId}
            tenantId={tenantId}
            actor={actor}
            filteredBranchId={effectiveBranchId}
            onView={() => setDetailFor(employee)}
            run={run}
          />
        ))}
      </ul>

      {addExistingOpen && fixedBranchId ? (
        <AddExistingMemberDialog
          branchId={fixedBranchId}
          branchName={fixedBranchName ?? "this branch"}
          onClose={() => setAddExistingOpen(false)}
          onSaved={(ok) => {
            setAddExistingOpen(false);
            void run(async () => undefined, ok);
          }}
        />
      ) : null}

      {addOpen ? (
        <AddEmployeeDialog
          tenantId={tenantId}
          branches={addableBranches}
          initialBranchId={effectiveBranchId || undefined}
          onClose={() => setAddOpen(false)}
          onFinished={(ok) => {
            setAddOpen(false);
            void run(async () => undefined, ok);
          }}
        />
      ) : null}

      {detailFor ? (
        <EmployeeDetailDialog
          employee={allEmployees.find((e) => e.userId === detailFor.userId) ?? detailFor}
          tenantId={tenantId}
          isMe={!!me && me.id === detailFor.userId}
          actor={actor}
          callerIsOwner={callerIsOwner}
          ownerCount={ownerCount}
          allBranches={branches}
          canAssignWholeBusiness={canAssignWholeBusiness}
          onAssignWholeBusiness={onAssignWholeBusiness}
          run={run}
          onClose={() => setDetailFor(null)}
        />
      ) : null}
    </section>
  );
}

const MULTI_BRANCH_NOTE =
  "Also works at another branch. Only the owner or store manager can edit, deactivate or remove them — you can remove them from your branch.";

/** Plain words for a peer manager the caller may not manage (the
 *  buttons are hidden because the backend would refuse them). */
function peerManagerNote(employee: EmployeeDto): string {
  return employee.isTenantPeerManager
    ? "This person is also a store manager. Only the owner can edit, deactivate or remove them."
    : "This person is also a branch manager. Only the owner or store manager can edit, deactivate or remove them.";
}

function EmployeeCard({
  employee,
  isMe,
  tenantId,
  actor,
  filteredBranchId,
  onView,
  run,
}: {
  employee: EmployeeDto;
  isMe: boolean;
  tenantId: string;
  actor: EmployeeActorAccess;
  filteredBranchId: string;
  onView: () => void;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const name = memberLabel(employee);
  const access = employeeActionAccess(actor, employee, isMe);
  const [confirm, setConfirm] = useState<"deactivate" | "remove" | "remove-branch" | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [activateOpen, setActivateOpen] = useState(false);
  const filteredBranch = employee.branches.find((b) => b.branchId === filteredBranchId);
  const canRemoveFromFilteredBranch =
    !!filteredBranch && canRemoveFromBranch(actor, employee, filteredBranch.branchId);

  return (
    <li className="rounded-card border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="font-semibold">{name}</span>{" "}
          {isMe ? <Badge tone="info">You</Badge> : null}{" "}
          {employee.isOwner ? <Badge tone="brand">Owner</Badge> : null}{" "}
          <Badge tone={employeeStatusTone(employee.status)}>
            {employeeStatusLabel(employee.status)}
          </Badge>
          {employee.email || employee.mobile ? (
            <span className="block text-sm text-muted">
              {[employee.email, employee.mobile].filter(Boolean).join(" · ")}
            </span>
          ) : null}
        </span>
        <Button size="sm" variant="outline" onClick={onView}>
          View
        </Button>
      </div>
      {employee.branches.length > 0 ? (
        employee.branches.map((b) => (
          <span key={b.branchId} className="mt-1 flex flex-wrap items-center gap-1">
            <span className="text-sm text-muted">{b.branchName}:</span>
            {b.roles.length > 0 ? (
              b.roles.map((r) => <Badge key={r.id}>{roleLabel(r.name)}</Badge>)
            ) : (
              <span className="text-sm text-warning">no job at this branch yet</span>
            )}
          </span>
        ))
      ) : (
        <span className="mt-1 block text-sm text-warning">
          {employee.status === "suspended"
            ? "Deactivated — they cannot sign in to this business."
            : "No branch yet — give them a branch and job so they can work."}
        </span>
      )}
      {access.showMultiBranchNote ? (
        <p className="mt-2 text-sm text-muted" role="note">
          {MULTI_BRANCH_NOTE}
        </p>
      ) : null}
      {access.showPeerManagerNote ? (
        <p className="mt-2 text-sm text-muted" role="note">
          {peerManagerNote(employee)}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {access.canEdit ? (
          <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
            Edit
          </Button>
        ) : null}
        {access.canReissueActivationLink ? (
          <Button size="sm" variant="outline" onClick={() => setLinkOpen(true)}>
            New activation link
          </Button>
        ) : null}
        {canRemoveFromFilteredBranch ? (
          <Button size="sm" variant="outline" onClick={() => setConfirm("remove-branch")}>
            Remove from branch
          </Button>
        ) : null}
        {access.canReactivate ? (
          <Button size="sm" onClick={() => setActivateOpen(true)}>
            Activate
          </Button>
        ) : null}
        {access.canDeactivate ? (
          <Button size="sm" variant="ghost" onClick={() => setConfirm("deactivate")}>
            Deactivate
          </Button>
        ) : null}
        {access.canRemoveEmployee ? (
          <Button size="sm" variant="ghost" onClick={() => setConfirm("remove")}>
            Remove employee
          </Button>
        ) : null}
      </div>

      {editOpen ? (
        <EditEmployeeDialog
          tenantId={tenantId}
          employee={employee}
          run={run}
          onClose={() => setEditOpen(false)}
        />
      ) : null}
      {linkOpen ? (
        <ReissueLinkDialog
          tenantId={tenantId}
          employee={employee}
          onClose={() => setLinkOpen(false)}
        />
      ) : null}
      {activateOpen ? (
        <ActivateEmployeeDialog
          tenantId={tenantId}
          employee={employee}
          run={run}
          onClose={() => setActivateOpen(false)}
        />
      ) : null}
      <ConfirmDialog
        open={confirm === "deactivate"}
        title={`Deactivate ${name}?`}
        body="They will not be able to sign in to this business, and their branch jobs will be taken away. Their past work stays in your records. You can activate them again later and give them a branch and job again."
        confirmLabel="Deactivate"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(
            () => employeeApi.deactivateEmployee(tenantId, employee.userId),
            `${name} was deactivated.`,
          );
        }}
      />
      <ConfirmDialog
        open={confirm === "remove"}
        title={`Remove ${name} from this business?`}
        body="They will be removed from this business and all its branches. Their login account itself remains — they can still sign in to other businesses, and you can add them again later."
        confirmLabel="Remove employee"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(
            () => employeeApi.removeEmployee(tenantId, employee.userId),
            `${name} was removed from this business.`,
          );
        }}
      />
      <ConfirmDialog
        open={confirm === "remove-branch"}
        title={`Remove ${name} from ${filteredBranch?.branchName ?? "this branch"}?`}
        body={
          employee.branches.length > 1
            ? `They will no longer work at ${filteredBranch?.branchName ?? "this branch"}. They stay in the business and keep working at their other branch.`
            : `They will no longer work at ${filteredBranch?.branchName ?? "this branch"} and will have no branch job. They stay in the business until the owner or store manager deactivates or removes them.`
        }
        confirmLabel="Remove from branch"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          if (filteredBranch)
            void run(
              () => teamApi.setBranchUserRoles(filteredBranch.branchId, employee.userId, []),
              `${name} was removed from ${filteredBranch.branchName}.`,
            );
        }}
      />
    </li>
  );
}

/** Per-branch usage card: Active / Allowed / Available, mirroring the
 *  Branches page limit wording. Numbers come from the backend only. */
export function EmployeeUsageCard({
  branchName,
  usage,
  isLoading,
  isError,
  canSeePlan,
}: {
  branchName: string;
  usage?: EmployeeUsageDto;
  isLoading: boolean;
  isError: boolean;
  canSeePlan: boolean;
}) {
  const summary = employeeUsageSummary(usage);
  const state = employeeUsageState(usage);
  const planLink = canSeePlan ? (
    <Link className="font-semibold text-brand underline" to="/app/subscription">
      See Plan &amp; bills
    </Link>
  ) : (
    <span>Ask the owner about the plan.</span>
  );
  return (
    <div
      className="rounded-card border border-line bg-warm p-4"
      aria-label={`Employees at ${branchName}`}
    >
      <p className="mb-2 font-semibold">{branchName} — employees on your plan</p>
      {isLoading ? <p className="text-sm text-muted">Loading employee limit…</p> : null}
      {isError ? (
        <p className="text-sm text-muted">
          The employee limit could not load. You can still try to add an employee — if the limit is
          reached, we will tell you.
        </p>
      ) : null}
      {usage ? (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            {(
              [
                ["Active", summary.active],
                ["Allowed", summary.allowed],
                ["Available", summary.available],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-control bg-surface px-2 py-3">
                <p className="text-xl font-bold">{value}</p>
                <p className="text-xs font-medium text-muted">{label}</p>
              </div>
            ))}
          </div>
          {state === "unlimited" ? (
            <p className="mt-2 text-sm text-muted">
              No employee limit on your plan for this branch.
            </p>
          ) : null}
          {state === "not-configured" ? (
            <p
              className="mt-2 flex items-start gap-2 text-sm font-medium text-warning"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Employees are not set up on your plan for this branch yet, so nobody can be added
                here. {planLink}
              </span>
            </p>
          ) : null}
          {state === "limit-reached" ? (
            <p
              className="mt-2 flex items-start gap-2 text-sm font-medium text-warning"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Your employee limit for this branch has been reached. Deactivate an employee at this
                branch, or choose a plan with more employees. {planLink}
              </span>
            </p>
          ) : null}
          {state === "over-limit" ? (
            <p
              className="mt-2 flex items-start gap-2 text-sm font-medium text-warning"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Your plan now allows fewer employees than this branch has. Your employees keep
                working — nobody was removed — but you cannot add more until you upgrade. {planLink}
              </span>
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** Visual tutorial: four numbered steps, then tap-to-open help sections. */
export function EmployeeTutorial() {
  const steps = [
    [
      "Add employee",
      "Choose the branch, write their name, email and mobile, and choose their job.",
    ],
    ["Share the link", "Copy the activation link or send it on WhatsApp. It is shown only once."],
    ["They set a password", "They open the link and choose their own password."],
    ["They can work", "They sign in with their email or mobile and start at their branch."],
  ] as const;
  const sections: [string, string][] = [
    [
      "How to change a branch or job",
      "Open View on the employee. Use Change job to change what they do at a branch, Add to another branch to let them work at one more branch, or Remove from branch to stop them working at one branch. They keep their other branches. A branch manager can also use Add existing employee on their branch's Employees tab to bring someone who already works in the business to their branch.",
    ],
    [
      "How to deactivate, activate or remove",
      "Deactivate stops them signing in to this business and takes away their branch jobs; Activate lets them back in and asks you to give them a branch and job again. Remove employee takes them out of this business completely — their login account itself remains.",
    ],
    [
      "Employee limits",
      "Each branch has an employee limit from your plan. The card above shows Active, Allowed and Available for the branch. When the limit is reached, deactivate someone at that branch or choose a bigger plan under Plan & bills. An employee who works at two branches counts at both.",
    ],
    [
      "Who can do what",
      "Owner: everything, at every branch. Store manager: employees at every branch, with branch jobs only. Branch manager: only their own branch, and only jobs that cannot give jobs to others — removing an employee from the whole business is for the owner or store manager; a branch manager can only remove them from their own branch. If an employee also works at another branch, editing or deactivating them is also for the owner or store manager.",
    ],
  ];
  return (
    <div className="mb-4">
      <ol
        className="grid grid-cols-2 gap-2 lg:grid-cols-4"
        aria-label="How adding an employee works"
      >
        {steps.map(([title, body], i) => (
          <li key={title} className="rounded-card border border-line p-3">
            <span
              className="mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-brand font-bold text-on-brand"
              aria-hidden
            >
              {i + 1}
            </span>
            <p className="font-semibold">{title}</p>
            <p className="text-sm text-muted">{body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-2 divide-y divide-line rounded-card border border-line">
        {sections.map(([title, body]) => (
          <details key={title} className="px-3">
            <summary className="flex min-h-touch cursor-pointer items-center font-medium">
              {title}
            </summary>
            <p className="pb-3 text-sm text-muted">{body}</p>
          </details>
        ))}
      </div>
    </div>
  );
}

function EditEmployeeDialog({
  tenantId,
  employee,
  run,
  onClose,
}: {
  tenantId: string;
  employee: EmployeeDto;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
  onClose: () => void;
}) {
  const [displayName, setDisplayName] = useState(employee.displayName ?? "");
  const [mobile, setMobile] = useState(employee.mobile ?? "");
  const [errors, setErrors] = useState<{ displayName?: string; mobile?: string }>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = memberLabel(employee);
  return (
    <Dialog open onClose={onClose} title={`Edit ${name}`}>
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      <Field label="Full name" htmlFor="edit-employee-name" error={errors.displayName}>
        <Input
          id="edit-employee-name"
          value={displayName}
          maxLength={200}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </Field>
      {mobileWithheld(employee) ? (
        <Field
          label="Mobile number"
          htmlFor="edit-employee-mobile"
          helper="Their mobile number is not shown to you, so it will not change. Only their name will be saved."
        >
          <Input id="edit-employee-mobile" value="Not shown" disabled readOnly />
        </Field>
      ) : (
        <Field
          label="Mobile number"
          htmlFor="edit-employee-mobile"
          helper="Pakistani mobile, like 0300 1234567."
          error={errors.mobile}
        >
          <Input
            id="edit-employee-mobile"
            type="tel"
            inputMode="tel"
            value={mobile}
            maxLength={50}
            onChange={(e) => setMobile(e.target.value)}
          />
        </Field>
      )}
      <p className="mb-3 text-sm text-muted">
        Email ({employee.email ?? "not shown"}) is used to sign in and cannot be changed here.
      </p>
      <Button
        className="w-full"
        disabled={busy}
        onClick={() => {
          const found = validateEmployeeEdit(employee, { displayName, mobile });
          setErrors(found);
          if (found.displayName || found.mobile) return;
          setBusy(true);
          setErr(null);
          void employeeApi
            .updateEmployee(
              tenantId,
              employee.userId,
              employeeEditPayload(employee, { displayName, mobile }),
            )
            .then(async () => {
              onClose();
              await run(async () => undefined, "Employee details saved.");
            })
            .catch((e: unknown) => setErr(problemMessage(e)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Please wait…" : "Save changes"}
      </Button>
    </Dialog>
  );
}

function ReissueLinkDialog({
  tenantId,
  employee,
  onClose,
}: {
  tenantId: string;
  employee: EmployeeDto;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<{ token: string; expiresAt: string | null } | null>(null);
  const name = memberLabel(employee);
  return (
    <Dialog open onClose={onClose} title="New activation link" wide>
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {link ? (
        <ActivationShareStep
          name={name}
          mobile={employee.mobile}
          token={link.token}
          expiresAt={link.expiresAt}
          onDone={onClose}
        />
      ) : (
        <div>
          <p className="mb-4 text-sm text-muted">
            Make a new activation link for {name}? Any older link will stop working. The new link is
            shown only once — copy it or send it on WhatsApp straight away.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>
              Go back
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setErr(null);
                void employeeApi
                  .reissueActivationLink(tenantId, employee.userId)
                  .then((res) =>
                    setLink({ token: res.activationToken, expiresAt: res.activationExpiresAt }),
                  )
                  .catch((e: unknown) => setErr(problemMessage(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Please wait…" : "Make new link"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** Activate = reactivate, then immediately prompt for a branch and job
 *  (deactivation took their jobs away; they are not restored by itself).
 *  The seat check runs on the assignment, so a full branch refuses here
 *  with the limit wording and the employee stays activated, unassigned. */
function ActivateEmployeeDialog({
  tenantId,
  employee,
  run,
  onClose,
}: {
  tenantId: string;
  employee: EmployeeDto;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
  onClose: () => void;
}) {
  const branchCtx = useBranch();
  const { access } = usePermissions();
  const actor = employeeActorAccess(access);
  const [stage, setStage] = useState<"confirm" | "assign">("confirm");
  const [branchId, setBranchId] = useState("");
  const [roleId, setRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = memberLabel(employee);
  const assignableBranches = branchCtx.branches.filter((b) =>
    canChangeBranchJob(actor, b.branchId),
  );
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    enabled: !!branchId && stage === "assign",
    retry: false,
  });
  const usage = useQuery({
    queryKey: ["access", "branch-employee-usage", branchId],
    queryFn: () => employeeApi.employeeUsage(branchId),
    enabled: !!branchId && stage === "assign",
    retry: false,
  });
  const branchRoles = offerableBranchRoles(roles.data ?? [], {
    canOfferAssignmentManaging: canOfferAssignmentManagingRoleOnChange(actor),
  });
  const usageBlocked = usage.isSuccess && !canAddEmployee(usage.data);
  const branchName = assignableBranches.find((b) => b.branchId === branchId)?.name;

  return (
    <Dialog open onClose={onClose} title={`Activate ${name}`} wide>
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {stage === "confirm" ? (
        <div>
          <p className="mb-4 text-sm text-muted">
            {name} will be able to sign in to this business again. Their old branch jobs were taken
            away when they were deactivated, so next you will choose their branch and job.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>
              Go back
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setErr(null);
                void employeeApi
                  .reactivateEmployee(tenantId, employee.userId)
                  .then(() => setStage("assign"))
                  .catch((e: unknown) => setErr(problemMessage(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Please wait…" : "Activate"}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <p className="mb-3 font-semibold">
            {name} is activated. Which branch and job should they have?
          </p>
          <Field label="Branch" htmlFor="activate-branch">
            <Select
              id="activate-branch"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setRoleId("");
              }}
            >
              <option value="">Choose a branch…</option>
              {assignableBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          {branchId ? (
            <Field label={`Job at ${branchName ?? "this branch"}`} htmlFor="activate-role">
              <Select id="activate-role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">Choose a job…</option>
                {branchRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {roleLabel(r.name)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {roles.isError ? (
            <div className="mb-3">
              <ErrorState
                message={problemMessage(roles.error)}
                onRetry={() => void roles.refetch()}
              />
            </div>
          ) : null}
          {usageBlocked ? (
            <p className="mb-3 text-sm font-medium text-warning" role="alert">
              Your employee limit for this branch has been reached, so {name} cannot be given a job
              there yet. Choose another branch, or finish now and give them a job later.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                onClose();
                void run(
                  async () => undefined,
                  `${name} was activated. Give them a branch and job when you are ready.`,
                );
              }}
            >
              Finish without a job
            </Button>
            <Button
              className="flex-1"
              disabled={busy || !branchId || !roleId || usageBlocked}
              onClick={() => {
                setBusy(true);
                setErr(null);
                void teamApi
                  .setBranchUserRoles(branchId, employee.userId, [roleId])
                  .then(async () => {
                    onClose();
                    await run(
                      async () => undefined,
                      `${name} was activated and can work at ${branchName ?? "the branch"}.`,
                    );
                  })
                  .catch((e: unknown) => setErr(problemMessage(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Please wait…" : "Save branch and job"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function EmployeeDetailDialog({
  employee,
  tenantId,
  isMe,
  actor,
  callerIsOwner,
  ownerCount,
  allBranches,
  canAssignWholeBusiness,
  onAssignWholeBusiness,
  run,
  onClose,
}: {
  employee: EmployeeDto;
  tenantId: string;
  isMe: boolean;
  actor: EmployeeActorAccess;
  callerIsOwner: boolean;
  /** From the unfiltered list only; null = unknown, server decides. */
  ownerCount: number | null;
  allBranches: AddableBranch[];
  canAssignWholeBusiness: boolean;
  onAssignWholeBusiness?: (userId: string, name: string) => void;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
  onClose: () => void;
}) {
  const name = memberLabel(employee);
  const access = employeeActionAccess(actor, employee, isMe);
  const [changeBranch, setChangeBranch] = useState<{
    branchId: string;
    branchName: string;
    roleIds: string[];
  } | null>(null);
  const [removeBranch, setRemoveBranch] = useState<{ branchId: string; branchName: string } | null>(
    null,
  );
  const [addBranchId, setAddBranchId] = useState("");
  const [ownerConfirm, setOwnerConfirm] = useState<boolean | null>(null);
  const otherBranches = allBranches.filter(
    (b) =>
      !employee.branches.some((x) => x.branchId === b.branchId) &&
      canChangeEmployeeBranchJob(actor, employee, b.branchId),
  );
  const addTarget = otherBranches.find((b) => b.branchId === addBranchId);

  return (
    <Dialog open onClose={onClose} title={name} wide>
      <p className="mb-1 text-sm text-muted">
        {[employee.email, employee.mobile].filter(Boolean).join(" · ") || "No contact shown"}
      </p>
      <p className="mb-4">
        <Badge tone={employeeStatusTone(employee.status)}>
          {employeeStatusLabel(employee.status)}
        </Badge>{" "}
        {employee.isOwner ? <Badge tone="brand">Owner</Badge> : null}{" "}
        {isMe ? <Badge tone="info">You</Badge> : null}
      </p>
      {access.showMultiBranchNote ? (
        <p className="mb-3 text-sm text-muted" role="note">
          {MULTI_BRANCH_NOTE}
        </p>
      ) : null}
      {access.showPeerManagerNote ? (
        <p className="mb-3 text-sm text-muted" role="note">
          {peerManagerNote(employee)}
        </p>
      ) : null}

      <h3 className="mb-2 font-semibold">Branch and job</h3>
      {employee.branches.length === 0 ? (
        <p className="mb-3 text-sm text-muted">No branch yet.</p>
      ) : (
        <ul className="mb-3 space-y-2">
          {employee.branches.map((b) => (
            <li
              key={b.branchId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2"
            >
              <span>
                <span className="font-medium">{b.branchName}</span>{" "}
                {b.roles.map((r) => (
                  <Badge key={r.id}>{roleLabel(r.name)}</Badge>
                ))}
                {b.roles.length === 0 ? (
                  <span className="text-sm text-warning">no job yet</span>
                ) : null}
              </span>
              {canChangeEmployeeBranchJob(actor, employee, b.branchId) ||
              canRemoveFromBranch(actor, employee, b.branchId) ? (
                <span className="flex flex-wrap gap-2">
                  {canChangeEmployeeBranchJob(actor, employee, b.branchId) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setChangeBranch({
                          branchId: b.branchId,
                          branchName: b.branchName,
                          roleIds: b.roles.map((r) => r.id),
                        })
                      }
                    >
                      Change job
                    </Button>
                  ) : null}
                  {canRemoveFromBranch(actor, employee, b.branchId) ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setRemoveBranch({ branchId: b.branchId, branchName: b.branchName })
                      }
                    >
                      Remove from branch
                    </Button>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {otherBranches.length > 0 && !employee.isOwner && employee.status !== "suspended" ? (
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Add to another branch" htmlFor="detail-add-branch">
              <Select
                id="detail-add-branch"
                value={addBranchId}
                onChange={(e) => setAddBranchId(e.target.value)}
              >
                <option value="">Choose a branch…</option>
                {otherBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Button
            variant="outline"
            disabled={!addTarget}
            onClick={() =>
              addTarget &&
              setChangeBranch({
                branchId: addTarget.branchId,
                branchName: addTarget.name,
                roleIds: [],
              })
            }
          >
            Choose job
          </Button>
        </div>
      ) : null}

      {callerIsOwner ? (
        <>
          <h3 className="mb-2 font-semibold">Owner powers</h3>
          <div className="flex flex-wrap items-center gap-2">
            {canAssignWholeBusiness && onAssignWholeBusiness && !employee.isOwner ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onAssignWholeBusiness(employee.userId, name)}
              >
                Whole-business jobs
              </Button>
            ) : null}
            {canManageMembers(actor) && !isMe && !(employee.isOwner && ownerCount === 1) ? (
              <Button size="sm" variant="ghost" onClick={() => setOwnerConfirm(!employee.isOwner)}>
                {employee.isOwner ? "Remove owner" : "Make owner"}
              </Button>
            ) : null}
            {employee.isOwner && ownerCount === 1 ? (
              <span className="text-sm text-muted">
                The last owner cannot be removed — make someone else an owner first.
              </span>
            ) : null}
          </div>
        </>
      ) : null}

      {changeBranch ? (
        <ChangeBranchRolesDialog
          branchId={changeBranch.branchId}
          branchName={changeBranch.branchName}
          userId={employee.userId}
          personName={name}
          currentRoleIds={changeBranch.roleIds}
          onClose={() => setChangeBranch(null)}
          onSaved={() => {
            setChangeBranch(null);
            void run(async () => undefined, "Job updated.");
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removeBranch !== null}
        title={`Remove ${name} from ${removeBranch?.branchName ?? "this branch"}?`}
        body={
          employee.branches.length > 1
            ? `They will no longer work at ${removeBranch?.branchName ?? "this branch"}. They stay in the business and keep working at their other branch.`
            : `They will no longer work at ${removeBranch?.branchName ?? "this branch"} and will have no branch job. They stay in the business until you deactivate or remove them.`
        }
        confirmLabel="Remove from branch"
        destructive
        onClose={() => setRemoveBranch(null)}
        onConfirm={() => {
          const target = removeBranch;
          setRemoveBranch(null);
          if (target)
            void run(
              () => teamApi.setBranchUserRoles(target.branchId, employee.userId, []),
              `${name} was removed from ${target.branchName}.`,
            );
        }}
      />
      <ConfirmDialog
        open={ownerConfirm !== null}
        title={ownerConfirm ? `Make ${name} an owner?` : `Remove owner from ${name}?`}
        body={
          ownerConfirm
            ? "An owner can do everything in the whole business, including adding and removing people and changing the plan and bills. Only do this for someone you fully trust."
            : "They will stay on the team with their jobs, but they will no longer have owner powers. The last owner cannot be removed — make someone else an owner first."
        }
        confirmLabel={ownerConfirm ? "Make owner" : "Remove owner"}
        destructive={!ownerConfirm}
        onClose={() => setOwnerConfirm(null)}
        onConfirm={() => {
          const makeOwner = ownerConfirm;
          setOwnerConfirm(null);
          if (makeOwner !== null)
            void run(
              () => teamApi.setOwner(tenantId, employee.userId, makeOwner),
              makeOwner ? `${name} is now an owner.` : "Owner removed.",
            );
        }}
      />
    </Dialog>
  );
}

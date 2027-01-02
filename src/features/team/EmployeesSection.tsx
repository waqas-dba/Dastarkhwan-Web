import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, KeyRound, Plus, Search, Users } from "lucide-react";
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
  problemMessage, SectionCard } from "@/components/shared";
import { PERM } from "@/lib/permissions";
import { roleLabel } from "@/lib/rolePresentation";
import { useBranch } from "@/lib/branch/BranchContext";
import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { employeeApi, teamApi, type EmployeeDto, type EmployeeUsageDto } from "./api";
import { AddEmployeeDialog, ActivationShareStep, type AddableBranch } from "./AddEmployeeFlow";
import { AddExistingMemberDialog } from "./AddExistingMemberDialog";
import { FilterChip, TeamPager } from "./TeamPager";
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
  employeeLimitNotSetUpMessage,
  employeeUsageState,
  employeeJobCounts,
  filterEmployees,
  initials,
  paginate,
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
  jobsSummary,
}: {
  tenantId: string;
  fixedBranchId?: string;
  fixedBranchName?: string;
  /** Whole-business jobs are the owner's alone (levels of access). */
  canAssignWholeBusiness?: boolean;
  onAssignWholeBusiness?: (userId: string, name: string) => void;
  /** Real job list for the Jobs summary card (from Roles, when readable). */
  jobsSummary?: { count: number; names: string[] } | null;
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
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "pending" | "suspended">("all");
  const [jobFilter, setJobFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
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
  // Tooltip must name the real block: "limit reached" is wrong when the
  // shop's current plan version carries no employee limit at all.
  const addBlockedTitle = !addBlocked
    ? undefined
    : employeeUsageState(filteredUsage) === "not-configured"
      ? "Employees per branch is not included in your shop's current plan"
      : "The employee limit for this branch has been reached";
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
  const visible = filterEmployees(allEmployees, search, { status: statusFilter, job: jobFilter });
  const paged = paginate(visible, page, perPage);
  const waiting = allEmployees.filter((e) => e.status === "pending").length;
  const working = allEmployees.filter((e) => e.status === "active").length;
  const turnedOff = allEmployees.filter((e) => e.status === "suspended").length;
  const jobCounts = employeeJobCounts(allEmployees);
  const derivedJobs = jobsSummary ?? (jobCounts.length
    ? { count: jobCounts.length, names: jobCounts.map((j) => j.job) } : null);
  const clearFilters = () => { setSearch(""); setStatusFilter("all"); setJobFilter("all"); setPage(1); };
  const filtersOn = !!search || statusFilter !== "all" || jobFilter !== "all";
  const ownerCount = effectiveBranchId
    ? knownOwnerCount(unfilteredEmployees.data)
    : knownOwnerCount(employees.data);

  if (!canReadTenant && readableBranches.length === 0 && !branchCtx.isLoading) {
    return (
      <SectionCard ariaLabel="Employees" className="mb-6">
        <EmptyState inCard
          kind="blocked" title="You cannot see employees"
          body="Your job does not include looking at employees. Ask the owner if you need this."
        />
      </SectionCard>
    );
  }

  return (
    <SectionCard ariaLabel="Employees" className="mb-6">
      <h2 className={fixedBranchName ? "mb-3 flex items-center gap-2 text-base font-semibold" : "sr-only"}>
        {fixedBranchName ? <Users className="h-5 w-5 text-brand" aria-hidden /> : null}
        Employees{fixedBranchName ? ` at ${fixedBranchName}` : ""}
      </h2>
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {waiting > 0 && employees.isSuccess ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm" role="note">
          <span className="min-w-0 flex-1">
            <b>{waiting} {waiting === 1 ? "person is" : "people are"} waiting to activate.</b>{" "}
            Send the link again if it expired — the old link stops working.
          </span>
          <Button size="sm" variant="outline" className="max-sm:w-full"
            onClick={() => { setStatusFilter("pending"); setPage(1); }}>Show them</Button>
        </div>
      ) : null}

      {/* Summary: People / Jobs / Seats per branch (prototype). Counts are
          from the complete scoped list + backend usage, never a page sum. */}
      <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-[1.2fr_1fr_1.6fr]">
        <div className="rounded-card border border-line p-3.5">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted">
            <Users className="h-4 w-4" aria-hidden /> People{!canReadTenant ? " · your branches" : ""}
          </p>
          <p className="mt-1 text-3xl font-extrabold leading-none text-brand-deep">
            {employees.isSuccess ? working + waiting : "—"}
          </p>
          <p className="mt-1.5 text-[13px] leading-snug text-muted">
            {employees.isSuccess
              ? `${working} working now · ${waiting} waiting to activate · ${turnedOff} turned off (seat freed)`
              : "Loading people…"}
          </p>
        </div>
        <div className="rounded-card border border-line p-3.5">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted">
            <KeyRound className="h-4 w-4" aria-hidden /> Jobs
          </p>
          <p className="mt-1 text-3xl font-extrabold leading-none text-brand-deep">{derivedJobs?.count ?? "—"}</p>
          <p className="mt-1.5 text-[13px] leading-snug text-muted">
            {derivedJobs ? `${derivedJobs.names.join(", ")}. Change what a job may do in Roles & access.` : "Jobs show here once people are added."}
          </p>
        </div>
        <div className="col-span-2 rounded-card border border-line p-3.5 lg:col-span-1">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted">
            <Users className="h-4 w-4" aria-hidden /> Seats per branch
          </p>
          <div className="mt-2 space-y-2.5">
            {usageBranches.map((b, i) => (
              <SeatMeter key={b.branchId} branchName={b.name} usage={usageQueries[i]?.data}
                isLoading={usageQueries[i]?.isLoading ?? false} isError={usageQueries[i]?.isError ?? false}
                canSeePlan={canSeePlan} />
            ))}
            {usageBranches.length === 0 ? <p className="text-[13px] text-muted">No branch seats to show.</p> : null}
            {!effectiveBranchId && readableBranches.length > usageBranches.length ? (
              <p className="text-[13px] text-muted">+{readableBranches.length - usageBranches.length} more branches — pick a branch below to see its seats.</p>
            ) : null}
          </div>
          <p className="mt-2 text-[13px] text-muted">Turning a person off frees their seat at once. Nothing is deleted.</p>
        </div>
      </div>
      {addBlocked ? (
        <p className="mb-3 text-sm font-medium text-warning" role="note">
          {addBlockedTitle}.{" "}
          {canSeePlan ? (
            <Link className="font-semibold text-brand underline" to="/app/subscription">See Plan &amp; bills</Link>
          ) : "Ask the owner about the plan."}
        </p>
      ) : null}

      {/* Tools: search / branch / status / Add person (prototype order;
          phone: search full, two selects side by side, Add full width). */}
      <div className="mb-2.5 grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:items-center">
        <div className="relative col-span-2 min-w-0 lg:min-w-52 lg:flex-1">
          <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input id="employeesSearch" aria-label="Search name, mobile or job"
            placeholder="Search name, mobile or job…" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="min-h-touch ps-10 lg:min-h-10" />
        </div>
        {!fixedBranchId && branches.length > 1 ? (
          <Select id="employeesBranch" aria-label="Show employees at" value={effectiveBranchId}
            onChange={(e) => { setBranchFilter(e.target.value); setPage(1); }}
            className="min-h-touch w-full min-w-0 lg:min-h-10 lg:w-auto">
            {canReadTenant ? <option value="">All branches</option> : null}
            {readableBranches.map((b) => <option key={b.branchId} value={b.branchId}>{b.name}</option>)}
          </Select>
        ) : null}
        <Select id="employeesStatus" aria-label="Any status" value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value as typeof statusFilter); setPage(1); }}
          className="min-h-touch w-full min-w-0 lg:min-h-10 lg:w-auto">
          <option value="all">Any status</option>
          <option value="active">Working</option>
          <option value="pending">Waiting to activate</option>
          <option value="suspended">Turned off</option>
        </Select>
        {canAddExisting && !addBlocked ? (
          <Button variant="outline" className="col-span-2 lg:col-span-1" onClick={() => setAddExistingOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Add existing employee
          </Button>
        ) : null}
        {canAdd && !addBlocked ? (
          <Button className="col-span-2 lg:col-span-1" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Add person
          </Button>
        ) : null}
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by job">
        <FilterChip active={jobFilter === "all"} count={allEmployees.length}
          onClick={() => { setJobFilter("all"); setPage(1); }}>All jobs</FilterChip>
        {jobCounts.map(({ job, count }) => (
          <FilterChip key={job} active={jobFilter === job} count={count}
            onClick={() => { setJobFilter(job); setPage(1); }}>{roleLabel(job)}</FilterChip>
        ))}
      </div>

      {employees.isLoading || branchCtx.isLoading ? <SkeletonPage /> : null}
      {employees.isError ? (
        <ErrorState message={problemMessage(employees.error)} onRetry={() => void employees.refetch()} />
      ) : null}
      {employees.isSuccess && allEmployees.length === 0 ? (
        <EmptyState kind="first-run" title="No employees yet"
          body={canAddExisting
            ? "Add a new employee, or add someone who already works in this business to this branch."
            : canAdd
              ? "Add your first employee. You will get a link to share so they can set their password."
              : "When employees are added, they will show here."} />
      ) : null}
      {employees.isSuccess && allEmployees.length > 0 && visible.length === 0 ? (
        <EmptyState kind="filtered" title="No one matches"
          body="Try a different search or clear the filters."
          action={<Button variant="outline" onClick={clearFilters}>Clear filters</Button>} />
      ) : null}

      {visible.length > 0 ? (
        <>
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line">
            {paged.rows.map((employee) => (
              <EmployeeCard key={employee.userId} employee={employee}
                isMe={!!me && me.id === employee.userId} tenantId={tenantId} actor={actor}
                filteredBranchId={effectiveBranchId} onView={() => setDetailFor(employee)} run={run} />
            ))}
          </ul>
          <TeamPager label="Employees pages" total={paged.total} page={paged.page} perPage={perPage}
            from={paged.from} to={paged.to} onPage={setPage}
            onPerPage={(n) => { setPerPage(n); setPage(1); }} />
          {filtersOn ? (
            <button type="button" onClick={clearFilters}
              className="mt-1 inline-flex min-h-touch items-center text-sm font-semibold text-brand lg:min-h-9">
              Clear filters
            </button>
          ) : null}
        </>
      ) : null}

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
    </SectionCard>
  );
}

const MULTI_BRANCH_NOTE =
  "Also works at another branch. Only the owner or store manager can edit them, stop their login or remove them — you can remove them from your branch.";

/** Plain words for a peer manager the caller may not manage (the
 *  buttons are hidden because the backend would refuse them). */
function peerManagerNote(employee: EmployeeDto): string {
  return employee.isTenantPeerManager
    ? "This person is also a store manager. Only the owner can edit them, stop their login or remove them."
    : "This person is also a branch manager. Only the owner or store manager can edit them, stop their login or remove them.";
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
  const [confirm, setConfirm] = useState<"deactivate" | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [activateOpen, setActivateOpen] = useState(false);
  void filteredBranchId;

  const subline = employee.branches.length > 0
    ? employee.branches.map((b) =>
        `${b.roles.length ? b.roles.map((r) => roleLabel(r.name)).join(", ") : "No job yet"} · ${b.branchName} branch`,
      ).join("; ") + (employee.mobile || employee.email ? ` · ${employee.mobile ?? employee.email}` : "")
    : employee.status === "suspended"
      ? "Turned off — they cannot sign in to this business."
      : "No branch yet — give them a branch and job so they can work.";
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 ${employee.status === "suspended" ? "opacity-60" : ""}`}>
      <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-badge bg-brand-soft text-sm font-extrabold text-brand-deep max-[360px]:h-9 max-[360px]:w-9">
        {initials(name)}
      </span>
      <span className="min-w-0 flex-1 basis-40">
        <button type="button" onClick={onView} aria-label={`View ${name}`}
          className="inline-flex min-h-touch flex-wrap items-center gap-x-1.5 gap-y-0.5 text-start font-semibold lg:min-h-0">
          <span className="break-words">{name}</span>
          {isMe ? <Badge tone="info">You</Badge> : null}
          {employee.isOwner ? <Badge tone="brand">Owner</Badge> : null}
          <Badge tone={employeeStatusTone(employee.status)}>{employeeStatusLabel(employee.status)}</Badge>
        </button>
        <span className="block break-words text-[13px] leading-snug text-muted">{subline}</span>
        {access.showMultiBranchNote ? <span className="block text-[13px] text-muted" role="note">{MULTI_BRANCH_NOTE}</span> : null}
        {access.showPeerManagerNote ? <span className="block text-[13px] text-muted" role="note">{peerManagerNote(employee)}</span> : null}
      </span>
      <span className="flex flex-wrap gap-1.5 max-lg:basis-full max-lg:[&>button]:flex-1 lg:justify-end">
        {access.canReissueActivationLink ? (
          <Button size="sm" variant="outline" onClick={() => setLinkOpen(true)}>Send link</Button>
        ) : null}
        {employee.status !== "suspended" && !employee.isOwner ? (
          <Button size="sm" variant="outline" onClick={onView}>Change job</Button>
        ) : null}
        {access.canReactivate ? (
          <Button size="sm" variant="outline" onClick={() => setActivateOpen(true)}>Turn back on</Button>
        ) : null}
        {access.canDeactivate ? (
          <Button size="sm" variant="outlineDanger" onClick={() => setConfirm("deactivate")}>Turn off</Button>
        ) : null}
      </span>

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
        title={`Stop ${name}’s login?`}
        body="They will not be able to sign in to this business, and their branch jobs will be taken away. This frees their seat in your plan. Their past work stays in your records. You can turn their login on again later and give them a branch and job again."
        confirmLabel="Stop login"
        destructive
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(
            () => employeeApi.deactivateEmployee(tenantId, employee.userId),
            `${name}’s login was stopped.`,
          );
        }}
      />
    </li>
  );
}

/** Seats meter for one branch (prototype): "Main — 2 of 5 seats" + bar.
 *  Numbers/limit come from the backend only (Basic = 5/branch arrives as
 *  limit 5; unconfigured stays fail-closed wording, never unlimited). */
function SeatMeter({
  branchName, usage, isLoading, isError, canSeePlan,
}: {
  branchName: string; usage?: EmployeeUsageDto; isLoading: boolean; isError: boolean; canSeePlan: boolean;
}) {
  const state = employeeUsageState(usage);
  const planLink = canSeePlan ? (
    <Link className="font-semibold text-brand underline" to="/app/subscription">See Plan &amp; bills</Link>
  ) : <span>Ask the owner about the plan.</span>;
  if (isLoading) return <p className="text-[13px] text-muted">{branchName} — loading seats…</p>;
  if (isError || !usage) return (
    <p className="text-[13px] text-muted">{branchName} — seats could not load. You can still try to add a person; if the limit is reached, we will tell you.</p>
  );
  const label = state === "unlimited"
    ? `${usage.used} people · no seat limit`
    : state === "not-configured"
      ? `${usage.used} people · seats not set up`
      : `${usage.used} of ${usage.limit} seats${state === "over-limit" ? " — over limit, people keep working" : state === "limit-reached" ? " — full" : ""}`;
  const pct = usage.limit ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 0;
  return (
    <div aria-label={`Employees at ${branchName}`}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
        <span className="min-w-0 break-words">{branchName}</span>
        <b className="shrink-0 text-end">{label}</b>
      </div>
      {state !== "unlimited" && state !== "not-configured" ? (
        <div className="h-2 overflow-hidden rounded-badge bg-warm" role="progressbar"
          aria-label={`${branchName} seats`} aria-valuenow={usage.used} aria-valuemin={0} aria-valuemax={usage.limit ?? undefined}>
          <div className={`h-full rounded-badge ${state === "over-limit" || state === "limit-reached" ? "bg-danger" : usage.limit && usage.used >= usage.limit - 1 ? "bg-accent" : "bg-brand"}`}
            style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {state === "not-configured" ? (
        <p className="mt-1 flex items-start gap-1.5 text-[13px] font-medium text-warning" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{employeeLimitNotSetUpMessage("this branch")} {planLink}</span>
        </p>
      ) : null}
      {state === "limit-reached" ? (
        <p className="mt-1 text-[13px] font-medium text-warning" role="alert">
          Your employee limit for this branch has been reached. Turn a person off at this branch, or see Plan &amp; bills for a plan with more employees. {planLink}
        </p>
      ) : null}
      {state === "over-limit" ? (
        <p className="mt-1 text-[13px] font-medium text-warning" role="alert">
          Your plan now allows fewer employees than this branch has. Your employees keep working — nobody was removed — but you cannot add more until you choose a bigger plan. {planLink}
        </p>
      ) : null}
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
    <Dialog open onClose={onClose} title={`Edit ${name}`}
        footer={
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
        }
      >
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
    <Dialog open onClose={onClose} title="New set-password link" wide

      footer={link ? undefined : (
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
      )}
      >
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
            Make a new set-password link for {name}? Any older link will stop working. The new link is
            shown only once — copy it or send it on WhatsApp straight away.
          </p>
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
    <Dialog open onClose={onClose} title={`Turn ${name}’s login on`} wide

      footer={stage === "confirm" ? (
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
              {busy ? "Please wait…" : "Turn login on"}
            </Button>
          </div>
      ) : (
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                onClose();
                void run(
                  async () => undefined,
                  `${name}’s login is on. Give them a branch and job when you are ready.`,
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
                      `${name}’s login is on and they can work at ${branchName ?? "the branch"}.`,
                    );
                  })
                  .catch((e: unknown) => setErr(problemMessage(e)))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Please wait…" : "Save branch and job"}
            </Button>
          </div>
      )}
      >
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}
      {stage === "confirm" ? (
        <div>
          <p className="mb-4 text-sm text-muted">
            {name} will be able to sign in to this business again. Their old branch jobs were taken
            away when their login was stopped, so next you will choose their branch and job.
          </p>
        </div>
      ) : (
        <div>
          <p className="mb-3 font-semibold">
            {name}’s login is on. Which branch and job should they have?
          </p>
          <Field label="Branch for this job" htmlFor="activate-branch" helper="They will work at this branch.">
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
  const [editOpen, setEditOpen] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(false);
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

      {access.canEdit || access.canRemoveEmployee ? (
        <div className="mb-4 flex flex-wrap gap-2">
          {access.canEdit ? <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>Edit</Button> : null}
          {access.canRemoveEmployee ? <Button size="sm" variant="outlineDanger" onClick={() => setRemoveConfirm(true)}>Remove employee</Button> : null}
        </div>
      ) : null}
      {editOpen ? (
        <EditEmployeeDialog tenantId={tenantId} employee={employee} run={run} onClose={() => setEditOpen(false)} />
      ) : null}
      <ConfirmDialog open={removeConfirm}
        title={`Remove ${name} from this business?`}
        body="They will be removed from this business and all its branches. Their login account itself remains — they can still sign in to other businesses, and you can add them again later."
        confirmLabel="Remove employee" destructive
        onClose={() => setRemoveConfirm(false)}
        onConfirm={() => { setRemoveConfirm(false); onClose();
          void run(() => employeeApi.removeEmployee(tenantId, employee.userId), `${name} was removed from this business.`); }} />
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
            : `They will no longer work at ${removeBranch?.branchName ?? "this branch"} and will have no branch job. They stay in the business until you stop their login or remove them.`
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

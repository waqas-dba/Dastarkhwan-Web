import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Users } from "lucide-react";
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
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import { usePermissions } from "@/lib/auth/useSession";
import {
  teamApi,
  type AssignableMemberDto,
  type BranchStaffDto,
  type MemberLookupDto,
  type RoleDto,
} from "./api";
import { canAssignRole, memberLabel, personLabel, toggleRoleId } from "./model";

/**
 * The one standard branch-staff pattern (2026-12-12), reused on the Team
 * page (branch-only view) and the branch detail "People" tab: who works at
 * this branch, add a person (lookup for whole-business member managers,
 * existing-member picker for branch managers — R-02), change or remove
 * their branch job. Gated on assignments.read/manage in THIS branch
 * (whole-business holders pass through the union).
 */
export function BranchStaffSection({
  branchId,
  branchName,
  tenantId,
}: {
  branchId: string;
  branchName: string;
  tenantId: string;
}) {
  const { canInBranch } = usePermissions();
  const queryClient = useQueryClient();
  const canRead = canInBranch(PERM.accessAssignmentsRead, branchId);
  const canManage = canInBranch(PERM.accessAssignmentsManage, branchId);
  const staff = useQuery({
    queryKey: ["access", "branch-staff", branchId],
    queryFn: () => teamApi.branchStaff(branchId),
    enabled: canRead,
    retry: false,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [changeFor, setChangeFor] = useState<BranchStaffDto | null>(null);
  const [removeFor, setRemoveFor] = useState<BranchStaffDto | null>(null);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["access", "branch-staff"] });
    await queryClient.invalidateQueries({ queryKey: ["access", "my-branches"] });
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

  if (!canRead) {
    return (
      <EmptyState
        title="You cannot see who works here"
        body="Your job does not include looking at this branch's people. Ask the owner if you need this."
      />
    );
  }
  return (
    <section className="rounded-xl border border-line bg-surface p-5" aria-label={`People at ${branchName}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Users className="h-5 w-5 text-brand" aria-hidden /> People at {branchName}
        </h2>
        {canManage ? (
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Add a person
          </Button>
        ) : null}
      </div>
      {msg ? <div className="mb-3"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {staff.isLoading ? <SkeletonPage /> : null}
      {staff.isError ? (
        <ErrorState message={problemMessage(staff.error)} onRetry={() => void staff.refetch()} />
      ) : null}
      {staff.data && staff.data.length === 0 ? (
        <EmptyState
          title="Nobody works here yet"
          body={canManage ? "Add a person and give them a job at this branch." : "When people are added to this branch, they will show here."}
        />
      ) : null}
      <ul className="divide-y divide-line">
        {(staff.data ?? []).map((person) => (
          <li key={person.userId} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="min-w-0">
              <span className="font-semibold">
                {person.displayName?.trim() || person.email?.trim() || personLabel(person.userId)}
              </span>{" "}
              {person.isTenantOwner ? <Badge tone="brand">Owner</Badge> : null}
              {person.email || person.mobile ? (
                <span className="block text-sm text-muted">
                  {[person.email, person.mobile].filter(Boolean).join(" · ")}
                </span>
              ) : null}
              <span className="mt-1 flex flex-wrap gap-1">
                {person.roles.length > 0 ? (
                  person.roles.map((r) => <Badge key={r.id}>{roleLabel(r.name)}</Badge>)
                ) : (
                  <span className="text-sm text-warning">No job at this branch yet.</span>
                )}
              </span>
            </span>
            {canManage && !person.isTenantOwner ? (
              <span className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setChangeFor(person)}>
                  Change job
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoveFor(person)}>
                  Remove from branch
                </Button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>

      {addOpen ? (
        <AddToBranchDialog
          branchId={branchId}
          branchName={branchName}
          tenantId={tenantId}
          staff={staff.data ?? []}
          onClose={() => setAddOpen(false)}
          onSaved={(ok) => {
            setAddOpen(false);
            void run(async () => undefined, ok);
          }}
        />
      ) : null}
      {changeFor ? (
        <ChangeBranchRolesDialog
          branchId={branchId}
          branchName={branchName}
          userId={changeFor.userId}
          personName={changeFor.displayName?.trim() || changeFor.email?.trim() || personLabel(changeFor.userId)}
          currentRoleIds={changeFor.roles.map((r) => r.id)}
          onClose={() => setChangeFor(null)}
          onSaved={() => {
            setChangeFor(null);
            void run(async () => undefined, "Job updated.");
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removeFor !== null}
        title="Remove from this branch?"
        body={`They will no longer work at ${branchName}. They stay in the business and at any other branch.`}
        confirmLabel="Remove from branch"
        destructive
        onClose={() => setRemoveFor(null)}
        onConfirm={() => {
          const person = removeFor;
          setRemoveFor(null);
          if (person)
            void run(
              () => teamApi.setBranchUserRoles(branchId, person.userId, []),
              "Removed from this branch.",
            );
        }}
      />
    </section>
  );
}

/** Change a person's job(s) at one branch — plain-language role choices. */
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
  const { effectivePermissions } = usePermissions();
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    retry: false,
  });
  const [selected, setSelected] = useState<string[]>(currentRoleIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const myPermissions = [...effectivePermissions];
  return (
    <Dialog open onClose={onClose} title={`Job at ${branchName}`}>
      <p className="mb-3 text-sm text-muted">
        {personName} — tick every job they should have at this branch. It does not change their
        work at other branches.
      </p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {roles.isLoading ? <p className="text-sm text-muted">Loading jobs…</p> : null}
      {roles.isError ? (
        <ErrorState message={problemMessage(roles.error)} onRetry={() => void roles.refetch()} />
      ) : null}
      {(roles.data ?? []).map((r) => {
        const locked = !canAssignRole(r.permissions, myPermissions);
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
              {locked ? <span className="text-sm text-muted"> (more than you may give)</span> : null}
              {roleDescription(r) ? (
                <span className="block text-sm text-muted">{roleDescription(r)}</span>
              ) : null}
            </span>
          </label>
        );
      })}
      <Button
        className="mt-4 w-full"
        disabled={busy || !roles.isSuccess}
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
    </Dialog>
  );
}

/** Add a person to one branch. Two honest paths (R-02): a person who may
 *  add new people to the business (whole-business tenants.members.manage)
 *  uses email/mobile lookup; a branch manager without that permission
 *  picks from people already in the business — lookup is whole-business
 *  gated on the backend, so it must never be their first step. */
function AddToBranchDialog({
  branchId,
  branchName,
  tenantId,
  staff,
  onClose,
  onSaved,
}: {
  branchId: string;
  branchName: string;
  tenantId: string;
  staff: BranchStaffDto[];
  onClose: () => void;
  onSaved: (ok: string) => void;
}) {
  const { canTenant } = usePermissions();
  const canAddToBusiness = canTenant(PERM.tenantsMembersManage);
  return canAddToBusiness ? (
    <LookupAddDialog
      branchId={branchId}
      branchName={branchName}
      tenantId={tenantId}
      staff={staff}
      onClose={onClose}
      onSaved={onSaved}
    />
  ) : (
    <PickExistingMemberDialog
      branchId={branchId}
      branchName={branchName}
      staff={staff}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

/** R-13: the branch-role PUT replaces the person's whole job set at this
 *  branch — warn in one line when they already work here. */
function ReplaceJobWarning({ staff, userId, branchName }: { staff: BranchStaffDto[]; userId: string; branchName: string }) {
  const current = staff.find((p) => p.userId === userId);
  if (!current || current.roles.length === 0) return null;
  return (
    <p className="mb-3 text-sm font-medium text-warning" role="note">
      They already work at {branchName} as {current.roles.map((r) => roleLabel(r.name)).join(", ")}.
      Saving replaces that job with the one you choose.
    </p>
  );
}

function BranchJobField({
  branchName,
  roles,
  roleId,
  onChange,
  onRetryRoles,
}: {
  branchName: string;
  roles: { data?: RoleDto[]; isError: boolean; error?: unknown };
  roleId: string;
  onChange: (roleId: string) => void;
  onRetryRoles: () => void;
}) {
  return (
    <>
      <Field label={`Job at ${branchName}`} htmlFor="branch-add-role">
        <Select id="branch-add-role" value={roleId} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose a job…</option>
          {(roles.data ?? []).map((r: RoleDto) => (
            <option key={r.id} value={r.id}>{roleLabel(r.name)}</option>
          ))}
        </Select>
      </Field>
      {roles.isError ? (
        <div className="mb-3"><ErrorState message={problemMessage(roles.error)} onRetry={onRetryRoles} /></div>
      ) : null}
    </>
  );
}

/** Branch-manager path: pick a person already in the business, choose
 *  their job at this branch, check the summary, save. */
function PickExistingMemberDialog({
  branchId,
  branchName,
  staff,
  onClose,
  onSaved,
}: {
  branchId: string;
  branchName: string;
  staff: BranchStaffDto[];
  onClose: () => void;
  onSaved: (ok: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<AssignableMemberDto | null>(null);
  const [roleId, setRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const members = useQuery({
    queryKey: ["access", "branch-assignable-members", branchId],
    queryFn: () => teamApi.assignableMembers(branchId),
    retry: false,
  });
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    retry: false,
  });
  const staffById = new Map(staff.map((p) => [p.userId, p]));
  const needle = search.trim().toLowerCase();
  const shown = (members.data ?? []).filter(
    (m) => !needle || (m.displayName?.trim() || "").toLowerCase().includes(needle),
  );
  const pickedName = picked?.displayName?.trim() || "This person";
  const pickedRole = (roles.data ?? []).find((r) => r.id === roleId);

  const confirm = async () => {
    if (!picked || !roleId) return;
    setBusy(true);
    setErr(null);
    try {
      await teamApi.setBranchUserRoles(branchId, picked.userId, [roleId]);
      onSaved(`Added to ${branchName}.`);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={`Add a person to ${branchName}`}>
      <p className="mb-3 text-sm text-muted">
        Choose someone who is already in this business and give them a job at {branchName}.
        New to the business? Ask the owner to add them first.
      </p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <Field label="Search by name" htmlFor="branch-add-search">
        <Input
          id="branch-add-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Type a name…"
          autoComplete="off"
        />
      </Field>
      {members.isLoading ? <p className="mb-3 text-sm text-muted">Loading people…</p> : null}
      {members.isError ? (
        <div className="mb-3">
          <ErrorState message={problemMessage(members.error)} onRetry={() => void members.refetch()} />
        </div>
      ) : null}
      {members.isSuccess && shown.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          {needle
            ? "Nobody in this business matches that name. New to the business? Ask the owner to add them first."
            : "There is nobody else in this business yet. New to the business? Ask the owner to add them first."}
        </p>
      ) : null}
      <ul className="mb-3 divide-y divide-line">
        {shown.map((m) => {
          const current = staffById.get(m.userId);
          const name = m.displayName?.trim() || personLabel(m.userId);
          return (
            <li key={m.userId}>
              <label className="flex min-h-touch items-center gap-2 py-2">
                <input
                  type="radio"
                  name="branch-add-person"
                  className="h-5 w-5"
                  disabled={m.isTenantOwner}
                  checked={picked?.userId === m.userId}
                  onChange={() => setPicked(m)}
                />
                <span className="min-w-0">
                  <span className="font-medium">{name}</span>{" "}
                  {m.isTenantOwner ? <Badge tone="brand">Owner</Badge> : null}
                  <span className="block text-sm text-muted">
                    {current && current.roles.length > 0
                      ? `Already at ${branchName}: ${current.roles.map((r) => roleLabel(r.name)).join(", ")}`
                      : `Not at ${branchName} yet`}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {picked ? (
        <>
          <BranchJobField
            branchName={branchName}
            roles={roles}
            roleId={roleId}
            onChange={setRoleId}
            onRetryRoles={() => void roles.refetch()}
          />
          <ReplaceJobWarning staff={staff} userId={picked.userId} branchName={branchName} />
          {pickedRole ? (
            <p className="mb-3 rounded-lg bg-brand-soft px-3 py-2 text-sm" role="status">
              <span className="font-semibold">Check before you confirm:</span> {pickedName} will
              work at {branchName} as {roleLabel(pickedRole.name)}.
            </p>
          ) : (
            <p className="mb-3 text-sm text-muted">Choose a job for {pickedName}.</p>
          )}
          <Button className="w-full" disabled={busy || !roleId} onClick={() => void confirm()}>
            {busy ? "Please wait…" : `Add to ${branchName}`}
          </Button>
        </>
      ) : null}
    </Dialog>
  );
}

/** Whole-business path: email/mobile lookup, then a job at this branch. */
function LookupAddDialog({
  branchId,
  branchName,
  tenantId,
  staff,
  onClose,
  onSaved,
}: {
  branchId: string;
  branchName: string;
  tenantId: string;
  staff: BranchStaffDto[];
  onClose: () => void;
  onSaved: (ok: string) => void;
}) {
  const [identifier, setIdentifier] = useState("");
  const [lookup, setLookup] = useState<MemberLookupDto | null>(null);
  const [roleId, setRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    retry: false,
  });

  const doLookup = async () => {
    setBusy(true);
    setErr(null);
    setLookup(null);
    try {
      setLookup(await teamApi.lookupMember(tenantId, identifier.trim()));
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!lookup?.found || !lookup.userId || !roleId) return;
    setBusy(true);
    setErr(null);
    try {
      if (!lookup.isAlreadyMember) await teamApi.addMember(tenantId, lookup.userId, false);
      await teamApi.setBranchUserRoles(branchId, lookup.userId, [roleId]);
      onSaved(`Added to ${branchName}.`);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title={`Add a person to ${branchName}`}>
      <p className="mb-3 text-sm text-muted">
        They must sign up first with their email and mobile and confirm their email. There is no
        invite message yet, so please tell them yourself.
      </p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <Field label="Their email or mobile number" htmlFor="branch-add-identifier">
        <Input
          id="branch-add-identifier"
          value={identifier}
          onChange={(e) => {
            setIdentifier(e.target.value);
            setLookup(null);
          }}
          placeholder="e.g. ali@example.com or 0300 1234567"
          autoComplete="off"
        />
      </Field>
      <Button variant="outline" className="mb-3 w-full" disabled={busy || !identifier.trim()} onClick={() => void doLookup()}>
        {busy && !lookup ? "Checking…" : "Check this person"}
      </Button>
      {lookup ? <LookupPreview lookup={lookup} identifier={identifier.trim()} /> : null}
      {lookup?.found && lookup.emailConfirmed ? (
        <>
          <BranchJobField
            branchName={branchName}
            roles={roles}
            roleId={roleId}
            onChange={setRoleId}
            onRetryRoles={() => void roles.refetch()}
          />
          {lookup.userId ? (
            <ReplaceJobWarning staff={staff} userId={lookup.userId} branchName={branchName} />
          ) : null}
          <Button className="w-full" disabled={busy || !roleId} onClick={() => void confirm()}>
            {busy ? "Please wait…" : `Add to ${branchName}`}
          </Button>
        </>
      ) : null}
    </Dialog>
  );
}

/** The standard lookup-result wording, shared by every add-person flow. */
export function LookupPreview({ lookup, identifier }: { lookup: MemberLookupDto; identifier: string }) {
  if (!lookup.found) {
    return (
      <div className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm" role="status">
        <p className="font-semibold">We could not find {identifier}.</p>
        <p className="text-muted">
          Ask them to sign up first with this email or mobile and confirm their email, then try
          again. There is no invite message yet, so please tell them yourself.
        </p>
      </div>
    );
  }
  if (!lookup.emailConfirmed) {
    return (
      <div className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-sm" role="status">
        <p className="font-semibold">
          {lookup.displayName?.trim() || identifier} has signed up but not confirmed their email yet.
        </p>
        <p className="text-muted">
          Ask them to open the confirmation email and tap the link, then try again.
        </p>
      </div>
    );
  }
  return (
    <div className="mb-3 rounded-lg bg-success/10 px-3 py-2 text-sm" role="status">
      <p className="font-semibold">
        Found: {lookup.displayName?.trim() || memberLabel({ userId: lookup.userId ?? "", email: identifier })}
      </p>
      <p className="text-muted">
        {lookup.isAlreadyMember
          ? "They are already in this business — you can give them a job."
          : "They are not in this business yet — adding them will join them to it."}
      </p>
    </div>
  );
}

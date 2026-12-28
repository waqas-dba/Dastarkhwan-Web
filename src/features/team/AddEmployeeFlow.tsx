import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Copy, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { ErrorState, Field, JourneyBar, problemMessage } from "@/components/shared";
import { PERM } from "@/lib/permissions";
import { roleDescription, roleLabel } from "@/lib/rolePresentation";
import { usePermissions } from "@/lib/auth/useSession";
import { whatsAppShareLink } from "@/lib/whatsapp";
import { employeeApi, teamApi, type CreateEmployeeResponse } from "./api";
import {
  activationExpiryWords,
  activationShareText,
  buildActivationLink,
  canAddEmployee,
  canAssignRole,
  canOfferAssignmentManagingRoleOnAdd,
  employeeActorAccess,
  employeeLimitNotSetUpMessage,
  employeeUsageState,
  offerableBranchRoles,
  validateEmployeeDetails,
  type EmployeeDetailsErrors,
} from "./model";

export interface AddableBranch {
  branchId: string;
  name: string;
}

const STEPS = ["Branch", "Their details", "Job", "Check and add"] as const;

/**
 * Add-employee flow (D-154): choose branch → name/email/mobile (validated
 * exactly like the backend) → branch job → check summary → create → share
 * the one-time activation link. Branch jobs only — Owner and whole-business
 * jobs are never given here, at any level of access. At one branch there
 * is no branch choice to make (D5): the flow opens on their details, with
 * no one-option radio and no Branch step.
 */
export function AddEmployeeDialog({
  tenantId,
  branches,
  initialBranchId,
  onClose,
  onFinished,
}: {
  tenantId: string;
  branches: AddableBranch[];
  initialBranchId?: string;
  onClose: () => void;
  onFinished: (message: string) => void;
}) {
  const { access } = usePermissions();
  const queryClient = useQueryClient();
  const singleBranch = branches.length === 1;
  const [step, setStep] = useState(singleBranch ? 1 : 0);
  const [branchId, setBranchId] = useState(
    initialBranchId && branches.some((b) => b.branchId === initialBranchId)
      ? initialBranchId
      : branches.length === 1
        ? (branches[0]?.branchId ?? "")
        : "",
  );
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [roleId, setRoleId] = useState("");
  const [fieldErrors, setFieldErrors] = useState<EmployeeDetailsErrors>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<CreateEmployeeResponse | null>(null);

  const branch = branches.find((b) => b.branchId === branchId);
  const roles = useQuery({
    queryKey: ["access", "branch-roles", branchId],
    queryFn: () => teamApi.branchRoles(branchId),
    enabled: !!branchId && step >= 2,
    retry: false,
  });
  const usage = useQuery({
    queryKey: ["access", "branch-employee-usage", branchId],
    queryFn: () => employeeApi.employeeUsage(branchId),
    enabled: !!branchId,
    retry: false,
  });
  // Escalation lock against the permissions held for THIS branch
  // (whole-business ∪ that branch), not the shell-selected branch.
  const myPermissions = [
    ...new Set([
      ...(access?.permissions ?? []),
      ...(access?.branches?.find((b) => b.branchId === branchId)?.permissions ?? []),
    ]),
  ];
  // Branch jobs only, and a branch-level creator is never offered an
  // assignment-managing job (Branch Manager or a renamed clone) — the
  // backend create refuses it; only tenant level may give it.
  const branchRoles = offerableBranchRoles(roles.data ?? [], {
    canOfferAssignmentManaging: canOfferAssignmentManagingRoleOnAdd(employeeActorAccess(access)),
  });
  const chosenRole = branchRoles.find((r) => r.id === roleId);
  const usageBlocked = usage.isSuccess && !canAddEmployee(usage.data);
  const usageState = employeeUsageState(usage.data);

  const detailsOk = () => {
    const errors = validateEmployeeDetails({ displayName, email, mobile });
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const create = async () => {
    if (!branchId || !roleId) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await employeeApi.createEmployee(tenantId, {
        displayName: displayName.trim(),
        email: email.trim(),
        mobile: mobile.trim(),
        branchId,
        roleId,
      });
      setResult(res);
      await queryClient.invalidateQueries({ queryKey: ["tenants", tenantId, "employees"] });
      await queryClient.invalidateQueries({ queryKey: ["access", "branch-employee-usage"] });
      await queryClient.invalidateQueries({ queryKey: ["access", "branch-staff"] });
      await queryClient.invalidateQueries({ queryKey: ["access", "my-branches"] });
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const name = result.employee.displayName?.trim() || displayName.trim();
    return (
      <Sheet open onClose={onClose} title="Employee added" size="lg"

      footer={result.activationToken ? undefined : (
            <Button
              className="w-full"
              onClick={() => onFinished(`${name} was added at ${branch?.name ?? "the branch"}.`)}
            >
              Done
            </Button>
      )}
      >
        {result.activationToken ? (
          <ActivationShareStep
            name={name}
            mobile={result.employee.mobile ?? mobile}
            token={result.activationToken}
            expiresAt={result.activationExpiresAt}
            onDone={() =>
              onFinished(
                `${name} was added at ${branch?.name ?? "the branch"}. Share the set-password link so they can set their password.`,
              )
            }
          />
        ) : (
          <div>
            <CheckCircle2 className="mb-3 h-10 w-10 text-success" aria-hidden />
            <p className="mb-2 font-semibold">{name} already has an account.</p>
            <p className="mb-4 text-sm text-muted">
              They were added at {branch?.name ?? "the branch"} as{" "}
              {chosenRole ? roleLabel(chosenRole.name) : "an employee"}. No set-password link is
              needed — they sign in with the email or mobile and password they already have. Please
              tell them they can start.
            </p>
          </div>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={onClose} title="Add employee" size="lg"

      footer={step === 0 ? (
          <Button
            className="w-full"
            disabled={!branchId || usageBlocked}
            onClick={() => setStep(1)}
          >
            Continue
          </Button>
      ) : step === 1 ? (
          <div className="flex gap-2">
            {!singleBranch ? (
              <Button variant="outline" className="flex-1" onClick={() => setStep(0)}>
                Back
              </Button>
            ) : null}
            <Button
              className="flex-1"
              disabled={usageBlocked}
              onClick={() => {
                if (detailsOk()) setStep(2);
              }}
            >
              Continue
            </Button>
          </div>
      ) : step === 2 ? (
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button className="flex-1" disabled={!roleId} onClick={() => setStep(3)}>
              Continue
            </Button>
          </div>
      ) : (
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" disabled={busy} onClick={() => setStep(2)}>
              Back
            </Button>
            <Button
              className="flex-1"
              disabled={busy || !roleId || usageBlocked}
              onClick={() => void create()}
            >
              {busy ? "Please wait…" : "Add employee"}
            </Button>
          </div>
      )}
      >
      <JourneyBar
        label="Add employee steps"
        steps={singleBranch ? STEPS.slice(1) : STEPS}
        current={singleBranch ? step - 1 : step}
      />
      {err ? (
        <div className="mb-3">
          <ErrorState message={err} />
        </div>
      ) : null}

      {step === 0 ? (
        <div>
          <p className="mb-3 font-semibold">Which branch will they work at?</p>
          {branches.length === 0 ? (
            <p className="mb-3 text-sm text-muted">
              There is no branch you may add employees to. Ask the owner to add you to a branch
              first.
            </p>
          ) : (
            <ul className="mb-3 space-y-2">
              {branches.map((b) => (
                <li key={b.branchId}>
                  <label className="flex min-h-touch cursor-pointer items-center gap-2 rounded-control border border-line px-3 py-2">
                    <input
                      type="radio"
                      name="add-employee-branch"
                      className="h-5 w-5"
                      checked={branchId === b.branchId}
                      onChange={() => {
                        setBranchId(b.branchId);
                        setRoleId("");
                      }}
                    />
                    <span className="font-medium">{b.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {branch && usage.isSuccess && !usageBlocked ? (
            <p className="mb-3 text-sm text-muted" role="status">
              {usageState === "unlimited"
                ? `No employee limit on your plan for ${branch.name}.`
                : `${usage.data.used} of ${usage.data.limit} employee place${usage.data.limit === 1 ? "" : "s"} used at ${branch.name} — ${usage.data.remaining ?? Math.max(0, (usage.data.limit ?? 0) - usage.data.used)} still free.`}
            </p>
          ) : null}
          {branch && usage.isError ? (
            <p className="mb-3 text-sm text-muted" role="status">
              The employee limit could not load. You can still try — if the limit is reached,
              we will tell you before anyone is added.
            </p>
          ) : null}
          {usageBlocked && branch ? (
            <div
              className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              <span>
                {usageState === "not-configured" ? (
                  employeeLimitNotSetUpMessage(branch.name)
                ) : (
                  <>
                    Your employee limit for {branch.name} has been reached, so nobody can be added
                    there. Choose another branch, or ask the owner about the plan under Plan &amp;
                    bills.
                  </>
                )}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div>
          <p className="mb-3 text-sm text-muted">
            They will work at <strong>{branch?.name}</strong>. Write their real name, email and
            mobile — they will use the email or mobile to sign in.
          </p>
          {usageBlocked && branch ? (
            <div
              className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              <span>
                {usageState === "not-configured" ? (
                  employeeLimitNotSetUpMessage(branch.name)
                ) : (
                  <>
                    Your employee limit for {branch.name} has been reached, so nobody can be
                    added there.{" "}
                    {singleBranch
                      ? "Ask the owner about the plan under Plan & bills."
                      : "Go back and choose another branch, or ask the owner about the plan under Plan & bills."}
                  </>
                )}
              </span>
            </div>
          ) : null}
          {singleBranch && branch && usage.isSuccess && !usageBlocked ? (
            <p className="mb-3 text-sm text-muted" role="status">
              {usageState === "unlimited"
                ? `No employee limit on your plan for ${branch.name}.`
                : `${usage.data.used} of ${usage.data.limit} employee place${usage.data.limit === 1 ? "" : "s"} used at ${branch.name} — ${usage.data.remaining ?? Math.max(0, (usage.data.limit ?? 0) - usage.data.used)} still free.`}
            </p>
          ) : null}
          <Field label="Their full name" htmlFor="employee-name" example="Ali Raza" error={fieldErrors.displayName}>
            <Input
              id="employee-name"
              value={displayName}
              maxLength={200}
              autoComplete="off"
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </Field>
          <Field label="Their email address" htmlFor="employee-email" example="ali@example.com" helper="They sign in with this email or their mobile." error={fieldErrors.email}>
            <Input
              id="employee-email"
              type="email"
              inputMode="email"
              value={email}
              maxLength={320}
              autoComplete="off"
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field
            label="Their mobile number"
            htmlFor="employee-mobile"
            example="0300 1234567"
            helper="The set-password link can be sent to this number on WhatsApp."
            error={fieldErrors.mobile}
          >
            <Input
              id="employee-mobile"
              type="tel"
              inputMode="tel"
              value={mobile}
              maxLength={50}
              autoComplete="off"
              onChange={(e) => setMobile(e.target.value)}
            />
          </Field>
        </div>
      ) : null}

      {step === 2 ? (
        <div>
          <p className="mb-3 font-semibold">
            What job will {displayName.trim() || "they"} do at {branch?.name}?
          </p>
          {roles.isLoading ? <p className="mb-3 text-sm text-muted">Loading jobs…</p> : null}
          {roles.isError ? (
            <div className="mb-3">
              <ErrorState
                message={problemMessage(roles.error)}
                onRetry={() => void roles.refetch()}
              />
            </div>
          ) : null}
          {roles.isSuccess && branchRoles.length === 0 ? (
            <p className="mb-3 text-sm text-muted">
              No branch jobs are set up yet. Ask the owner to create a job first.
            </p>
          ) : null}
          <ul className="mb-3 space-y-2">
            {branchRoles.map((r) => {
              const locked = !canAssignRole(r.permissions, myPermissions);
              return (
                <li key={r.id}>
                  <label className="flex min-h-touch cursor-pointer items-start gap-2 rounded-control border border-line px-3 py-2">
                    <input
                      type="radio"
                      name="add-employee-role"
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
      ) : null}

      {step === 3 ? (
        <div>
          <div className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm" role="status">
            <p className="font-semibold">Check before you add:</p>
            <ul className="list-disc ps-5">
              <li>
                {displayName.trim()} ({email.trim()} · {mobile.trim()})
              </li>
              <li>
                Works at {branch?.name} as {chosenRole ? roleLabel(chosenRole.name) : "—"}
              </li>
              <li>
                You will get a one-time set-password link to share with them. They open it and set
                their own password — nobody else should know it.
              </li>
            </ul>
          </div>
          {usageBlocked ? (
            <p className="mb-3 text-sm font-medium text-warning" role="alert">
              Your employee limit for this branch has been reached, so this employee cannot be added
              now.
            </p>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

/**
 * The one-time activation link, shown once: copy it or send it on
 * WhatsApp. The system never emails it and cannot show it again — a new
 * link can be made later from the employee's card, which cancels this one.
 */
export function ActivationShareStep({
  name,
  mobile,
  token,
  expiresAt,
  onDone,
}: {
  name: string;
  mobile?: string | null;
  token: string;
  expiresAt?: string | null;
  onDone: () => void;
}) {
  const link = buildActivationLink(window.location.origin, token);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const copy = async () => {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopyFailed(true);
    }
  };

  return (
    <div>
      <p className="mb-2 font-semibold">Share this link with {name}</p>
      <p className="mb-3 text-sm text-muted">
        {name} opens the link and sets their own password. {activationExpiryWords(expiresAt)}
      </p>
      <div
        className="mb-3 flex items-start gap-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium"
        role="alert"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
        <span>
          This link is shown only once. Copy it or send it now. If you lose it, make a new link from{" "}
          {name}&rsquo;s card — the old link will stop working.
        </span>
      </div>
      <Field label="Set-password link" htmlFor="activation-link" helper="Share only with this employee — whoever opens it sets the password.">
        <Input
          id="activation-link"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
          autoComplete="off"
        />
      </Field>
      {copyFailed ? (
        <p className="mb-3 text-sm text-warning" role="alert">
          Copy did not work — press and hold the link above to copy it.
        </p>
      ) : null}
      <div className="mb-3 flex flex-wrap gap-2">
        <Button variant="outline" className="flex-1" onClick={() => void copy()}>
          <Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy link"}
        </Button>
        <a
          className="inline-flex min-h-touch flex-1 items-center justify-center gap-2 rounded-control bg-brand px-4 font-semibold text-on-brand"
          href={whatsAppShareLink(mobile, activationShareText(name, link, expiresAt))}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle className="h-4 w-4" aria-hidden /> Send on WhatsApp
        </a>
      </div>
      <Button className="w-full" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

// Re-exported for callers that gate the add button on the same permissions
// the create endpoint enforces.
export const ADD_EMPLOYEE_PERMISSIONS = {
  tenant: [PERM.tenantsMembersManage, PERM.accessAssignmentsManage],
  branch: PERM.accessAssignmentsManage,
} as const;

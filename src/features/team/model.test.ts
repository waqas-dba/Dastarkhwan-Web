import { describe, expect, it } from "vitest";
import {
  activationShareText,
  assignableCandidates,
  auditActionLabel,
  buildActivationLink,
  canAddEmployee,
  canAddEmployeeAtBranch,
  canAddExistingMemberToBranch,
  canChangeBranchJob,
  canChangeEmployeeBranchJob,
  canOfferAssignmentManagingRoleOnAdd,
  canOfferAssignmentManagingRoleOnChange,
  canRemoveFromBranch,
  employeeActionAccess,
  employeeActorAccess,
  employeeEditPayload,
  employeeStatusLabel,
  employeeLimitNotSetUpMessage,
  employeeUsageState,
  employeeUsageSummary,
  filterAssignableMembers,
  activityDayLabel,
  activityKind,
  employeeJobCounts,
  filterEmployees,
  initials,
  pageNumbers,
  paginate,
  isAssignmentManagingRole,
  knownOwnerCount,
  mobileWithheld,
  normalizeEmployeesResponse,
  offerableBranchRoles,
  offerablePermissions,
  validateEmployeeDetails,
  validateEmployeeEdit,
  canAssignRole,
  canEditRole,
  unheldPermissions,
  isOwnerRole,
  personLabel,
  roleIdsFromResponse,
  setUserRolesPayload,
  toggleRoleId,
  type EmployeeActorAccess,
  type EmployeeLike,
} from "./model";
import { canAccess } from "@/lib/auth/useSession";

const GUID = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

describe("person label", () => {
  it("shortens the id honestly", () => {
    expect(personLabel(GUID)).toBe("Person 3fa85f64");
  });
});

describe("role assignment payload shaping", () => {
  it("reads roleIds shape", () => {
    expect(roleIdsFromResponse({ roleIds: ["a", "b", "a"] })).toEqual(["a", "b"]);
  });
  it("reads the bare-array shape the backend actually sends", () => {
    expect(roleIdsFromResponse([{ id: "a" }, { id: "b" }, { id: "a" }])).toEqual(["a", "b"]);
    expect(roleIdsFromResponse([])).toEqual([]);
  });
  it("reads roles shape", () => {
    expect(roleIdsFromResponse({ roles: [{ id: "a" }, { id: "b" }] })).toEqual(["a", "b"]);
  });
  it("handles missing data", () => {
    expect(roleIdsFromResponse(null)).toEqual([]);
    expect(roleIdsFromResponse(undefined)).toEqual([]);
    expect(roleIdsFromResponse({})).toEqual([]);
  });
  it("toggles without duplicates", () => {
    expect(toggleRoleId(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleRoleId(["a", "b"], "b", true)).toEqual(["a", "b"]);
    expect(toggleRoleId(["a", "b"], "a", false)).toEqual(["b"]);
  });
  it("payload is de-duplicated", () => {
    expect(setUserRolesPayload(["a", "a", "b"])).toEqual({ roleIds: ["a", "b"] });
    expect(setUserRolesPayload([])).toEqual({ roleIds: [] });
  });
});

describe("owner-role and escalation rules (T-2/T-4)", () => {
  it("recognises only the built-in Owner job", () => {
    expect(isOwnerRole({ name: "Owner" })).toBe(true);
    expect(isOwnerRole({ name: "Manager" })).toBe(false);
    expect(isOwnerRole({ name: "owner" })).toBe(false);
    // B8: the backend flag wins over the name, both ways.
    expect(isOwnerRole({ name: "Owner", isProtected: false })).toBe(false);
    expect(isOwnerRole({ name: "Boss", isProtected: true })).toBe(true);
  });
  it("a job is assignable only when its permissions are a subset of mine", () => {
    expect(canAssignRole(["orders.view"], ["orders.view", "orders.create"])).toBe(true);
    expect(canAssignRole(["orders.view", "subscription.manage"], ["orders.view"])).toBe(false);
    expect(canAssignRole([], [])).toBe(true);
  });
});

describe("audit action labels (T-7)", () => {
  it("maps known codes to plain words", () => {
    expect(auditActionLabel("access.role_created")).toBe("Job created");
    expect(auditActionLabel("access.roles_assigned")).toBe("Jobs given to a person");
    expect(auditActionLabel("tenant.member.ownership_changed")).toBe("Owner changed");
  });
  it("prettifies unknown codes instead of showing them raw", () => {
    expect(auditActionLabel("access.something_new")).toBe("Something new");
  });
});

describe("permission-true can() (T-3)", () => {
  const ownerWithoutRole = { isMember: true, isOwner: true, permissions: [], roles: [] };
  it("isOwner alone grants nothing — matching the backend", () => {
    expect(canAccess(ownerWithoutRole, "orders.view")).toBe(false);
  });
  it("grants exactly the held permissions", () => {
    const access = { ...ownerWithoutRole, permissions: ["orders.view"] };
    expect(canAccess(access, "orders.view")).toBe(true);
    expect(canAccess(access, "subscription.manage")).toBe(false);
    expect(canAccess(null, "orders.view")).toBe(false);
    expect(canAccess(undefined, "orders.view")).toBe(false);
  });
});

describe("role-edit escalation lock", () => {
  it("a job holding permissions I lack cannot be edited or deleted by me", () => {
    expect(canEditRole(["orders.view"], ["orders.view", "access.roles.manage"])).toBe(true);
    expect(canEditRole(["subscription.manage"], ["access.roles.manage"])).toBe(false);
    expect(unheldPermissions(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });
});

describe("employee list shape adaptation (D-154)", () => {
  it("accepts a bare array and an { employees } wrapper in one place", () => {
    expect(normalizeEmployeesResponse([{ userId: "a" }])).toEqual([{ userId: "a" }]);
    expect(normalizeEmployeesResponse({ employees: [{ userId: "b" }] })).toEqual([{ userId: "b" }]);
    expect(normalizeEmployeesResponse(null)).toEqual([]);
    expect(normalizeEmployeesResponse({})).toEqual([]);
  });
  it("words statuses in plain language", () => {
    expect(employeeStatusLabel("pending")).toBe("Waiting to activate");
    expect(employeeStatusLabel("active")).toBe("Working");
    expect(employeeStatusLabel("suspended")).toBe("Turned off");
  });
  it("searches by name, email or mobile", () => {
    const list = [
      {
        userId: "1",
        displayName: "Ali Raza",
        email: "ali@example.com",
        mobile: "0300 1234567",
        status: "active" as const,
        isOwner: false,
        branches: [],
      },
      {
        userId: "2",
        displayName: "Sara Khan",
        email: "sara@example.com",
        mobile: "0321 7654321",
        status: "pending" as const,
        isOwner: false,
        branches: [],
      },
    ];
    expect(filterEmployees(list, "sara")).toHaveLength(1);
    expect(filterEmployees(list, "0300")).toHaveLength(1);
    expect(filterEmployees(list, "")).toHaveLength(2);
  });
});

describe("per-branch employee usage states (D-154)", () => {
  const base = {
    branchId: "b1",
    used: 2,
    limit: 5,
    isUnlimited: false,
    isConfigured: true,
    remaining: 3,
    isOverLimit: false,
  };
  it("available under the limit", () => {
    expect(employeeUsageState(base)).toBe("available");
    expect(canAddEmployee(base)).toBe(true);
    expect(employeeUsageSummary(base)).toEqual({
      active: "2",
      allowed: "5",
      available: "3",
      state: "available",
    });
  });
  it("limit reached blocks adding", () => {
    const full = { ...base, used: 5, remaining: 0 };
    expect(employeeUsageState(full)).toBe("limit-reached");
    expect(canAddEmployee(full)).toBe(false);
    expect(employeeUsageSummary(full).available).toBe("0");
  });
  it("over limit blocks adding but keeps the honest counts", () => {
    const over = { ...base, used: 7, remaining: 0, isOverLimit: true };
    expect(employeeUsageState(over)).toBe("over-limit");
    expect(canAddEmployee(over)).toBe(false);
    expect(employeeUsageSummary(over)).toEqual({
      active: "7",
      allowed: "5",
      available: "0",
      state: "over-limit",
    });
  });
  it("unlimited never blocks (backend limit is null when unlimited)", () => {
    const unlimited = { ...base, used: 99, limit: null, isUnlimited: true, remaining: null };
    expect(employeeUsageState(unlimited)).toBe("unlimited");
    expect(canAddEmployee(unlimited)).toBe(true);
    expect(employeeUsageSummary(unlimited).allowed).toBe("Unlimited");
  });
  it("a null limit without unlimited is not-configured, never unlimited", () => {
    const unset = { ...base, used: 0, limit: null, isConfigured: false, remaining: null };
    expect(employeeUsageState(unset)).toBe("not-configured");
    expect(canAddEmployee(unset)).toBe(false);
    expect(employeeUsageSummary(unset).allowed).toBe("Not set up yet");
  });
  it("unconfigured is fail-closed, never unlimited", () => {
    const unset = { ...base, used: 0, limit: 0, isConfigured: false, remaining: 0 };
    expect(employeeUsageState(unset)).toBe("not-configured");
    expect(canAddEmployee(unset)).toBe(false);
    expect(employeeUsageSummary(unset).allowed).toBe("Not set up yet");
  });
  it("not-set-up wording names the renewal trap and today's fix, asserts no cause", () => {
    const msg = employeeLimitNotSetUpMessage("Main Branch");
    expect(msg).toContain("not included in the plan your shop is on right now");
    expect(msg).toContain("nobody can be added at Main Branch");
    expect(msg).toContain("Saving or publishing a new plan version does not change your shop straight away");
    expect(msg).toContain("move to new plan terms at renewal");
    expect(msg).toContain("limit must be set for your shop");
  });
  it("unknown usage does not pre-gate; the server refusal is surfaced", () => {
    expect(employeeUsageState(undefined)).toBe("unknown");
    expect(canAddEmployee(undefined)).toBe(true);
    expect(employeeUsageSummary(undefined).active).toBe("—");
  });
});

describe("add-employee details validation mirrors the backend", () => {
  it("accepts a valid name, email and Pakistani mobile", () => {
    expect(
      validateEmployeeDetails({
        displayName: "Ali Raza",
        email: "ali@example.com",
        mobile: "0300 1234567",
      }),
    ).toEqual({});
    expect(
      validateEmployeeDetails({
        displayName: "Ali",
        email: "ali@example.pk",
        mobile: "+92 300 1234567",
      }),
    ).toEqual({});
  });
  it("rejects blank name, bad email and non-PK mobile at their fields", () => {
    const errors = validateEmployeeDetails({
      displayName: "  ",
      email: "ali@localhost",
      mobile: "042 35770000",
    });
    expect(errors.displayName).toBeTruthy();
    expect(errors.email).toBeTruthy();
    expect(errors.mobile).toBeTruthy();
  });
  it("rejects over-long names and empty contacts", () => {
    const errors = validateEmployeeDetails({ displayName: "x".repeat(201), email: "", mobile: "" });
    expect(errors.displayName).toContain("200");
    expect(errors.email).toContain("email");
    expect(errors.mobile).toContain("mobile");
  });
});

describe("activation link and share text", () => {
  it("builds the public activation link from the one-time token", () => {
    expect(buildActivationLink("https://shop.example.com/", "tok en/+")).toBe(
      "https://shop.example.com/activate-employee?token=tok%20en%2F%2B",
    );
  });
  it("share text carries the link and the single-use warning", () => {
    const text = activationShareText("Ali Raza", "https://x/activate-employee?token=t", null);
    expect(text).toContain("Ali");
    expect(text).toContain("https://x/activate-employee?token=t");
    expect(text).toContain("only once");
  });
});

// ---------------------------------------------------------------------------
// Permission matrix (D-154 review M6/M7): action visibility by level of
// access, mirroring the backend gates. No button may be shown that the
// server would refuse.
// ---------------------------------------------------------------------------

const MEMBERS = "tenants.members.manage";
const ASSIGNMENTS = "access.assignments.manage";

const owner: EmployeeActorAccess = {
  isOwner: true,
  tenantPermissions: [MEMBERS, ASSIGNMENTS, "tenants.members.read"],
  branchPermissions: {},
};
const businessManager: EmployeeActorAccess = {
  isOwner: false,
  tenantPermissions: [MEMBERS, ASSIGNMENTS],
  branchPermissions: {},
};
const branchManager: EmployeeActorAccess = {
  isOwner: false,
  tenantPermissions: [],
  branchPermissions: { b1: [ASSIGNMENTS, "access.assignments.read", "orders.view"] },
};
const membersOnly: EmployeeActorAccess = {
  isOwner: false,
  tenantPermissions: [MEMBERS],
  branchPermissions: {},
};
const assignmentsOnly: EmployeeActorAccess = {
  isOwner: false,
  tenantPermissions: [ASSIGNMENTS],
  branchPermissions: {},
};
const cashier: EmployeeActorAccess = {
  isOwner: false,
  tenantPermissions: [],
  branchPermissions: { b1: ["orders.view", "orders.create"] },
};

function employeeAt(
  branchIds: string[],
  over: Partial<EmployeeLike> = {},
): Pick<
  EmployeeLike,
  "status" | "isOwner" | "branches" | "isTenantPeerManager" | "isBranchPeerManager"
> {
  return {
    status: "active",
    isOwner: false,
    branches: branchIds.map((branchId) => ({ branchId, branchName: branchId, roles: [] })),
    ...over,
  };
}

describe("permission matrix: whole-business remove is never a branch manager's", () => {
  it("branch manager: sole-branch employee gets edit/deactivate/remove-from-branch, never Remove employee", () => {
    const access = employeeActionAccess(branchManager, employeeAt(["b1"]), false);
    expect(access.canRemoveEmployee).toBe(false);
    expect(access.canEdit).toBe(true);
    expect(access.canDeactivate).toBe(true);
    expect(access.canReactivate).toBe(false);
    expect(canRemoveFromBranch(branchManager, employeeAt(["b1"]), "b1")).toBe(true);
  });
  it("branch manager: multi-branch employee is remove-from-own-branch only, with the note", () => {
    const emp = employeeAt(["b1", "b2"]);
    const access = employeeActionAccess(branchManager, emp, false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
      canReactivate: false,
      canReissueActivationLink: false,
      showMultiBranchNote: true,
    });
    expect(canRemoveFromBranch(branchManager, emp, "b1")).toBe(true);
    expect(canRemoveFromBranch(branchManager, emp, "b2")).toBe(false);
  });
  it("branch manager: employee at another branch only — nothing", () => {
    const access = employeeActionAccess(branchManager, employeeAt(["b2"]), false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
      showMultiBranchNote: false,
    });
    expect(canRemoveFromBranch(branchManager, employeeAt(["b2"]), "b2")).toBe(false);
  });
  it("owner and business manager: full lifecycle at any branch", () => {
    for (const actor of [owner, businessManager]) {
      const access = employeeActionAccess(actor, employeeAt(["b2"]), false);
      expect(access).toMatchObject({
        canEdit: true,
        canDeactivate: true,
        canRemoveEmployee: true,
        showMultiBranchNote: false,
      });
      expect(
        employeeActionAccess(actor, employeeAt([], { status: "suspended" }), false).canReactivate,
      ).toBe(true);
    }
  });
  it("cashier: no lifecycle actions at all", () => {
    const access = employeeActionAccess(cashier, employeeAt(["b1"]), false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
      canReactivate: false,
      canReissueActivationLink: false,
    });
    expect(canRemoveFromBranch(cashier, employeeAt(["b1"]), "b1")).toBe(false);
  });
});

describe("permission matrix: Edit gate is members + assignments at tenant level", () => {
  it("members-only custom role: no lifecycle at all (F-01 pair rule)", () => {
    const access = employeeActionAccess(membersOnly, employeeAt(["b1"]), false);
    expect(access).toMatchObject({
      canEdit: false,
      // Every lifecycle endpoint resolves tenant level as the pair;
      // members.manage alone was a guaranteed 403 button.
      canDeactivate: false,
      canRemoveEmployee: false,
    });
    expect(
      employeeActionAccess(membersOnly, employeeAt([], { status: "suspended" }), false)
        .canReactivate,
    ).toBe(false);
    expect(
      employeeActionAccess(membersOnly, employeeAt(["b1"], { status: "pending" }), false)
        .canReissueActivationLink,
    ).toBe(false);
    expect(canAddEmployeeAtBranch(membersOnly, "b1")).toBe(false);
  });
  it("assignments-only tenant role: change branch jobs yes, Edit/Add/remove no", () => {
    const access = employeeActionAccess(assignmentsOnly, employeeAt(["b1"]), false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
      canReactivate: false,
    });
    expect(canChangeBranchJob(assignmentsOnly, "b1")).toBe(true);
    expect(canChangeBranchJob(assignmentsOnly, "b2")).toBe(true);
    // A tenant grant alone is not branch level: Add would be refused.
    expect(canAddEmployeeAtBranch(assignmentsOnly, "b1")).toBe(false);
  });
  it("add-at-branch by level: tenant level anywhere, branch manager own branch only", () => {
    expect(canAddEmployeeAtBranch(owner, "b2")).toBe(true);
    expect(canAddEmployeeAtBranch(businessManager, "b2")).toBe(true);
    expect(canAddEmployeeAtBranch(branchManager, "b1")).toBe(true);
    expect(canAddEmployeeAtBranch(branchManager, "b2")).toBe(false);
    expect(canAddEmployeeAtBranch(cashier, "b1")).toBe(false);
  });
  it("nobody acts on themself; owner targets are owner-caller only", () => {
    expect(employeeActionAccess(owner, employeeAt(["b1"]), true).canEdit).toBe(false);
    expect(employeeActionAccess(owner, employeeAt(["b1"]), true).canRemoveEmployee).toBe(false);
    const ownerEmployee = employeeAt(["b1"], { isOwner: true });
    for (const actor of [businessManager, branchManager, membersOnly]) {
      const access = employeeActionAccess(actor, ownerEmployee, false);
      expect(access).toMatchObject({
        canEdit: false,
        canDeactivate: false,
        canRemoveEmployee: false,
      });
      expect(
        employeeActionAccess(actor, { ...ownerEmployee, status: "pending" }, false)
          .canReissueActivationLink,
      ).toBe(false);
      expect(
        employeeActionAccess(actor, { ...ownerEmployee, status: "suspended" }, false).canReactivate,
      ).toBe(false);
    }
    // Another owner may edit/reactivate an owner, never deactivate/remove one here.
    expect(employeeActionAccess(owner, ownerEmployee, false).canEdit).toBe(true);
    expect(employeeActionAccess(owner, ownerEmployee, false).canRemoveEmployee).toBe(false);
  });
  it("activation-link reissue: members, or sole-branch branch manager; pending only", () => {
    const pendingSole = employeeAt(["b1"], { status: "pending" });
    const pendingMulti = employeeAt(["b1", "b2"], { status: "pending" });
    expect(employeeActionAccess(branchManager, pendingSole, false).canReissueActivationLink).toBe(
      true,
    );
    expect(employeeActionAccess(branchManager, pendingMulti, false).canReissueActivationLink).toBe(
      false,
    );
    expect(
      employeeActionAccess(businessManager, pendingMulti, false).canReissueActivationLink,
    ).toBe(true);
    expect(
      employeeActionAccess(branchManager, employeeAt(["b1"]), false).canReissueActivationLink,
    ).toBe(false);
  });
  it("actor is built from /access/me without unioning tenant and branch sets", () => {
    const actor = employeeActorAccess({
      isOwner: false,
      permissions: [ASSIGNMENTS],
      branches: [{ branchId: "b1", permissions: ["orders.view"] }],
    });
    // Tenant assignments does not make b1 "solely mine" for lifecycle.
    expect(employeeActionAccess(actor, employeeAt(["b1"]), false).solelyMine).toBe(false);
    expect(employeeActorAccess(null)).toEqual({
      isOwner: false,
      tenantPermissions: [],
      branchPermissions: {},
    });
  });
});

describe("permission matrix: peer managers (backend actor-relative flags)", () => {
  const branchPeer = employeeAt(["b1"], { isBranchPeerManager: true });
  const tenantPeer = employeeAt(["b1"], { isTenantPeerManager: true });

  it("branch manager vs sole-branch peer branch manager: no lifecycle, plain note", () => {
    const access = employeeActionAccess(branchManager, branchPeer, false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
      canReactivate: false,
      showPeerManagerNote: true,
    });
    expect(
      employeeActionAccess(branchManager, { ...branchPeer, status: "pending" }, false)
        .canReissueActivationLink,
    ).toBe(false);
    expect(canRemoveFromBranch(branchManager, branchPeer, "b1")).toBe(false);
    // Changing their non-managing jobs stays allowed (managing job
    // locked in the dialog); stripping it via remove-from-branch is not.
    expect(canChangeEmployeeBranchJob(branchManager, branchPeer, "b1")).toBe(true);
  });

  it("store manager vs peer store manager: no lifecycle at all, plain note", () => {
    const access = employeeActionAccess(businessManager, tenantPeer, false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
      showPeerManagerNote: true,
    });
    expect(
      employeeActionAccess(businessManager, { ...tenantPeer, status: "pending" }, false)
        .canReissueActivationLink,
    ).toBe(false);
    expect(
      employeeActionAccess(businessManager, { ...tenantPeer, status: "suspended" }, false)
        .canReactivate,
    ).toBe(false);
    expect(canRemoveFromBranch(businessManager, tenantPeer, "b1")).toBe(false);
    expect(canChangeEmployeeBranchJob(businessManager, tenantPeer, "b1")).toBe(false);
    // Members-only and branch-level actors are denied a tenant peer too.
    expect(employeeActionAccess(membersOnly, tenantPeer, false)).toMatchObject({
      canRemoveEmployee: false,
      showPeerManagerNote: true,
    });
    expect(employeeActionAccess(branchManager, tenantPeer, false)).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      showPeerManagerNote: true,
    });
    expect(canRemoveFromBranch(branchManager, tenantPeer, "b1")).toBe(false);
  });

  it("store manager may still manage a branch manager (branch peer is branch-level only)", () => {
    const access = employeeActionAccess(businessManager, branchPeer, false);
    expect(access).toMatchObject({
      canEdit: true,
      canDeactivate: true,
      canRemoveEmployee: true,
      showPeerManagerNote: false,
    });
    expect(
      employeeActionAccess(businessManager, { ...branchPeer, status: "pending" }, false)
        .canReissueActivationLink,
    ).toBe(true);
    expect(canRemoveFromBranch(businessManager, branchPeer, "b1")).toBe(true);
    expect(canChangeEmployeeBranchJob(businessManager, branchPeer, "b1")).toBe(true);
  });

  it("single-permission delegates vs branch manager: no lifecycle (F-01)", () => {
    const access = employeeActionAccess(membersOnly, branchPeer, false);
    expect(access).toMatchObject({
      canEdit: false,
      canDeactivate: false,
      canRemoveEmployee: false,
    });
    expect(
      employeeActionAccess(membersOnly, { ...branchPeer, status: "pending" }, false)
        .canReissueActivationLink,
    ).toBe(false);
    expect(
      employeeActionAccess(membersOnly, { ...branchPeer, status: "suspended" }, false)
        .canReactivate,
    ).toBe(false);
    expect(canRemoveFromBranch(membersOnly, branchPeer, "b1")).toBe(false);
    // Assignments-only tenant role is not tenant level for
    // remove-from-branch either (pair-or-branch-scope only).
    expect(canRemoveFromBranch(assignmentsOnly, branchPeer, "b1")).toBe(false);
    expect(canRemoveFromBranch(assignmentsOnly, employeeAt(["b1"]), "b1")).toBe(false);
    expect(canRemoveFromBranch(assignmentsOnly, tenantPeer, "b1")).toBe(false);
  });

  it("owner actor is never peer-blocked; absent flags read as not-a-peer", () => {
    expect(employeeActionAccess(owner, tenantPeer, false)).toMatchObject({
      canEdit: true,
      canDeactivate: true,
      canRemoveEmployee: true,
      showPeerManagerNote: false,
    });
    expect(canRemoveFromBranch(owner, branchPeer, "b1")).toBe(true);
    expect(employeeActionAccess(branchManager, employeeAt(["b1"]), false)).toMatchObject({
      canEdit: true,
      canDeactivate: true,
      showPeerManagerNote: false,
    });
  });

  it("members-only plus branch manager of the branch: deactivate via branch-sole", () => {
    const membersAndBranch: EmployeeActorAccess = {
      isOwner: false,
      tenantPermissions: [MEMBERS],
      branchPermissions: { b1: [ASSIGNMENTS] },
    };
    expect(employeeActionAccess(membersAndBranch, employeeAt(["b1"]), false).canDeactivate).toBe(
      true,
    );
    expect(employeeActionAccess(membersAndBranch, branchPeer, false).canDeactivate).toBe(false);
  });
});

describe("permission matrix: Branch Manager job is not offered to branch managers", () => {
  const roles = [
    { id: "owner", name: "Owner", isProtected: true, permissions: [MEMBERS, ASSIGNMENTS] },
    { id: "bm", name: "Branch Manager", permissions: [ASSIGNMENTS, "orders.view"] },
    // Renamed/cloned manager job: judged on permission content, not name.
    { id: "lead", name: "Shift Lead", permissions: [ASSIGNMENTS] },
    { id: "cashier", name: "Cashier", permissions: ["orders.view"] },
    { id: "kitchen", name: "Kitchen", permissions: ["kitchen.view"] },
  ];
  it("assignment-managing is permission content, not the job name", () => {
    expect(isAssignmentManagingRole(roles[1]!)).toBe(true);
    expect(isAssignmentManagingRole(roles[2]!)).toBe(true);
    expect(isAssignmentManagingRole(roles[3]!)).toBe(false);
  });
  it("add flow: branch manager sees no assignment-managing job; tenant level does", () => {
    expect(canOfferAssignmentManagingRoleOnAdd(branchManager)).toBe(false);
    expect(canOfferAssignmentManagingRoleOnAdd(assignmentsOnly)).toBe(false);
    expect(canOfferAssignmentManagingRoleOnAdd(membersOnly)).toBe(false);
    expect(canOfferAssignmentManagingRoleOnAdd(businessManager)).toBe(true);
    expect(canOfferAssignmentManagingRoleOnAdd(owner)).toBe(true);
    const offered = offerableBranchRoles(roles, {
      canOfferAssignmentManaging: canOfferAssignmentManagingRoleOnAdd(branchManager),
    });
    expect(offered.map((r) => r.id)).toEqual(["cashier", "kitchen"]);
  });
  it("change flow: branch manager sees none; tenant assignments may offer them", () => {
    expect(canOfferAssignmentManagingRoleOnChange(branchManager)).toBe(false);
    expect(canOfferAssignmentManagingRoleOnChange(assignmentsOnly)).toBe(true);
    expect(canOfferAssignmentManagingRoleOnChange(businessManager)).toBe(true);
    const offered = offerableBranchRoles(roles, {
      canOfferAssignmentManaging: canOfferAssignmentManagingRoleOnChange(branchManager),
    });
    expect(offered.map((r) => r.id)).toEqual(["cashier", "kitchen"]);
  });
  it("change flow: an already-held assignment-managing job stays visible (locked), never dropped", () => {
    const offered = offerableBranchRoles(roles, {
      canOfferAssignmentManaging: false,
      currentRoleIds: ["bm", "cashier"],
    });
    expect(offered.map((r) => r.id)).toEqual(["bm", "cashier", "kitchen"]);
  });
  it("Owner job is never offered at any level", () => {
    for (const canOfferAssignmentManaging of [true, false]) {
      const offered = offerableBranchRoles(roles, { canOfferAssignmentManaging });
      expect(offered.some((r) => r.id === "owner")).toBe(false);
    }
  });
});

describe("edit with withheld mobile never forces a mobile change", () => {
  const withheld = { mobile: null };
  const shown = { mobile: "0300 1234567" };
  it("withheld: name-only validation and payload, whatever the field holds", () => {
    expect(mobileWithheld(withheld)).toBe(true);
    expect(validateEmployeeEdit(withheld, { displayName: "Ali Raza", mobile: "" })).toEqual({});
    expect(employeeEditPayload(withheld, { displayName: " Ali Raza ", mobile: "" })).toEqual({
      displayName: "Ali Raza",
    });
    expect(employeeEditPayload(withheld, { displayName: "Ali", mobile: "0321 7654321" })).toEqual({
      displayName: "Ali",
    });
  });
  it("shown and unchanged: mobile omitted from the PATCH", () => {
    expect(mobileWithheld(shown)).toBe(false);
    expect(validateEmployeeEdit(shown, { displayName: "Ali", mobile: "0300 1234567" })).toEqual({});
    expect(employeeEditPayload(shown, { displayName: "Ali", mobile: "0300 1234567" })).toEqual({
      displayName: "Ali",
    });
  });
  it("shown and changed: validated like the backend and included", () => {
    expect(employeeEditPayload(shown, { displayName: "Ali", mobile: "0321 7654321" })).toEqual({
      displayName: "Ali",
      mobile: "0321 7654321",
    });
    expect(
      validateEmployeeEdit(shown, { displayName: "Ali", mobile: "042 35770000" }).mobile,
    ).toBeTruthy();
    expect(validateEmployeeEdit(shown, { displayName: "Ali", mobile: "" }).mobile).toBeTruthy();
  });
  it("blank or over-long name is refused in both cases", () => {
    expect(
      validateEmployeeEdit(withheld, { displayName: " ", mobile: "" }).displayName,
    ).toBeTruthy();
    expect(
      validateEmployeeEdit(shown, { displayName: "x".repeat(201), mobile: shown.mobile })
        .displayName,
    ).toContain("200");
  });
});

describe("last-owner count comes from the unfiltered list only", () => {
  it("unknown until the unfiltered list loads — UI must not claim last owner", () => {
    expect(knownOwnerCount(undefined)).toBeNull();
    expect(knownOwnerCount(null)).toBeNull();
  });
  it("counts owners in the whole business", () => {
    expect(knownOwnerCount([{ isOwner: true }, { isOwner: false }])).toBe(1);
    expect(knownOwnerCount([{ isOwner: true }, { isOwner: true }])).toBe(2);
    expect(knownOwnerCount([])).toBe(0);
  });
});

describe("unenforced permissions are never offered (01 §4.1)", () => {
  it("hides sales/products, keeps enforced ones incl. billing.view, dedupes", () => {
    expect(
      offerablePermissions([
        "orders.view",
        "sales.create",
        "sales.refund",
        "products.view",
        "products.manage",
        "billing.view",
        "catalog.view",
        "orders.view",
      ]),
    ).toEqual(["billing.view", "catalog.view", "orders.view"]);
  });

  it("catalogue isEnforced flag wins over the fallback list", () => {
    expect(
      offerablePermissions([
        { name: "billing.view", isEnforced: true },
        { name: "sales.create", isEnforced: false },
        // Flag absent: fallback list applies.
        { name: "products.view" },
        { name: "orders.view" },
        // A future unenforced key the fallback list does not know.
        { name: "future.legacy", isEnforced: false },
      ]),
    ).toEqual(["billing.view", "orders.view"]);
  });
});

describe("add existing member to own branch (UX-034, D-153 R-02)", () => {
  it("branch manager: own branch only — another branch is hidden, not offered", () => {
    expect(canAddExistingMemberToBranch(branchManager, "b1")).toBe(true);
    expect(canAddExistingMemberToBranch(branchManager, "b2")).toBe(false);
  });
  it("owner and store manager unchanged: not offered (full list already reaches everyone)", () => {
    expect(canAddExistingMemberToBranch(owner, "b1")).toBe(false);
    expect(canAddExistingMemberToBranch(businessManager, "b1")).toBe(false);
  });
  it("assignments-only delegate passes the server gate; members-only and cashier do not", () => {
    expect(canAddExistingMemberToBranch(assignmentsOnly, "b1")).toBe(true);
    expect(canAddExistingMemberToBranch(membersOnly, "b1")).toBe(false);
    expect(canAddExistingMemberToBranch(cashier, "b1")).toBe(false);
  });
  it("picker never offers the owner, yourself, or someone already at this branch", () => {
    const members = [
      { userId: "owner1", displayName: "Owner Person", isTenantOwner: true },
      { userId: "me", displayName: "Branch Manager", isTenantOwner: false },
      { userId: "here", displayName: "Already Here", isTenantOwner: false },
      { userId: "away", displayName: "Works Elsewhere", isTenantOwner: false },
      { userId: "none", displayName: null, isTenantOwner: false },
    ];
    const candidates = assignableCandidates(members, {
      currentStaffIds: new Set(["here", "me"]),
      myUserId: "me",
    });
    expect(candidates.map((m) => m.userId)).toEqual(["away", "none"]);
    expect(filterAssignableMembers(candidates, "elsewhere").map((m) => m.userId)).toEqual(["away"]);
    expect(filterAssignableMembers(candidates, "")).toHaveLength(2);
  });
});

describe("team prototype helpers", () => {
  const emp = (id: string, job: string, status: "active" | "pending" | "suspended") => ({
    userId: id, displayName: `Person ${id}`, email: null, mobile: "0300 1",
    status, isOwner: false,
    branches: [{ branchId: "b1", branchName: "Main", roles: [{ id: job, name: job }] }],
  });
  it("job counts, status/job/search filters are exact over the full list", () => {
    const list = [emp("1", "Cashier", "active"), emp("2", "Cashier", "pending"), emp("3", "Waiter", "active")];
    expect(employeeJobCounts(list)).toEqual([{ job: "Cashier", count: 2 }, { job: "Waiter", count: 1 }]);
    expect(filterEmployees(list, "", { status: "pending" })).toHaveLength(1);
    expect(filterEmployees(list, "waiter", { job: "Waiter" })).toHaveLength(1);
    expect(filterEmployees(list, "cashier", { job: "Waiter" })).toHaveLength(0);
  });
  it("pager clamps and ellipsizes like the prototype", () => {
    const items = Array.from({ length: 86 }, (_, i) => i + 1);
    expect(paginate(items, 1, 10)).toMatchObject({ from: 1, to: 10, total: 86, pages: 9 });
    expect(paginate(items, 99, 10)).toMatchObject({ page: 9, from: 81, to: 86 });
    expect(paginate([], 3, 10)).toMatchObject({ from: 0, to: 0, total: 0 });
    expect(pageNumbers(1, 9)).toEqual([1, 2, "…", 9]);
    expect(pageNumbers(5, 9)).toEqual([1, "…", 4, 5, 6, "…", 9]);
  });
  it("initials, activity kinds and day labels", () => {
    expect(initials("Ahmed Khan")).toBe("AK");
    expect(initials("Fatima")).toBe("F");
    expect(activityKind("access.roles_assigned")).toEqual({ kind: "job", label: "Job changed" });
    expect(activityKind("tenant.member_added").label).toBe("Person added");
    expect(activityKind("access.role_permissions_changed").label).toBe("Access changed");
    expect(activityKind("tenant.member_removed").label).toBe("Access off");
    const now = new Date(2027, 0, 2, 12);
    expect(activityDayLabel(new Date(2027, 0, 2, 9).toISOString(), now)).toBe("Today");
    expect(activityDayLabel(new Date(2027, 0, 1, 9).toISOString(), now)).toBe("Yesterday");
  });
});

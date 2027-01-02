import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiProblem } from "@/lib/api/problem";
import { EmployeesSection } from "./EmployeesSection";

/**
 * B10 (UX-034): branch-manager staffing of existing members in the
 * branch Employees tab. Mock-API only — the server guard itself
 * (fresh access.assignments.manage tenant-or-that-branch, peer and
 * seat-limit refusals) is backend-tested; here we prove the UI path,
 * who it is offered to, and the plain limit wording.
 */
const fx = vi.hoisted(() => ({
  isOwner: false,
  tenantPerms: [] as string[],
  branchPerms: {} as Record<string, string[]>,
  usage: null as null | Record<string, unknown>,
  putError: null as null | Error,
  calls: [] as { path: string; method?: string; body?: unknown }[],
}));

vi.mock("@/lib/auth/useSession", () => ({
  usePermissions: () => ({
    access: {
      isOwner: fx.isOwner,
      permissions: fx.tenantPerms,
      branches: Object.entries(fx.branchPerms).map(([branchId, permissions]) => ({
        branchId,
        permissions,
      })),
    },
    canTenant: (p: string) => fx.tenantPerms.includes(p),
    canInBranch: (p: string, branchId: string) =>
      fx.tenantPerms.includes(p) || (fx.branchPerms[branchId] ?? []).includes(p),
  }),
  useTenantSession: () => ({ user: { id: "me" } }),
}));

vi.mock("@/lib/branch/BranchContext", () => ({
  useBranch: () => ({
    branches: [
      { branchId: "b1", name: "Main", status: "Active", isMain: true },
      { branchId: "b2", name: "Second", status: "Active", isMain: false },
    ],
    selectedBranchId: "b1",
    isLoading: false,
  }),
}));

const ROLES = [
  {
    id: "r-cashier",
    name: "Cashier",
    permissions: ["orders.view"],
    memberCount: 1,
    concurrencyStamp: "s",
  },
  {
    id: "r-waiter",
    name: "Waiter",
    permissions: ["orders.view"],
    memberCount: 0,
    concurrencyStamp: "s",
  },
  {
    id: "r-kitchen",
    name: "Kitchen",
    permissions: ["orders.view"],
    memberCount: 0,
    concurrencyStamp: "s",
  },
  {
    id: "r-bm",
    name: "Branch Manager",
    permissions: ["access.assignments.manage", "orders.view"],
    memberCount: 1,
    concurrencyStamp: "s",
  },
];

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
    fx.calls.push({ path, method: opts?.method, body: opts?.body });
    if (path.startsWith("/tenants/t1/employees"))
      return [
        {
          userId: "here",
          displayName: "Already Here",
          email: null,
          mobile: null,
          status: "active",
          isOwner: false,
          branches: [
            { branchId: "b1", branchName: "Main", roles: [{ id: "r-cashier", name: "Cashier" }] },
          ],
        },
      ];
    if (/^\/access\/branches\/b[12]\/employee-usage$/.test(path))
      return (
        fx.usage ?? {
          branchId: "b1",
          used: 2,
          limit: 5,
          isUnlimited: false,
          isConfigured: true,
          remaining: 3,
          isOverLimit: false,
        }
      );
    if (path === "/access/branches/b1/assignable-members")
      return [
        { userId: "owner1", displayName: "Owner Person", isTenantOwner: true },
        { userId: "me", displayName: "Branch Manager Me", isTenantOwner: false },
        { userId: "here", displayName: "Already Here", isTenantOwner: false },
        { userId: "away", displayName: "Sara Elsewhere", isTenantOwner: false },
      ];
    if (path === "/access/branches/b1/staff")
      return [
        {
          userId: "me",
          displayName: "Branch Manager Me",
          isTenantOwner: false,
          roles: [{ id: "r-bm", name: "Branch Manager" }],
        },
        {
          userId: "here",
          displayName: "Already Here",
          isTenantOwner: false,
          roles: [{ id: "r-cashier", name: "Cashier" }],
        },
      ];
    if (/^\/access\/branches\/b[12]\/roles$/.test(path)) return ROLES;
    if (opts?.method === "PUT" && /^\/access\/branches\/b1\/users\/away\/roles$/.test(path)) {
      if (fx.putError) throw fx.putError;
      return [];
    }
    throw new Error(`unexpected ${opts?.method ?? "GET"} ${path}`);
  }),
}));

const MANAGE = "access.assignments.manage";
const READ = "access.assignments.read";

function renderSection(fixedBranchId = "b1", fixedBranchName = "Main") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <EmployeesSection
          tenantId="t1"
          fixedBranchId={fixedBranchId}
          fixedBranchName={fixedBranchName}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function asBranchManager() {
  fx.isOwner = false;
  fx.tenantPerms = [];
  fx.branchPerms = { b1: [MANAGE, READ, "access.roles.read", "orders.view"] };
}

beforeEach(() => {
  fx.isOwner = false;
  fx.tenantPerms = [];
  fx.branchPerms = {};
  fx.usage = null;
  fx.putError = null;
  fx.calls = [];
});

describe("branch-manager staffing of existing members (UX-034)", () => {
  it("branch manager adds an existing member to their own branch with a plain job choice", async () => {
    asBranchManager();
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: /Add existing employee/ }));

    // Only people who can be added here: no owner, no self, nobody
    // already at this branch, and no contacts/other-branch details.
    expect(await screen.findByText("Sara Elsewhere")).toBeInTheDocument();
    expect(screen.queryByText("Owner Person")).toBeNull();
    expect(screen.queryByText("Branch Manager Me")).toBeNull();
    // Jobs a branch manager may give — never Branch Manager itself.
    expect(screen.getByLabelText(/Cashier/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Waiter/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Kitchen/)).toBeInTheDocument();
    expect(screen.queryByText("Branch Manager", { exact: true })).toBeNull();
    expect(screen.getByText(/2 of 5 employees at Main/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Sara Elsewhere/));
    fireEvent.click(screen.getByLabelText(/Waiter/));
    fireEvent.click(screen.getByRole("button", { name: "Add to Main" }));

    expect(
      await screen.findByText("Sara Elsewhere now works at Main as Waiter."),
    ).toBeInTheDocument();
    expect(fx.calls).toContainEqual({
      path: "/access/branches/b1/users/away/roles",
      method: "PUT",
      body: { roleIds: ["r-waiter"] },
    });
    // The picker was read for this branch only.
    expect(
      fx.calls.filter((c) => c.path.includes("assignable-members")).map((c) => c.path),
    ).toEqual(["/access/branches/b1/assignable-members"]);
  });

  it("cross-branch: a manager of Main is not offered staffing at Second", async () => {
    asBranchManager();
    fx.branchPerms.b2 = [READ, "orders.view"];
    renderSection("b2", "Second");
    expect(await screen.findByText(/Employees at Second/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add existing employee/ })).toBeNull();
    expect(fx.calls.some((c) => c.path.includes("assignable-members"))).toBe(false);
  });

  it("owner unchanged: no add-existing button, Add person stays", async () => {
    fx.isOwner = true;
    fx.tenantPerms = ["tenants.members.read", "tenants.members.manage", MANAGE, READ];
    renderSection();
    expect(await screen.findByRole("button", { name: /Add person/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add existing employee/ })).toBeNull();
  });

  it("store manager unchanged: no add-existing button", async () => {
    fx.tenantPerms = ["tenants.members.read", "tenants.members.manage", MANAGE, READ];
    renderSection();
    expect(await screen.findByRole("button", { name: /Add person/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add existing employee/ })).toBeNull();
  });

  it("prototype employees panel: summary, seats meter, chips, row actions, pager", async () => {
    fx.isOwner = true;
    fx.tenantPerms = ["tenants.members.read", "tenants.members.manage", MANAGE, READ];
    renderSection();
    expect(await screen.findByText("People")).toBeInTheDocument();
    expect(screen.getByText("Jobs")).toBeInTheDocument();
    expect(screen.getByText("Seats per branch")).toBeInTheDocument();
    expect(await screen.findByText(/2 of 5 seats/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search name, mobile or job…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /All jobs/ })).toBeInTheDocument();
    expect(screen.getByText("Working")).toBeInTheDocument();
    expect(screen.getByText(/Cashier · Main branch/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change job" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
    expect(screen.getByText("Showing 1–1 of 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Any status")).toBeInTheDocument();
  });

  it("limit reached: plain wording up front and no disabled add tease", async () => {
    asBranchManager();
    fx.usage = {
      branchId: "b1",
      used: 5,
      limit: 5,
      isUnlimited: false,
      isConfigured: true,
      remaining: 0,
      isOverLimit: false,
    };
    renderSection();
    // Three-gate plan refusal: explanation + route, no grey button.
    expect(
      await screen.findByText(/The employee limit for this branch has been reached/),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Add existing employee/ })).toBeNull(),
    );
    expect(screen.getAllByText(/Ask the owner about the plan/).length).toBeGreaterThan(0);
  });

  it("limit refusal from the server is shown in plain words, dialog stays open", async () => {
    asBranchManager();
    fx.putError = new ApiProblem(409, "access.employee_limit_reached", "raw server text");
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: /Add existing employee/ }));
    fireEvent.click(await screen.findByLabelText(/Sara Elsewhere/));
    fireEvent.click(screen.getByLabelText(/Cashier/));
    fireEvent.click(screen.getByRole("button", { name: "Add to Main" }));
    expect(
      await screen.findByText(
        /Your employee limit for this branch has been reached\. Deactivate an employee at this branch/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("raw server text")).toBeNull();
    expect(screen.getByRole("button", { name: "Add to Main" })).toBeInTheDocument();
  });
});

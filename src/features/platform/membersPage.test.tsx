import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MembersPage from "./MembersPage";

const listPlatformMembersMock = vi.fn();
const createPlatformStaffMock = vi.fn();
let granted = new Set<string>();

vi.mock("./api", () => ({
  addMember: vi.fn(),
  createPlatformStaff: (...args: unknown[]) => createPlatformStaffMock(...args),
  createRole: vi.fn(),
  deleteRole: vi.fn(),
  getMember: vi.fn(),
  getUserRoles: vi.fn(async () => []),
  listPlatformMembers: (...args: unknown[]) => listPlatformMembersMock(...args),
  listPlatformPermissions: vi.fn(async () => [
    { name: "access.roles.read", description: "View roles and the permission list" },
    { name: "sales.create", description: "Ring up a sale", isEnforced: false },
    { name: "billing.view", description: "See customers and sales reports", isEnforced: true },
  ]),
  listUsers: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 10 })),
  listRoles: vi.fn(async () => ({
    items: [
      { id: "r1", name: "Helpdesk", description: "", permissions: ["access.roles.read"], memberCount: 1 },
      { id: "r2", name: "Super", description: "", permissions: ["identity.users.delete"], memberCount: 0 },
    ],
    totalCount: 2,
    page: 1,
    pageSize: 100,
  })),
  removeMember: vi.fn(),
  setRolePermissions: vi.fn(),
  setUserRoles: vi.fn(),
  updateRole: vi.fn(),
}));

vi.mock("./platformAccess", () => ({
  P: {
    rolesRead: "access.roles.read",
    rolesManage: "access.roles.manage",
    assignmentsRead: "access.assignments.read",
    assignmentsManage: "access.assignments.manage",
    membersManage: "platform.members.manage",
    usersRead: "identity.users.read",
    usersCreate: "identity.users.create",
  },
  isGuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v.trim()),
  isEnforcedPermission: (p: string, flag?: boolean) =>
    typeof flag === "boolean"
      ? flag
      : !["sales.create", "sales.refund", "products.view", "products.manage"].includes(p),
  permissionPlainName: (p: string, d?: string | null) => d?.trim() || p,
  roleNameError: () => null,
  roleDescriptionError: () => null,
  usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
}));

const ALL = [
  "access.roles.read",
  "access.assignments.read",
  "access.assignments.manage",
  "platform.members.manage",
  "identity.users.read",
  "identity.users.create",
];

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <MembersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  granted = new Set(ALL);
  listPlatformMembersMock.mockReset();
  createPlatformStaffMock.mockReset();
  listPlatformMembersMock.mockResolvedValue({
    items: [
      {
        userId: "11111111-1111-1111-1111-111111111111",
        displayName: "Ayesha",
        email: "ayesha@example.com",
        mobile: "03210000000",
        isActive: true,
        emailConfirmed: false,
        mfaEnrolled: false,
        mustChangePassword: true,
        joinedAt: "2026-12-13T00:00:00Z",
        roles: [{ id: "r1", name: "Support" }],
      },
    ],
    totalCount: 1,
    page: 1,
    pageSize: 100,
  });
  createPlatformStaffMock.mockResolvedValue({
    user: { userId: "22222222-2222-2222-2222-222222222222", isPlatformMember: true },
    roles: [{ id: "r1", name: "Support" }],
    createdAccount: true,
    nextSteps: {
      emailVerificationRequired: true,
      verificationEmailSent: true,
      mustChangePassword: true,
      mfaEnrolled: false,
      // Backend wording after the M2 fix cycle: flag means queued and
      // copy is conditional. The page rebuilds the line from the flags
      // regardless, so an older unconditional string could not render.
      messages: [
        "A verification email is on its way. They must verify their email before signing in. If it does not arrive, ask them to use resend-verification on the sign-in page.",
        "They must change the password you set when they first sign in.",
      ],
    },
  });
});

describe("platform staff management", () => {
  it("lists staff with roles and account flags (no GUID copying)", async () => {
    wrap();
    expect(await screen.findByText("Ayesha")).toBeTruthy();
    expect(screen.getByText(/ayesha@example\.com/)).toBeTruthy();
    expect(screen.getByText(/Email not verified/)).toBeTruthy();
    expect(screen.getByText(/Must change password/)).toBeTruthy();
  });

  it("creates staff in one call and shows the next steps", async () => {
    wrap();
    await screen.findByText("Ayesha");
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "new@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Mobile/), { target: { value: "03219999999" } });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: "long-enough-password" },
    });
    // Role holding permissions outside the caller's own is not offerable
    // in the Add-staff form specifically (scoped to that form, so the
    // role editor / per-user assignment checkboxes cannot mask a bug).
    const staffForm = within(screen.getByLabelText(/^Email/).closest("form")!);
    expect((staffForm.getByLabelText(/Super/) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(staffForm.getByLabelText(/Helpdesk/));
    fireEvent.click(screen.getByRole("button", { name: "Add staff member" }));
    await waitFor(() => expect(createPlatformStaffMock).toHaveBeenCalledTimes(1));
    expect(createPlatformStaffMock).toHaveBeenCalledWith({
      email: "new@example.com",
      mobile: "03219999999",
      displayName: undefined,
      password: "long-enough-password",
      roleIds: ["r1"],
    });
    // Conditional copy only (M2): queued is not "has been sent",
    // and the other server next-step still shows.
    expect(
      await screen.findByText(/A verification link is on its way; if it does not arrive/),
    ).toBeTruthy();
    expect(screen.queryByText(/has been sent/)).toBeNull();
    expect(
      screen.getByText(/must change the password you set/),
    ).toBeTruthy();
  });

  it("staff creation with verificationEmailSent=false says it could not be queued (M2)", async () => {
    createPlatformStaffMock.mockResolvedValue({
      user: { userId: "22222222-2222-2222-2222-222222222222", isPlatformMember: true },
      roles: [{ id: "r1", name: "Support" }],
      createdAccount: false,
      nextSteps: {
        emailVerificationRequired: true,
        verificationEmailSent: false,
        mustChangePassword: false,
        mfaEnrolled: true,
        messages: [
          "Their email is not verified and the verification email could not be queued just now. Ask them to use resend-verification on the sign-in page.",
        ],
      },
    });
    wrap();
    await screen.findByText("Ayesha");
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "new@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Mobile/), { target: { value: "03219999999" } });
    fireEvent.change(screen.getByLabelText(/^Password/), {
      target: { value: "long-enough-password" },
    });
    const staffForm = within(screen.getByLabelText(/^Email/).closest("form")!);
    fireEvent.click(staffForm.getByLabelText(/Helpdesk/));
    fireEvent.click(screen.getByRole("button", { name: "Add staff member" }));
    expect(
      await screen.findByText(/verification email could not be queued just now/),
    ).toBeTruthy();
    expect(screen.queryByText(/on its way|has been sent/)).toBeNull();
  });

  it("mirrors backend staff validation: Pakistani mobile, common password, name max", async () => {
    wrap();
    await screen.findByText("Ayesha");
    const staffForm = within(screen.getByLabelText(/^Email/).closest("form")!);
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "new@example.com" } });
    // Landline / non-Pakistani-mobile: server always 400s, so submit stays off.
    fireEvent.change(screen.getByLabelText(/^Mobile/), { target: { value: "04235780000" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "password123" } });
    fireEvent.click(staffForm.getByLabelText(/Helpdesk/));
    expect(await screen.findByText(/valid Pakistani mobile/)).toBeTruthy();
    expect(screen.getByText(/too common/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add staff member" })).toHaveProperty("disabled", true);
    // Fix both, break the name instead (backend max 200 trimmed).
    fireEvent.change(screen.getByLabelText(/^Mobile/), { target: { value: "+92 321 9999999" } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "long-enough-password" } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "x".repeat(201) } });
    expect(await screen.findByText(/display name is too long \(max 200/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add staff member" })).toHaveProperty("disabled", true);
    expect(createPlatformStaffMock).not.toHaveBeenCalled();
  });

  it("staff list shows total and pages instead of silently capping at 100", async () => {
    listPlatformMembersMock.mockResolvedValue({
      items: [{
        userId: "11111111-1111-1111-1111-111111111111", displayName: "Ayesha",
        email: "ayesha@example.com", mobile: "03210000000", isActive: true,
        emailConfirmed: true, mfaEnrolled: true, mustChangePassword: false,
        joinedAt: "2026-12-13T00:00:00Z", roles: [],
      }],
      totalCount: 250, page: 1, pageSize: 100,
    });
    wrap();
    expect(await screen.findByText(/Showing 1–100 of 250 staff/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(listPlatformMembersMock).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2, pageSize: 100 }),
      ),
    );
  });

  it("hides create card without roles.read even with the create gate", async () => {
    granted = new Set(ALL.filter((p) => p !== "access.roles.read"));
    wrap();
    await screen.findByText("Ayesha");
    expect(screen.queryByText("Add platform staff")).toBeNull();
  });

  it("hides list without assignments.read even with users.read", async () => {
    granted = new Set(ALL.filter((p) => p !== "access.assignments.read"));
    wrap();
    await waitFor(() => expect(screen.queryByText("Platform staff")).toBeNull());
    expect(listPlatformMembersMock).not.toHaveBeenCalled();
  });

  it("hides list without users.read and create without the full gate", async () => {
    granted = new Set(["access.roles.read", "access.assignments.read"]);
    wrap();
    await waitFor(() => expect(screen.queryByText("Platform staff")).toBeNull());
    expect(screen.queryByText("Add platform staff")).toBeNull();
    expect(listPlatformMembersMock).not.toHaveBeenCalled();
  });
});

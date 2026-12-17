import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProblem } from "@/lib/api/problem";
import TenantDetailPage from "./TenantDetailPage";

/**
 * A7 (UX-013/UX-014) + B11 seed: first direct tests for platform tenant
 * detail. Covers the single merged Invoices table and the erasure-standard
 * delete gate (identity echo typed exactly + reason required, wrong echo
 * blocks, failure feedback inside the dialog, permission-true delete).
 */

const deleteTenantMock = vi.fn();
let granted = new Set<string>();

const TENANT_ID = "11111111-1111-1111-1111-111111111111";

vi.mock("./api", () => ({
  assignPlan: vi.fn(),
  deleteTenant: (...args: unknown[]) => deleteTenantMock(...args),
  extendGrace: vi.fn(),
  extendTrial: vi.fn(),
  getTenant: vi.fn(async () => ({
    tenant: {
      id: TENANT_ID,
      name: "Chai House",
      status: "Archived",
      statusReason: "Closed down",
      createdAt: "2026-01-01T00:00:00Z",
      statusChangedAt: "2026-12-01T00:00:00Z",
    },
    subscription: null,
    store: {
      storeId: "s1",
      slug: "chai-house",
      status: "Archived",
      isPublic: false,
      branches: [
        { branchId: "b1", code: "MAIN", name: "Main branch", status: "Archived", isMain: true },
      ],
    },
  })),
  getTenantInvoices: vi.fn(async () => ({
    items: [
      {
        id: "inv1", number: "INV-2026-001", subscriptionId: "sub1",
        issuedAtUtc: "2026-11-01T00:00:00Z", dueAtUtc: "2026-11-08T00:00:00Z",
        periodStartUtc: "2026-11-01T00:00:00Z", periodEndUtc: "2026-12-01T00:00:00Z",
        currency: "PKR", subtotal: 5000, total: 5000, paid: 5000, outstanding: 0,
        status: "Paid", lines: [],
      },
      {
        id: "inv2", number: "INV-2026-002", subscriptionId: "sub1",
        issuedAtUtc: "2026-12-01T00:00:00Z", dueAtUtc: "2026-12-08T00:00:00Z",
        periodStartUtc: "2026-12-01T00:00:00Z", periodEndUtc: "2027-01-01T00:00:00Z",
        currency: "PKR", subtotal: 5000, total: 5000, paid: 2000, outstanding: 3000,
        status: "PartiallyPaid", lines: [],
      },
    ],
    totalCount: 2, page: 1, pageSize: 100,
  })),
  getTenantOrder: vi.fn(),
  getTenantOrders: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 20 })),
  listFeatures: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 100 })),
  listPlanVersions: vi.fn(async () => []),
  listPlans: vi.fn(async () => ({ items: [], totalCount: 0, page: 1, pageSize: 100 })),
  reactivateSubscription: vi.fn(),
  recordCashPayment: vi.fn(),
  setOverrides: vi.fn(),
  suspendSubscription: vi.fn(),
  tenantLifecycle: vi.fn(),
}));

vi.mock("./platformAccess", () => ({
  P: {
    supportRead: "platform.support.read",
    subscriptionsManage: "platform.subscriptions.manage",
    tenantsManageStatus: "tenants.manage_status",
    tenantsDelete: "tenants.delete",
  },
  usePlatformAccess: () => ({ can: (p: string) => granted.has(p) }),
}));

const ALL = [
  "platform.support.read",
  "platform.subscriptions.manage",
  "tenants.manage_status",
  "tenants.delete",
];

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/platform/tenants/${TENANT_ID}`]}>
        <Routes>
          <Route path="/platform/tenants/:id" element={<TenantDetailPage />} />
          <Route path="/platform/tenants" element={<p>Tenant list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openDeleteDialog() {
  const button = await screen.findByRole("button", { name: "Delete tenant" });
  fireEvent.click(button);
  return screen.findByRole("dialog");
}

beforeEach(() => {
  granted = new Set(ALL);
  deleteTenantMock.mockReset();
  deleteTenantMock.mockResolvedValue(undefined);
});

describe("TenantDetailPage invoices (UX-013)", () => {
  it("renders exactly one invoices table with the merged columns", async () => {
    wrap();
    expect(await screen.findByText("INV-2026-001")).toBeInTheDocument();
    // One truth: each invoice and the card heading appear once, not twice.
    expect(screen.getAllByText("INV-2026-001")).toHaveLength(1);
    expect(screen.getAllByText("INV-2026-002")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "Invoices" })).toHaveLength(1);
    // Union of both old copies' columns.
    for (const col of ["Invoice", "Status", "Total", "Paid", "Still owed", "Issued / due"]) {
      expect(screen.getByRole("columnheader", { name: col })).toBeInTheDocument();
    }
    expect(screen.getByText("All 2 invoice(s) for this business.")).toBeInTheDocument();
  });

  it("hides invoices without the subscription permission", async () => {
    granted = new Set(["platform.support.read", "tenants.manage_status", "tenants.delete"]);
    wrap();
    await screen.findByRole("button", { name: "Delete tenant" });
    expect(screen.queryByRole("heading", { name: "Invoices" })).not.toBeInTheDocument();
    expect(screen.queryByText("INV-2026-001")).not.toBeInTheDocument();
  });
});

describe("TenantDetailPage delete tenant (UX-014)", () => {
  it("echoes identity, lists scope, and gates on typed echo + reason", async () => {
    wrap();
    const dialog = await openDeleteDialog();
    const d = within(dialog);

    // Identity echo + scope, worded unlike suspend/archive.
    expect(d.getByText(/permanently delete the archived business/)).toBeInTheDocument();
    expect(d.getAllByText(/chai-house/).length).toBeGreaterThan(0);
    expect(d.getByText(/What will be removed:/)).toBeInTheDocument();
    expect(d.getByText(/menu, orders, customer details/i)).toBeInTheDocument();
    expect(d.getByText(/kept for the books/)).toBeInTheDocument();
    expect(d.getByText(/not suspending or archiving/i)).toBeInTheDocument();
    expect(d.getByText(/cannot be undone/i)).toBeInTheDocument();

    const confirm = d.getByRole("button", { name: 'Delete "Chai House" permanently' });
    const echo = d.getByLabelText(/Type the shop address "chai-house" to confirm/);
    const reason = d.getByLabelText(/Why is this business being deleted\?/);

    // Nothing entered: locked.
    expect(confirm).toBeDisabled();

    // Wrong echo + reason: still locked, mismatch named.
    fireEvent.change(reason, { target: { value: "Owner asked to close the account" } });
    fireEvent.change(echo, { target: { value: "chai-hous" } });
    expect(confirm).toBeDisabled();
    expect(d.getByText(/does not match "chai-house"/)).toBeInTheDocument();

    // Right echo, reason cleared: still locked (reason is required).
    fireEvent.change(echo, { target: { value: "chai-house" } });
    fireEvent.change(reason, { target: { value: "   " } });
    expect(confirm).toBeDisabled();

    // Both satisfied: unlocks and deletes exactly this tenant, sending the
    // reason for the audit trail.
    fireEvent.change(reason, { target: { value: "Owner asked to close the account" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(deleteTenantMock).toHaveBeenCalledTimes(1));
    expect(deleteTenantMock).toHaveBeenCalledWith(TENANT_ID, "Owner asked to close the account");
    expect(await screen.findByText("Tenant list")).toBeInTheDocument();
  });

  it("keeps the dialog open with the error inside it when delete fails", async () => {
    deleteTenantMock.mockRejectedValue(
      new ApiProblem(409, "tenant.conflict", "Archive the tenant before deleting it."),
    );
    wrap();
    const dialog = await openDeleteDialog();
    const d = within(dialog);
    fireEvent.change(d.getByLabelText(/Why is this business being deleted\?/), {
      target: { value: "Duplicate account" },
    });
    fireEvent.change(d.getByLabelText(/Type the shop address "chai-house" to confirm/), {
      target: { value: "chai-house" },
    });
    fireEvent.click(d.getByRole("button", { name: 'Delete "Chai House" permanently' }));
    // Feedback in place: error inside the still-open dialog, no navigation.
    expect(await d.findByRole("alert")).toHaveTextContent(/could not|Archive|delete/i);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("Tenant list")).not.toBeInTheDocument();
  });

  it("resets the gate on reopen — a typed echo never carries over", async () => {
    wrap();
    let dialog = await openDeleteDialog();
    let d = within(dialog);
    fireEvent.change(d.getByLabelText(/Why is this business being deleted\?/), {
      target: { value: "Owner request" },
    });
    fireEvent.change(d.getByLabelText(/Type the shop address "chai-house" to confirm/), {
      target: { value: "chai-house" },
    });
    expect(d.getByRole("button", { name: 'Delete "Chai House" permanently' })).toBeEnabled();
    fireEvent.click(d.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    dialog = await openDeleteDialog();
    d = within(dialog);
    expect(d.getByLabelText(/Type the shop address "chai-house" to confirm/)).toHaveValue("");
    expect(d.getByLabelText(/Why is this business being deleted\?/)).toHaveValue("");
    expect(d.getByRole("button", { name: 'Delete "Chai House" permanently' })).toBeDisabled();
    expect(deleteTenantMock).not.toHaveBeenCalled();
  });

  it("does not offer delete without tenants.delete", async () => {
    granted = new Set(["platform.support.read", "tenants.manage_status"]);
    wrap();
    // Archived tenant: Restore (manage_status) shows, Delete must not.
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete tenant" })).not.toBeInTheDocument();
  });
});

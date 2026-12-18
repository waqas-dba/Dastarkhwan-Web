import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

/**
 * Tables + waiters API.
 *
 * Backend truth: table/section CRUD lives under /store/branches/{id}/…
 * and is enforced by tables.view|store.view / tables.manage|store.manage
 * (D-146A); sessions live under /orders/table-sessions and are enforced
 * by orders.view / orders.create / orders.update. Branch/store reads
 * enforce store.view only, catalog reads catalog.view only — the manage
 * permissions do not substitute there.
 */

export interface TableSession {
  id: string;
  branchId: string;
  tableId: string;
  /** Table name (e.g. "Table 4") so staff surfaces need no join. */
  tableName?: string | null;
  status: string | number;
  waiterUserId?: string | null;
  openedByUserId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  openedAtUtc: string;
  billRequestedAtUtc?: string | null;
  closedAtUtc?: string | null;
  concurrencyStamp: string;
  expiresAtUtc?: string | null;
  waiterAssignedAtUtc?: string | null;
}
export interface SessionBillOrder {
  orderId: string;
  orderNumber: string;
  status: string | number;
  paymentStatus: string | number;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  serviceChargeAmount?: number;
  total: number;
  amountPaid: number;
  amountRefunded: number;
}
export interface SessionDetail {
  session: TableSession;
  bill: {
    sessionId: string;
    status: string | number;
    orders: SessionBillOrder[];
    subtotal: number;
    discountAmount: number;
    taxAmount: number;
    serviceChargeAmount?: number;
    deliveryCharge: number;
    total: number;
    amountPaid: number;
    amountRefunded: number;
    outstandingAmount: number;
  };
}

export interface BranchSectionDto {
  id: string;
  branchId: string;
  name: string;
  displayOrder: number;
  isActive: boolean;
}

export interface BranchTableDto {
  id: string;
  branchId: string;
  sectionId?: string | null;
  sectionName?: string | null;
  name: string;
  capacity?: number | null;
  notes?: string | null;
  isActive: boolean;
  hasActiveQr?: boolean;
  failedQrAttemptCount?: number;
  /** MVP-04: when the most recent failed QR try happened. */
  lastFailedQrAttemptAtUtc?: string | null;
}

export interface TableQrIssued {
  /** Raw token — shown by the backend exactly once, at issue/rotate. */
  token: string;
  /** Guest link for the token, built from this app's own origin. */
  url: string;
}

const base = "/orders/table-sessions";
const storeBase = "/store";

function qrFromResponse(raw: Record<string, unknown>): TableQrIssued {
  const token = String(raw.rawToken ?? raw.token ?? "");
  const payload = String(raw.payloadUrl ?? raw.url ?? "");
  // The guest table page is /t/{token} in this app; prefer building it from
  // our own origin so a printed code always points at the deployed site.
  const url = token
    ? `${window.location.origin}/t/${token}`
    : payload;
  return { token, url };
}

export const tablesApi = {
  list: (branchId: string, status?: string, page = 1): Promise<Page<TableSession>> => {
    const qs = new URLSearchParams({ branchId, page: String(page), pageSize: "100" });
    if (status) qs.set("status", status);
    return apiRequest(`${base}?${qs.toString()}`).then(toPage<TableSession>);
  },
  /** Live sessions only (Open + BillRequested), every page — an unfiltered
   *  newest-100 history page can push a still-live older session off the
   *  floor, rendering its table "Free" (M13). */
  listLive: async (branchId: string): Promise<TableSession[]> => {
    const all: TableSession[] = [];
    for (const status of ["0", "1"]) {
      let page = 1;
      for (;;) {
        const data = await tablesApi.list(branchId, status, page);
        all.push(...data.items);
        if (page * 100 >= data.totalCount || data.items.length === 0) break;
        page += 1;
      }
    }
    return all;
  },
  get: (id: string) => apiRequest<SessionDetail>(`${base}/${id}`),
  open: (body: {
    branchId: string;
    tableId: string;
    waiterUserId: string | null;
    customerName: string | null;
    customerPhone: string | null;
  }) => apiRequest<TableSession>(base, { method: "POST", body }),
  addOrder: (sessionId: string, body: Record<string, unknown>) =>
    apiRequest(`${base}/${sessionId}/orders`, { method: "POST", body }),
  requestBill: (id: string) =>
    apiRequest(`${base}/${id}/request-bill`, { method: "POST", body: {} }),
  /** MVP-08: BillRequested → Open — guests want another round after
   *  asking for the bill. Same bill, ordering re-enabled both planes. */
  reopen: (id: string) =>
    apiRequest(`${base}/${id}/reopen`, { method: "POST", body: {} }),
  assignWaiter: (id: string, waiterUserId: string | null) =>
    apiRequest(`${base}/${id}/assign-waiter`, { method: "POST", body: { waiterUserId } }),
  close: (id: string, stamp: string) =>
    apiRequest(`${base}/${id}/close`, { method: "POST", body: { expectedConcurrencyStamp: stamp } }),
  cancel: (id: string, reason: string, stamp: string) =>
    apiRequest(`${base}/${id}/cancel`, {
      method: "POST",
      body: { reason, expectedConcurrencyStamp: stamp },
    }),

  /* Table / area registration (tables.view|store.view to read,
   * tables.manage|store.manage to change — D-146A).
     Defined here, not in store-admin, because this feature owns the floor:
     the DTOs carry capacity/notes/hasActiveQr, which the store-admin types
     do not surface. */
  listSections: (branchId: string) =>
    apiRequest<BranchSectionDto[]>(`${storeBase}/branches/${branchId}/sections`),
  createSection: (branchId: string, body: { name: string; displayOrder: number }) =>
    apiRequest<BranchSectionDto>(`${storeBase}/branches/${branchId}/sections`, {
      method: "POST",
      body,
    }),
  updateSection: (
    branchId: string,
    sectionId: string,
    body: { name: string; displayOrder: number },
  ) =>
    apiRequest<BranchSectionDto>(`${storeBase}/branches/${branchId}/sections/${sectionId}`, {
      method: "PUT",
      body,
    }),
  toggleSection: (branchId: string, sectionId: string, active: boolean) =>
    apiRequest(
      `${storeBase}/branches/${branchId}/sections/${sectionId}/${active ? "activate" : "deactivate"}`,
      { method: "POST", body: {} },
    ),
  listTables: (branchId: string) =>
    apiRequest<BranchTableDto[]>(`${storeBase}/branches/${branchId}/tables`),
  createTable: (
    branchId: string,
    body: { name: string; sectionId: string | null; capacity: number | null; notes: string | null },
  ) =>
    apiRequest<BranchTableDto>(`${storeBase}/branches/${branchId}/tables`, {
      method: "POST",
      body,
    }),
  updateTable: (
    branchId: string,
    tableId: string,
    body: { name: string; sectionId: string | null; capacity: number | null; notes: string | null },
  ) =>
    apiRequest<BranchTableDto>(`${storeBase}/branches/${branchId}/tables/${tableId}`, {
      method: "PUT",
      body,
    }),
  toggleTable: (branchId: string, tableId: string, active: boolean) =>
    apiRequest(
      `${storeBase}/branches/${branchId}/tables/${tableId}/${active ? "activate" : "deactivate"}`,
      { method: "POST", body: {} },
    ),
  issueTableQr: async (branchId: string, tableId: string): Promise<TableQrIssued> =>
    qrFromResponse(
      await apiRequest<Record<string, unknown>>(
        `${storeBase}/branches/${branchId}/tables/${tableId}/qr`,
        { method: "POST", body: {} },
      ),
    ),
  /** MVP-04: clear the failed-QR signal after a staff check. */
  resetFailedQrAttempts: (branchId: string, tableId: string) =>
    apiRequest<BranchTableDto>(
      `${storeBase}/branches/${branchId}/tables/${tableId}/qr/reset-failed-attempts`,
      { method: "POST", body: {} },
    ),
  revokeTableQr: (branchId: string, tableId: string) =>
    apiRequest(`${storeBase}/branches/${branchId}/tables/${tableId}/qr/revoke`, {
      method: "POST",
      body: { reason: null },
    }),
};

import { apiDownload, apiRequest } from "@/lib/api/client";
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
  /** Ordering paused for this table only: QR scans to the menu with
   *  "Ordering paused, ask waiter"; sitting/orders/bill continue and
   *  Resume uses the same QR. Absent on older backends = not paused. */
  orderingPaused?: boolean;
  /** Stable QR version. null with hasActiveQr = a legacy card printed
   *  before reprintable codes: it keeps working, but the same code
   *  cannot be reprinted until the owner uses Change QR once. */
  qrVersion?: number | null;
  failedQrAttemptCount?: number;
  /** MVP-04: when the most recent failed QR try happened. */
  lastFailedQrAttemptAtUtc?: string | null;
}

export interface TableQrIssued {
  /** Raw token for the current QR version. Print-same returns the SAME
   *  token every time; only owner Change QR makes a new one. */
  token: string;
  /** Guest link for the token, built from this app's own origin. */
  url: string;
  /** QR version this token belongs to (null/absent = legacy card). */
  qrVersion?: number | null;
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
  const qr = (raw.qr ?? {}) as Record<string, unknown>;
  const version = raw.qrVersion ?? qr.qrVersion;
  return { token, url, qrVersion: typeof version === "number" ? version : null };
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
  /** Move the open bill/session to another (free) table: bill + guest
   *  screen move together, kitchen is not re-notified. Route follows
   *  the existing session-action pattern — confirm with BE lane. */
  moveSession: (id: string, targetTableId: string, expectedConcurrencyStamp: string) =>
    apiRequest<TableSession>(`${base}/${id}/move`, {
      method: "POST",
      body: { targetTableId, expectedConcurrencyStamp },
    }),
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
  /** Issue-or-print-same: first call makes the QR, every later call
   *  returns the SAME code for reprinting — it never rotates, so the
   *  card already on the table keeps working. Legacy cards answer
   *  409 store.qr_legacy_reprint_unavailable (old card works; owner
   *  Change QR once makes it reprintable). */
  printSameTableQr: async (branchId: string, tableId: string): Promise<TableQrIssued> =>
    qrFromResponse(
      await apiRequest<Record<string, unknown>>(
        `${storeBase}/branches/${branchId}/tables/${tableId}/qr`,
        { method: "POST", body: {} },
      ),
    ),
  /** Same-QR PNG picture. Never rotates. */
  downloadSameTableQrPng: async (branchId: string, table: { id: string; name: string }) => {
    const blob = await apiDownload(
      `${storeBase}/branches/${branchId}/tables/${table.id}/qr/image`,
      "tenant",
      { method: "POST" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dastarkhwan-table-qr-${table.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    a.click();
    URL.revokeObjectURL(url);
  },
  /** Owner-only (store.manage): Change QR — a NEW code; the old
   *  printed card stops working at once. Rare: misuse/lost trust. */
  replaceTableQr: async (branchId: string, tableId: string): Promise<TableQrIssued> =>
    qrFromResponse(
      await apiRequest<Record<string, unknown>>(
        `${storeBase}/branches/${branchId}/tables/${tableId}/qr/replace`,
        { method: "POST", body: {} },
      ),
    ),
  /** Quiet staff signal only — no normal-list Clear button; the
   *  endpoint stays for advanced/support use. */
  resetFailedQrAttempts: (branchId: string, tableId: string) =>
    apiRequest<BranchTableDto>(
      `${storeBase}/branches/${branchId}/tables/${tableId}/qr/reset-failed-attempts`,
      { method: "POST", body: {} },
    ),
  /** Owner-only (store.manage): Stop QR — no new orders from the
   *  printed card; existing orders/bill and manual ordering stay. */
  revokeTableQr: (branchId: string, tableId: string) =>
    apiRequest(`${storeBase}/branches/${branchId}/tables/${tableId}/qr/revoke`, {
      method: "POST",
      body: { reason: null },
    }),
  /** Pause ordering at this table (tables.manage|store.manage). The
   *  QR, sitting, orders and bill are untouched. */
  pauseTableOrdering: (branchId: string, tableId: string) =>
    apiRequest<BranchTableDto>(
      `${storeBase}/branches/${branchId}/tables/${tableId}/pause-ordering`,
      { method: "POST", body: {} },
    ),
  resumeTableOrdering: (branchId: string, tableId: string) =>
    apiRequest<BranchTableDto>(
      `${storeBase}/branches/${branchId}/tables/${tableId}/resume-ordering`,
      { method: "POST", body: {} },
    ),
};

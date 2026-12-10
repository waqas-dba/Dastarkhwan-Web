import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

export interface TableSession {
  id: string;
  branchId: string;
  tableId: string;
  status: string | number;
  waiterUserId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  openedAtUtc: string;
  billRequestedAtUtc?: string | null;
  closedAtUtc?: string | null;
  concurrencyStamp: string;
  expiresAtUtc?: string | null;
}
export interface SessionBillOrder {
  orderId: string;
  orderNumber: string;
  status: string | number;
  paymentStatus: string | number;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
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
    deliveryCharge: number;
    total: number;
    amountPaid: number;
    amountRefunded: number;
    outstandingAmount: number;
  };
}

const base = "/orders/table-sessions";

export const tablesApi = {
  list: (branchId: string, status?: string): Promise<Page<TableSession>> => {
    const qs = new URLSearchParams({ branchId, page: "1", pageSize: "50" });
    if (status) qs.set("status", status);
    return apiRequest(`${base}?${qs.toString()}`).then(toPage<TableSession>);
  },
  get: (id: string) => apiRequest<SessionDetail>(`${base}/${id}`),
  open: (body: { branchId: string; tableId: string; waiterUserId: string | null; customerName: string | null; customerPhone: string | null }) =>
    apiRequest<TableSession>(base, { method: "POST", body }),
  addOrder: (sessionId: string, body: Record<string, unknown>) =>
    apiRequest(`${base}/${sessionId}/orders`, { method: "POST", body }),
  requestBill: (id: string) => apiRequest(`${base}/${id}/request-bill`, { method: "POST", body: {} }),
  assignWaiter: (id: string, waiterUserId: string | null) =>
    apiRequest(`${base}/${id}/assign-waiter`, { method: "POST", body: { waiterUserId } }),
  close: (id: string, stamp: string) =>
    apiRequest(`${base}/${id}/close`, { method: "POST", body: { expectedConcurrencyStamp: stamp } }),
  cancel: (id: string, reason: string, stamp: string) =>
    apiRequest(`${base}/${id}/cancel`, { method: "POST", body: { reason, expectedConcurrencyStamp: stamp } }),
};

import { apiRequest, apiRequestWithHeaders } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import type { CodPaymentDto } from "./cod";
import type { SuspiciousReview } from "./suspicious";

export type { CodPaymentDto };

export interface OrderSummary {
  id: string;
  orderNumber: string;
  branchId: string;
  channel: string | number;
  orderType: string | number;
  status: string | number;
  paymentStatus: string | number;
  fulfillmentStatus: string | number;
  customerName: string;
  total: number;
  currency: string;
  amountPaid: number;
  createdAtUtc: string;
  assignedRiderUserId?: string | null;
  updatedAtUtc?: string | null;
  concurrencyStamp?: string | null;
  /** Dine-in table name (e.g. "Table 4"); null/absent otherwise. */
  tableName?: string | null;
  /** MVP-04 suspicious-order queue: reason codes + matched order +
   *  whether the order still waits in Needs check. */
  suspiciousReasons?: string[] | null;
  suspiciousMatchedOrderNumber?: string | null;
  needsSuspiciousCheck?: boolean;
  branchName?: string | null;
}

export interface OrderChanges {
  items: OrderSummary[];
  nextCursor: string | null;
  serverTimeUtc: string;
  hasMore: boolean;
}
export interface OrderItem {
  id: string;
  menuItemId: string;
  variantId?: string | null;
  productName: string;
  variantName?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  notes?: string | null;
  modifiers: { modifierId: string; modifierName: string; priceDelta: number }[];
  prepNotes?: string | null;
  /** Deal line (MVP-07): the frozen order-time composition snapshot the
   *  backend projects on staff detail, kitchen queue and staff receipt —
   *  component name + quantity PER deal, as sold. Later deal edits or
   *  deletes never rewrite it. Null/empty on a standard line. */
  isDeal?: boolean;
  dealComponents?: { componentName: string; quantity: number }[] | null;
}
/** Ordering Terms acceptance snapshot frozen on the order at
 *  placement (staff detail only). Null/absent when no terms were
 *  accepted for this order — staff/walk-in order, nothing published
 *  at order time, or a pre-feature order; the UI shows no section
 *  rather than inventing one. `acceptedAtUtc` is placement time. */
export interface AcceptedOrderingTerms {
  version: number;
  contentSha256: string;
  acceptedAtUtc: string;
  content: string;
}

export interface OrderDetail extends OrderSummary {
  tenantId: string;
  storeId: string;
  customerPhone: string;
  deliveryAddress?: string | null;
  deliveryInstructions?: string | null;
  notes?: string | null;
  subtotal: number;
  deliveryCharge: number;
  discountType: string | number;
  discountValue: number;
  discountAmount: number;
  discountReason?: string | null;
  taxRatePercent: number;
  taxAmount: number;
  serviceChargeRatePercent: number;
  serviceChargeAmount: number;
  amountRefunded: number;
  concurrencyStamp: string;
  items: OrderItem[];
  history: {
    id: string;
    fromStatus?: string | number | null;
    toStatus: string | number;
    reason?: string | null;
    createdAtUtc: string;
    kind?: string | number;
    toFulfillmentStatus?: string | number | null;
  }[];
  payments: {
    id: string;
    method: string | number;
    amount: number;
    status: string | number;
    reference?: string | null;
    createdAtUtc: string;
    collectedByName?: string | null;
    collectedByUserId?: string | null;
    recordedByName?: string | null;
    recordedByUserId?: string | null;
  }[];
  assignedRiderAtUtc?: string | null;
  tableSessionId?: string | null;
  tableId?: string | null;
  /** What the dine-in location check found, and the policy in force
   *  when the order was placed (detail only). */
  dineInVerificationOutcome?: string | null;
  dineInVerificationPolicy?: string | null;
  paymentIntent?: string | number | null;
  customerWhatsAppUrl?: string | null;
  /** Detail-only soft duplicate flag (not on the list DTO). */
  isPossibleDuplicate?: boolean;
  /** Approval snapshot frozen at placement: threshold in effect (null = no
   *  tier) and whether the discounts.approve tier was exercised. There is
   *  no pending-approval state — approval is checked at placement. */
  discountApprovalThresholdPercent?: number | null;
  discountApprovalExercised?: boolean;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  deliveryDistanceKm?: number | null;
  /** Q-14 (L6-06): matched delivery-area name snapshotted at placement. */
  deliveryZoneName?: string | null;
  dispatchedAtUtc?: string | null;
  deliveredAtUtc?: string | null;
  /** MVP-04: matched earlier order + recorded check history. */
  suspiciousMatchedOrderId?: string | null;
  suspiciousReviews?: SuspiciousReview[] | null;
  branchName?: string | null;
  acceptedOrderingTerms?: AcceptedOrderingTerms | null;
  acceptedByName?: string | null;
  riderName?: string | null;
  waiterName?: string | null;
}
export interface KitchenOrder {
  id: string;
  orderNumber: string;
  orderType: string | number;
  status: string | number;
  customerName: string;
  /** Dine-in table name (e.g. "Table 4"); null/absent otherwise. */
  tableName?: string | null;
  notes?: string | null;
  createdAtUtc: string;
  items: OrderItem[];
}
/** B7 kitchen queue: bounded oldest-first page + truncation signal. */
export interface KitchenQueue {
  orders: KitchenOrder[];
  totalCount: number;
  hasMore: boolean;
  cap: number;
}
export interface OrderNotification {
  id: string;
  kind: string | number;
  orderId: string;
  orderNumber: string;
  branchId: string;
  channel?: string | number;
  orderType?: string | number;
  total: number;
  currency: string;
  createdAtUtc: string;
  isRead: boolean;
  readAtUtc?: string | null;
  isPossibleDuplicate?: boolean;
  /** Dine-in table name (e.g. "Table 4"); null/absent otherwise. */
  tableName?: string | null;
  branchName?: string | null;
  /** The order's CURRENT status (composed at read time; the alert
   *  facts above are frozen). Null/absent on older backends or when
   *  the order row is gone — overdue words must stay honest then. */
  orderStatus?: string | number | null;
}
export interface ReceiptDto {
  orderId: string;
  orderNumber: string;
  branchId: string;
  /** Snapshot-first branch name: a reprint after a branch rename
   *  matches the original (printer MVP). */
  branchName: string;
  storeSlug: string;
  /** Printer MVP identity projection (all nullable; absent on older
   *  backends): snapshot store name + live store/branch contact
   *  identity for the thermal receipt header. */
  storeName?: string | null;
  storeLogoUrl?: string | null;
  storePhone?: string | null;
  branchPhone?: string | null;
  branchAddress?: string | null;
  branchTimezone?: string | null;
  /** Dine-in table/section snapshots; null otherwise. */
  tableName?: string | null;
  sectionName?: string | null;
  deliveryInstructions?: string | null;
  channel: string | number;
  orderType: string | number;
  status: string | number;
  paymentStatus: string | number;
  fulfillmentStatus: string | number;
  customerName: string;
  customerPhone: string;
  deliveryAddress?: string | null;
  notes?: string | null;
  items: OrderItem[];
  subtotal: number;
  discountType: string | number;
  discountValue: number;
  discountAmount: number;
  discountReason?: string | null;
  taxRatePercent: number;
  taxAmount: number;
  serviceChargeRatePercent: number;
  serviceChargeAmount: number;
  deliveryCharge: number;
  total: number;
  currency: string;
  amountPaid: number;
  amountRefunded: number;
  outstandingAmount: number;
  createdAtUtc: string;
  payments: OrderDetail["payments"];
  paymentIntent?: string | number | null;
}

/** One shop-local hour bucket of GET /orders/hourly-income. */
export interface HourlyIncomeHour {
  hour: number;
  totalOrders: number;
  completedOrders: number;
  salesTotal: number;
  collectedAmount: number;
  outstandingAmount: number;
}

/** GET /orders/hourly-income — day totals + exactly 24 hour buckets. */
export interface HourlyIncome {
  date: string;
  branchId: string | null;
  timeZoneId: string;
  currency: string;
  totalOrders: number;
  completedOrders: number;
  salesTotal: number;
  collectedAmount: number;
  outstandingAmount: number;
  hours: HourlyIncomeHour[];
}

/** One row of GET /orders/reports/top-products. */
export interface TopProductRow {
  menuItemId: string;
  productName: string;
  variantName?: string | null;
  quantitySold: number;
  revenue: number;
  orderCount: number;
}

const base = "/orders";

export interface OrderFilters {
  status?: string;
  channel?: string;
  orderType?: string;
  paymentStatus?: string;
  /** MVP-04: true = only the Needs-check queue. */
  needsCheck?: boolean;
  branchId?: string;
  search?: string;
  fromUtc?: string;
  toUtc?: string;
  page?: number;
  /** Work-queue read: server returns the oldest page first
   *  (CreatedAtUtc, Id ascending). Omitted = newest first, the
   *  historical list order for every other consumer. */
  oldestFirst?: boolean;
}

/** GET /orders/counts (PERF-04): live counts by status in one grouped
 *  query — the Today tiles read this instead of three filtered lists. */
export interface OrderStatusCounts {
  pendingConfirmation: number;
  confirmed: number;
  preparing: number;
  ready: number;
  completed: number;
  rejected: number;
  cancelled: number;
  /** MVP-04 live Needs-check queue size. */
  needsCheck?: number;
}

/** Branch-scoped Today live summary (BE lane 2027-01-02): channel
 *  counts Today must not derive from bounded board pages. Every field
 *  optional — absent means unknown, never zero. */
export interface TodayLiveSummary {
  waitingValue?: number;
  averageWaitMinutes?: number | null;
  activeValue?: number;
  codOrderCount?: number;
  oldestUnpaidMinutes?: number | null;
  oldestUnpaidOrderId?: string | null;
  deliveryToSend?: number;
  deliveryOnWay?: number;
  deliveryOldestMinutes?: number | null;
  tablesEating?: number;
  tablesBillAsked?: number;
  cashCollected?: number;
  bankCollected?: number;
  branchId?: string | null;
  timeZoneId?: string | null;
}

export const ordersApi = {
  todayLiveSummary: (branchId?: string) =>
    apiRequest<TodayLiveSummary>(
      `${base}/today-live-summary${branchId ? `?branchId=${branchId}` : ""}`,
    ),
  /** GET /orders/changes — incremental polling feed (cursor-seeded). */
  changes: (cursor: string | null, branchId?: string) => {
    const qs = new URLSearchParams();
    if (cursor) qs.set("cursor", cursor);
    if (branchId) qs.set("branchId", branchId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiRequest<OrderChanges>(`${base}/changes${suffix}`);
  },
  counts: (branchId?: string) =>
    apiRequest<OrderStatusCounts>(`${base}/counts${branchId ? `?branchId=${branchId}` : ""}`),
  list: (f: OrderFilters): Promise<Page<OrderSummary>> => {
    const qs = new URLSearchParams();
    qs.set("page", String(f.page ?? 1));
    qs.set("pageSize", "30");
    if (f.status) qs.set("status", f.status);
    if (f.channel) qs.set("channel", f.channel);
    if (f.orderType) qs.set("orderType", f.orderType);
    if (f.paymentStatus) qs.set("paymentStatus", f.paymentStatus);
    if (f.needsCheck) qs.set("needsCheck", "true");
    if (f.branchId) qs.set("branchId", f.branchId);
    if (f.search) qs.set("search", f.search);
    if (f.fromUtc) qs.set("fromUtc", f.fromUtc);
    if (f.toUtc) qs.set("toUtc", f.toUtc);
    if (f.oldestFirst) qs.set("oldestFirst", "true");
    return apiRequest(`${base}?${qs.toString()}`).then(toPage<OrderSummary>);
  },
  get: (id: string) => apiRequest<OrderDetail>(`${base}/${id}`),
  /** MVP-04: record a suspicious-order check. Never changes status. */
  reviewSuspicious: (id: string, outcome: number, note: string | null) =>
    apiRequest<OrderDetail>(`${base}/${id}/suspicious-review`, {
      method: "POST",
      body: { outcome, note },
    }),
  receipt: (id: string) => apiRequest<ReceiptDto>(`${base}/${id}/receipt`),
  create: (body: Record<string, unknown>) => apiRequest<OrderDetail>(base, { method: "POST", body }),
  amend: (id: string, body: Record<string, unknown>) =>
    apiRequest<OrderDetail>(`${base}/${id}/amend`, { method: "POST", body }),
  transition: (id: string, targetStatus: number, reason: string | null, stamp?: string) =>
    apiRequest<OrderDetail>(`${base}/${id}/transition`, {
      method: "POST",
      body: { targetStatus, reason, expectedConcurrencyStamp: stamp ?? null },
    }),
  kitchenTransition: (id: string, targetStatus: number, reason: string | null) =>
    apiRequest(`${base}/kitchen/${id}/transition`, {
      method: "POST",
      body: { targetStatus, reason, expectedConcurrencyStamp: null },
    }),
  /** Pickup only now (HandedOver = 1). Delivery steps live in the
   *  Delivery module (features/delivery). */
  fulfillment: (id: string, targetStatus: number, reason?: string | null) =>
    apiRequest<OrderDetail>(`${base}/${id}/fulfillment`, {
      method: "POST",
      body: { targetStatus, expectedConcurrencyStamp: null, reason: reason ?? null },
    }),
  /** GET /orders/{id}/whatsapp-link — server-composed wa.me link with the
   *  order written out. Staff press it and send the message themselves in
   *  WhatsApp; nothing is sent automatically. */
  whatsAppLink: (id: string) => apiRequest<{ url: string }>(`${base}/${id}/whatsapp-link`),
  recordPayment: (id: string, body: { amount: number; method: number; idempotencyKey: string; reference: string | null }) =>
    apiRequest<OrderDetail>(`${base}/${id}/payments`, { method: "POST", body }),
  /** GET /payments/cod/orders/{orderId} (orders.view) — the COD row for
   *  one delivery order; a not-yet-created row answers synthetic Pending.
   *  The POST …/ensure endpoint is a WRITE gated on a read permission
   *  (01 §4.5): it is deliberately never called here — reads use this
   *  synthetic answer, and collect/fail create/settle the real row. */
  getCod: (orderId: string) =>
    apiRequest<CodPaymentDto>(`/payments/cod/orders/${orderId}`),
  /** GET /payments/cod?branchId=&status= (orders.view) — COD rows for
   *  the delivery board, bounded by the server. Truncation is signalled
   *  only in the X-Cod-List-Total / X-Cod-List-Truncated headers, so
   *  they are read and surfaced — never silently dropped. */
  listCod: async (branchId?: string, status?: string): Promise<CodList> => {
    const qs = new URLSearchParams();
    if (branchId) qs.set("branchId", branchId);
    if (status) qs.set("status", status);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const { data, headers } = await apiRequestWithHeaders<unknown>(`/payments/cod${suffix}`);
    return normalizeCodList(data, headers);
  },
  /** POST /payments/cod/orders/{orderId}/collect — collect the exact
   *  outstanding cash. payments.confirm is checked fresh by the server;
   *  orders.update alone is refused. No legacy fallback: the generic
   *  payment endpoint refuses delivery orders
   *  (orders.cod_collection_required). */
  collectCod: (
    orderId: string,
    amount: number,
    idempotencyKey: string,
    expectedConcurrencyStamp?: string | null,
  ) =>
    apiRequest<CodPaymentDto>(`/payments/cod/orders/${orderId}/collect`, {
      method: "POST",
      body: {
        amount,
        idempotencyKey,
        ...(expectedConcurrencyStamp ? { expectedConcurrencyStamp } : {}),
      },
    }),
  /** POST /payments/cod/orders/{orderId}/fail — cash was not collected
   *  (customer had no cash, refused, was not there). payments.confirm is
   *  checked fresh; reason required (≤500). Idempotent: a repeat returns
   *  the existing Failed row. The cash can still be collected later, and
   *  Delivered/Complete stay refused until it is (D-149). */
  failCod: (orderId: string, reason: string, expectedConcurrencyStamp?: string | null) =>
    apiRequest<CodPaymentDto>(`/payments/cod/orders/${orderId}/fail`, {
      method: "POST",
      body: {
        reason,
        ...(expectedConcurrencyStamp ? { expectedConcurrencyStamp } : {}),
      },
    }),
  refund: (id: string, body: { amount: number; method: number; idempotencyKey: string; reference: string | null }) =>
    apiRequest<OrderDetail>(`${base}/${id}/payments/refund`, { method: "POST", body }),
  kitchenQueue: (branchId: string) => apiRequest<KitchenQueue>(`${base}/kitchen/queue?branchId=${branchId}`),
  notifications: (page = 1, branchId?: string): Promise<Page<OrderNotification>> =>
    apiRequest(`${base}/notifications?page=${page}&pageSize=50${branchId ? `&branchId=${branchId}` : ""}`).then(toPage<OrderNotification>),
  unreadCount: async (branchId?: string): Promise<number> => {
    const raw = (await apiRequest<unknown>(`${base}/notifications/unread-count${branchId ? `?branchId=${branchId}` : ""}`)) as Record<string, unknown> | number;
    if (typeof raw === "number") return raw;
    return Number(raw?.count ?? raw?.unreadCount ?? 0);
  },
  markRead: (id: string) => apiRequest(`${base}/notifications/${id}/read`, { method: "POST", body: {} }),
  /** Set-based mark-all (POST /orders/notifications/read-all): one call
   *  marks every currently-visible unread alert read for the caller and
   *  returns how many this call newly marked. Idempotent. */
  markAllRead: () => apiRequest<number>(`${base}/notifications/read-all`, { method: "POST" }),
  summary: (fromUtc: string, toUtc: string, branchId?: string) =>
    apiRequest<Record<string, unknown>>(
      `${base}/summary?fromUtc=${encodeURIComponent(fromUtc)}&toUtc=${encodeURIComponent(toUtc)}${branchId ? `&branchId=${branchId}` : ""}`,
    ),
  /** GET /orders/hourly-income?date=&branchId= — Today income graph.
   *  Same gate as summary (orders.view AND billing.view OR
   *  tenants.members.read), Basic-visible; 24 shop-local hour buckets. */
  hourlyIncome: (date: string, branchId?: string) =>
    apiRequest<HourlyIncome>(
      `${base}/hourly-income?date=${encodeURIComponent(date)}${branchId ? `&branchId=${branchId}` : ""}`,
    ),
  /** GET /orders/reports/top-products?limit=3 — Top foods today.
   *  reports.advanced-entitled; the server refuses without it. */
  topProducts: (fromUtc: string, toUtc: string, branchId?: string, limit = 3) =>
    apiRequest<TopProductRow[]>(
      `${base}/reports/top-products?fromUtc=${encodeURIComponent(fromUtc)}&toUtc=${encodeURIComponent(toUtc)}${branchId ? `&branchId=${branchId}` : ""}&limit=${limit}`,
    ),
  report: (kind: string, fromUtc: string, toUtc: string, branchId?: string, limit?: number) =>
    apiRequest<unknown>(
      `${base}/reports/${kind}?fromUtc=${encodeURIComponent(fromUtc)}&toUtc=${encodeURIComponent(toUtc)}${branchId ? `&branchId=${branchId}` : ""}${limit != null ? `&limit=${limit}` : ""}`,
    ),
};

/** COD list read: bare-array body + truncation headers (see listCod). */
export interface CodList {
  items: CodPaymentDto[];
  total: number;
  truncated: boolean;
}

export function normalizeCodList(raw: unknown, headers?: Headers): CodList {
  const items = (Array.isArray(raw) ? raw : []) as CodPaymentDto[];
  const headerTotal = Number(headers?.get("X-Cod-List-Total"));
  const total =
    Number.isFinite(headerTotal) && headerTotal >= items.length ? headerTotal : items.length;
  return {
    items,
    total,
    truncated: headers?.get("X-Cod-List-Truncated") === "true" || total > items.length,
  };
}

import { apiRequest, apiRequestWithHeaders } from "@/lib/api/client";

/**
 * Delivery module API (separate backend module, frozen contract
 * 2026-12-12). Delivery settings, the delivery board, rider assignment
 * and delivery steps live here now — NOT on the branch record and NOT
 * on the order fulfilment endpoint (that one is pickup-only).
 * The public storefront profile is unchanged and does not use this file.
 */

export type DeliveryAreaType = "radius" | "polygon";

export interface DeliverySettings {
  branchId: string;
  enabled: boolean;
  deliveryFeeAmount: number;
  deliveryRadiusKm: number | null;
  deliveryAreaType: DeliveryAreaType;
  /** Ring of [lat, lng] pairs, no closing duplicate, when areaType=polygon. */
  deliveryPolygon: [number, number][] | null;
  branchLatitude: number | null;
  branchLongitude: number | null;
}

export interface DeliverySettingsBody {
  enabled: boolean;
  deliveryFeeAmount: number;
  deliveryRadiusKm: number | null;
  deliveryAreaType: DeliveryAreaType;
  deliveryPolygon: [number, number][] | null;
}

export interface DeliveryCheck {
  isAvailable: boolean;
  reasonCode: string;
  message: string;
  deliveryFeeAmount: number;
  distanceKm: number | null;
  pinRequired: boolean;
}

/** Delivery step values (same numbers the order DTO's fulfillmentStatus
 *  carries for delivery orders): 2 ready to send, 3 on its way,
 *  4 delivered, 5 delivery failed. */
export type DeliveryStatus = 2 | 3 | 4 | 5;

export interface DeliveryBoardItem {
  orderId: string;
  orderNumber: string;
  branchId: string;
  deliveryStatus: DeliveryStatus | number;
  /** Order status (3 = Ready). May arrive as a name string. */
  orderStatus: string | number;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  deliveryLatitude: number | null;
  deliveryLongitude: number | null;
  total: number;
  currency: string;
  deliveryCharge: number;
  // No COD/amountPaid fields on the board DTO — cash state comes from
  // GET /payments/cod (features/orders/cod.ts), merged by orderId.
  assignedRiderUserId: string | null;
  assignedRiderAtUtc: string | null;
  dispatchedAtUtc: string | null;
  deliveredAtUtc: string | null;
  createdAtUtc: string;
}

/** One delivery job (DeliveryJobDto): the delivery-owned fulfilment
 *  state of one order. Assign/transition return this. */
export interface DeliveryJob {
  orderId: string;
  branchId: string;
  status: DeliveryStatus | number;
  assignedRiderUserId: string | null;
  assignedRiderAtUtc: string | null;
  assignedRiderByUserId: string | null;
  dispatchedAtUtc: string | null;
  deliveredAtUtc: string | null;
  createdAtUtc: string;
  updatedAtUtc: string | null;
  concurrencyStamp: string;
}

/** One append-only delivery history entry (DeliveryHistoryDto). */
export interface DeliveryHistoryEntry {
  id: string;
  orderId: string;
  fromStatus: DeliveryStatus | number | null;
  toStatus: DeliveryStatus | number;
  reason: string | null;
  actorUserId: string | null;
  createdAtUtc: string;
}

/** Order facts composed into the delivery detail (DeliveryOrderFactsDto).
 *  orderType/orderStatus travel as stored names ("Delivery", "Ready"). */
export interface DeliveryOrderFacts {
  orderId: string;
  tenantId: string;
  branchId: string;
  orderNumber: string;
  orderType: string;
  orderStatus: string;
  isTerminal: boolean;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  deliveryLatitude: number | null;
  deliveryLongitude: number | null;
  total: number;
  currency: string;
  deliveryCharge: number;
  createdAtUtc: string;
}

/** GET /delivery/orders/{id} (DeliveryOrderDetailDto): job + history +
 *  order facts — NOT a board row. */
export interface DeliveryOrderDetail {
  job: DeliveryJob;
  history: DeliveryHistoryEntry[];
  order: DeliveryOrderFacts;
}

const base = "/delivery";

export const deliveryApi = {
  /** GET settings — readable with store.manage OR orders.view (staff
   *  taking/viewing orders need the fee/area hints); editing is below. */
  getSettings: (branchId: string) =>
    apiRequest<DeliverySettings>(`${base}/branches/${branchId}/settings`),
  /** PUT settings (store.manage only). */
  updateSettings: (branchId: string, body: DeliverySettingsBody) =>
    apiRequest<DeliverySettings>(`${base}/branches/${branchId}/settings`, {
      method: "PUT",
      body,
    }),
  /** POST check (orders.view): can we deliver to this place? The pin is
   *  optional — no pin answers whether one is required (pinRequired). */
  check: (branchId: string, latitude: number | null, longitude: number | null) =>
    apiRequest<DeliveryCheck>(`${base}/branches/${branchId}/check`, {
      method: "POST",
      body: { latitude, longitude },
    }),
  /** GET board (orders.view). No status = every delivery step. */
  board: async (branchId?: string, status?: number): Promise<DeliveryBoard> => {
    const qs = new URLSearchParams();
    if (branchId) qs.set("branchId", branchId);
    if (status != null) qs.set("status", String(status));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const { data, headers } = await apiRequestWithHeaders<unknown>(`${base}/board${suffix}`);
    return normalizeDeliveryBoard(data, headers);
  },
  /** GET one delivery order with its step history (orders.view). */
  getOrder: (orderId: string) => apiRequest<DeliveryOrderDetail>(`${base}/orders/${orderId}`),
  /** POST assign rider (orders.update); null removes the rider. */
  assignRider: (orderId: string, riderUserId: string | null) =>
    apiRequest<DeliveryJob>(`${base}/orders/${orderId}/assign`, {
      method: "POST",
      body: { riderUserId },
    }),
  /** POST delivery step (orders.update): 3 send out, 4 delivered, 5 failed. */
  transition: (orderId: string, targetStatus: number, reason?: string | null) =>
    apiRequest<DeliveryJob>(`${base}/orders/${orderId}/transition`, {
      method: "POST",
      body: { targetStatus, reason: reason ?? null },
    }),
};

/** Board read (D-04): the backend caps the active set and signals
 *  truncation. Tolerant of both shapes so FE/BE can land in either order:
 *  a bare array (pre-cap contract: everything shown, nothing truncated)
 *  or an envelope { items, total, truncated } (totalCount/isTruncated
 *  spellings also accepted). */
export interface DeliveryBoard {
  items: DeliveryBoardItem[];
  total: number;
  truncated: boolean;
}

export function normalizeDeliveryBoard(raw: unknown, headers?: Headers): DeliveryBoard {
  // Backend (D-04) keeps the bare-array body and signals truncation via
  // X-Delivery-Board-Total-Active / X-Delivery-Board-Truncated headers.
  const headerTotal = Number(headers?.get("X-Delivery-Board-Total-Active"));
  const headerTruncated = headers?.get("X-Delivery-Board-Truncated") === "true";
  if (Array.isArray(raw)) {
    const total = Number.isFinite(headerTotal) && headerTotal >= raw.length ? headerTotal : raw.length;
    return {
      items: raw as DeliveryBoardItem[],
      total,
      truncated: headerTruncated || total > raw.length,
    };
  }
  const env = (raw ?? {}) as Record<string, unknown>;
  const items = (Array.isArray(env.items) ? env.items : []) as DeliveryBoardItem[];
  const totalRaw = env.total ?? env.totalActive ?? env.totalCount;
  const total = typeof totalRaw === "number" && totalRaw >= items.length ? totalRaw : items.length;
  const truncated =
    env.truncated === true || env.isTruncated === true || headerTruncated || total > items.length;
  return { items, total, truncated };
}

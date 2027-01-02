import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

export interface CustomerListItem {
  id: string;
  displayName: string;
  normalizedPhone: string;
  orderCount: number;
  lastOrderAtUtc: string;
  hasNotes: boolean;
  /** Book rows only: where the latest genuine order was placed. */
  lastBranchName?: string | null;
  /** Book rows only: lifetime spend on finished genuine orders. */
  totalSpent?: number;
}
export interface CustomerBookSummary {
  total: number;
  repeat: number;
  new: number;
  hasNotes: number;
  away: number;
}
export interface CustomerSpend {
  totalSpent: number;
  lastBranchName?: string | null;
}
export interface CustomerAddress {
  id: string;
  addressText: string;
  deliveryInstructions?: string | null;
  isDefault: boolean;
  concurrencyStamp: string;
  latitude?: number | null;
  longitude?: number | null;
}
export interface CustomerDetail {
  id: string;
  displayName: string;
  normalizedPhone: string;
  notes?: string | null;
  preferences?: string | null;
  orderCount: number;
  firstOrderAtUtc: string;
  lastOrderAtUtc: string;
  concurrencyStamp: string;
  addresses: CustomerAddress[];
}

const base = "/orders/customers";

export const customersApi = {
  list: (search: string, page: number, branchId?: string): Promise<Page<CustomerListItem>> =>
    apiRequest(
      `${base}?search=${encodeURIComponent(search)}&page=${page}&pageSize=30${branchId ? `&branchId=${branchId}` : ""}`,
    ).then(toPage<CustomerListItem>),
  get: (id: string) => apiRequest<CustomerDetail>(`${base}/${id}`),
  orders: (id: string, page: number, pageSize = 20) =>
    apiRequest(`${base}/${id}/orders?page=${page}&pageSize=${pageSize}`).then(toPage),
  /** Prototype customer book: server-side filter/sort/pagination. */
  book: (opts: {
    search: string; filter: string; sort: string;
    page: number; pageSize: number; branchId?: string;
  }): Promise<Page<CustomerListItem>> => {
    const p = new URLSearchParams({
      search: opts.search, filter: opts.filter, sort: opts.sort,
      page: String(opts.page), pageSize: String(opts.pageSize),
      ...(opts.branchId ? { branchId: opts.branchId } : {}),
    });
    return apiRequest(`${base}/book?${p.toString()}`).then(toPage<CustomerListItem>);
  },
  bookSummary: (branchId?: string): Promise<CustomerBookSummary> =>
    apiRequest(`${base}/book-summary${branchId ? `?branchId=${branchId}` : ""}`),
  spend: (id: string): Promise<CustomerSpend> => apiRequest(`${base}/${id}/spend`),
  update: (id: string, body: { notes: string | null; preferences: string | null; expectedConcurrencyStamp: string }) =>
    apiRequest<CustomerDetail>(`${base}/${id}`, { method: "PUT", body }),
  addAddress: (id: string, body: { addressText: string; deliveryInstructions: string | null; isDefault: boolean; latitude?: number | null; longitude?: number | null }) =>
    apiRequest<CustomerAddress>(`${base}/${id}/addresses`, { method: "POST", body: { ...body, expectedConcurrencyStamp: null } }),
  updateAddress: (id: string, addressId: string, body: { addressText: string; deliveryInstructions: string | null; isDefault: boolean; expectedConcurrencyStamp: string; latitude?: number | null; longitude?: number | null }) =>
    apiRequest<CustomerAddress>(`${base}/${id}/addresses/${addressId}`, { method: "PUT", body }),
  deleteAddress: (id: string, addressId: string) =>
    apiRequest(`${base}/${id}/addresses/${addressId}`, { method: "DELETE" }),
  // MVP-09 duplicate handling / privacy (tenant-wide writes server-side).
  merge: (survivorId: string, sourceCustomerId: string) =>
    apiRequest<CustomerDetail>(`${base}/${survivorId}/merge`, {
      method: "POST",
      body: { sourceCustomerId },
    }),
  correctPhone: (id: string, phone: string) =>
    apiRequest<CustomerDetail>(`${base}/${id}/correct-phone`, { method: "POST", body: { phone } }),
  deleteCustomer: (id: string) => apiRequest(`${base}/${id}`, { method: "DELETE" }),
  erase: (id: string) =>
    apiRequest(`${base}/${id}/erase`, { method: "POST", body: { confirmIrreversible: true } }),
  exportCustomer: (id: string) =>
    apiRequest<{ customer: CustomerDetail; orders: unknown[] }>(`${base}/${id}/export`),
};

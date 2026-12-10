import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

export interface CustomerListItem {
  id: string;
  displayName: string;
  normalizedPhone: string;
  orderCount: number;
  lastOrderAtUtc: string;
  hasNotes: boolean;
}
export interface CustomerAddress {
  id: string;
  addressText: string;
  deliveryInstructions?: string | null;
  isDefault: boolean;
  concurrencyStamp: string;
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
  list: (search: string, page: number): Promise<Page<CustomerListItem>> =>
    apiRequest(`${base}?search=${encodeURIComponent(search)}&page=${page}&pageSize=30`).then(toPage<CustomerListItem>),
  get: (id: string) => apiRequest<CustomerDetail>(`${base}/${id}`),
  orders: (id: string, page: number) =>
    apiRequest(`${base}/${id}/orders?page=${page}&pageSize=20`).then(toPage),
  update: (id: string, body: { notes: string | null; preferences: string | null; expectedConcurrencyStamp: string }) =>
    apiRequest<CustomerDetail>(`${base}/${id}`, { method: "PUT", body }),
  addAddress: (id: string, body: { addressText: string; deliveryInstructions: string | null; isDefault: boolean }) =>
    apiRequest<CustomerAddress>(`${base}/${id}/addresses`, { method: "POST", body: { ...body, expectedConcurrencyStamp: null } }),
  updateAddress: (id: string, addressId: string, body: { addressText: string; deliveryInstructions: string | null; isDefault: boolean; expectedConcurrencyStamp: string }) =>
    apiRequest<CustomerAddress>(`${base}/${id}/addresses/${addressId}`, { method: "PUT", body }),
  deleteAddress: (id: string, addressId: string) =>
    apiRequest(`${base}/${id}/addresses/${addressId}`, { method: "DELETE" }),
};

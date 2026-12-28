/** Typed query-key factory. Most keys do NOT carry the tenant id: cross-
 *  tenant isolation is enforced by clearing the whole cache on every
 *  identity change — sign-out, session expiry, user change and tenant
 *  switch (providers.tsx subscription, G-01). Do not rely on a key alone
 *  to separate tenants. */
export const qk = {
  accessMe: (tenantId: string | null) => ["access", "me", tenantId] as const,
  myBranches: (tenantId: string | null) => ["access", "my-branches", tenantId] as const,
  tenantsMe: ["tenants", "me"] as const,
  onboardingStatus: ["onboarding", "status"] as const,
  store: ["store"] as const,
  branches: ["store", "branches"] as const,
  branch: (id: string) => ["store", "branches", id] as const,
  products: (search: string, page: number) => ["catalog", "products", search, page] as const,
  productDetail: (id: string) => ["catalog", "products", id, "detail"] as const,
  menus: ["catalog", "menus"] as const,
  menu: (id: string) => ["catalog", "menus", id] as const,
  defaultMenu: ["catalog", "menus", "default"] as const,
  orders: (filters: string) => ["orders", "list", filters] as const,
  order: (id: string) => ["orders", id] as const,
  kitchenQueue: (branchId: string) => ["orders", "kitchen", branchId] as const,
  // Branch is part of the key: the list/unread reads are filtered to
  // the working branch (explicit branchId, and X-Branch-Id besides),
  // so a branch switch must not serve the previous branch's alerts.
  notifications: (page: number, branchId?: string | null) =>
    ["orders", "notifications", branchId ?? "all", page] as const,
  deliveryBoard: (branchId: string) => ["delivery", "board", branchId] as const,
  deliverySettings: (branchId: string) => ["delivery", "settings", branchId] as const,
  deliveryZones: (branchId: string) => ["delivery", "zones", branchId] as const,
  storeBoundary: ["store", "boundary"] as const,
  // Policy drafts are tenant-private legal text: the key carries the
  // tenant id as well as relying on the whole-cache clear on identity
  // change (providers.tsx), so a draft can never render under another
  // business even if a clear is ever missed.
  customerPolicies: (tenantId: string | null) =>
    ["store", "customer-policies", tenantId] as const,
  dineInVerification: (branchId: string) =>
    ["store", "branches", branchId, "dine-in-verification"] as const,
  printSettings: (branchId: string) =>
    ["printing", "branches", branchId, "settings"] as const,
  deliveryOrder: (id: string) => ["delivery", "orders", id] as const,
  unreadCount: (branchId?: string | null) =>
    ["orders", "notifications", "unread", branchId ?? "all"] as const,
  sessions: (branchId: string) => ["orders", "table-sessions", branchId] as const,
  session: (id: string) => ["orders", "table-sessions", id] as const,
  customers: (search: string, page: number) => ["orders", "customers", search, page] as const,
  customer: (id: string) => ["orders", "customers", id] as const,
  reports: (kind: string, qs: string) => ["orders", "reports", kind, qs] as const,
  subscriptionCurrent: ["subscription", "current"] as const,
  subscriptionAgreement: ["subscription", "agreement"] as const,
  subscriptionInvoices: ["subscription", "invoices"] as const,
  subscriptionPayments: ["subscription", "payments"] as const,
  subscriptionInstructions: ["subscription", "payment-instructions"] as const,
  subscriptionAlerts: ["subscription", "alerts"] as const,
  subscriptionHistory: ["subscription", "history"] as const,
  subscriptionAudit: ["subscription", "audit"] as const,
  plans: ["subscription", "plans"] as const,
  publicProfile: (slug: string) => ["public", "profile", slug] as const,
  publicMenu: (slug: string, branchCode: string | null, channel: string | null) =>
    ["public", "menu", slug, branchCode, channel] as const,
};

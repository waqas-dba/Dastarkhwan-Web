/** Typed permission constants for the tenant workspace (D-04). Every
 *  `can(...)` call site uses PERM so a typo is a compile error, not silently
 *  hidden UI. Plain-language labels below are for the role editor — owners
 *  should never have to read raw permission codes. The backend catalogue
 *  (GET /access/permissions) stays authoritative for what may be granted. */
export const PERM = {
  accessRolesRead: "access.roles.read",
  accessRolesManage: "access.roles.manage",
  accessAssignmentsRead: "access.assignments.read",
  accessAssignmentsManage: "access.assignments.manage",
  accessAuditRead: "access.audit.read",
  tenantsRead: "tenants.read",
  tenantsUpdate: "tenants.update",
  tenantsSettingsRead: "tenants.settings.read",
  tenantsSettingsUpdate: "tenants.settings.update",
  tenantsMembersRead: "tenants.members.read",
  tenantsMembersManage: "tenants.members.manage",
  tenantsAuditRead: "tenants.audit.read",
  subscriptionView: "subscription.view",
  subscriptionManage: "subscription.manage",
  subscriptionPaymentsSubmit: "subscription.payments.submit",
  storeView: "store.view",
  storeManage: "store.manage",
  branchesManage: "branches.manage",
  catalogView: "catalog.view",
  catalogManage: "catalog.manage",
  ordersView: "orders.view",
  ordersCreate: "orders.create",
  ordersUpdate: "orders.update",
  ordersDiscount: "orders.discount",
  discountsApprove: "discounts.approve",
  kitchenView: "kitchen.view",
  kitchenUpdate: "kitchen.update",
  tablesView: "tables.view",
  tablesManage: "tables.manage",
  paymentsConfirm: "payments.confirm",
  billingView: "billing.view",
} as const;
export type Permission = (typeof PERM)[keyof typeof PERM];

export interface PermissionInfo {
  name: string;
  label: string;
  group: string;
  /** Legacy grant enforced by no endpoint: label existing assignments,
   *  never offer it in the role editor (G-16). */
  legacy?: boolean;
}

export const PERMISSIONS: PermissionInfo[] = [
  { name: "access.roles.read", label: "See staff roles", group: "Team & roles" },
  { name: "access.roles.manage", label: "Create and change roles", group: "Team & roles" },
  { name: "access.assignments.read", label: "See who has which role", group: "Team & roles" },
  { name: "access.assignments.manage", label: "Give or remove roles", group: "Team & roles" },
  { name: "access.audit.read", label: "See the activity record (roles)", group: "Team & roles" },
  { name: "tenants.read", label: "See business details", group: "Business" },
  { name: "tenants.update", label: "Change business details", group: "Business" },
  { name: "tenants.settings.read", label: "See business settings", group: "Business" },
  { name: "tenants.settings.update", label: "Change business settings", group: "Business" },
  { name: "tenants.members.read", label: "See team members", group: "Team & roles" },
  { name: "tenants.members.manage", label: "Add or remove team members", group: "Team & roles" },
  { name: "tenants.audit.read", label: "See the activity record (business)", group: "Business" },
  { name: "subscription.view", label: "See plan and bills", group: "Plan & billing" },
  { name: "subscription.manage", label: "Change plan, renew or cancel", group: "Plan & billing" },
  { name: "subscription.payments.submit", label: "Tell us about a payment", group: "Plan & billing" },
  { name: "store.view", label: "See shop and branches", group: "Shop" },
  { name: "store.manage", label: "Change shop, branches, hours and tables", group: "Shop" },
  { name: "catalog.view", label: "See the menu", group: "Menu" },
  { name: "catalog.manage", label: "Change and publish the menu", group: "Menu" },
  { name: "orders.view", label: "See orders", group: "Orders" },
  { name: "orders.create", label: "Take new orders", group: "Orders" },
  { name: "orders.update", label: "Update orders and customers", group: "Orders" },
  { name: "orders.discount", label: "Give a discount", group: "Orders" },
  { name: "discounts.approve", label: "Approve large discounts", group: "Orders" },
  { name: "kitchen.view", label: "See the kitchen screen", group: "Kitchen" },
  { name: "kitchen.update", label: "Start cooking / mark ready", group: "Kitchen" },
  { name: "tables.view", label: "See tables", group: "Tables" },
  { name: "tables.manage", label: "Manage tables", group: "Tables" },
  { name: "payments.confirm", label: "Take payment for orders", group: "Orders" },
  { name: "billing.view", label: "See customers and sales reports", group: "Orders" },
  { name: "sales.create", label: "Counter sale (old — use Take new orders)", group: "Orders", legacy: true },
  { name: "sales.refund", label: "Refund (old — use Take payment for orders)", group: "Orders", legacy: true },
  { name: "products.view", label: "See menu items (old)", group: "Menu", legacy: true },
  { name: "products.manage", label: "Change menu items (old)", group: "Menu", legacy: true },
];


/** Permissions the role editor may offer (legacy grants hidden). */
export const EDITABLE_PERMISSIONS = PERMISSIONS.filter((p) => !p.legacy);

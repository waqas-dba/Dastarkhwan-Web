import type { StringKey } from "./strings";

/** The 42 Phase-A tutorials (doc 02) + 2 review-fix lessons (delivery
 * board for view-only board staff, see-team for read-only employee
 * viewers — no existing lesson was permission-true for them), keys
 * stable + versioned so server
 * progress survives copy edits. Gates are permission keys only (never role
 * names); entitlements never hide a lesson — planNote steps carry the plain
 * plan note in the viewer instead. Entry sections map to SECTION_TUTORIALS. */
export type TutorialAudience = "owner" | "manager" | "employee" | "platform";
export type SketchId = "SK-01" | "SK-02" | "SK-03" | "SK-04" | "SK-05" | "SK-06" | "SK-07" | "SK-08" | "SK-09" | "SK-10" | "SK-11" | "SK-12" | "SK-13" | "SK-14" | "SK-15" | "SK-16";
export interface TutorialGate {
  anyOf?: string[];
  allOf?: string[];
  tenantOnly?: boolean;
  platformAnyOf?: string[];
}
export interface TutorialDef {
  key: string;
  audience: TutorialAudience;
  sketchId: SketchId;
  gate: TutorialGate;
  entries: string[];
  titleKey: StringKey;
  stepKeys: StringKey[];
  planNote: boolean;
  /** Same-task variants across audiences (owner/manager/employee wording
   * of one job). The Guide lists only the broadest visible variant
   * (dedupeTutorials); contextual entries still pick per section. */
  task?: string;
}
export const TUTORIALS: TutorialDef[] = [
  { key: "owner.getting-started.v1", audience: "owner", sketchId: "SK-11", gate: {}, entries: ["home", "guide", "settings"], titleKey: "tut.owner.getting-started.title", stepKeys: ["tut.owner.getting-started.s1", "tut.owner.getting-started.s2", "tut.owner.getting-started.s3", "tut.owner.getting-started.s4"], planNote: false },
  { key: "owner.shop-branch.v1", audience: "owner", sketchId: "SK-09", gate: { allOf: ["store.manage"], tenantOnly: true }, entries: ["branches", "store-settings"], titleKey: "tut.owner.shop-branch.title", stepKeys: ["tut.owner.shop-branch.s1", "tut.owner.shop-branch.s2", "tut.owner.shop-branch.s3", "tut.owner.shop-branch.s4", "tut.owner.shop-branch.s5"], planNote: true },
  { key: "owner.hours.v1", audience: "owner", sketchId: "SK-12", gate: { allOf: ["store.manage"], tenantOnly: true }, entries: ["hours", "branches"], titleKey: "tut.owner.hours.title", stepKeys: ["tut.owner.hours.s1", "tut.owner.hours.s2", "tut.owner.hours.s3", "tut.owner.hours.s4", "tut.owner.hours.s5"], planNote: false, task: "hours" },
  { key: "owner.food-group.v1", audience: "owner", sketchId: "SK-01", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["menu-builder"], titleKey: "tut.owner.food-group.title", stepKeys: ["tut.owner.food-group.s1", "tut.owner.food-group.s2", "tut.owner.food-group.s3", "tut.owner.food-group.s4"], planNote: true },
  { key: "owner.add-product.v1", audience: "owner", sketchId: "SK-02", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["menu-builder", "all-foods", "product-form"], titleKey: "tut.owner.add-product.title", stepKeys: ["tut.owner.add-product.s1", "tut.owner.add-product.s2", "tut.owner.add-product.s3", "tut.owner.add-product.s4", "tut.owner.add-product.s5", "tut.owner.add-product.s6"], planNote: true },
  { key: "owner.sizes-addons.v1", audience: "owner", sketchId: "SK-03", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["addon-groups", "product-form", "all-foods"], titleKey: "tut.owner.sizes-addons.title", stepKeys: ["tut.owner.sizes-addons.s1", "tut.owner.sizes-addons.s2", "tut.owner.sizes-addons.s3", "tut.owner.sizes-addons.s4", "tut.owner.sizes-addons.s5"], planNote: true },
  { key: "owner.deals.v1", audience: "owner", sketchId: "SK-13", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["deals"], titleKey: "tut.owner.deals.title", stepKeys: ["tut.owner.deals.s1", "tut.owner.deals.s2", "tut.owner.deals.s3", "tut.owner.deals.s4", "tut.owner.deals.s5"], planNote: true },
  { key: "owner.put-live.v1", audience: "owner", sketchId: "SK-14", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["menu-builder", "preview"], titleKey: "tut.owner.put-live.title", stepKeys: ["tut.owner.put-live.s1", "tut.owner.put-live.s2", "tut.owner.put-live.s3", "tut.owner.put-live.s4"], planNote: true },
  { key: "owner.import-export.v1", audience: "owner", sketchId: "SK-04", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["import-export"], titleKey: "tut.owner.import-export.title", stepKeys: ["tut.owner.import-export.s1", "tut.owner.import-export.s2", "tut.owner.import-export.s3", "tut.owner.import-export.s4", "tut.owner.import-export.s5"], planNote: true },
  { key: "owner.branch-prices.v1", audience: "owner", sketchId: "SK-02", gate: { allOf: ["catalog.manage"], tenantOnly: true }, entries: ["branch-prices", "all-foods"], titleKey: "tut.owner.branch-prices.title", stepKeys: ["tut.owner.branch-prices.s1", "tut.owner.branch-prices.s2", "tut.owner.branch-prices.s3", "tut.owner.branch-prices.s4"], planNote: true },
  { key: "owner.employees.v1", audience: "owner", sketchId: "SK-09", gate: { allOf: ["tenants.members.manage"] }, entries: ["employees"], titleKey: "tut.owner.employees.title", stepKeys: ["tut.owner.employees.s1", "tut.owner.employees.s2", "tut.owner.employees.s3", "tut.owner.employees.s4", "tut.owner.employees.s5"], planNote: true, task: "employees" },
  { key: "owner.roles.v1", audience: "owner", sketchId: "SK-09", gate: { anyOf: ["access.roles.manage", "access.assignments.manage"], tenantOnly: true }, entries: ["employees", "roles"], titleKey: "tut.owner.roles.title", stepKeys: ["tut.owner.roles.s1", "tut.owner.roles.s2", "tut.owner.roles.s3", "tut.owner.roles.s4"], planNote: false },
  { key: "owner.new-order.v1", audience: "owner", sketchId: "SK-06", gate: { allOf: ["orders.create"] }, entries: ["new-order", "orders"], titleKey: "tut.owner.new-order.title", stepKeys: ["tut.owner.new-order.s1", "tut.owner.new-order.s2", "tut.owner.new-order.s3", "tut.owner.new-order.s4", "tut.owner.new-order.s5"], planNote: true, task: "new-order" },
  { key: "owner.answer-orders.v1", audience: "owner", sketchId: "SK-08", gate: { allOf: ["orders.view", "orders.update"] }, entries: ["orders", "kitchen"], titleKey: "tut.owner.answer-orders.title", stepKeys: ["tut.owner.answer-orders.s1", "tut.owner.answer-orders.s2", "tut.owner.answer-orders.s3", "tut.owner.answer-orders.s4", "tut.owner.answer-orders.s5"], planNote: true, task: "answer-orders" },
  { key: "owner.delivery-setup.v1", audience: "owner", sketchId: "SK-07", gate: { allOf: ["store.manage"], tenantOnly: true }, entries: ["delivery"], titleKey: "tut.owner.delivery-setup.title", stepKeys: ["tut.owner.delivery-setup.s1", "tut.owner.delivery-setup.s2", "tut.owner.delivery-setup.s3", "tut.owner.delivery-setup.s4", "tut.owner.delivery-setup.s5"], planNote: true },
  { key: "owner.tables-qr.v1", audience: "owner", sketchId: "SK-05", gate: { anyOf: ["tables.manage", "store.manage"] }, entries: ["table-setup", "tables"], titleKey: "tut.owner.tables-qr.title", stepKeys: ["tut.owner.tables-qr.s1", "tut.owner.tables-qr.s2", "tut.owner.tables-qr.s3", "tut.owner.tables-qr.s4", "tut.owner.tables-qr.s5"], planNote: true, task: "tables" },
  { key: "owner.online-shop.v1", audience: "owner", sketchId: "SK-14", gate: { allOf: ["store.manage"], tenantOnly: true }, entries: ["storefront-settings", "preview", "store-settings"], titleKey: "tut.owner.online-shop.title", stepKeys: ["tut.owner.online-shop.s1", "tut.owner.online-shop.s2", "tut.owner.online-shop.s3", "tut.owner.online-shop.s4", "tut.owner.online-shop.s5", "tut.owner.online-shop.s6", "tut.owner.online-shop.s7", "tut.owner.online-shop.s8"], planNote: true },
  { key: "owner.plan-bills.v1", audience: "owner", sketchId: "SK-10", gate: { allOf: ["subscription.view"], tenantOnly: true }, entries: ["plan-bills"], titleKey: "tut.owner.plan-bills.title", stepKeys: ["tut.owner.plan-bills.s1", "tut.owner.plan-bills.s2", "tut.owner.plan-bills.s3", "tut.owner.plan-bills.s4", "tut.owner.plan-bills.s5"], planNote: false },
  { key: "owner.reports-customers.v1", audience: "owner", sketchId: "SK-15", gate: { allOf: ["orders.view"], anyOf: ["billing.view", "tenants.members.read"] }, entries: ["reports", "customers"], titleKey: "tut.owner.reports-customers.title", stepKeys: ["tut.owner.reports-customers.s1", "tut.owner.reports-customers.s2", "tut.owner.reports-customers.s3", "tut.owner.reports-customers.s4"], planNote: false },
  { key: "manager.branch-home.v1", audience: "manager", sketchId: "SK-11", gate: { allOf: ["store.view"] }, entries: ["home"], titleKey: "tut.manager.branch-home.title", stepKeys: ["tut.manager.branch-home.s1", "tut.manager.branch-home.s2", "tut.manager.branch-home.s3"], planNote: false },
  { key: "manager.answer-orders.v1", audience: "manager", sketchId: "SK-08", gate: { allOf: ["orders.view", "orders.update"] }, entries: ["orders"], titleKey: "tut.manager.answer-orders.title", stepKeys: ["tut.manager.answer-orders.s1", "tut.manager.answer-orders.s2", "tut.manager.answer-orders.s3"], planNote: false, task: "answer-orders" },
  { key: "manager.kitchen.v1", audience: "manager", sketchId: "SK-08", gate: { allOf: ["kitchen.view", "kitchen.update"] }, entries: ["kitchen"], titleKey: "tut.manager.kitchen.title", stepKeys: ["tut.manager.kitchen.s1", "tut.manager.kitchen.s2", "tut.manager.kitchen.s3"], planNote: false, task: "kitchen" },
  { key: "manager.sold-out.v1", audience: "manager", sketchId: "SK-02", gate: { allOf: ["catalog.manage"] }, entries: ["all-foods"], titleKey: "tut.manager.sold-out.title", stepKeys: ["tut.manager.sold-out.s1", "tut.manager.sold-out.s2", "tut.manager.sold-out.s3"], planNote: false, task: "sold-out" },
  { key: "manager.delivery-cash.v1", audience: "manager", sketchId: "SK-07", gate: { allOf: ["orders.update", "payments.confirm"] }, entries: ["delivery", "orders"], titleKey: "tut.manager.delivery-cash.title", stepKeys: ["tut.manager.delivery-cash.s1", "tut.manager.delivery-cash.s2", "tut.manager.delivery-cash.s3", "tut.manager.delivery-cash.s4"], planNote: false, task: "delivery-board" },
  { key: "manager.tables.v1", audience: "manager", sketchId: "SK-05", gate: { anyOf: ["tables.view", "tables.manage"] }, entries: ["tables", "table-setup"], titleKey: "tut.manager.tables.title", stepKeys: ["tut.manager.tables.s1", "tut.manager.tables.s2", "tut.manager.tables.s3"], planNote: false, task: "tables" },
  { key: "manager.branch-staff.v1", audience: "manager", sketchId: "SK-09", gate: { allOf: ["tenants.members.manage"] }, entries: ["employees"], titleKey: "tut.manager.branch-staff.title", stepKeys: ["tut.manager.branch-staff.s1", "tut.manager.branch-staff.s2", "tut.manager.branch-staff.s3"], planNote: true, task: "employees" },
  { key: "manager.see-team.v1", audience: "manager", sketchId: "SK-09", gate: { anyOf: ["tenants.members.read", "access.roles.read", "access.assignments.read"] }, entries: ["employees", "roles"], titleKey: "tut.manager.see-team.title", stepKeys: ["tut.manager.see-team.s1", "tut.manager.see-team.s2", "tut.manager.see-team.s3"], planNote: false, task: "employees" },
  { key: "manager.hours.v1", audience: "manager", sketchId: "SK-12", gate: { allOf: ["store.manage"] }, entries: ["hours", "branches"], titleKey: "tut.manager.hours.title", stepKeys: ["tut.manager.hours.s1", "tut.manager.hours.s2", "tut.manager.hours.s3"], planNote: false, task: "hours" },
  { key: "manager.discounts.v1", audience: "manager", sketchId: "SK-06", gate: { allOf: ["orders.discount"] }, entries: ["orders"], titleKey: "tut.manager.discounts.title", stepKeys: ["tut.manager.discounts.s1", "tut.manager.discounts.s2", "tut.manager.discounts.s3", "tut.manager.discounts.s4"], planNote: false },
  { key: "employee.sign-in.v1", audience: "employee", sketchId: "SK-11", gate: {}, entries: ["home", "settings", "guide"], titleKey: "tut.employee.sign-in.title", stepKeys: ["tut.employee.sign-in.s1", "tut.employee.sign-in.s2", "tut.employee.sign-in.s3"], planNote: false },
  { key: "employee.new-order-alert.v1", audience: "employee", sketchId: "SK-08", gate: { allOf: ["orders.view"] }, entries: ["orders", "alerts"], titleKey: "tut.employee.new-order-alert.title", stepKeys: ["tut.employee.new-order-alert.s1", "tut.employee.new-order-alert.s2", "tut.employee.new-order-alert.s3"], planNote: false },
  { key: "employee.counter-order.v1", audience: "employee", sketchId: "SK-06", gate: { allOf: ["orders.create"] }, entries: ["new-order"], titleKey: "tut.employee.counter-order.title", stepKeys: ["tut.employee.counter-order.s1", "tut.employee.counter-order.s2", "tut.employee.counter-order.s3", "tut.employee.counter-order.s4", "tut.employee.counter-order.s5"], planNote: false, task: "new-order" },
  { key: "employee.take-payment.v1", audience: "employee", sketchId: "SK-06", gate: { allOf: ["payments.confirm"] }, entries: ["orders"], titleKey: "tut.employee.take-payment.title", stepKeys: ["tut.employee.take-payment.s1", "tut.employee.take-payment.s2", "tut.employee.take-payment.s3"], planNote: false },
  { key: "employee.serve-tables.v1", audience: "employee", sketchId: "SK-05", gate: { allOf: ["tables.view"] }, entries: ["tables"], titleKey: "tut.employee.serve-tables.title", stepKeys: ["tut.employee.serve-tables.s1", "tut.employee.serve-tables.s2", "tut.employee.serve-tables.s3", "tut.employee.serve-tables.s4"], planNote: false, task: "tables" },
  { key: "employee.kitchen.v1", audience: "employee", sketchId: "SK-08", gate: { allOf: ["kitchen.view", "kitchen.update"] }, entries: ["kitchen"], titleKey: "tut.employee.kitchen.title", stepKeys: ["tut.employee.kitchen.s1", "tut.employee.kitchen.s2", "tut.employee.kitchen.s3", "tut.employee.kitchen.s4"], planNote: false, task: "kitchen" },
  { key: "employee.delivery-handover.v1", audience: "employee", sketchId: "SK-07", gate: { allOf: ["orders.update"] }, entries: ["delivery"], titleKey: "tut.employee.delivery-handover.title", stepKeys: ["tut.employee.delivery-handover.s1", "tut.employee.delivery-handover.s2", "tut.employee.delivery-handover.s3"], planNote: false, task: "delivery-board" },
  { key: "employee.delivery-board.v1", audience: "employee", sketchId: "SK-07", gate: { allOf: ["orders.view"] }, entries: ["delivery"], titleKey: "tut.employee.delivery-board.title", stepKeys: ["tut.employee.delivery-board.s1", "tut.employee.delivery-board.s2", "tut.employee.delivery-board.s3"], planNote: false, task: "delivery-board" },
  { key: "employee.sold-out.v1", audience: "employee", sketchId: "SK-02", gate: { allOf: ["catalog.view"] }, entries: ["all-foods"], titleKey: "tut.employee.sold-out.title", stepKeys: ["tut.employee.sold-out.s1", "tut.employee.sold-out.s2", "tut.employee.sold-out.s3"], planNote: false, task: "sold-out" },
  { key: "platform.home-tenants.v1", audience: "platform", sketchId: "SK-16", gate: { platformAnyOf: [] }, entries: ["platform-overview", "platform-tenants"], titleKey: "tut.platform.home-tenants.title", stepKeys: ["tut.platform.home-tenants.s1", "tut.platform.home-tenants.s2", "tut.platform.home-tenants.s3"], planNote: false },
  { key: "platform.plans-features.v1", audience: "platform", sketchId: "SK-16", gate: { platformAnyOf: ["platform.subscriptions.manage"] }, entries: ["platform-plans", "platform-features"], titleKey: "tut.platform.plans-features.title", stepKeys: ["tut.platform.plans-features.s1", "tut.platform.plans-features.s2", "tut.platform.plans-features.s3"], planNote: false },
  { key: "platform.review-payments.v1", audience: "platform", sketchId: "SK-10", gate: { platformAnyOf: ["platform.subscriptions.manage"] }, entries: ["platform-payments", "platform-dues", "platform-subscriptions", "platform-instructions"], titleKey: "tut.platform.review-payments.title", stepKeys: ["tut.platform.review-payments.s1", "tut.platform.review-payments.s2", "tut.platform.review-payments.s3", "tut.platform.review-payments.s4"], planNote: false },
  { key: "platform.domains.v1", audience: "platform", sketchId: "SK-14", gate: { platformAnyOf: ["platform.support.read"] }, entries: ["platform-domains"], titleKey: "tut.platform.domains.title", stepKeys: ["tut.platform.domains.s1", "tut.platform.domains.s2", "tut.platform.domains.s3"], planNote: false },
  { key: "platform.members-audit.v1", audience: "platform", sketchId: "SK-16", gate: { platformAnyOf: ["access.roles.read", "access.assignments.read", "platform.members.manage", "identity.users.read", "platform.subscriptions.audit", "access.audit.read"] }, entries: ["platform-members", "platform-users", "platform-audit"], titleKey: "tut.platform.members-audit.title", stepKeys: ["tut.platform.members-audit.s1", "tut.platform.members-audit.s2", "tut.platform.members-audit.s3"], planNote: false },
  { key: "platform.operations-erasure.v1", audience: "platform", sketchId: "SK-16", gate: { platformAnyOf: ["platform.support.read", "platform.orders.data_erasure"] }, entries: ["platform-operations", "platform-erasure"], titleKey: "tut.platform.operations-erasure.title", stepKeys: ["tut.platform.operations-erasure.s1", "tut.platform.operations-erasure.s2", "tut.platform.operations-erasure.s3"], planNote: false },
];
export const tutorialByKey = (key: string): TutorialDef | undefined =>
  TUTORIALS.find((x) => x.key === key);

export interface GateCheck {
  can: (permission: string) => boolean;
  canTenant: (permission: string) => boolean;
}

/** Permission-true visibility. Platform lessons only in the platform
 * portal and vice versa; an empty platformAnyOf means any platform member. */
export function tutorialVisible(
  def: TutorialDef,
  portal: "tenant" | "platform",
  check: GateCheck,
): boolean {
  if (portal === "platform") {
    if (def.audience !== "platform") return false;
    const any = def.gate.platformAnyOf ?? [];
    return any.length === 0 || any.some((p) => check.can(p));
  }
  if (def.audience === "platform") return false;
  const pick = def.gate.tenantOnly ? check.canTenant : check.can;
  if (def.gate.allOf?.length && !def.gate.allOf.every((p) => pick(p))) return false;
  if (def.gate.anyOf?.length && !def.gate.anyOf.some((p) => pick(p))) return false;
  return true;
}

/** A bare gate (section entry gate) against the same checkers. */
export function gateMet(gate: TutorialGate, portal: "tenant" | "platform", check: GateCheck): boolean {
  if (portal === "platform") {
    const any = gate.platformAnyOf ?? [];
    return any.length === 0 || any.some((p) => check.can(p));
  }
  const pick = gate.tenantOnly ? check.canTenant : check.can;
  if (gate.allOf?.length && !gate.allOf.every((p) => pick(p))) return false;
  if (gate.anyOf?.length && !gate.anyOf.some((p) => pick(p))) return false;
  return true;
}

/** Permission breadth of a gate, derived from the permissions alone
 * (never a role/audience name): whole-business scope weighs most, then
 * write permissions (manage/update/create/confirm/discount) over
 * view/read. anyOf counts its broadest member (one suffices). */
function gateBreadth(gate: TutorialGate): number {
  const weight = (p: string) => (/\.(manage|update|create|confirm|discount)$/.test(p) ? 2 : 1);
  const all = (gate.allOf ?? []).reduce((n, p) => n + weight(p), 0);
  const any = (gate.anyOf ?? []).reduce((n, p) => Math.max(n, weight(p)), 0);
  return (gate.tenantOnly ? 3 : 0) + all + any;
}

/** Which audience wording fits this person's permission breadth —
 * derived from permissions held, never a role name. Whole-business
 * manage/plan/roles permissions = owner breadth; branch-staff/store/
 * discount/table-setup permissions = manager breadth; anything else
 * (a single job's permissions) = employee breadth. */
export function preferredAudience(check: GateCheck): TutorialAudience {
  if (
    check.canTenant("store.manage") ||
    check.canTenant("catalog.manage") ||
    check.canTenant("subscription.view") ||
    check.canTenant("access.roles.manage")
  )
    return "owner";
  if (
    check.can("tenants.members.manage") ||
    check.can("store.view") ||
    check.can("orders.discount") ||
    check.can("tables.manage") ||
    check.can("catalog.manage") ||
    check.can("store.manage")
  )
    return "manager";
  return "employee";
}

const AUDIENCE_RANK: Record<TutorialAudience, number> = {
  owner: 0,
  manager: 1,
  employee: 2,
  platform: 3,
};

/** Guide dedupe: of same-task variants the person can all see, keep
 * only one — the variant written for their permission breadth
 * (preferredAudience), nearest audience next, broader gate breaks
 * remaining ties, catalogue order last. So an owner no longer sees
 * manager/employee twins, while kitchen-only staff keep the employee
 * kitchen lesson. A completed variant is preferred over all so its
 * tick is never hidden behind an unfinished twin. Lessons without a
 * task pass through in catalogue order. */
export function dedupeTutorials(
  defs: TutorialDef[],
  completedKeys: ReadonlySet<string> = new Set(),
  preferred: TutorialAudience = "owner",
): TutorialDef[] {
  const best = new Map<string, TutorialDef>();
  const score = (d: TutorialDef) =>
    (completedKeys.has(d.key) ? 1000 : 0) -
    Math.abs(AUDIENCE_RANK[d.audience] - AUDIENCE_RANK[preferred]) * 100 +
    gateBreadth(d.gate);
  for (const def of defs) {
    if (!def.task) continue;
    const cur = best.get(def.task);
    if (!cur || score(def) > score(cur)) best.set(def.task, def);
  }
  return defs.filter((def) => !def.task || best.get(def.task) === def);
}

/** Doc 03 section -> primary tutorial (contextual "Show me how" entries).
 * startStep is 0-based. Every section listed here must render an entry;
 * the mapping test asserts the entry exists in the section's file. */
export interface SectionTutorial {
  tutorialKey: string;
  startStep?: number;
  /** Narrower-audience lessons for the same section, tried in order when
   * the primary lesson is not permission-true for this person — so the
   * entry gate matches the PAGE gate (e.g. Orders needs only
   * orders.view; a view-only person gets the new-order-alert lesson). */
  fallbacks?: SectionTutorial[];
  /** Entry shown when this gate is met even if no candidate lesson is
   * visible yet. Onboarding only: the wizard is owner-only, but access
   * permissions do not exist until the business does, so early steps
   * would otherwise have no entry. */
  entryGate?: TutorialGate;
}
export const SECTION_TUTORIALS: Record<string, SectionTutorial> = {
  home: { tutorialKey: "owner.getting-started.v1" },
  alerts: { tutorialKey: "employee.new-order-alert.v1" },
  orders: { tutorialKey: "owner.answer-orders.v1", fallbacks: [{ tutorialKey: "employee.new-order-alert.v1" }] },
  "new-order": { tutorialKey: "owner.new-order.v1" },
  kitchen: { tutorialKey: "manager.kitchen.v1" },
  delivery: { tutorialKey: "owner.delivery-setup.v1", fallbacks: [{ tutorialKey: "manager.delivery-cash.v1" }, { tutorialKey: "employee.delivery-handover.v1" }, { tutorialKey: "employee.delivery-board.v1" }] },
  tables: { tutorialKey: "manager.tables.v1" },
  "table-setup": { tutorialKey: "owner.tables-qr.v1" },
  "menu-builder": { tutorialKey: "owner.food-group.v1" },
  "all-foods": { tutorialKey: "owner.add-product.v1", fallbacks: [{ tutorialKey: "manager.sold-out.v1" }, { tutorialKey: "employee.sold-out.v1" }] },
  "product-form": { tutorialKey: "owner.add-product.v1", startStep: 3 },
  "addon-groups": { tutorialKey: "owner.sizes-addons.v1" },
  deals: { tutorialKey: "owner.deals.v1" },
  "branch-prices": { tutorialKey: "owner.branch-prices.v1" },
  preview: { tutorialKey: "owner.put-live.v1" },
  "import-export": { tutorialKey: "owner.import-export.v1" },
  customers: { tutorialKey: "owner.reports-customers.v1", startStep: 3 },
  reports: { tutorialKey: "owner.reports-customers.v1" },
  branches: { tutorialKey: "owner.shop-branch.v1" },
  hours: { tutorialKey: "owner.hours.v1" },
  employees: { tutorialKey: "owner.employees.v1", fallbacks: [{ tutorialKey: "manager.see-team.v1" }] },
  roles: { tutorialKey: "owner.roles.v1", fallbacks: [{ tutorialKey: "manager.see-team.v1" }] },
  "plan-bills": { tutorialKey: "owner.plan-bills.v1" },
  "storefront-settings": { tutorialKey: "owner.online-shop.v1" },
  "store-settings": { tutorialKey: "owner.shop-branch.v1" },
  settings: { tutorialKey: "employee.sign-in.v1" },
  guide: { tutorialKey: "owner.getting-started.v1" },
  // Onboarding wizard steps 1-9 (doc 03 §11), entryGate {} = the
  // owner-only wizard itself is the gate (see SectionTutorial).
  "onboarding-1": { tutorialKey: "owner.getting-started.v1", entryGate: {} },
  "onboarding-2": { tutorialKey: "owner.shop-branch.v1", startStep: 1, entryGate: {} },
  "onboarding-3": { tutorialKey: "owner.shop-branch.v1", startStep: 3, entryGate: {} },
  "onboarding-4": { tutorialKey: "owner.plan-bills.v1", startStep: 1, entryGate: {} },
  "onboarding-5": { tutorialKey: "owner.shop-branch.v1", startStep: 1, entryGate: {} },
  "onboarding-6": { tutorialKey: "owner.hours.v1", startStep: 2, entryGate: {} },
  "onboarding-7": { tutorialKey: "owner.delivery-setup.v1", startStep: 1, entryGate: {} },
  "onboarding-8": { tutorialKey: "owner.add-product.v1", startStep: 1, entryGate: {} },
  "onboarding-9": { tutorialKey: "owner.put-live.v1", entryGate: {} },
  "platform-overview": { tutorialKey: "platform.home-tenants.v1" },
  "platform-tenants": { tutorialKey: "platform.home-tenants.v1" },
  "platform-plans": { tutorialKey: "platform.plans-features.v1" },
  "platform-features": { tutorialKey: "platform.plans-features.v1", startStep: 1 },
  "platform-payments": { tutorialKey: "platform.review-payments.v1" },
  "platform-dues": { tutorialKey: "platform.review-payments.v1", startStep: 3 },
  "platform-subscriptions": { tutorialKey: "platform.review-payments.v1" },
  "platform-instructions": { tutorialKey: "platform.review-payments.v1", startStep: 1 },
  "platform-domains": { tutorialKey: "platform.domains.v1" },
  "platform-members": { tutorialKey: "platform.members-audit.v1" },
  "platform-users": { tutorialKey: "platform.members-audit.v1", startStep: 1 },
  "platform-audit": { tutorialKey: "platform.members-audit.v1", startStep: 2 },
  "platform-operations": { tutorialKey: "platform.operations-erasure.v1" },
  "platform-erasure": { tutorialKey: "platform.operations-erasure.v1", startStep: 1 },
};

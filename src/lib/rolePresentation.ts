/**
 * Plain-language role names/descriptions (branch access, 2026-12-12).
 * Backend role names stay as they are; this only changes what people read.
 * "Manager" (whole-business) is shown as "Business Manager" so it is never
 * confused with "Branch Manager" (one branch). Unknown/custom roles keep
 * their own name and description.
 */
const PRESENTATION: Record<string, { label: string; description: string }> = {
  Owner: {
    label: "Owner",
    description: "Can do everything in the whole business, including plan and bills.",
  },
  Manager: {
    label: "Business Manager",
    description: "Runs the whole business day to day — menu, orders, tables and team jobs. Cannot change the plan or shop settings.",
  },
  "Business Manager": {
    label: "Business Manager",
    description: "Runs the whole business day to day — menu, orders, tables and team jobs. Cannot change the plan or shop settings.",
  },
  "Branch Manager": {
    label: "Branch Manager",
    description: "Runs one branch — its orders, tables, kitchen, delivery and the people who work there.",
  },
  Cashier: {
    label: "Cashier",
    description: "Takes orders and takes payment at the counter.",
  },
  Waiter: {
    label: "Waiter",
    description: "Takes table orders and looks after tables.",
  },
  Kitchen: {
    label: "Kitchen",
    description: "Sees kitchen orders and marks food ready.",
  },
};

export function roleLabel(name: string): string {
  return PRESENTATION[name]?.label ?? name;
}

export function roleDescription(role: { name: string; description?: string | null }): string {
  return role.description?.trim() || PRESENTATION[role.name]?.description || "";
}

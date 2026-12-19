import type { StoreTabKey } from "./storeTabs";

/**
 * Old store routes → workspace tab, split from storeTabs.ts
 * (2026-12-19, bundle budget): the router is in the entry chunk
 * every customer downloads, and importing this redirect from
 * storeTabs dragged the whole tab table (labels, requirements,
 * scope lines) into first load. storeTabs re-exports these so
 * existing callers and tests keep one import path; only the router
 * imports this module directly.
 *
 * Every old route redirects (never 404s); other query params
 * (branchId on tables/orders deep links) are preserved. Returns
 * null for paths that are not old store routes — including
 * /app/store itself and branch detail routes.
 */
const OLD_STORE_ROUTES: Record<string, StoreTabKey> = {
  // Branches canonical home is the Shop tab (owner-approved); the old
  // standalone list route redirects there, preserving query context.
  // Branch detail routes (/app/store/branches/:id/…) stay canonical.
  "/app/store/branches": "branches",
  "/app/store/details": "details",
  "/app/store/online": "online",
  "/app/store/storefront": "look",
  "/app/store/domains": "domain",
  "/app/store/tables-qr": "tables-qr",
};

/** Tax & charges canonical home: Store setup > Tax & charges. Old
 *  routes (/app/store/orders-payments and /app/settings?section=shop)
 *  redirect here. */
export const TAX_SETTINGS_URL = "/app/store?tab=tax";

export function storeTabRedirect(pathname: string, search: string): string | null {
  if (pathname === "/app/store/orders-payments") return TAX_SETTINGS_URL;
  const tab = OLD_STORE_ROUTES[pathname];
  if (!tab) return null;
  const incoming = new URLSearchParams(search);
  incoming.delete("tab");
  const params = new URLSearchParams({ tab });
  incoming.forEach((value, key) => params.append(key, value));
  return `/app/store?${params.toString()}`;
}

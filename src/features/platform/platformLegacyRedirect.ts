/**
 * Old platform route → canonical section + view, split from
 * platformAccess.ts (2026-12-19, bundle budget): the router is in
 * the entry chunk every customer downloads, and importing this
 * redirect from platformAccess dragged the whole section table
 * (labels, permission requirements) into first load.
 * platformAccess re-exports this so existing callers and tests keep
 * one import path; only the router imports this module directly.
 * platformAccess.test.ts pins this table against PLATFORM_SECTIONS
 * so the two cannot drift.
 *
 * Value: [section path, view key] — a null view key is the
 * section's default view, which carries no ?view= param. Other
 * query params are preserved. Returns null for paths that are not
 * legacy platform routes.
 */
const LEGACY_PLATFORM_ROUTES: Record<string, [string, string | null]> = {
  "/platform/operations": ["/platform", "operations"],
  "/platform/domains": ["/platform/tenants", "domains"],
  "/platform/features": ["/platform/plans", "features"],
  "/platform/payments": ["/platform/money", null],
  "/platform/dues": ["/platform/money", "dues"],
  "/platform/subscriptions": ["/platform/money", "subscriptions"],
  "/platform/members": ["/platform/access", null],
  "/platform/users": ["/platform/access", "users"],
  "/platform/audit": ["/platform/access", "activity"],
  "/platform/instructions": ["/platform/settings", null],
  "/platform/feature-flags": ["/platform/settings", "feature-flags"],
  "/platform/erasure": ["/platform/settings", "erasure"],
};

export function platformLegacyRedirect(pathname: string, search: string): string | null {
  const target = LEGACY_PLATFORM_ROUTES[pathname];
  if (!target) return null;
  const [sectionTo, viewKey] = target;
  const incoming = new URLSearchParams(search);
  incoming.delete("view");
  const params = new URLSearchParams();
  if (viewKey) params.set("view", viewKey);
  incoming.forEach((value, key) => params.append(key, value));
  const qs = params.toString();
  return qs ? `${sectionTo}?${qs}` : sectionTo;
}

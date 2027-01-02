/**
 * ONE link helper for customer shop addresses (owner ruling
 * 2027-01-02, prototype-domain-tab final):
 *
 * - Free address:  /{slug}  +  /{slug}/menu|checkout|contact|order/{n}
 *   (business name once, in the slug).
 * - Own domain:    /        +  /menu|checkout|contact|order/{n}
 *   (slug never required, never repeated).
 * - Old /s/{slug}/… links redirect to the clean same page, keeping
 *   branch/order/query. Old branch links go to the tenant address —
 *   the customer chooses the branch inside (gate). No branch links
 *   are generated anywhere; table QR /t/{token} is unchanged.
 * - Reserved names can never be a shop slug, so /{slug} never
 *   clashes with Dastarkhwan pages.
 */
/** Complete reserved set, identical to the backend ReservedSlugs
 *  (review 2027-01-02): every Dastarkhwan page name, so a shop slug
 *  can never shadow one. Slug entry UI mirrors this same list. */
export const RESERVED_SLUGS = [
  "app",
  "platform",
  "login",
  "pricing",
  "features",
  "contact",
  "privacy",
  "terms",
  "t",
  "s",
  "menu",
  "checkout",
  "order",
  "branches",
  "hours",
  "about",
  "ordering-terms",
  "faq",
  "how-it-works",
  "design-system",
  "verify-email",
  "forgot-password",
  "reset-password",
  "activate-employee",
  "change-password",
  "google",
] as const;

export function isReservedSlug(slug: string): boolean {
  return (RESERVED_SLUGS as readonly string[]).includes(slug.trim().toLowerCase());
}

/** Base path for shop links: "" on the shop's own domain, "/{slug}"
 *  on the free address. */
export function shopBase(slug: string, customDomain: boolean): string {
  return customDomain ? "" : `/${encodeURIComponent(slug)}`;
}

export type ShopPage =
  | "home"
  | "menu"
  | "checkout"
  | "contact"
  | "branches"
  | "hours"
  | "about"
  | "privacy"
  | "ordering-terms";

export function shopPagePath(base: string, page: ShopPage): string {
  if (page === "home") return base || "/";
  return `${base}/${page}`;
}

export function shopOrderPath(base: string, orderNumber: string): string {
  return `${base}/order/${encodeURIComponent(orderNumber)}`;
}

/** Absolute customer address for sharing/printing. Custom-domain
 *  links are shown on the Domain page only; everywhere else the
 *  free address is the one shared link. */
export function shopAddressUrl(origin: string, slug: string, customHost?: string | null): string {
  if (customHost) return `https://${customHost}`;
  return `${origin.replace(/\/+$/, "")}/${encodeURIComponent(slug)}`;
}

const KEEP_PAGES = new Set([
  "menu",
  "checkout",
  "contact",
  "branches",
  "hours",
  "about",
  "privacy",
  "ordering-terms",
]);

/**
 * Old address → clean address (same page, branch/order/query kept):
 *   /s/{slug}                      → /{slug}
 *   /s/{slug}/checkout?branch=x    → /{slug}/checkout?branch=x
 *   /s/{slug}/order/{n}            → /{slug}/order/{n}
 *   /s/{slug}/b/{code}             → /{slug}        (branch via gate)
 *   /s/{slug}/branches/{code}      → /{slug}        (branch via gate)
 * Returns null when the path is not an old shop address.
 */
export function legacyShopRedirect(pathname: string, search = "", hash = ""): string | null {
  const m = /^\/s\/([^/]+)(\/.*)?$/.exec(pathname);
  if (!m) return null;
  const slug = m[1]!;
  if (isReservedSlug(decodeURIComponent(slug))) return null;
  const rest = (m[2] ?? "").split("/").filter(Boolean);
  const base = `/${slug}`;
  if (rest.length === 0) return `${base}${search}${hash}`;
  const [first, second] = rest;
  if (first === "order" && second) return `${base}/order/${second}${search}${hash}`;
  if (first === "b" || (first === "branches" && second)) return `${base}${search}${hash}`;
  if (first && KEEP_PAGES.has(first) && rest.length === 1) return `${base}/${first}${search}${hash}`;
  return `${base}${search}${hash}`;
}

/**
 * On the shop's own domain the slug is never repeated:
 *   /{slug}        → /
 *   /{slug}/menu   → /menu   (same for checkout/contact/order/{n}/…)
 * Returns null when the path does not start with this shop's slug.
 */
export function customDomainStripSlug(
  pathname: string,
  slug: string,
  search = "",
  hash = "",
): string | null {
  const prefix = `/${encodeURIComponent(slug)}`;
  if (pathname === prefix) return `/${search}${hash}`;
  if (!pathname.startsWith(`${prefix}/`)) return null;
  const rest = pathname.slice(prefix.length);
  const parts = rest.split("/").filter(Boolean);
  if (parts[0] === "b" || (parts[0] === "branches" && parts[1])) return `/${search}${hash}`;
  return `${rest}${search}${hash}`;
}

/** Old branch link on the free address → tenant address (gate). */
export function branchLinkRedirect(pathname: string, search = "", hash = ""): string | null {
  const m = /^\/([^/]+)\/(?:b|branches)\/[^/]+$/.exec(pathname);
  if (!m || isReservedSlug(decodeURIComponent(m[1]!))) return null;
  return `/${m[1]}${search}${hash}`;
}

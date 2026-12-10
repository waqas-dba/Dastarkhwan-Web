/**
 * The shop's ONE web address. One tenant → one store → one slug; the public
 * address is /s/{slug}. Changing the slug keeps the old address working as a
 * permanent alias (the backend serves it, it does not redirect), so copy may
 * promise printed links keep working — and nothing more.
 */
export function shopPath(slug: string): string {
  return `/s/${slug}`;
}

export function shopUrl(origin: string, slug: string): string {
  return `${origin.replace(/\/+$/, "")}${shopPath(slug)}`;
}

/** wa.me share link with the shop address prefilled; a person presses send. */
export function whatsAppShareUrl(origin: string, slug: string, shopName?: string): string {
  const text = shopName
    ? `See our menu and order from ${shopName}: ${shopUrl(origin, slug)}`
    : `See our menu and order here: ${shopUrl(origin, slug)}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

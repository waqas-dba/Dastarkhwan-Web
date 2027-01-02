/**
 * The shop's ONE web address. One tenant → one store → one slug; the
 * free public address is /{slug} (business name once). Old /s/{slug}
 * links redirect to the clean address. Own-domain links are shown on
 * the Domain page only — sharing elsewhere uses this free address.
 */
export function shopPath(slug: string): string {
  return `/${encodeURIComponent(slug)}`;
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

/**
 * The backend's dues WhatsApp field is `ownerWhatsAppUrl` (DuePaymentDto) —
 * a wa.me link to the tenant OWNER's registered mobile, prefilled with the
 * reminder. The admin presses send personally; nothing is sent automatically.
 * (The page previously read whatsAppUrl/shareUrl/waUrl, which the backend
 * never sends, so the reminder button never rendered.)
 */
export function duesWhatsAppUrl(due: Record<string, unknown>): string | null {
  const url = due.ownerWhatsAppUrl;
  return typeof url === "string" && url ? url : null;
}

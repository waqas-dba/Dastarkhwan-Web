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

/** Plain words for invoice purposes the backend stamps (Lane D). */
const PURPOSE_LABELS: Record<string, string> = {
  Initial: "First bill",
  Renewal: "Renewal bill",
  PlanChange: "Plan-change bill",
  TrialConversion: "First bill after trial",
};

export function duePurposeLabel(purpose: string): string {
  return PURPOSE_LABELS[purpose] ?? purpose;
}

/** Outstanding totals grouped by currency — never summed across currencies. */
export function duesTotalsByCurrency(
  dues: { amountDue: number; currency: string }[],
): { currency: string; total: number }[] {
  const byCurrency = new Map<string, number>();
  for (const d of dues) byCurrency.set(d.currency, (byCurrency.get(d.currency) ?? 0) + d.amountDue);
  return [...byCurrency.entries()].map(([currency, total]) => ({ currency, total }));
}

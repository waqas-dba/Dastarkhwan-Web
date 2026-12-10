/** One idempotency key per LOGICAL submit. It is created once for a checkout /
 *  payment attempt and reused across that attempt's retries, so a double-tap or
 *  a retried request can never create a duplicate order or payment. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

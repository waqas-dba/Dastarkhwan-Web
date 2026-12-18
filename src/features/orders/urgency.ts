/** MVP-16 order age + unaccepted escalation. Threshold is owner-settable
 *  on the device (localStorage dk.unacceptedMinutes), default 10 minutes.
 *  Escalation is visibility only — never auto-reject. */
export function unacceptedThresholdMinutes(): number {
  try {
    const raw = Number(localStorage.getItem("dk.unacceptedMinutes"));
    return Number.isFinite(raw) && raw >= 1 && raw <= 240 ? raw : 10;
  } catch { return 10; }
}
export function orderAgeMinutes(createdAtUtc: string, now = Date.now()): number {
  const t = Date.parse(createdAtUtc);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((now - t) / 60000));
}
export function ageLabel(createdAtUtc: string, now = Date.now()): string {
  const m = orderAgeMinutes(createdAtUtc, now);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} hr ${m % 60} min ago` : `${Math.floor(h / 24)} day(s) ago`;
}
/** PendingConfirmation = 0 (numeric) / "PendingConfirmation". */
export function isEscalated(
  o: { status: string | number; createdAtUtc: string },
  now = Date.now(),
  threshold = unacceptedThresholdMinutes(),
): boolean {
  const pending = o.status === 0 || o.status === "0" || o.status === "PendingConfirmation";
  return pending && orderAgeMinutes(o.createdAtUtc, now) >= threshold;
}

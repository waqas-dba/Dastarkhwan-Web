/** Money and dates are DISPLAY only. The server is the only pricing authority:
 *  the client never recomputes a payable total from floats for submission —
 *  checkout sends the server its own summary back as ExpectedTotal. */
/** Display money in the currency the DTO actually carries (FE-05).
 *  Falls back to PKR only when the currency is missing/unknown. */
export function money(
  amount: number | string | null | undefined,
  currency?: string | null,
  locale = "en-PK",
): string {
  const n = typeof amount === "string" ? Number(amount) : (amount ?? 0);
  const code = (currency ?? "").trim().toUpperCase() || "PKR";
  if (!Number.isFinite(n)) return code === "PKR" ? "Rs 0" : `${code} 0`;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
    }).format(n);
  } catch {
    return `${code} ${Number.isInteger(n) ? n : n.toFixed(2)}`;
  }
}

/** Short label for a price field: "Rs" for PKR, the code otherwise. */
export function currencyLabel(currency?: string | null): string {
  const code = (currency ?? "").trim().toUpperCase();
  return !code || code === "PKR" ? "Rs" : code;
}

export function pkr(amount: number | string | null | undefined, locale = "en-PK"): string {
  return money(amount, "PKR", locale);
}

export function plainMoney(amount: number | null | undefined): string {
  const n = amount ?? 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export function formatDateTime(iso: string | null | undefined, locale = "en-PK"): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function formatDate(iso: string | null | undefined, locale = "en-PK"): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(d);
}

export function elapsedLabel(fromIso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(fromIso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return `${h} hr ${mins % 60} min`;
}

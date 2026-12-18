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
  // Whole rupees stay whole ("Rs 1,798"); any paisa part shows BOTH
  // decimals ("Rs 1,798.50", never "Rs 1,798.5"). Decide on the
  // paisa-rounded value so float dust (1800.0000001) still reads whole.
  const fractionDigits = Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    }).format(n);
  } catch {
    return `${code} ${n.toLocaleString(locale, {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    })}`;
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

/** E-10: pass the branch IANA zone for shop-facing instants so the
 *  displayed time is shop time, not device time. */
export function formatDateTime(
  iso: string | null | undefined,
  locale = "en-PK",
  timeZone?: string | null,
): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZone: timeZone?.trim() ? timeZone : undefined,
    }).format(d);
  } catch {
    return timeZone ? formatDateTime(iso, locale, null) : "—";
  }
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

/**
 * Client-side validation for store/branch forms (contract audit 02).
 * Mirrors the backend rules the audit verified, so owners get a plain-words
 * message before a round-trip instead of a server 400 as first feedback.
 * The server stays the authority — these only fail earlier and clearer.
 */

/** B4 interim mitigation: media upload returns a RELATIVE url
 *  ("/media/files/…") but PUT /store/branding only accepts absolute https
 *  URLs. Absolutizing against the page origin makes saving work when the
 *  app itself is served over https. On an http origin (local dev) the
 *  result is still http and the backend will refuse — that is a backend
 *  defect (it must accept its own /media/files/… urls); we surface it
 *  honestly instead of faking success. Returns null for empty input. */
export function absolutizeMediaUrl(url: string | null | undefined, origin: string): string | null {
  const v = (url ?? "").trim();
  if (!v) return null;
  if (/^https:\/\//i.test(v)) return v;
  if (v.startsWith("/")) return `${origin.replace(/\/+$/, "")}${v}`;
  return v;
}

/** True when a branding value will certainly be refused by the backend
 *  validator (absolute https only): a pasted http:// link, or an uploaded
 *  relative url absolutized onto an http origin. */
export function brandingUrlWillBeRefused(url: string | null | undefined, origin: string): boolean {
  const abs = absolutizeMediaUrl(url, origin);
  return abs != null && !/^https:\/\//i.test(abs);
}

/** Percent fields (tax / service charge / discount threshold): 0–100, ≤2dp. */
export function percentError(label: string, raw: string, optional = false): string | null {
  const v = raw.trim();
  if (!v) return optional ? null : `Please write the ${label}.`;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100)
    return `The ${label} must be a number from 0 to 100.`;
  if (!/^\d+(\.\d{1,2})?$/.test(v))
    return `The ${label} can have at most 2 numbers after the dot, like 5 or 5.25.`;
  return null;
}

/** Money/distance amount: ≥0, ≤2dp (delivery fee). */
export function amountError(label: string, raw: string): string | null {
  const v = raw.trim();
  if (!v) return `Please write the ${label}.`;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return `The ${label} cannot be less than 0.`;
  if (!/^\d+(\.\d{1,2})?$/.test(v))
    return `The ${label} can have at most 2 numbers after the dot, like 150 or 150.50.`;
  return null;
}

/** Phone/WhatsApp plausibility: 7–15 digits (country code + number). */
export function phoneError(label: string, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const digits = v.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15 || !/^\+?[\d\s()-]+$/.test(v))
    return `The ${label} does not look right. Write it with the country code, like +92 300 1234567.`;
  return null;
}

export function emailError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
    ? null
    : "That email address does not look right — it should look like name@example.com.";
}

/** Website must be an absolute https link (backend validator, audit B4). */
export function websiteError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  return /^https:\/\/[^\s]+\.[^\s]+$/i.test(v)
    ? null
    : "The website must be a full secure link starting with https:// — for example https://www.myrestaurant.pk.";
}

/** Slug: 3–80 chars of lowercase letters, numbers and dashes. */
export function slugError(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (v.length < 3 || v.length > 80 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(v))
    return "The address name must be 3 to 80 letters, numbers or dashes, like my-restaurant. It cannot start or end with a dash.";
  return null;
}

/** Slugify a branch name the way the backend derives a branch code:
 *  lowercase, non [a-z0-9] runs become one dash, trimmed. May be <3 chars
 *  (e.g. "Go", Urdu-only names) — then an explicit code is required (M5). */
export function slugifyBranchCode(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

/** Branch code: 3–80 [a-z0-9-], not starting/ending with a dash. */
export function branchCodeError(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (v.length < 3 || v.length > 80 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(v))
    return "The branch code must be 3 to 80 small letters, numbers or dashes, like main-branch or dha-2.";
  return null;
}

export interface HourInterval {
  opensAt: string;
  closesAt: string;
}

const toMinutes = (hhmm: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
};

/** One day's intervals: ≤4, both times present, open ≠ close, no overlaps.
 *  Overnight (close earlier than open) is allowed, as on the backend. */
export function dayHoursError(dayName: string, intervals: HourInterval[]): string | null {
  if (intervals.length > 4) return `${dayName} has too many open times — at most 4 in one day.`;
  const spans: [number, number][] = [];
  for (const iv of intervals) {
    const open = toMinutes(iv.opensAt);
    const close = toMinutes(iv.closesAt);
    if (open == null || close == null)
      return `${dayName}: please fill in both the open and close times.`;
    if (open === close) return `${dayName}: the open and close times cannot be the same.`;
    spans.push([open, close > open ? close : close + 24 * 60]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i]![0] < spans[i - 1]![1])
      return `${dayName}: two open times overlap. Please make them separate, like 9:00–13:00 and 17:00–22:00.`;
  }
  return null;
}

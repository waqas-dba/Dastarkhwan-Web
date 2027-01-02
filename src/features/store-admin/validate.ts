/**
 * Client-side validation for store/branch forms (contract audit 02).
 * Mirrors the backend rules the audit verified, so owners get a plain-words
 * message before a round-trip instead of a server 400 as first feedback.
 * The server stays the authority — these only fail earlier and clearer.
 */
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";

/** The branding value to SAVE (D-146B): uploaded pictures keep their
 *  relative "/media/files/…" url exactly as the upload returned it — the
 *  backend accepts its own media urls on any origin, http dev included.
 *  (The old absolutize-against-origin mitigation is gone: it produced an
 *  http url in dev that the validator rightly refused.) Pasted https
 *  links pass through; empty becomes null (clears the picture). */
export function brandingUrlToSave(url: string | null | undefined): string | null {
  const v = (url ?? "").trim();
  return v ? v : null;
}

/** True when a branding value will certainly be refused by the backend
 *  validator (uploaded /media/files/… url or absolute https only): a
 *  pasted http:// link, another relative path, or a non-https scheme. */
export function brandingUrlWillBeRefused(url: string | null | undefined): boolean {
  const v = (url ?? "").trim();
  if (!v) return false;
  if (/^\/media\/files\/[0-9a-f]{32}\/[0-9a-f]{32}\.(jpg|png|webp)$/.test(v)) return false;
  return !/^https:\/\/[^/\s]+/i.test(v);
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

/** Plain contact-phone plausibility, mirroring IsPlausibleContactNumber
 *  exactly: at most 32 characters, only digits/+ /space/-/()/ , 7–15
 *  digits. Landlines are fine HERE — this is the number customers call.
 *  WhatsApp fields use whatsAppError below, never this. */
export function phoneError(label: string, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const digits = v.replace(/\D/g, "");
  if (v.length > 32 || digits.length < 7 || digits.length > 15 || !/^\+?[\d\s()-]+$/.test(v))
    return `The ${label} does not look right. Write it with the country code, like +92 300 1234567.`;
  return null;
}

/** WhatsApp number, mirroring the backend WhatsApp save rule (review L2):
 *  a Pakistani mobile only — 0300 1234567, 923001234567 or
 *  +92 300 1234567, separators allowed. A landline or a number from
 *  another country can never receive the order message, so it is refused
 *  here in plain words instead of failing the save (or worse, saving and
 *  silently never working). Empty is fine: no WhatsApp number is a
 *  warning elsewhere, never a hard block. */
export function whatsAppError(label: string, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (!hasUsableWhatsAppNumber(v))
    return `The ${label} must be a Pakistani mobile number, like 0300 1234567 or +92 300 1234567. WhatsApp cannot use a landline or a number from another country.`;
  return null;
}

/** Mirrors IsPlausibleEmail: ≤256 chars, one @ with text both sides, no
 *  spaces. (Stricter dot-in-domain checks refused addresses the backend
 *  accepts, so they are gone — the UI mirrors the backend, not vice versa.) */
export function emailError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const at = v.indexOf("@");
  return v.length <= 256 && at > 0 && at === v.lastIndexOf("@") && at < v.length - 1 && !v.includes(" ")
    ? null
    : "That email address does not look right — it should look like name@example.com.";
}

/** Website must be an absolute https link, ≤500 chars (IsAbsoluteHttpUrl). */
export function websiteError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  return v.length <= 500 && /^https:\/\/[^/\s]+/i.test(v)
    ? null
    : "The website must be a full secure link starting with https:// — for example https://www.myrestaurant.pk.";
}

/** Words the backend reserves for the platform (StoreService ReservedSlugs):
 *  refused both as a store slug (store.slug_reserved) and as a branch code
 *  (store.branch_code_reserved), so both checks below mirror it. */
export const RESERVED_SLUGS = new Set([
  "account", "admin", "api", "app", "assets", "contact", "dashboard", "features",
  "health", "help", "login", "mail", "onboarding", "platform", "pricing", "privacy",
  "public", "qr", "register", "s", "t", "terms",
  "settings", "signup", "static", "store", "stores", "subscription",
  "subscriptions", "support", "tenants", "users", "www",
  // Clean-address page names (identical to backend ReservedSlugs /
  // shopLinks RESERVED_SLUGS): a shop slug can never shadow a page.
  "menu", "checkout", "order", "branches", "hours", "about",
  "ordering-terms", "faq", "how-it-works", "design-system", "verify-email",
  "forgot-password", "reset-password", "activate-employee", "change-password",
  "google",
]);

/** Slug: 3–80 chars of lowercase letters, numbers and dashes, not reserved. */
export function slugError(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (v.length < 3 || v.length > 80 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(v))
    return "The address name must be 3 to 80 letters, numbers or dashes, like my-restaurant. It cannot start or end with a dash.";
  if (RESERVED_SLUGS.has(v))
    return "That address name is kept for the platform. Please add a word, like your city.";
  return null;
}

/** Slugify a branch name the way the backend derives a branch code:
 *  lowercase, non [a-z0-9] runs become one dash, trimmed. May be <3 chars
 *  (e.g. "Go", non-Latin names) — then an explicit code is required (M5). */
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
  if (RESERVED_SLUGS.has(v))
    return "That branch code is kept for the platform. Please add a word, like your city.";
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

/** Where an hours problem sits, so the error summary can jump to the
 *  exact field and the inline error can repeat the same words there
 *  (UX-SM-01 SM-08). `field` is which of the interval's two times. */
export interface HoursErrorDetail {
  message: string;
  day: number;
  intervalIndex: number;
  field: "opensAt" | "closesAt";
}

/** One day's intervals: ≤4, both times present, open ≠ close, no overlaps.
 *  Overnight (close earlier than open) is allowed, as on the backend. */
export function dayHoursErrorDetail(
  dayName: string,
  day: number,
  intervals: HourInterval[],
): HoursErrorDetail | null {
  if (intervals.length > 4)
    return {
      message: `${dayName} has too many open times — at most 4 in one day.`,
      day, intervalIndex: 4, field: "opensAt",
    };
  const spans: { start: number; end: number; index: number }[] = [];
  for (let index = 0; index < intervals.length; index++) {
    const iv = intervals[index]!;
    const open = toMinutes(iv.opensAt);
    const close = toMinutes(iv.closesAt);
    if (open == null || close == null)
      return {
        message: `${dayName}: please fill in both the open and close times.`,
        day, intervalIndex: index, field: open == null ? "opensAt" : "closesAt",
      };
    if (open === close)
      return {
        message: `${dayName}: the open and close times cannot be the same.`,
        day, intervalIndex: index, field: "closesAt",
      };
    spans.push({ start: open, end: close > open ? close : close + 24 * 60, index });
  }
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i]!.start < spans[i - 1]!.end)
      return {
        message: `${dayName}: two open times overlap. Please make them separate, like 9:00–13:00 and 17:00–22:00.`,
        day, intervalIndex: spans[i]!.index, field: "opensAt",
      };
  }
  return null;
}

export function dayHoursError(dayName: string, intervals: HourInterval[]): string | null {
  return dayHoursErrorDetail(dayName, 0, intervals)?.message ?? null;
}

/** Branch address field lengths (ValidateAddress caps), plain words. The
 *  required set (province/district/city/street) is checked by the caller. */
export function addressLengthError(form: {
  province: string;
  district: string;
  city: string;
  street: string;
  locality: string;
  building: string;
  landmark: string;
  postalCode: string;
}): string | null {
  const caps: [string, string, number][] = [
    ["province or region", form.province, 80],
    ["district", form.district, 80],
    ["city", form.city, 80],
    ["street", form.street, 200],
    ["area / locality", form.locality, 120],
    ["building", form.building, 120],
    ["landmark", form.landmark, 160],
    ["postal code", form.postalCode, 16],
  ];
  for (const [label, value, cap] of caps) {
    if (value.trim().length > cap)
      return `The ${label} is too long — at most ${cap} letters.`;
  }
  return null;
}

/** Delivery radius (UpdateBranchDeliverySettings): when set, >0, ≤20,000 km,
 *  at most 2 decimal places. Empty means no radius (area not defined yet). */
export function radiusError(radiusKm: number | null): string | null {
  if (radiusKm == null) return null;
  if (!Number.isFinite(radiusKm) || radiusKm <= 0)
    return "The delivery distance must be more than 0 km.";
  if (radiusKm > 20000) return "The delivery distance cannot be more than 20,000 km.";
  if (Math.abs(Math.round(radiusKm * 100) - radiusKm * 100) > 1e-9)
    return "The delivery distance can have at most 2 numbers after the dot, like 5 or 5.25.";
  return null;
}

/** Special-day date window (ValidateSpecialDateWindow): yesterday to
 *  +366 days, branch-local. Q-11: "today" is read in the BRANCH's
 *  timezone (not a hardcoded UTC+5), so a branch outside PKT validates
 *  against its own calendar; unreadable zone falls back to Asia/Karachi. */
export function branchTodayKey(timezone: string | null | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "Asia/Karachi",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(now);
  }
}

export function specialDateError(
  date: string,
  now = new Date(),
  timezone?: string | null,
): string | null {
  if (!date) return "Please choose the date.";
  const [ty, tm, td] = branchTodayKey(timezone, now).split("-").map(Number);
  const today = Date.UTC(ty!, tm! - 1, td!);
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return "Please choose the date.";
  const picked = Date.UTC(y, m - 1, d);
  if (picked < today - 24 * 60 * 60 * 1000)
    return "That date is in the past — a special day can only be yesterday or a future date.";
  if (picked > today + 366 * 24 * 60 * 60 * 1000)
    return "That date is more than a year ahead — a special day can be at most 366 days from now.";
  return null;
}

/** Whole-week hours: per-day rules plus the backend's overnight-spill rule —
 *  a day closing after midnight (e.g. 18:00–02:00) overlaps a next-day
 *  interval opening before that close time. */
export function weekHoursErrorDetail(
  dayNames: string[],
  days: { day: number; intervals: HourInterval[] }[],
): HoursErrorDetail | null {
  for (const d of days) {
    const problem = dayHoursErrorDetail(dayNames[d.day]!, d.day, d.intervals);
    if (problem) return problem;
  }
  for (const d of days) {
    const next = days.find((x) => x.day === (d.day + 1) % 7);
    if (!next) continue;
    for (const iv of d.intervals) {
      const open = toMinutes(iv.opensAt);
      const close = toMinutes(iv.closesAt);
      if (open == null || close == null || close >= open) continue;
      for (let index = 0; index < next.intervals.length; index++) {
        const niv = next.intervals[index]!;
        const nOpen = toMinutes(niv.opensAt);
        if (nOpen != null && nOpen < close)
          return {
            message: `${dayNames[d.day]} stays open past midnight until ${iv.closesAt}, but ${dayNames[next.day]} opens at ${niv.opensAt} — those times overlap. Please change one of them.`,
            day: next.day, intervalIndex: index, field: "opensAt",
          };
      }
    }
  }
  return null;
}

export function weekHoursError(
  dayNames: string[],
  days: { day: number; intervals: HourInterval[] }[],
): string | null {
  return weekHoursErrorDetail(dayNames, days)?.message ?? null;
}

/** Backend NormalizeSlug exactly: lowercase, every run of non [a-z0-9]
 *  becomes one dash, ends trimmed; valid only at 3–80 chars (never
 *  truncated — a longer address is refused, not silently shortened). */
export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Social links: optional, https only, and the host must belong to that
 *  service (mirrors the backend domain allowlist) so a pasted wrong or
 *  look-alike link is refused in plain words before saving. */
export const SOCIAL_FIELDS = [
  { key: "facebookUrl", label: "Your Facebook page link", domains: ["facebook.com"] },
  { key: "instagramUrl", label: "Your Instagram link", domains: ["instagram.com"] },
  { key: "tiktokUrl", label: "Your TikTok link", domains: ["tiktok.com"] },
  { key: "youtubeUrl", label: "Your YouTube link", domains: ["youtube.com", "youtu.be"] },
] as const;

export type SocialFieldKey = (typeof SOCIAL_FIELDS)[number]["key"];

export function socialUrlError(key: SocialFieldKey, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const field = SOCIAL_FIELDS.find((f) => f.key === key)!;
  const service = field.label.replace(/^Your /, "").replace(/ (page )?link$/, "");
  if (v.length > 500 || !/^https:\/\//i.test(v))
    return `The ${service} link must be a full secure link starting with https:// — paste it from ${service}. Leave it empty to hide it.`;
  // Mirror the backend exactly: bare domain or any subdomain of it,
  // a real page path (never the bare homepage), no credentials and
  // no custom port — otherwise the save 400s after this said fine.
  let url: URL | null = null;
  try { url = new URL(v); } catch { /* refused below */ }
  const host = url?.hostname.toLowerCase() ?? "";
  const hostOk = (field.domains as readonly string[]).some(
    (d) => host === d || host.endsWith(`.${d}`),
  );
  const ok =
    !!url && hostOk && url.pathname !== "/" && url.pathname !== "" &&
    !url.username && !url.password && !url.port;
  return ok
    ? null
    : `That link is not ${/^[aeiou]/i.test(service) ? "an" : "a"} ${service} link. Paste your ${service} link, or leave it empty to hide it.`;
}

/** Message for customers: at most 80 letters (mirrors backend). */
export function announcementError(raw: string, enabled: boolean): string | null {
  const v = raw.trim();
  if (v.length > 80) return "The message is too long — at most 80 letters.";
  if (enabled && !v) return "Write the message first, or turn off “Show this message”.";
  return null;
}

/** "Stop showing on" date (yyyy-mm-dd, owner's day) → end of that local
 *  day as a UTC instant for announcementEndsAtUtc; empty = no auto-off. */
export function announcementEndsAtUtc(date: string): string | null {
  if (!date) return null;
  const end = new Date(`${date}T23:59:59`);
  return Number.isFinite(end.getTime()) ? end.toISOString() : null;
}

/** Stored UTC instant → the local yyyy-mm-dd the date box shows. */
export function announcementEndDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/**
 * D4g resumability for non-wizard forms: a device-local draft of
 * unsaved typing so leave/return (tab close, phone dies, session
 * expiry then sign-in again as the SAME account) loses nothing.
 *
 * Shared-device / PII guardrail (research 11 A7), enforced here:
 *  - keyed by account + business: another account on the same phone
 *    gets a different key and never sees this draft;
 *  - no account id = no draft at all (never an "anon" bucket);
 *  - every draft expires (caller picks the TTL) and is removed on
 *    read when stale;
 *  - callers pass an allowlist sanitizer — sensitive fields
 *    (customer name/phone/address, payment reference/remarks/proof,
 *    passwords) are excluded by construction, never stored.
 *
 * Copy rule: a draft is kept on THIS device only. UI must say so and
 * must never promise offline working — saving still needs the server.
 */
import { getSessionTenantId, getTenantSession } from "@/lib/auth/session";

const PREFIX = "dastarkhwan.form-draft.v1";

export const FORM_DRAFT_TTL = {
  /** Branch add: shop setup facts, no customer data. */
  branchAdd: 14 * 24 * 60 * 60 * 1000,
  /** Staff order: food lines only (no customer fields); same-day. */
  staffOrder: 24 * 60 * 60 * 1000,
  /** Payment report: method/bill/date only (no reference/amount). */
  paymentReport: 7 * 24 * 60 * 60 * 1000,
  /** Product editor: food basics only (no customer/payment data). */
  productEditor: 14 * 24 * 60 * 60 * 1000,
  /** Menu import: parsed rows + row edits on this device only;
   *  the original file is never stored or uploaded. */
  catalogImport: 7 * 24 * 60 * 60 * 1000,
} as const;

/** Storage key for one form, or null when nobody is signed in —
 *  a draft without an owner must not exist on a shared device. */
export function formDraftKey(form: string): string | null {
  const userId = getTenantSession()?.user.id;
  if (!userId) return null;
  return `${PREFIX}:${form}:${userId}:${getSessionTenantId() ?? "no-business"}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

interface Envelope {
  v: 1;
  savedAt: number;
  data: unknown;
}

export interface LoadedFormDraft<T> {
  data: T;
  savedAt: number;
}

/**
 * Load + sanitize a draft. Expired, corrupt, or sanitizer-rejected
 * drafts are removed and read as "no draft" — stale typing must
 * never resurrect as if it were current.
 */
export function loadFormDraft<T>(
  key: string | null,
  ttlMs: number,
  sanitize: (raw: unknown) => T | null,
  now: number = Date.now(),
): LoadedFormDraft<T> | null {
  if (!key) return null;
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Envelope> | null;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.savedAt !== "number" ||
      now - parsed.savedAt > ttlMs ||
      parsed.savedAt > now
    ) {
      storage()?.removeItem(key);
      return null;
    }
    const data = sanitize(parsed.data);
    if (data === null) {
      storage()?.removeItem(key);
      return null;
    }
    return { data, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function saveFormDraft<T>(key: string | null, data: T, now: number = Date.now()): void {
  if (!key) return;
  try {
    const envelope: Envelope = { v: 1, savedAt: now, data };
    storage()?.setItem(key, JSON.stringify(envelope));
  } catch {
    /* storage full/blocked: typing still survives in-session */
  }
}

export function clearFormDraft(key: string | null): void {
  if (!key) return;
  try {
    storage()?.removeItem(key);
  } catch {
    /* nothing to clear */
  }
}

/** Allowlist picker for sanitizers: copies only the named fields,
 *  only when they are strings. Anything else in storage (including
 *  a sensitive field an older build may have written) is dropped. */
export function pickStringFields<K extends string>(
  raw: unknown,
  keys: readonly K[],
): Record<K, string> | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = source[key];
    out[key] = typeof value === "string" ? value : "";
  }
  return out;
}

/**
 * MVP-03: unsaved in-step wizard edits survive Back/re-entry AND a
 * reload/close. There is no backend draft (OB-03 readiness is derived
 * from saved records only) — this is a device-local draft of the form
 * fields, keyed by account + business so one owner's half-typed setup
 * never appears in another's wizard on a shared phone. Saved records
 * stay the truth for resume/progress; the draft only restores typing
 * that was never saved, and a field the owner typed in always wins
 * over server prefill.
 *
 * D4g guardrail: drafts expire 14 days after the last edit (the
 * draft carries phone numbers, so it must not live forever on a
 * shared device). A legacy draft with no timestamp is treated as
 * expired rather than resurrected at unknown age.
 */
export interface OnboardingDraft {
  businessName?: string;
  storeName?: string;
  slug?: string;
  businessType?: string;
  phone?: string;
  whatsApp?: string;
  sameAsMine?: boolean;
  branchName?: string;
  city?: string;
  district?: string;
  province?: string;
  street?: string;
  openTime?: string;
  closeTime?: string;
  channels?: { takeaway: boolean; delivery: boolean; dineIn: boolean; whatsApp: boolean };
  cashAtCounter?: boolean;
  cashOnDelivery?: boolean;
  pin?: { latitude: number | null; longitude: number | null; radiusKm: number | null };
  deliveryRadius?: string;
  deliveryFee?: string;
  itemName?: string;
  itemPrice?: string;
  itemGroup?: string;
  /** D3d first-food sizes (Half/Full) typed but not yet saved. */
  itemHasSizes?: boolean;
  itemHalfPrice?: string;
  itemFullPrice?: string;
  /** OB-08 first-food attempt: the idempotency key plus the exact
   *  payload fingerprint it was minted for. Same fingerprint on retry
   *  reuses the key (replay, no duplicate); a changed payload mints a
   *  fresh key instead of colliding with the old attempt. */
  firstFoodKey?: string;
  firstFoodFingerprint?: string;
}

const PREFIX = "dastarkhwan.onboarding-draft.v1";

/** 14 days from the last edit; see the guardrail note above. */
export const ONBOARDING_DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function draftKey(userId?: string | null, businessId?: string | null): string {
  return `${PREFIX}:${userId ?? "anon"}:${businessId ?? "new"}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadDraft(key: string, now: number = Date.now()): OnboardingDraft {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const { savedAt, ...draft } = parsed as OnboardingDraft & { savedAt?: unknown };
    if (
      typeof savedAt !== "number" ||
      savedAt > now ||
      now - savedAt > ONBOARDING_DRAFT_TTL_MS
    ) {
      storage()?.removeItem(key);
      return {};
    }
    return draft;
  } catch {
    return {};
  }
}

export function saveDraft(key: string, draft: OnboardingDraft, now: number = Date.now()): void {
  try {
    storage()?.setItem(key, JSON.stringify({ ...draft, savedAt: now }));
  } catch {
    /* storage full/blocked: typing still survives in-session Back */
  }
}

export function clearDraft(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    /* nothing to clear */
  }
}

/** Fields present in the draft = fields the owner typed in; server
 *  prefill must not overwrite them. */
export function draftedFields(draft: OnboardingDraft): Set<keyof OnboardingDraft> {
  return new Set(
    (Object.keys(draft) as (keyof OnboardingDraft)[]).filter((k) => draft[k] !== undefined),
  );
}

export function newIdempotencyKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `ff-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

/**
 * The OB-08 key for this attempt: reuse the draft's key only when the
 * payload is byte-identical to the attempt it was minted for.
 */
export function firstFoodKeyFor(
  draft: Pick<OnboardingDraft, "firstFoodKey" | "firstFoodFingerprint">,
  fingerprint: string,
): string {
  return draft.firstFoodKey && draft.firstFoodFingerprint === fingerprint
    ? draft.firstFoodKey
    : newIdempotencyKey();
}

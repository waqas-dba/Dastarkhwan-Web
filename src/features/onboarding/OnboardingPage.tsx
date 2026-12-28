import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bike, Check, CheckCircle2, MessageCircle, PartyPopper, ShoppingBag, Store as StoreIcon, UtensilsCrossed } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Switch, SkeletonPage } from "@/components/ui/misc";
import { Field, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { Dialog } from "@/components/ui/dialog";
import { Checklist, ChecklistSummary, type ChecklistItem as GuidanceItem } from "@/components/shared/guidance";
import { getSessionTenantId, getTenantSession, setTenantSession } from "@/lib/auth/session";
import { ApiProblem } from "@/lib/api/problem";
import { sendVerification, switchTenant } from "@/features/auth/api";
import { BUSINESS_TYPES, enumIndex } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { storeApi, tenantApi } from "@/features/store-admin/api";
import { catalogApi, productWriteBody, type ProductDto } from "@/features/catalog/api";
import { subscriptionApi } from "@/features/subscription/api";
import { usePlanGate } from "@/features/subscription/gate";
import { entitlementView, isStartHerePlan, sortPlansStartHereFirst, START_HERE_LINE } from "@/features/subscription/entitlements";
import { isPendingReview, money, planCommissionLine, planPriceForCycle, trialCommissionLine } from "@/features/subscription/model";
import { onboardingApi } from "./api";
import { CHANNELS, cashSentence, channelAvailability, impliedCash, planChannelSummary, type ChannelId } from "./channels";
import { CITY_NAMES, lookupCity } from "./cities";
import { HOURS_PRESETS, matchingPreset } from "./hours";
import { searchPlaces } from "@/lib/geocoding";
import type { LatLng } from "@/lib/geolocation";
import { deliveryApi } from "@/features/delivery/api";
import { qk } from "@/lib/api/queryKeys";
import {
  ONBOARDING_STEP_NAMES,
  ONBOARDING_TOTAL_STEPS,
  deriveResumeStep,
  finishLegs,
  isSuspended,
  readinessResumeStep,
  setupProgress,
  lifecycleState,
  mainBranch,
  type ResumeFacts,
} from "./resume";
import {
  clearDraft,
  draftKey,
  draftedFields,
  firstFoodKeyFor,
  loadDraft,
  saveDraft,
  type OnboardingDraft,
} from "./draft";
import { useHasTenantScope, useTenantSession } from "@/lib/auth/useSession";
import {
  firstItemPriceError,
  isPlausiblePhone,
  isValidWhatsAppNumber,
  isReservedSlug,
  PHONE_INVALID_MESSAGE,
  PHONE_REQUIRED_MESSAGE,
  WHATSAPP_INVALID_MESSAGE,
} from "./validation";

// Step 4 reuses THE shared map editor (UX-006): place search, "Locate
// me" asked only on tap, and the same denied-permission words as every
// management surface — no second map implementation for onboarding.
const MapEditorDialog = lazy(() =>
  import("@/components/shared/map-editor").then((m) => ({ default: m.MapEditorDialog })),
);

const TOTAL_STEPS = ONBOARDING_TOTAL_STEPS;
/** Plain step names shown with the progress bar, so the person always
 *  knows where they are and what is left. */
const STEP_NAMES = ONBOARDING_STEP_NAMES;
const BUSINESS_LABELS: Record<string, string> = {
  Restaurant: "Restaurant",
  Cafe: "Café",
  FastFood: "Fast food",
  Bakery: "Bakery",
  DessertShop: "Dessert shop",
  PizzaShop: "Pizza shop",
  CloudKitchen: "Cloud kitchen (delivery only)",
  TakeawayOutlet: "Takeaway shop",
  OtherFoodBusiness: "Other food business",
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** D4b: the backend's taken-address refusal names a free suggestion
 *  in its message ("Try 'karahi-house-2'.") — there is no structured
 *  field yet (CONTRACT-VERIFICATION §2b), so read it from the words
 *  and offer it as one tap. Anything unparseable returns null and
 *  the owner edits the address by hand. */
export function suggestedSlugFromRefusal(err: unknown): string | null {
  if (!(err instanceof ApiProblem) || err.code !== "store.slug_taken") return null;
  const match = /Try '([a-z0-9][a-z0-9-]*)'/.exec(err.detail);
  return match ? match[1]! : null;
}

const CHANNEL_ICONS: Record<ChannelId, typeof ShoppingBag> = {
  takeaway: ShoppingBag,
  delivery: Bike,
  dineIn: UtensilsCrossed,
  whatsApp: MessageCircle,
};

export default function OnboardingPage() {
  return <OnboardingWizard />;
}

/**
 * Onboarding wizard — one meaningful task per step, each step saves before
 * moving on. There is no draft API: completed steps are real saved records,
 * so leaving and coming back resumes at the first unfinished step, derived
 * from the API state (business? store? plan? branch? menu item?).
 *
 * Steps are safe to re-enter: Back → Continue never re-creates a record.
 * Each Continue first validates the step's fields (field-level messages,
 * no advance on invalid data), then UPDATES the saved record when one
 * already exists (store profile/slug, branch, hours, channels are PUTs;
 * step 1 skips its create when a business exists; the plan step (3)
 * keeps an entitled plan as-is; step 7 reuses the
 * product it already created and skips re-adding it to the menu).
 */
function OnboardingWizard() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["onboarding", "status"], queryFn: onboardingApi.status });
  // Tenant-scoped reads wait for a scoped token: a fresh sign-up (no
  // business yet) or the bootstrap switch still running would only answer
  // access.scope_required. They start themselves once the scope lands.
  const hasScope = useHasTenantScope();
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore, enabled: hasScope });
  const branches = useQuery({
    queryKey: ["store", "branches"],
    queryFn: storeApi.listBranches,
    enabled: hasScope,
  });
  // Saved opening hours for the MAIN branch (never blindly branches[0]):
  // resume decides step 6 from this answer, and the prefill below shows
  // the saved times. A query (not a fire-and-forget fetch) so resume can
  // wait for it to settle.
  const firstBranchId = mainBranch(branches.data?.items)?.id;
  const hours = useQuery({
    queryKey: ["store", "branches", firstBranchId, "hours"],
    queryFn: () => storeApi.getHours(firstBranchId!),
    enabled: !!firstBranchId,
    retry: false,
  });
  // Delivery on/off + distance live in the Delivery module now; resume
  // and the step-7 prefill read them from there.
  const deliverySettings = useQuery({
    queryKey: qk.deliverySettings(firstBranchId ?? ""),
    queryFn: () => deliveryApi.getSettings(firstBranchId!),
    enabled: !!firstBranchId,
    retry: false,
  });
  // D4e radius-first: existing delivery areas + plan allowance, so
  // step 6 can show drawn areas as they are (never silently replace
  // them with a radius) and pre-show whether a first area fits the
  // plan before Save is refused.
  const deliveryZones = useQuery({
    queryKey: qk.deliveryZones(firstBranchId ?? ""),
    queryFn: () => deliveryApi.listZones(firstBranchId!),
    enabled: !!firstBranchId,
    retry: false,
  });
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: !!store.data,
  });
  const menuDetail = useQuery({
    queryKey: ["catalog", "menus", "detail", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data?.id,
  });
  // Foods in the library that are not on the menu yet: a Step 7 attempt
  // that created the food but failed before placing it (or a reload)
  // must be found and reused, never duplicated (UX-001). Only read
  // while the menu is still empty — that is the only state Step 7
  // resume can land in.
  const unplacedProducts = useQuery({
    queryKey: ["catalog", "products", "onboarding-unplaced"],
    queryFn: () => catalogApi.listProducts("", 1, { isActive: true }),
    enabled:
      !!store.data &&
      !!menuDetail.data &&
      menuDetail.data.items.length === 0,
    retry: false,
  });
  // D-146F: setup cannot complete without a chosen, entitled plan. The
  // plan step (3) sits after store/contacts and before branch creation,
  // because the backend refuses the first branch without the plan's
  // store.max_branches entitlement.
  const gate = usePlanGate(!!store.data);
  const [step, setStep] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Field-level validation messages, keyed by field id. A step's Continue
  // validates FIRST and only advances when this stays empty for its fields.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const clearError = (id: string) =>
    setErrors((prev) => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });

  // MVP-03: device-local draft of unsaved typing, restored on mount so
  // a reload/close mid-step loses nothing. Keyed by account (the wizard
  // serves the owner's one setup); drafted fields win over server
  // prefill below, saved records remain the resume/progress truth.
  const draftStorageKey = draftKey(getTenantSession()?.user.id, getSessionTenantId());
  const initialDraft = useRef<OnboardingDraft | null>(null);
  if (initialDraft.current === null) initialDraft.current = loadDraft(draftStorageKey);
  const draft = initialDraft.current;
  const drafted = useRef(draftedFields(draft));
  // Baseline = defaults, then saved-record prefill as it lands. Only
  // fields differing from baseline are written back to the draft, so
  // prefilled server values never become a stale "draft" that could
  // overwrite a newer edit made in management.
  const baseline = useRef<OnboardingDraft>({
    businessName: "", storeName: "", slug: "", businessType: "", phone: "",
    whatsApp: "", sameAsMine: true, branchName: "Main Branch", city: "",
    district: "", province: "", street: "", openTime: "09:00",
    closeTime: "23:00",
    channels: { takeaway: true, delivery: false, dineIn: false, whatsApp: false },
    cashAtCounter: true, cashOnDelivery: true,
    pin: { latitude: null, longitude: null, radiusKm: null },
    deliveryRadius: "", deliveryFee: "", itemName: "", itemPrice: "",
    itemGroup: "Menu", itemHasSizes: false, itemHalfPrice: "", itemFullPrice: "",
  });
  const firstFoodAttempt = useRef<{ key: string; fingerprint: string } | null>(
    draft.firstFoodKey && draft.firstFoodFingerprint
      ? { key: draft.firstFoodKey, fingerprint: draft.firstFoodFingerprint }
      : null,
  );

  // form state (draft-restored where the owner had typed)
  // D1: business name visibly mirrors the shop name until the owner
  // edits it directly — the helper says "we filled it in for you",
  // so the box must actually show the filled name, not stay blank
  // until save. A restored shop-name draft re-mirrors on revisit.
  const [businessName, setBusinessName] = useState(
    draft.businessName ?? draft.storeName ?? "",
  );
  const [storeName, setStoreName] = useState(draft.storeName ?? "");
  const [slug, setSlug] = useState(draft.slug ?? "");
  const [businessType, setBusinessType] = useState(draft.businessType ?? "");
  const [phone, setPhone] = useState(draft.phone ?? "");
  const [whatsApp, setWhatsApp] = useState(draft.whatsApp ?? "");
  const [sameAsMine, setSameAsMine] = useState(draft.sameAsMine ?? true);
  const [branchName, setBranchName] = useState(draft.branchName ?? "Main Branch");
  const [city, setCity] = useState(draft.city ?? "");
  const [district, setDistrict] = useState(draft.district ?? "");
  const [province, setProvince] = useState(draft.province ?? "");
  const [street, setStreet] = useState(draft.street ?? "");
  const [openTime, setOpenTime] = useState(draft.openTime ?? "09:00");
  const [closeTime, setCloseTime] = useState(draft.closeTime ?? "23:00");
  const [channels, setChannels] = useState(
    draft.channels ?? { takeaway: true, delivery: false, dineIn: false, whatsApp: false },
  );
  // D4d: cash switches are implied by the chosen ways (channels.ts
  // impliedCash) — no separate cash state to keep in sync.
  // Completeness-before-public (backend store.incomplete): the branch pin
  // and, when delivery is on, a delivery distance are REQUIRED before the
  // branch may open — the wizard collects both instead of letting the
  // finish step fail on pieces it never asked for.
  const [pin, setPin] = useState<{ latitude: number | null; longitude: number | null; radiusKm: number | null }>(
    draft.pin ?? { latitude: null, longitude: null, radiusKm: null },
  );
  // Step 4 map editor (UX-006): opened only on the owner's tap, so
  // location permission is asked only from "Locate me" inside it.
  const [mapOpen, setMapOpen] = useState(false);
  const [mapBusy, setMapBusy] = useState(false);
  const [mapCenter, setMapCenter] = useState<LatLng | null>(null);
  const [mapNote, setMapNote] = useState<string | null>(null);
  const [deliveryRadius, setDeliveryRadius] = useState(draft.deliveryRadius ?? "");
  const [deliveryFee, setDeliveryFee] = useState(draft.deliveryFee ?? "");
  const [itemName, setItemName] = useState(draft.itemName ?? "");
  const [itemPrice, setItemPrice] = useState(draft.itemPrice ?? "");
  // Step 7 group (UX-001): every food needs a group on the menu — the
  // backend refuses a placement without one. Prefilled with a plain
  // default the owner can change; an existing group name replaces it
  // on prefill below.
  const [itemGroup, setItemGroup] = useState(draft.itemGroup ?? "Menu");
  // D3d first-food sizes: Half/Full instead of one price.
  const [itemHasSizes, setItemHasSizes] = useState(draft.itemHasSizes ?? false);
  const [itemHalfPrice, setItemHalfPrice] = useState(draft.itemHalfPrice ?? "");
  const [itemFullPrice, setItemFullPrice] = useState(draft.itemFullPrice ?? "");
  // D4b menu address: approve-a-suggestion by default; the typing
  // box appears only after "Change". A taken address offers the
  // backend's free suggestion for one-tap retry.
  const [slugEditing, setSlugEditing] = useState(false);
  const [slugSuggestion, setSlugSuggestion] = useState<string | null>(null);
  // D4a: shop name follows the business name until the owner edits
  // the shop name themselves (or a saved/drafted shop name exists).
  const storeNameTouched = useRef(drafted.current.has("storeName"));
  // D1: mirror above stops once the owner edits the business name
  // themselves (or a drafted/saved business name exists).
  const businessNameTouched = useRef(drafted.current.has("businessName"));
  const slugTouched = useRef(drafted.current.has("slug"));
  // D4c: district/province values we filled from the city dataset —
  // only those may be re-filled when the city changes; a value the
  // owner typed (or a saved one) is never overwritten.
  const autoAddress = useRef<{ district: string | null; province: string | null }>({
    district: null,
    province: null,
  });
  const savedBusinessRef = useRef<{ id: string; name: string } | null>(null);
  const savedStoreRef = useRef<NonNullable<typeof store.data> | null>(null);
  // A food created by an earlier Step 7 attempt but never placed on the
  // menu (reload/retry): found on resume so retrying reuses it instead
  // of creating a duplicate.
  const [foundItem, setFoundItem] = useState(false);
  // The adopted/created product as last read, so saving name+price
  // preserves its description, picture, notes and discount instead
  // of wiping them with nulls (MF3).
  const [adoptedProduct, setAdoptedProduct] = useState<ProductDto | null>(null);
  // Fields the owner has typed in: adoption never overwrites typing.
  const itemTouched = useRef({
    name: drafted.current.has("itemName"),
    price: drafted.current.has("itemPrice"),
    group: drafted.current.has("itemGroup"),
  });
  // The product created by step 7 in this session: if a later call in the
  // step fails and the user retries, reuse it instead of adding a duplicate.
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  // Saved weekly hours, kept whole so re-entering step 5 cannot wipe
  // per-day hours set later in branch settings (see step 5 save).
  const [savedWeekly, setSavedWeekly] = useState<{ day: number; intervals: { opensAt: string; closesAt: string }[] }[] | null>(null);
  const prefilledTimes = useRef<{ open: string; close: string } | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const bootstrapAttemptedFor = useRef<string | null>(null);

  // MVP-03: persist unsaved typing (fields differing from the
  // saved-record baseline) so Back, Finish-later, reload and close
  // all keep it. The first-food attempt key rides along (OB-08).
  useEffect(() => {
    const current: OnboardingDraft = {
      businessName, storeName, slug, businessType, phone, whatsApp,
      sameAsMine, branchName, city, district, province, street,
      openTime, closeTime, channels,
      pin, deliveryRadius, deliveryFee,
      itemName, itemPrice, itemGroup, itemHasSizes, itemHalfPrice, itemFullPrice,
    };
    const diff: OnboardingDraft = {};
    for (const key of Object.keys(current) as (keyof OnboardingDraft)[]) {
      // D1: a mirrored business name is derived, not typed — never
      // persist it as a draft edit, or a revisit would freeze the
      // old mirror and stop following shop-name edits.
      if (key === "businessName" && !businessNameTouched.current) continue;
      if (JSON.stringify(current[key]) !== JSON.stringify(baseline.current[key]))
        (diff as Record<string, unknown>)[key] = current[key];
    }
    if (firstFoodAttempt.current) {
      diff.firstFoodKey = firstFoodAttempt.current.key;
      diff.firstFoodFingerprint = firstFoodAttempt.current.fingerprint;
    }
    saveDraft(draftStorageKey, diff);
  }, [
    draftStorageKey, businessName, storeName, slug, businessType, phone,
    whatsApp, sameAsMine, branchName, city, district, province, street,
    openTime, closeTime, channels,
    pin, deliveryRadius, deliveryFee,
    itemName, itemPrice, itemGroup, itemHasSizes, itemHalfPrice, itemFullPrice,
  ]);

  // The business this wizard works on: the preferred one when the user
  // owns it, else their first owned business. A staff member of someone
  // else's business is never pushed into owner setup steps.
  const tenants = status.data?.tenants ?? [];
  const ownedTenants = tenants.filter((t) => t.isOwner);
  const existingBusiness =
    ownedTenants.find((t) => t.id === status.data?.preferredTenantId) ?? ownedTenants[0];
  const branch = mainBranch(branches.data?.items);

  // Step 6 plan annotation (UX-007), from the real current-subscription
  // entitlements — the same list Plan & bills shows. Unreadable (still
  // loading, no subscription row readable, or the API sent no list)
  // stays "unknown": switches usable, honest note, no false disable.
  // A plan that is known not to be on grants no channel enable either
  // (the backend gate), so that reads as not-included for every way.
  const channelPlan =
    gate.state === "loading"
      ? channelAvailability(undefined)
      : gate.state !== "entitled"
        ? channelAvailability([])
        : channelAvailability(gate.subscription?.entitlements);
  const channelsUnknown = CHANNELS.some((c) => channelPlan[c.id] === "unknown");

  // Open the shared map editor for the branch pin (UX-006). With no
  // pin yet, centre on the typed city first (one submit-style place
  // search on this tap — the same free Nominatim search the editor
  // itself uses); a city that cannot be found still opens the map,
  // where search / Locate me / tap all work by hand.
  const openBranchMap = async () => {
    setMapNote(null);
    if (pin.latitude == null && city.trim().length >= 3) {
      setMapBusy(true);
      try {
        const query = [city.trim(), district.trim(), province.trim(), "Pakistan"]
          .filter(Boolean)
          .join(", ");
        const found = await searchPlaces(query);
        if (found[0]) {
          setMapCenter(found[0].coords);
        } else {
          setMapCenter(null);
          setMapNote(
            `We could not find ${city.trim()} on the map. Search for the place inside the map, tap “Locate me”, or tap your place yourself.`,
          );
        }
      } catch {
        setMapCenter(null);
        setMapNote(
          "Place search is not working right now. Tap “Locate me” inside the map, or tap your place yourself.",
        );
      } finally {
        setMapBusy(false);
      }
    } else {
      setMapCenter(null);
    }
    setMapOpen(true);
  };

  // Prefill each step's fields from the saved records, once, so going Back
  // (or returning later) shows what is already saved instead of blank boxes
  // that invite a conflicting re-create.
  const prefilled = useRef({ business: false, store: false, contacts: false, branch: false, hours: false, delivery: false });
  useEffect(() => {
    if (!prefilled.current.business && existingBusiness) {
      prefilled.current.business = true;
      baseline.current.businessName = existingBusiness.name;
      // MVP-03: an unsaved name edit in the draft wins over prefill.
      if (!drafted.current.has("businessName")) setBusinessName(existingBusiness.name);
      // A saved business name is real, not a mirror: shop-name edits
      // must not silently overwrite it (D1).
      businessNameTouched.current = true;
      // D4a resume: business saved, shop not yet — the shop box is
      // prefilled with the business name, ready to approve or change.
      if (!storeNameTouched.current && !drafted.current.has("storeName")) {
        setStoreName(existingBusiness.name);
        if (!slugTouched.current) setSlug(slugify(existingBusiness.name));
      }
    }
  }, [existingBusiness]);
  useEffect(() => {
    if (!prefilled.current.store && store.data) {
      prefilled.current.store = true;
      baseline.current.storeName = store.data.name;
      baseline.current.slug = store.data.slug;
      baseline.current.businessType =
        store.data.businessType != null
          ? enumName(store.data.businessType, BUSINESS_TYPES)
          : "";
      storeNameTouched.current = true;
      slugTouched.current = true;
      if (!drafted.current.has("storeName")) setStoreName(store.data.name);
      if (!drafted.current.has("slug")) setSlug(store.data.slug);
      if (!drafted.current.has("businessType") && store.data.businessType != null) {
        setBusinessType(enumName(store.data.businessType, BUSINESS_TYPES));
      }
    }
  }, [store.data]);
  useEffect(() => {
    if (!prefilled.current.contacts && store.data) {
      prefilled.current.contacts = true;
      const myMobile = getTenantSession()?.user.mobile ?? "";
      baseline.current.phone = store.data.phone ?? myMobile;
      baseline.current.sameAsMine = store.data.phone
        ? !!myMobile && store.data.phone === myMobile
        : true;
      baseline.current.whatsApp = store.data.whatsAppNumber ?? "";
      if (store.data.phone) {
        if (!drafted.current.has("phone")) setPhone(store.data.phone);
        if (!drafted.current.has("sameAsMine"))
          setSameAsMine(!!myMobile && store.data.phone === myMobile);
      } else if (myMobile) {
        // "Same as my own mobile number" starts ON: prefill the shop's own
        // copy from the registration number (still editable, stored
        // separately — changing one later never changes the other).
        if (!drafted.current.has("phone")) setPhone(myMobile);
        if (!drafted.current.has("sameAsMine")) setSameAsMine(true);
      }
      if (!drafted.current.has("whatsApp")) setWhatsApp(store.data.whatsAppNumber ?? "");
    }
  }, [store.data]);

  // Toggling "same as mine" on fills the phone from the account mobile;
  // toggling it off clears the field only while it still holds that
  // untouched prefill, never a number the user typed.
  const onSameAsMine = (on: boolean) => {
    setSameAsMine(on);
    const myMobile = getTenantSession()?.user.mobile ?? "";
    if (!myMobile) return;
    if (on) {
      setPhone(myMobile);
      clearError("obPhone");
      setWhatsApp((w) => w || myMobile);
    } else {
      setPhone((p) => (p === myMobile ? "" : p));
    }
  };
  // D4c city first: a known city offers district + province as a
  // confirm-prefill. Only empty or previously auto-filled boxes are
  // filled — a value the owner typed, or a saved one, is never
  // overwritten, and an unknown city fills nothing (no silent guess).
  const onCityChange = (value: string) => {
    setCity(value);
    clearError("obCity");
    const fact = lookupCity(value);
    if (!fact) {
      // Unknown city: values WE filled for the previous city no
      // longer describe this one — clear exactly those, never a
      // value the owner typed or a saved one.
      if (autoAddress.current.district !== null && autoAddress.current.district === district) {
        setDistrict("");
        autoAddress.current.district = null;
      }
      if (autoAddress.current.province !== null && autoAddress.current.province === province) {
        setProvince("");
        autoAddress.current.province = null;
      }
      return;
    }
    if (!district.trim() || autoAddress.current.district === district) {
      setDistrict(fact.district);
      autoAddress.current.district = fact.district;
      clearError("obDistrict");
    }
    if (!province.trim() || autoAddress.current.province === province) {
      setProvince(fact.province);
      autoAddress.current.province = fact.province;
      clearError("obProvince");
    }
  };
  useEffect(() => {
    if (!prefilled.current.branch && branch) {
      prefilled.current.branch = true;
      const a = branch.address ?? {};
      baseline.current.branchName = branch.name;
      baseline.current.city = a.city ?? "";
      baseline.current.district = a.district ?? "";
      baseline.current.province = a.province ?? "";
      baseline.current.street = a.street ?? "";
      baseline.current.pin = {
        latitude: branch.latitude ?? null,
        longitude: branch.longitude ?? null,
        radiusKm: baseline.current.pin?.radiusKm ?? null,
      };
      baseline.current.channels = {
        ...(baseline.current.channels ?? {
          takeaway: true, delivery: false, dineIn: false, whatsApp: false,
        }),
        takeaway: branch.takeawayEnabled,
        dineIn: branch.dineInEnabled,
        whatsApp: branch.whatsAppOrderingEnabled,
      };
      if (!drafted.current.has("branchName")) setBranchName(branch.name);
      if (!drafted.current.has("city")) setCity(a.city ?? "");
      if (!drafted.current.has("district")) setDistrict(a.district ?? "");
      if (!drafted.current.has("province")) setProvince(a.province ?? "");
      if (!drafted.current.has("street")) setStreet(a.street ?? "");
      // Channels too: without this, re-entering step 6 showed the defaults
      // (takeaway only) and Save silently turned saved channels off.
      if (!drafted.current.has("pin"))
        setPin((p) => ({
          latitude: branch.latitude ?? null,
          longitude: branch.longitude ?? null,
          radiusKm: p.radiusKm,
        }));
      if (!drafted.current.has("channels"))
        setChannels((c) => ({
          ...c,
          takeaway: branch.takeawayEnabled,
          dineIn: branch.dineInEnabled,
          whatsApp: branch.whatsAppOrderingEnabled,
        }));
    }
  }, [branch]);
  useEffect(() => {
    if (prefilled.current.delivery || !deliverySettings.data) return;
    prefilled.current.delivery = true;
    const d = deliverySettings.data;
    baseline.current.channels = {
      ...(baseline.current.channels ?? {
        takeaway: true, delivery: false, dineIn: false, whatsApp: false,
      }),
      delivery: d.enabled,
    };
    baseline.current.deliveryRadius =
      d.deliveryRadiusKm == null ? "" : String(d.deliveryRadiusKm);
    baseline.current.deliveryFee =
      d.deliveryFeeAmount == null ? "" : String(d.deliveryFeeAmount);
    if (baseline.current.pin)
      baseline.current.pin = { ...baseline.current.pin, radiusKm: d.deliveryRadiusKm ?? null };
    if (!drafted.current.has("channels"))
      setChannels((c) => ({ ...c, delivery: d.enabled }));
    if (!drafted.current.has("deliveryRadius"))
      setDeliveryRadius(d.deliveryRadiusKm == null ? "" : String(d.deliveryRadiusKm));
    if (!drafted.current.has("deliveryFee"))
      setDeliveryFee(d.deliveryFeeAmount == null ? "" : String(d.deliveryFeeAmount));
    if (!drafted.current.has("pin"))
      setPin((pin) => ({ ...pin, radiusKm: d.deliveryRadiusKm ?? null }));
  }, [deliverySettings.data]);
  // Hours likewise: show the saved first interval, not the 09:00–23:00
  // defaults, so Back → Save cannot silently overwrite real hours.
  useEffect(() => {
    if (prefilled.current.hours || !hours.data) return;
    prefilled.current.hours = true;
    setSavedWeekly(hours.data.weekly);
    const first = hours.data.weekly.find((d) => d.intervals.length > 0)?.intervals[0];
    if (first) {
      const open = first.opensAt.slice(0, 5);
      const close = first.closesAt.slice(0, 5);
      baseline.current.openTime = open;
      baseline.current.closeTime = close;
      // MVP-03: unsaved hours typing in the draft wins over prefill.
      if (!drafted.current.has("openTime")) setOpenTime(open);
      if (!drafted.current.has("closeTime")) setCloseTime(close);
      prefilledTimes.current = { open, close };
    }
  }, [hours.data]);

  // Step 7 prefill, once: an existing group name replaces the plain
  // default, and a created-but-unplaced food is adopted (name/price
  // shown for checking, id reused on save) so a reload-retry can never
  // create a second copy of the first food.
  const prefilledItem = useRef(false);
  useEffect(() => {
    if (prefilledItem.current || !menuDetail.data) return;
    if (menuDetail.data.items.length > 0) {
      prefilledItem.current = true;
      return;
    }
    if (!unplacedProducts.isFetched) return;
    // A failed read must NOT consume the one prefill: the step shows a
    // Try again, and a successful retry still has to adopt the food
    // (and the group name) exactly like a first-try success.
    if (unplacedProducts.isError) return;
    prefilledItem.current = true;
    const firstSection = menuDetail.data.sections.find((sec) => sec.isActive);
    if (firstSection && !itemTouched.current.group) setItemGroup(firstSection.name);
    const placedIds = new Set(menuDetail.data.items.map((i) => i.productId));
    const unplaced = (unplacedProducts.data?.items ?? []).find(
      (prod) => !placedIds.has(prod.id) && !prod.isDeal,
    );
    // Adopt only into untouched fields (MF3): if the owner already
    // typed a name or price while this read was loading, their words
    // win and the found food is left alone in the library.
    if (unplaced && !itemTouched.current.name && !itemTouched.current.price) {
      setCreatedItemId(unplaced.id);
      setAdoptedProduct(unplaced);
      setItemName(unplaced.name);
      if (unplaced.basePrice != null) setItemPrice(String(unplaced.basePrice));
      setFoundItem(true);
    }
  }, [menuDetail.data, unplacedProducts.isFetched, unplacedProducts.isError, unplacedProducts.data]);

  // Tenant bootstrap, same as TenantShell: sign-in/refresh issue UNSCOPED
  // tokens, so a returning owner landing directly on /onboarding would
  // otherwise read every store call as "no store yet" and be sent to
  // re-create one. Enter the preferred (else first owned) business first.
  const { accessToken, user: sessionUser } = useTenantSession();
  const needsBootstrap =
    !!accessToken && !getSessionTenantId() && !!existingBusiness && step === null;
  useEffect(() => {
    if (!needsBootstrap || !existingBusiness) return;
    // Same re-keying as TenantShell (AUTH-FE-02): a refresh that
    // un-scopes the token must be allowed to re-scope; keying only by
    // business id blocked it until reload.
    const attemptKey = `${sessionUser?.id ?? ""}:${existingBusiness.id}:${accessToken ?? ""}`;
    if (bootstrapAttemptedFor.current === attemptKey) return;
    bootstrapAttemptedFor.current = attemptKey;
    void switchTenant(existingBusiness.id)
      .then(() => queryClient.invalidateQueries())
      .catch((e) => {
        if (bootstrapAttemptedFor.current === attemptKey) bootstrapAttemptedFor.current = null;
        setBootstrapError(problemMessage(e));
      });
  }, [needsBootstrap, existingBusiness, accessToken, sessionUser?.id, queryClient]);

  // The saved-record facts resume is derived from (resume.ts). Errors
  // map to the state that re-asks at its own step, never to "done":
  // only a real store 404 means "no store yet" (a scope/permission/
  // network error shows the error screen below, never step 2); an
  // hours error lands on step 5, a delivery error on step 6, and an
  // unreadable menu on step 7 — exactly where Save re-asks.
  const resumeFacts = (entitledOverride?: boolean): ResumeFacts => ({
    hasBusiness: !!existingBusiness,
    store:
      store.data ??
      (store.isError && store.error instanceof ApiProblem && store.error.isNotFound
        ? null
        : undefined),
    entitled: entitledOverride ?? (gate.state === "loading" ? null : gate.entitled),
    branches: branches.data?.items ?? null,
    weekly: !branch
      ? []
      : hours.isError
        ? []
        : hours.isFetched
          ? (hours.data?.weekly ?? [])
          : undefined,
    delivery: !branch
      ? null
      : deliverySettings.isError
        ? null
        : deliverySettings.isFetched
          ? (deliverySettings.data ?? null)
          : undefined,
    menu: defaultMenu.isError
      ? null
      : !defaultMenu.isFetched
        ? undefined
        : menuDetail.isError
          ? { itemCount: 0, isPublished: false }
          : menuDetail.isFetched && menuDetail.data
            ? {
                itemCount: menuDetail.data.items.length,
                isPublished: menuDetail.data.menu.isPublished,
              }
            : undefined,
  });

  useEffect(() => {
    if (step !== null) return;
    if (status.isLoading || status.isError || !status.data) return;
    if (status.data.stage === "verify_email" || !status.data.emailConfirmed) return; // verify screen below
    if (tenants.length > 0 && ownedTenants.length === 0) return; // staff screen below
    if (needsBootstrap) return; // wait for the scoped token before reading store state
    if (store.isLoading) return;
    // OB-03: the backend's derived readiness is the authority when it
    // answers for this business — resume lands on its nextStep without
    // re-deriving completeness here. Older backends / partial scope
    // fall back to the one local derivation (UX-003): contacts before
    // plan, main branch legs, menu live, truthful ready. "unknown"
    // waits for the read that has not settled yet; ready lands on the
    // finish step.
    const result =
      readinessResumeStep(status.data.readiness, existingBusiness?.id) ??
      deriveResumeStep(resumeFacts());
    if (result.kind === "step") setStep(result.step);
    else if (result.kind === "ready") setStep(8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, status.isLoading, status.isError, status.data, tenants.length, ownedTenants.length, needsBootstrap, existingBusiness, store.isLoading, store.data, store.isError, store.error, gate.state, gate.entitled, branches.data, branch, defaultMenu.isFetched, defaultMenu.isError, defaultMenu.data, menuDetail.isFetched, menuDetail.isError, menuDetail.data, hours.isFetched, hours.isError, hours.data, deliverySettings.isFetched, deliverySettings.isError, deliverySettings.data]);

  const fail = (e: unknown, prefix?: string) => {
    setErr(prefix ? `${prefix} ${problemMessage(e)}` : problemMessage(e));
    setBusy(false);
  };

  // partialPrefix: for steps that save in two calls (not one
  // transaction), the caller reports what already saved so a failure
  // in the second call never implies nothing was saved.
  const next = async (
    fn: () => Promise<void>,
    to: number,
    partialPrefix?: () => string | undefined,
    errorMessage?: (e: unknown) => string | undefined,
  ) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      setBusy(false);
      setStep(to);
    } catch (e) {
      const mapped = errorMessage?.(e);
      if (mapped) {
        setErr(partialPrefix?.() ? `${partialPrefix()} ${mapped}` : mapped);
        setBusy(false);
      } else fail(e, partialPrefix?.());
    }
  };

  // --- Gates before the wizard proper (M12) ---
  if (status.isError) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <ErrorState
          message="We could not load your setup. Please check your connection and try again."
          onRetry={() => void status.refetch()}
        />
      </div>
    );
  }
  if (status.data && (status.data.stage === "verify_email" || !status.data.emailConfirmed)) {
    return (
      <div className="mx-auto w-full max-w-xl text-center">
        <h1 className="mb-2 text-xl font-semibold">Please confirm your email first</h1>
        <p className="mb-4 text-muted">
          Your email still needs confirming. If a confirmation link is in the inbox for{" "}
          {getTenantSession()?.user.email ?? "your email"}, tap it, then come back here.
          Setting up your restaurant needs a confirmed email.
        </p>
        {verifyMsg ? (
          <div className="mb-4 text-start">
            <SuccessNote>{verifyMsg}</SuccessNote>
          </div>
        ) : null}
        <div className="flex flex-col gap-2">
          <Button
            size="lg"
            className="w-full"
            disabled={verifyBusy}
            onClick={() => {
              setVerifyBusy(true);
              void sendVerification()
                .then(() =>
                    setVerifyMsg(
                      "If this email still needs confirming, a new link is on its way. Check your inbox and spam folder.",
                    ),
                  )
                .catch((e) => {
                  // 409 = already confirmed: reload status and continue.
                  if (e instanceof ApiProblem && e.isConflict) void status.refetch();
                  else setVerifyMsg("We could not send it just now. Please wait a minute and try again.");
                })
                .finally(() => setVerifyBusy(false));
            }}
          >
            {verifyBusy ? "Please wait…" : "Send the email again"}
          </Button>
          <Button variant="outline" className="w-full" onClick={() => void status.refetch()}>
            I confirmed it — continue
          </Button>
        </div>
      </div>
    );
  }
  if (status.data && tenants.length > 0 && ownedTenants.length === 0) {
    return (
      <div className="mx-auto w-full max-w-xl text-center">
        <h1 className="mb-2 text-xl font-semibold">You are part of {tenants[0]?.name}</h1>
        <p className="mb-4 text-muted">
          Only the owner sets up the restaurant. You can go straight to your restaurant home.
        </p>
        <Button size="lg" className="w-full" onClick={() => navigate("/app", { replace: true })}>
          Go to my restaurant home
        </Button>
      </div>
    );
  }
  if (bootstrapError) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <ErrorState
          message={bootstrapError}
          onRetry={() => {
            setBootstrapError(null);
            void queryClient.invalidateQueries();
          }}
        />
      </div>
    );
  }
  if (
    step === null &&
    existingBusiness &&
    store.isError &&
    !(store.error instanceof ApiProblem && store.error.isNotFound)
  ) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <ErrorState
          message="We could not load your shop. Please try again."
          onRetry={() => void store.refetch()}
        />
      </div>
    );
  }

  if (step === null) return <SkeletonPage />;

  // MVP-03: progress counts completed legs (backend readiness when it
  // answers, else saved-record facts) — never the step on screen.
  // D4e radius-first facts: drawn/existing areas own the geometry
  // (the settings radius is ignored then, backend truth), so the
  // radius box is offered only when no non-legacy area exists.
  const existingZones = deliveryZones.data?.zones ?? [];
  const hasDrawnZones = existingZones.some((z) => !z.isLegacyOrigin);
  const zoneAllowance = deliveryZones.data?.allowance;
  const firstAreaBlocked =
    existingZones.length === 0 &&
    zoneAllowance != null &&
    !zoneAllowance.unlimited &&
    (!zoneAllowance.configured || zoneAllowance.used >= zoneAllowance.limit);
  const branchPinMissing =
    pin.latitude == null && (branch?.latitude == null || branch?.longitude == null);

  const progress = setupProgress(status.data?.readiness, existingBusiness?.id, resumeFacts());

  // D4a merged shop step: business leg then shop leg, sequential
  // saves over the same two records. Refs remember a leg that saved
  // in this session so a retry after partial failure redoes ONLY
  // the failed leg — never re-creates the business or the shop.
  const saveShopStep = async (slugOverride?: string) => {
    const shopName = storeName.trim();
    const bizName = businessName.trim() || shopName;
    const wantedSlug = slugify(slugOverride ?? slug ?? shopName) || slugify(shopName);
    const errs: Record<string, string> = {};
    if (!shopName) errs.obStore = "Please write your shop's name — the name customers will see.";
    else if (shopName.length > 160) errs.obStore = "Your shop's name can be at most 160 characters.";
    if (bizName.length > 200) errs.obBusiness = "Your business name can be at most 200 characters.";
    if (wantedSlug.length < 3)
      errs.obSlug =
        slugify(shopName).length < 3 && !slugify(slugOverride ?? slug)
          ? "Your shop name cannot make a menu address by itself — menu addresses use English letters and numbers. Tap Change under “Your online menu address” and write one in English letters, like karahi-house."
          : "Your menu address needs at least 3 English letters or numbers. Add a word, like your city.";
    else if (isReservedSlug(wantedSlug))
      errs.obSlug = "That menu address is kept for the platform. Please add a word, like your city.";
    setErrors((prev) => ({ ...prev, ...errs }));
    if (Object.keys(errs).length > 0) return;
    setErr(null);
    setSlugSuggestion(null);
    setBusy(true);
    let businessSaved = false;
    try {
      const business = existingBusiness ?? savedBusinessRef.current;
      if (business) {
        if (bizName !== business.name) {
          await tenantApi.updateTenant(business.id, bizName);
          baseline.current.businessName = bizName;
          savedBusinessRef.current = { id: business.id, name: bizName };
          await queryClient.invalidateQueries({ queryKey: ["onboarding", "status"] });
        }
      } else {
        const res = await onboardingApi.createBusiness(bizName);
        savedBusinessRef.current = { id: res.tenantId, name: bizName };
        if (res.accessToken) {
          // Adopt the re-issued token for the new business, keeping
          // the signed-in user (the response carries no user object).
          const current = getTenantSession();
          if (current) {
            setTenantSession({
              accessToken: res.accessToken,
              accessTokenExpiresAt: res.accessTokenExpiresAt,
              user: current.user,
            });
          }
          void queryClient.resetQueries(); // scope changed
        }
        await queryClient.invalidateQueries({ queryKey: ["onboarding", "status"] });
      }
      businessSaved = true;
      // The billing name is saved now — a later shop-name edit (e.g.
      // after the shop leg fails and the owner retries) must not
      // mirror over it (D1 follow-up).
      businessNameTouched.current = true;
      baseline.current.businessName = bizName;
      // J-02: a retry after a lost response must adopt the store that
      // already saved, never create a second one.
      const existingStore =
        store.data ??
        savedStoreRef.current ??
        (await storeApi.getStore().catch(() => null));
      if (existingStore) {
        await storeApi.updateProfile({
          name: shopName,
          descriptionShort: existingStore.descriptionShort ?? null,
          descriptionFull: existingStore.descriptionFull ?? null,
          phone: existingStore.phone ?? null,
          whatsAppNumber: existingStore.whatsAppNumber ?? null,
          email: existingStore.email ?? null,
          websiteUrl: existingStore.websiteUrl ?? null,
          defaultCurrency: existingStore.defaultCurrency ?? "PKR",
          defaultLocale: existingStore.defaultLocale ?? "en-PK",
          isPublic: existingStore.isPublic,
          // Optional: blank (incl. clearing) saves as null.
          businessType: businessType ? enumIndex(BUSINESS_TYPES, businessType) : null,
        });
        if (wantedSlug !== existingStore.slug) await storeApi.changeSlug(wantedSlug);
        savedStoreRef.current = { ...existingStore, name: shopName, slug: wantedSlug };
      } else {
        const created = await storeApi.createStore({ name: shopName, slug: wantedSlug || null });
        savedStoreRef.current = created;
        if (businessType) {
          await storeApi.updateProfile({
            name: created.name,
            descriptionShort: null,
            descriptionFull: null,
            phone: null,
            whatsAppNumber: null,
            email: null,
            websiteUrl: null,
            defaultCurrency: created.defaultCurrency ?? "PKR",
            defaultLocale: created.defaultLocale ?? "en-PK",
            isPublic: created.isPublic,
            businessType: enumIndex(BUSINESS_TYPES, businessType),
          });
        }
      }
      baseline.current.storeName = shopName;
      baseline.current.slug = wantedSlug;
      await queryClient.invalidateQueries({ queryKey: ["store"] });
      setBusy(false);
      setStep(2);
    } catch (e) {
      setBusy(false);
      const suggestion = suggestedSlugFromRefusal(e);
      if (suggestion) {
        // D4b plain recovery: name the taken address, offer the
        // free one for one-tap retry; the business leg (if it just
        // saved) is kept and will not be redone.
        setSlugSuggestion(suggestion);
        setErrors((prev) => ({
          ...prev,
          obSlug: `That menu address is already taken. “/s/${suggestion}” is free — use it, or change the address yourself.`,
        }));
        return;
      }
      setErr(
        businessSaved
          ? `Your business name was saved, but your shop was not. Press Continue again to finish — nothing you wrote is lost. ${problemMessage(e)}`
          : problemMessage(e),
      );
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="mb-4 border-b border-line pb-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-brand text-on-brand">
              <StoreIcon className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight text-ink">
                Store setup
                <span className="ms-2 text-xs font-normal text-muted">
                  Step {step} of {TOTAL_STEPS}
                  {step < TOTAL_STEPS ? ` · Next: ${STEP_NAMES[step]}` : " · Final check"}
                </span>
              </p>
              <p className="text-xs text-muted">
                {progress.doneCount} of {progress.totalCount} setup things done · {progress.percent}%
              </p>
            </div>
          </div>
          {step < TOTAL_STEPS ? (
            <button
              type="button"
              className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-brand-soft lg:min-h-button"
              onClick={() => navigate(existingBusiness ? "/app" : "/")}
            >
              Finish later
            </button>
          ) : null}
        </div>
        <div
          className="h-1.5 rounded-full bg-line/70"
          role="progressbar"
          aria-label={`Setup progress: ${progress.doneCount} of ${progress.totalCount} setup things done, step ${step} of ${TOTAL_STEPS}, ${STEP_NAMES[step - 1]}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
        >
          <div className="h-1.5 rounded-full bg-brand transition-all" style={{ width: `${progress.percent}%` }} />
        </div>
        {/* Plan-wizard-style labelled step bar (clickable for completed / earlier steps). */}
        {/* relative: the sr-only "(done)" spans are absolutely positioned;
            without a positioned ancestor they escape the scroll clip and
            widen the page on phones (horizontal scroll, tap offset). */}
        <ol className="relative mt-3 flex gap-1 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" aria-label="Setup steps">
          {STEP_NAMES.map((name, i) => {
            const n = i + 1;
            const isDone = progress.doneSteps.has(n);
            const isCurrent = n === step;
            const canJump = isDone || n < step;
            const cls = `inline-flex min-h-touch shrink-0 items-center gap-1 whitespace-nowrap rounded-control px-2.5 py-1 text-xs font-medium lg:min-h-option ${
              isCurrent
                ? "bg-brand font-semibold text-on-brand"
                : isDone
                  ? "bg-success/10 text-success"
                  : "bg-line/60 text-muted"
            }`;
            return (
              <li key={name} aria-current={isCurrent ? "step" : undefined}>
                {canJump ? (
                  <button
                    type="button"
                    title={`Go to step ${n}: ${name}`}
                    onClick={() => setStep(n)}
                    className={`${cls} hover:opacity-90`}
                  >
                    {isDone ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
                    {n}. {name}
                    {isDone ? <span className="sr-only"> (done)</span> : null}
                  </button>
                ) : (
                  <span title={name} className={cls}>
                    {isDone ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
                    {n}. {name}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {step < TOTAL_STEPS ? (
          <p className="mt-2 text-xs text-muted">
            Everything you saved stays saved, and typing on this step is kept on this device. Each step saves to your shop when you press Continue.
          </p>
        ) : null}
      </div>
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {step === 1 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">Let&apos;s set up your shop</h1>
          <p className="mb-4 text-muted">
            One small step at a time. You will need your shop&apos;s name, a phone number
            customers can call, and to choose your plan — your shop needs a plan before it
            can open.
          </p>
          <Field
            label="Shop name"
            htmlFor="obStore"
            helper="The name customers will see on your menu."
            error={errors.obStore}
          >
            <Input
              id="obStore"
              maxLength={160}
              value={storeName}
              onChange={(e) => {
                storeNameTouched.current = true;
                setStoreName(e.target.value);
                // D1: business name follows visibly until edited.
                if (!businessNameTouched.current) setBusinessName(e.target.value);
                clearError("obStore");
                if (!store.data && !slugTouched.current) {
                  setSlug(slugify(e.target.value));
                  clearError("obSlug");
                }
              }}
              placeholder="e.g. Karahi House"
            />
          </Field>
          <Field
            label="Business name (for bills)"
            htmlFor="obBusiness"
            optional
            helper="Your company or family business name. Most shops use the same name — we filled it in for you. Change it only if your bills use a different name. If you leave it blank, we will use your shop name."
            error={errors.obBusiness}
          >
            <Input
              id="obBusiness"
              maxLength={200}
              value={businessName}
              onChange={(e) => {
                businessNameTouched.current = true;
                setBusinessName(e.target.value);
                clearError("obBusiness");
                // Shop name follows until the owner edits it directly.
                if (!storeNameTouched.current && !store.data) {
                  setStoreName(e.target.value);
                  if (!slugTouched.current) setSlug(slugify(e.target.value));
                }
              }}
              placeholder="e.g. Khan Foods"
            />
          </Field>
          {/* D4b: approve a suggested menu address; typing one is the
              exception, behind Change. */}
          <div className="mb-3">
            <p className="mb-1 text-sm font-medium text-ink">Your online menu address</p>
            {slugEditing ? (
              <Field
                label="Menu address"
                htmlFor="obSlug"
                helper="English letters, numbers and dashes only, like karahi-house. Customers open this address to see your menu and order. You can change it later — old printed links keep working."
                error={errors.obSlug}
              >
                <div className="flex items-center gap-1">
                  <span className="text-muted">/s/</span>
                  <Input
                    id="obSlug"
                    maxLength={80}
                    value={slug}
                    onChange={(e) => {
                      slugTouched.current = true;
                      setSlug(e.target.value);
                      setSlugSuggestion(null);
                      clearError("obSlug");
                    }}
                  />
                </div>
              </Field>
            ) : (
              <>
                <p className="rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
                  {slugify(slug || storeName) ? (
                    <>
                      Your menu address will be{" "}
                      <span className="font-bold">/s/{slugify(slug || storeName)}</span>.
                      Customers open it to see your menu and order. You can change it later — old
                      printed links keep working.{" "}
                    </>
                  ) : storeName.trim() ? (
                    <>
                      Your shop name cannot make a menu address by itself — menu addresses use
                      English letters and numbers. Tap Change and write one in English letters,
                      like <span className="font-bold">/s/karahi-house</span>.{" "}
                    </>
                  ) : (
                    <>Your menu address will be made from your shop name.{" "}</>
                  )}
                  <button
                    type="button"
                    className="font-semibold text-brand underline"
                    onClick={() => setSlugEditing(true)}
                  >
                    Change
                  </button>
                </p>
                {errors.obSlug ? (
                  <p className="mt-1 text-sm font-medium text-danger" role="alert">{errors.obSlug}</p>
                ) : null}
              </>
            )}
            {slugSuggestion ? (
              <Button
                size="lg"
                variant="outline"
                className="mt-2 w-full"
                disabled={busy}
                onClick={() => {
                  slugTouched.current = true;
                  setSlug(slugSuggestion);
                  clearError("obSlug");
                  void saveShopStep(slugSuggestion);
                }}
              >
                Use /s/{slugSuggestion} and continue
              </Button>
            ) : null}
          </div>
          {/* D4b: kind of business is quiet and optional — it never
              blocks setup. */}
          <details className="mb-4">
            <summary className="min-h-touch cursor-pointer py-2 text-sm font-semibold text-brand lg:min-h-control">
              More (optional)
            </summary>
            <Field
              label="Kind of business"
              htmlFor="obType"
              optional
              helper="You can leave this blank and add it later in Shop details. It never stops your shop opening."
              error={errors.obType}
            >
              <Select
                id="obType"
                value={businessType}
                onChange={(e) => {
                  setBusinessType(e.target.value);
                  clearError("obType");
                }}
              >
                <option value="">Choose…</option>
                {BUSINESS_TYPES.map((b) => (
                  <option key={b} value={b}>{BUSINESS_LABELS[b]}</option>
                ))}
              </Select>
            </Field>
          </details>
          <Button
            size="lg"
            className="w-full"
            disabled={busy}
            onClick={() => void saveShopStep()}
          >
            {busy ? "Please wait…" : "Continue"}
          </Button>
        </section>
      ) : null}

      {step === 2 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">How can customers reach you?</h1>
          <p className="mb-4 text-muted">These numbers are shown to customers on your menu page. They are your shop&apos;s own numbers.</p>
          <Switch checked={sameAsMine} onChange={onSameAsMine} label="Same as my own mobile number" />
          <Field label="Phone number customers call" htmlFor="obPhone" error={errors.obPhone}>
            <Input
              id="obPhone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setSameAsMine(e.target.value === (getTenantSession()?.user.mobile ?? ""));
                clearError("obPhone");
              }}
              placeholder="0300 1234567"
            />
          </Field>
          <Field label="WhatsApp number" htmlFor="obWa" optional error={errors.obWa}>
            <Input
              id="obWa"
              type="tel"
              inputMode="tel"
              value={whatsApp}
              onChange={(e) => {
                setWhatsApp(e.target.value);
                clearError("obWa");
              }}
              placeholder="Same as phone, if you like"
            />
          </Field>
          <div className="flex gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(1)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                // Validate the numbers FIRST, at this step, before saving or
                // advancing — an invalid number must never travel further.
                const errs: Record<string, string> = {};
                if (!phone.trim()) errs.obPhone = PHONE_REQUIRED_MESSAGE;
                else if (!isPlausiblePhone(phone)) errs.obPhone = PHONE_INVALID_MESSAGE;
                if (whatsApp.trim() && !isValidWhatsAppNumber(whatsApp)) errs.obWa = WHATSAPP_INVALID_MESSAGE;
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  const s = store.data;
                  if (!s) throw new Error("Store missing");
                  await storeApi.updateProfile({
                    name: s.name,
                    descriptionShort: s.descriptionShort ?? null,
                    descriptionFull: s.descriptionFull ?? null,
                    phone: phone.trim(),
                    // Blank WhatsApp = "same as phone" only when the phone
                    // can receive WhatsApp (Pakistani mobile); a landline
                    // contact phone is never copied into the WhatsApp
                    // field — the backend save rule would refuse it (L2).
                    whatsAppNumber:
                      whatsApp.trim() ||
                      (isValidWhatsAppNumber(phone) ? phone.trim() : null),
                    email: s.email ?? null,
                    websiteUrl: s.websiteUrl ?? null,
                    defaultCurrency: s.defaultCurrency ?? "PKR",
                    defaultLocale: s.defaultLocale ?? "en-PK",
                    isPublic: s.isPublic,
                    businessType: s.businessType == null ? null : enumIndex(BUSINESS_TYPES, enumName(s.businessType, BUSINESS_TYPES)),
                  });
                  await queryClient.invalidateQueries({ queryKey: ["store"] });
                }, 3);
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <PlanStep
          onBack={() => setStep(2)}
          onDone={() => {
            // Continue at the first unfinished step, from the same
            // derivation as resume — delivery settings included, so an
            // entitled owner re-entering here is never looped back to
            // step 6 when everything is already complete (UX-038).
            const result = deriveResumeStep(resumeFacts(true));
            setStep(result.kind === "step" ? result.step : 8);
          }}
        />
      ) : null}

      {step === 4 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">Your main branch</h1>
          <p className="mb-4 text-muted">A branch is one place where your restaurant works. Most shops start with one. Your branch needs its full address and its place on the map before it can open for customers.</p>
          <Field label="Branch name" htmlFor="obBranch" error={errors.obBranch}>
            <Input
              id="obBranch"
              value={branchName}
              onChange={(e) => {
                setBranchName(e.target.value);
                clearError("obBranch");
              }}
            />
          </Field>
          {/* D4c: city first; district/province are confirm-prefilled
              for known cities. Country, postal code, timezone and
              map numbers stay collapsed — Pakistan / Asia/Karachi
              defaults, editable later in branch settings. */}
          <Field
            label="City"
            htmlFor="obCity"
            helper="Start with your city — we will fill the district and province for you to check."
            error={errors.obCity}
          >
            <Input
              id="obCity"
              value={city}
              list="obCityList"
              autoComplete="off"
              onChange={(e) => onCityChange(e.target.value)}
              placeholder="e.g. Mirpur"
            />
            <datalist id="obCityList">
              {CITY_NAMES.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>
          {lookupCity(city) ? (
            <p className="mb-3 rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
              We filled the district and province for {lookupCity(city)!.city}. Please check
              them below — change either one if it is not right.
            </p>
          ) : city.trim().length >= 3 ? (
            <p className="mb-3 text-sm text-muted" role="note">
              We do not know that city yet, so nothing is filled for you — please write the
              district and province yourself.
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="District" htmlFor="obDistrict" error={errors.obDistrict}><Input id="obDistrict" value={district} onChange={(e) => { autoAddress.current.district = null; setDistrict(e.target.value); clearError("obDistrict"); }} /></Field>
            <Field label="Province / Region" htmlFor="obProvince" error={errors.obProvince}><Input id="obProvince" value={province} onChange={(e) => { autoAddress.current.province = null; setProvince(e.target.value); clearError("obProvince"); }} placeholder="e.g. Punjab, AJK" /></Field>
          </div>
          <Field label="Street" htmlFor="obStreet" helper="Street and area, like Kotli Road near Chowk Shaheedan." error={errors.obStreet}><Input id="obStreet" value={street} onChange={(e) => { setStreet(e.target.value); clearError("obStreet"); }} /></Field>
          <p className="mb-2 text-sm text-muted">
            Country (Pakistan), postal code and time zone are set for you — you can change them
            later in branch settings.
          </p>
          <p className="mb-1 mt-2 font-medium">Where is your branch on the map?</p>
          <p className="mb-2 text-sm text-muted">
            Put the pin where your branch is. The pin is needed before your branch can open, and
            delivery distance is measured from it in a straight line on the map, not by road.
            If you move the pin later, circle delivery areas move with it. Inside the map you can search for the place, or
            tap “Locate me” — your location is asked only if you tap that, and you can always tap
            the map yourself instead.
          </p>
          {pin.latitude == null ? (
            <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
              No pin yet — open the map and put the pin where your branch is.
            </p>
          ) : (
            <p className="mb-2 rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-brand-deep" role="note">
              Pin is set. You can open the map again to move it.
            </p>
          )}
          <Button
            size="lg"
            variant="outline"
            className="mb-2 w-full"
            disabled={mapBusy}
            onClick={() => void openBranchMap()}
          >
            {mapBusy
              ? "Finding your city…"
              : pin.latitude == null
                ? "Put the pin on the map"
                : "Change the pin on the map"}
          </Button>
          {mapNote ? (
            <p className="mb-2 text-sm font-medium text-warning" role="note">{mapNote}</p>
          ) : null}
          {mapOpen ? (
            <Suspense fallback={<p className="text-muted">Loading map…</p>}>
              <MapEditorDialog
                open
                mode="branch-location"
                title="Where is your branch?"
                saveLabel="Use this pin"
                initial={{
                  point:
                    pin.latitude != null && pin.longitude != null
                      ? { lat: pin.latitude, lng: pin.longitude }
                      : null,
                }}
                initialCenter={mapCenter}
                onClose={() => setMapOpen(false)}
                onSave={(result) => {
                  if (result.kind !== "location") return;
                  setPin((p) => ({ ...p, latitude: result.latitude, longitude: result.longitude }));
                  clearError("obPin");
                  setMapNote(null);
                }}
              />
            </Suspense>
          ) : null}
          {errors.obPin ? (
            <p className="mb-2 mt-2 text-sm font-medium text-danger" role="alert">{errors.obPin}</p>
          ) : null}
          <div className="flex gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(3)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                // Validate first, then advance. The server accepts an
                // address only as a complete set (province, district, city,
                // street) — a half-filled address is stopped HERE, at the
                // field, not by a server error after Continue.
                const errs: Record<string, string> = {};
                if (!branchName.trim()) errs.obBranch = "Please write your branch name.";
                else if (branchName.trim().length > 160)
                  errs.obBranch = "Your branch name can be at most 160 characters.";
                else if (!branch) {
                  // On create the backend derives the branch code from the
                  // name; a name with almost no letters/digits (or a
                  // reserved word) is refused there with no field to fix.
                  const code = slugify(branchName.trim());
                  if (code.length < 3)
                    errs.obBranch = "Please use a longer branch name with letters, like Main Branch.";
                  else if (isReservedSlug(code))
                    errs.obBranch = "That branch name is kept for the platform. Please add a word, like your city.";
                }
                // The completeness gate refuses to open a branch without
                // the full address set and the map pin, so both are
                // required HERE, at their own step — not discovered as a
                // refused opening on the last step.
                const need = "Please complete the address — all four boxes are needed before your branch can open.";
                if (!city.trim()) errs.obCity = need;
                else if (city.trim().length > 80) errs.obCity = "City can be at most 80 characters.";
                if (!district.trim()) errs.obDistrict = need;
                else if (district.trim().length > 80) errs.obDistrict = "District can be at most 80 characters.";
                if (!province.trim()) errs.obProvince = need;
                else if (province.trim().length > 80) errs.obProvince = "Province / Region can be at most 80 characters.";
                if (!street.trim()) errs.obStreet = need;
                else if (street.trim().length > 200) errs.obStreet = "Street can be at most 200 characters.";
                if (pin.latitude == null || pin.longitude == null)
                  errs.obPin = "Please put the pin on the map where your branch is — the pin is needed before it can open.";
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  const address = {
                    // Preserve address parts the wizard does not ask for
                    // (locality/building/landmark/postal code/country set
                    // later in branch settings) instead of wiping them on
                    // a Back → Continue re-entry.
                    country: branch?.address?.country ?? "PK",
                    province: province.trim(),
                    district: district.trim(),
                    city: city.trim(),
                    locality: branch?.address?.locality ?? null,
                    street: street.trim(),
                    building: branch?.address?.building ?? null,
                    landmark: branch?.address?.landmark ?? null,
                    postalCode: branch?.address?.postalCode ?? null,
                  };
                  // J-02: fresh-read before creating — if an earlier
                  // attempt already saved the main branch (lost response,
                  // leave-and-resume), adopt and update it instead of
                  // creating a duplicate.
                  let targetBranch =
                    branch ??
                    mainBranch(
                      (await storeApi.listBranches().catch(() => null))?.items,
                    );
                  if (!targetBranch) {
                    // J-02 ensure endpoint: store + main branch exactly
                    // once, in one server step. A shop stranded without
                    // a branch gains its main branch here; a retry after
                    // a lost response returns the same rows, never a
                    // second branch. Without the plan's branch
                    // entitlement nothing is created (403
                    // store.branches_not_entitled, named below) and
                    // this step resumes after the plan step.
                    const ensureBody = {
                      name: store.data?.name ?? (storeName.trim() || branchName.trim()),
                      slug: store.data?.slug ?? null,
                      branchName: branchName.trim(),
                      branchCode: null,
                    };
                    let ensured;
                    try {
                      ensured = await storeApi.ensureStoreWithMainBranch(ensureBody);
                    } catch (e) {
                      // A parallel attempt won the unique race: the
                      // resume contract is that one retry returns the
                      // winner's store + main branch.
                      if (!(e instanceof ApiProblem) || e.code !== "store.concurrency_conflict")
                        throw e;
                      ensured = await storeApi.ensureStoreWithMainBranch(ensureBody);
                    }
                    savedStoreRef.current = ensured.store;
                    targetBranch = ensured.mainBranch;
                    await queryClient.invalidateQueries({ queryKey: ["store"] });
                  }
                  await storeApi.updateBranch(targetBranch.id, {
                    name: branchName.trim(),
                    // Branch-own contact is required before the branch
                    // can open (no shop-number fallback): give the
                    // branch its own copy of the numbers just
                    // collected — copies are separate, editing one
                    // later never changes the other. Numbers the
                    // branch already has are kept, never overwritten.
                    phone: targetBranch.phone ?? (phone.trim() || store.data?.phone || null),
                    whatsAppNumber:
                      targetBranch.whatsAppNumber ??
                      (whatsApp.trim() ||
                        store.data?.whatsAppNumber ||
                        (isValidWhatsAppNumber(phone) ? phone.trim() : null)),
                    email: targetBranch.email ?? null,
                    timezone: targetBranch.timezone || "Asia/Karachi",
                  });
                  await storeApi.updateAddress(targetBranch.id, address);
                  await storeApi.updateLocation(targetBranch.id, pin.latitude, pin.longitude);
                  await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
                }, 5, undefined, (e) => {
                  // Plain words naming the plan (the server refusal is
                  // generic): no branch entitlement, nothing created,
                  // and the fixing step is the plan step behind us.
                  if (e instanceof ApiProblem && e.code === "store.branches_not_entitled") {
                    const planName = gate.subscription?.planName;
                    return planName
                      ? `Your ${planName} plan does not include a branch yet, so your main branch was not created. Go back to “Choose your plan” and pick a plan that includes a branch, then come back here — everything you wrote is kept.`
                      : "Your shop has no plan that includes a branch yet, so your main branch was not created. Go back to “Choose your plan” first, then come back here — everything you wrote is kept.";
                  }
                  return undefined;
                });
              }}
            >
              {busy ? "Please wait…" : "Continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 5 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">Opening hours</h1>
          <p className="mb-4 text-muted">When are you open? Pick a time below, or set your own. Same time every day for now — you can change Friday or single days later in branch settings.</p>
          {branch && hours.isError ? (
            <div className="mb-4">
              <ErrorState
                message="Your saved opening hours could not be loaded, so this step cannot be saved yet — saving now could replace your real hours. Please try again."
                onRetry={() => void hours.refetch()}
              />
            </div>
          ) : branch && !hours.isFetched ? (
            <p className="mb-4 text-muted" role="status">Loading your saved opening hours…</p>
          ) : null}
          {/* D4f preset chips: one tap fills both times. Picking the
              saved times keeps per-day hours untouched (save guard
              below); picking different times sets every day alike. */}
          <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Opening hours choices">
            {HOURS_PRESETS.map((preset) => {
              const active = matchingPreset(openTime, closeTime)?.label === preset.label;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setOpenTime(preset.openTime);
                    setCloseTime(preset.closeTime);
                    clearError("obOpen");
                    clearError("obClose");
                  }}
                  className={`min-h-touch rounded-control border px-3 py-2 text-sm font-semibold lg:min-h-control ${
                    active
                      ? "border-brand bg-brand-soft text-brand-deep"
                      : "border-line bg-surface text-ink"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="You open at" htmlFor="obOpen" error={errors.obOpen}><Input id="obOpen" type="time" value={openTime} onChange={(e) => { setOpenTime(e.target.value); clearError("obOpen"); clearError("obClose"); }} /></Field>
            <Field label="You close at" htmlFor="obClose" error={errors.obClose}><Input id="obClose" type="time" value={closeTime} onChange={(e) => { setCloseTime(e.target.value); clearError("obOpen"); clearError("obClose"); }} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(4)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branch || hours.isError || !hours.isFetched}
              onClick={() => {
                // Validate first, then advance.
                const errs: Record<string, string> = {};
                if (!openTime) errs.obOpen = "Please set your opening time.";
                if (!closeTime) errs.obClose = "Please set your closing time.";
                if (openTime && closeTime && openTime === closeTime) {
                  errs.obClose = "Closing time must be different from opening time.";
                }
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                void next(async () => {
                  if (!branch) return;
                  // Re-entering with the saved times untouched must not
                  // full-replace per-day hours (set later in branch
                  // settings) with one interval for all seven days.
                  const untouched =
                    savedWeekly !== null &&
                    prefilledTimes.current !== null &&
                    openTime === prefilledTimes.current.open &&
                    closeTime === prefilledTimes.current.close;
                  await storeApi.updateHours(
                    branch.id,
                    untouched
                      ? savedWeekly
                      : [0, 1, 2, 3, 4, 5, 6].map((day) => ({
                          day,
                          intervals: [{ opensAt: openTime, closesAt: closeTime }],
                        })),
                  );
                  await queryClient.invalidateQueries({
                    queryKey: ["store", "branches", branch.id, "hours"],
                  });
                }, 6);
              }}
            >
              {busy ? "Please wait…" : "Save and continue"}
            </Button>
          </div>
          <p className="mt-2 text-sm text-muted">Opening hours are needed before your branch can open — without them customers always see your shop as closed.</p>
          {savedWeekly &&
          new Set(savedWeekly.map((d) => JSON.stringify(d.intervals))).size > 1 ? (
            <p className="mt-2 text-sm text-muted">
              Your saved hours are different on different days. Saving here without changing the times keeps them
              as they are; changing the times sets the same hours for every day.
            </p>
          ) : null}
        </section>
      ) : null}

      {step === 6 ? (
        <section>
          <h1 className="mb-2 text-xl font-semibold">How can customers order?</h1>
          <p className="mb-4 text-muted">
            Tap the ways that suit your shop. Only ways in your plan are shown.
          </p>
          {channelsUnknown ? (
            <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
              We could not check what your plan includes, so every way is shown. If a way is not in
              your plan, saving will tell you which one.
            </p>
          ) : null}
          {/* D4d picture cards: one tap per way, consequence in plain
              words, cash implied by the choice (sentence below). */}
          <div className="grid gap-3 sm:grid-cols-2">
            {CHANNELS.filter((channel) => {
              // Contextual visibility: a way the plan is known not to
              // include is absent — unless it is saved ON, when its
              // card stays so it can be turned off (visibility follows
              // the saved state, so turning it off here never makes
              // the card vanish before Save). Unknown keeps every card.
              if (channelPlan[channel.id] !== "not-included") return true;
              const savedOn =
                channel.id === "delivery"
                  ? deliverySettings.data?.enabled === true
                  : channel.id === "takeaway"
                    ? branch?.takeawayEnabled === true
                    : channel.id === "dineIn"
                      ? branch?.dineInEnabled === true
                      : branch?.whatsAppOrderingEnabled === true;
              return savedOn || channels[channel.id];
            }).map((channel) => {
              const availability = channelPlan[channel.id];
              const checked = channels[channel.id];
              // Not in plan + off: cannot turn on (the backend
              // refuses the enable). Not in plan + on: turning OFF
              // is always allowed, so the card stays tappable.
              const blocked = availability === "not-included" && !checked;
              const Icon = CHANNEL_ICONS[channel.id];
              return (
                <button
                  key={channel.id}
                  type="button"
                  aria-pressed={checked}
                  aria-label={`${channel.cardTitle}${checked ? " — on" : " — off"}${blocked ? " — not in your plan" : ""}`}
                  disabled={blocked}
                  onClick={() => {
                    setChannels((c) => ({ ...c, [channel.id]: !c[channel.id] }));
                    clearError("obChannels");
                    clearError("obPayment");
                  }}
                  className={`min-h-touch rounded-card border-2 p-3 text-start disabled:opacity-60 ${
                    checked ? "border-brand bg-brand-soft/50" : "border-line bg-surface"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-semibold text-ink">
                      <Icon className="h-6 w-6 text-brand" aria-hidden />
                      {channel.cardTitle}
                    </span>
                    <span
                      className={`rounded-badge px-2 py-0.5 text-xs font-bold ${
                        checked ? "bg-brand text-on-brand" : "bg-line/70 text-muted"
                      }`}
                    >
                      {checked ? "On" : "Off"}
                    </span>
                  </span>
                  <span className="mt-1 block text-sm text-muted">{channel.cardBody}</span>
                  {availability === "not-included" ? (
                    <span className="mt-1 block text-sm font-medium text-warning">
                      {checked
                        ? "Not in your plan. It is on now — you can turn it off, but you cannot turn it on again with your plan. Go back to “Choose your plan” (step 3) to pick a plan that includes it."
                        : "Not in your plan — you cannot turn this on with your plan. Go back to “Choose your plan” (step 3) to pick a plan that includes it."}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {!channelsUnknown &&
          CHANNELS.every((c) => channelPlan[c.id] === "not-included" && !channels[c.id]) ? (
            <p className="mb-2 mt-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
              None of these ways is in your plan, so your branch cannot open yet. Go back to
              “Choose your plan” (step 3) and pick a plan that includes a way for customers to
              order.
            </p>
          ) : null}
          {cashSentence(channels) ? (
            <p className="mt-3 rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-ink" role="note">
              {cashSentence(channels)} You can change how customers pay later in branch
              settings.
            </p>
          ) : null}
          {errors.obPayment ? (
            <p className="mt-2 text-sm font-medium text-danger" role="alert">{errors.obPayment}</p>
          ) : null}
          {channels.delivery ? (
            <div className="mt-4 rounded-card border border-line bg-surface p-3">
              <p className="mb-2 text-sm font-semibold text-ink">Delivery details</p>
              <Field
                label={`Delivery fee (${store.data?.defaultCurrency === "PKR" || !store.data?.defaultCurrency ? "Rs" : store.data.defaultCurrency})`}
                htmlFor="obDeliveryFee"
                helper="What customers pay for delivery. Write 0 for free delivery."
                error={errors.obDeliveryFee}
              >
                <Input id="obDeliveryFee" type="number" inputMode="decimal" min={0} step="1" value={deliveryFee} onChange={(e) => { setDeliveryFee(e.target.value); clearError("obDeliveryFee"); }} placeholder="e.g. 150" />
              </Field>
              {/* D4e radius-first: a circle around the branch pin is
                  the starter area. Drawn areas, when they exist, are
                  shown as they are and never replaced by a radius. */}
              {hasDrawnZones ? (
                <div className="rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
                  <p className="font-medium">You already have delivery areas:</p>
                  <ul className="mt-1 list-inside list-disc">
                    {existingZones.map((zone) => (
                      <li key={zone.id}>
                        {zone.name} —{" "}
                        {zone.shapeType === "polygon"
                          ? "drawn area"
                          : `within ${zone.radiusKm} km of the branch`}
                        {zone.isActive ? " (on)" : " (off)"}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">
                    Saving here will not change them. Drawn areas are the advanced way — change
                    them later in Shop → Delivery settings.
                  </p>
                  {!existingZones.some((z) => z.isActive) ? (
                    <p className="mt-1 font-medium text-warning">
                      All your areas are off, so delivery orders would be refused. Turn one on
                      in Delivery settings, or turn Delivery off here.
                    </p>
                  ) : null}
                </div>
              ) : (
                <>
                  <Field
                    label="How far do you deliver? (km)"
                    htmlFor="obRadius"
                    helper="A circle around your branch pin, measured in a straight line on the map, not by road. Customers farther than this cannot order delivery. Later, in Delivery settings, you can change this circle into an exact drawn shape."
                    error={errors.obRadius}
                  >
                    <Input
                      id="obRadius"
                      type="number"
                      inputMode="decimal"
                      min={0.1}
                      step="0.5"
                      value={deliveryRadius}
                      onChange={(e) => {
                        setDeliveryRadius(e.target.value);
                        clearError("obRadius");
                      }}
                      placeholder="e.g. 5"
                    />
                  </Field>
                  {branchPinMissing ? (
                    <p className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
                      Your branch has no pin on the map yet, and delivery distance is measured
                      from the pin. Go back to “Your main branch” (step 4) and put the pin
                      first.
                    </p>
                  ) : null}
                  {zoneAllowance && existingZones.length === 0 && !firstAreaBlocked ? (
                    <p className="text-sm text-muted" role="note">
                      {zoneAllowance.unlimited
                        ? "Your plan has no limit on delivery areas."
                        : zoneAllowance.configured
                          ? zoneAllowance.limit === 1
                            ? "Your plan includes 1 delivery area per branch. This circle will be that area. More areas need a bigger plan."
                            : `Your plan includes ${zoneAllowance.limit} delivery areas per branch (${zoneAllowance.used} used). This circle will be the first.`
                          : "Your plan does not include delivery areas yet."}
                    </p>
                  ) : null}
                  {firstAreaBlocked ? (
                    <p className="mt-1 text-sm font-medium text-warning" role="note">
                      {zoneAllowance?.configured
                        ? zoneAllowance.limit === 1
                          ? "You have used the 1 delivery area in your plan, so this circle cannot be added. Choose a bigger plan for more areas, or turn Delivery off here."
                          : "You have used all the delivery areas in your plan, so this circle cannot be added. Choose a bigger plan for more areas, or turn Delivery off here."
                        : "Your plan does not include delivery areas yet, so this circle cannot be added."}{" "}
                      <Link className="font-semibold text-brand underline" to="/app/subscription">
                        See plans in Plan &amp; bills
                      </Link>
                      , or turn Delivery off here and open with another way.
                    </p>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
          {deliverySettings.isError ? (
            <div className="mb-3 mt-3">
              <ErrorState
                message="Your delivery settings could not be loaded, so this step cannot be saved yet."
                onRetry={() => void deliverySettings.refetch()}
              />
            </div>
          ) : null}
          {errors.obChannels ? (
            <p className="mb-2 mt-2 text-sm font-medium text-danger" role="alert">{errors.obChannels}</p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="lg" variant="outline" onClick={() => setStep(5)}>Back</Button>
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || !branch || deliverySettings.isLoading || deliverySettings.isError}
              onClick={() => {
                // Validate first: at least one way to order; cash is
                // implied by the ways (same guards the backend
                // enforces); delivery needs its circle unless drawn
                // areas already own the geometry.
                const errs: Record<string, string> = {};
                if (!channels.takeaway && !channels.delivery && !channels.dineIn && !channels.whatsApp)
                  errs.obChannels =
                    "Please turn on at least one way for customers to order — your branch cannot open without one.";
                const cash = impliedCash(channels);
                if (
                  (channels.takeaway || channels.dineIn || channels.delivery || channels.whatsApp) &&
                  !cash.cashAtCounter &&
                  !cash.cashOnDelivery
                )
                  errs.obPayment = "Turn on at least one way for customers to pay.";
                const radius = Number(deliveryRadius);
                if (channels.delivery && (deliveryFee.trim() === "" || !Number.isFinite(Number(deliveryFee)) || Number(deliveryFee) < 0))
                  errs.obDeliveryFee = "Please write the delivery fee, like 150 — or 0 for free delivery.";
                if (channels.delivery && hasDrawnZones && !existingZones.some((z) => z.isActive))
                  errs.obChannels =
                    "All your delivery areas are off, so delivery cannot be taken. Turn one on in Shop → Delivery settings, or turn Delivery off here.";
                if (channels.delivery && !hasDrawnZones && deliverySettings.data?.deliveryAreaType !== "polygon") {
                  if (branchPinMissing)
                    errs.obRadius =
                      "Put the pin on your branch first — go back to “Your main branch” (step 4). Delivery distance is measured from the pin.";
                  else if (firstAreaBlocked)
                    errs.obRadius = zoneAllowance?.configured
                      ? "You have used all the delivery areas in your plan. See plans in Plan & bills, or turn Delivery off here."
                      : "Your plan does not include delivery areas yet. See plans in Plan & bills, or turn Delivery off here.";
                  else if (!deliveryRadius.trim() || !Number.isFinite(radius) || radius <= 0)
                    errs.obRadius = "Please write how far you deliver, like 5 km.";
                  // MVP-10: same cap the backend enforces
                  // (Delivery:MaxZoneRadiusMeters, default 100 km);
                  // a larger already-saved distance may be kept.
                  else if (radius > Math.max(100, deliverySettings.data?.deliveryRadiusKm ?? 0))
                    errs.obRadius = "The delivery distance cannot be more than 100 km.";
                  else if (!/^\d+(\.\d{1,2})?$/.test(deliveryRadius.trim()))
                    errs.obRadius = "Write the distance as a number, like 5 or 5.5.";
                }
                setErrors((p) => ({ ...p, ...errs }));
                if (Object.keys(errs).length > 0) return;
                // Several saves, not one transaction, ordered by
                // direction so an OPEN (Active) branch never trips
                // the backend keep-complete guards mid-save:
                //  - cash on delivery may not turn off while delivery
                //    is still on, and delivery may not turn on
                //    before cash on delivery is on;
                //  - cash at the counter may not turn off while
                //    takeaway/dine-in is still on, and those ways
                //    may not turn on before counter cash is on;
                //  - the last way to order may not turn off.
                // So: first a cash save that only ever turns legs ON
                // (saved legs ∪ implied legs — turning a leg off is
                // deferred), then the way legs in direction order
                // (delivery turning ON goes before the other ways,
                // so they may all turn off; delivery turning OFF
                // goes after them, so another way is already on —
                // and crucially the delivery-settings save lands
                // before the final payment save turns cash on
                // delivery off), then the final implied-cash save
                // if it differs from the union. If a later leg
                // fails, say what WAS saved (pressing Save again
                // re-runs the same ordered legs safely).
                let channelsSaved = false;
                void next(async () => {
                  if (!branch) return;
                  const savedDelivery = deliverySettings.data;
                  const unionCash = {
                    cashAtCounter:
                      branch.cashAtCounterEnabled || cash.cashAtCounter ||
                      branch.takeawayEnabled || branch.dineInEnabled,
                    cashOnDelivery:
                      branch.cashOnDeliveryEnabled || cash.cashOnDelivery ||
                      savedDelivery?.enabled === true,
                  };
                  const saveCash = (legs: typeof cash) =>
                    storeApi.updatePaymentMethods(branch.id, {
                      cashAtCounterEnabled: legs.cashAtCounter,
                      cashOnDeliveryEnabled: legs.cashOnDelivery,
                      manualTransferEnabled: branch.manualTransferEnabled,
                    });
                  const saveChannels = () =>
                    storeApi.updateChannels(branch.id, {
                      dineInEnabled: channels.dineIn,
                      takeawayEnabled: channels.takeaway,
                      whatsAppOrderingEnabled: channels.whatsApp,
                    });
                  // Delivery lives in the Delivery module. Drawn
                  // areas keep their geometry untouched; only
                  // on/off, fee and (radius-first) the circle are
                  // set here.
                  const polygonMode = savedDelivery?.deliveryAreaType === "polygon";
                  const saveDelivery = () =>
                    deliveryApi.updateSettings(branch.id, {
                      enabled: channels.delivery,
                      deliveryFeeAmount: channels.delivery ? Number(deliveryFee) : (savedDelivery?.deliveryFeeAmount ?? 0),
                      // Drawn areas own geometry: echo the saved legs
                      // exactly so this save can never replace them.
                      deliveryRadiusKm:
                        channels.delivery && !polygonMode && !hasDrawnZones
                          ? radius
                          : (savedDelivery?.deliveryRadiusKm ?? null),
                      deliveryAreaType: polygonMode ? "polygon" : "radius",
                      deliveryPolygon: polygonMode ? (savedDelivery?.deliveryPolygon ?? null) : null,
                    });
                  await saveCash(unionCash);
                  if (channels.delivery) {
                    // Delivery ON: payment (union, above) → delivery
                    // settings → other ways.
                    await saveDelivery();
                    await saveChannels();
                  } else {
                    // Delivery OFF: other ways → delivery settings →
                    // final payment (below) may now turn cash on
                    // delivery off.
                    await saveChannels();
                    await saveDelivery();
                  }
                  channelsSaved = true;
                  if (
                    unionCash.cashAtCounter !== cash.cashAtCounter ||
                    unionCash.cashOnDelivery !== cash.cashOnDelivery
                  )
                    await saveCash(cash);
                  await queryClient.invalidateQueries({ queryKey: ["store", "branches"] });
                  await queryClient.invalidateQueries({
                    queryKey: qk.deliverySettings(branch.id),
                  });
                  await queryClient.invalidateQueries({
                    queryKey: qk.deliveryZones(branch.id),
                  });
                }, 7, () =>
                  channelsSaved
                    ? "Your ways to order were saved, but payment ways or delivery settings were not. Press Save and continue again to finish:"
                    : undefined,
                (e) =>
                  e instanceof ApiProblem && e.code === "delivery.zone_limit_reached"
                    ? "Your plan does not include another delivery area, so the delivery circle was not added. See plans in Plan & bills, or turn Delivery off here and open with another way."
                    : undefined,
                );
              }}
            >
              {busy ? "Please wait…" : "Save and continue"}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 7 ? (
        <FirstItemStep
          currencyLabel={store.data?.defaultCurrency === "PKR" || !store.data?.defaultCurrency ? "Rs" : store.data.defaultCurrency}
          busy={busy}
          itemName={itemName}
          itemPrice={itemPrice}
          itemGroup={itemGroup}
          itemHasSizes={itemHasSizes}
          itemHalfPrice={itemHalfPrice}
          itemFullPrice={itemFullPrice}
          foundItem={foundItem}
          adoptionState={
            menuDetail.isError || unplacedProducts.isError
              ? "error"
              : !menuDetail.data
                ? "checking"
                : menuDetail.data.items.length > 0 || unplacedProducts.isFetched
                  ? "ready"
                  : "checking"
          }
          onRetryAdoption={() => {
            void menuDetail.refetch();
            void unplacedProducts.refetch();
          }}
          errors={errors}
          onItemName={(v) => {
            itemTouched.current.name = true;
            setItemName(v);
            clearError("obItem");
          }}
          onItemPrice={(v) => {
            itemTouched.current.price = true;
            setItemPrice(v);
            clearError("obPrice");
          }}
          onItemGroup={(v) => {
            itemTouched.current.group = true;
            setItemGroup(v);
            clearError("obGroup");
          }}
          onItemHasSizes={(v) => {
            setItemHasSizes(v);
            // Seed Half from the single price already typed.
            if (v && !itemHalfPrice && itemPrice) setItemHalfPrice(itemPrice);
            clearError("obPrice");
            clearError("obHalfPrice");
            clearError("obFullPrice");
          }}
          onItemHalfPrice={(v) => {
            setItemHalfPrice(v);
            clearError("obHalfPrice");
          }}
          onItemFullPrice={(v) => {
            setItemFullPrice(v);
            clearError("obFullPrice");
          }}
          onBack={() => setStep(6)}
          onDone={(skip) => {
            // Validate first, then advance. The group is required at
            // this step: the backend refuses a food with no group
            // (owner rule 2026-12-16), so it is asked here, prefilled,
            // never discovered as a server refusal (UX-001).
            if (!skip) {
              const errs: Record<string, string> = {};
              if (!itemName.trim()) errs.obItem = "Please write the item's name.";
              else if (itemName.trim().length > 160)
                errs.obItem = "The item's name can be at most 160 characters.";
              if (!itemGroup.trim())
                errs.obGroup = "Please write a group for this food, like Burgers or Drinks.";
              else if (itemGroup.trim().length > 120)
                errs.obGroup = "The group name can be at most 120 characters.";
              // Price is required: an unpriced item can never publish, so
              // empty used to dead-end this step with only Skip as escape.
              // With sizes, Half and Full each need their one price.
              if (itemHasSizes) {
                const halfError = firstItemPriceError(itemHalfPrice);
                if (halfError)
                  errs.obHalfPrice = halfError.replace("the price", "the Half price");
                const fullError = firstItemPriceError(itemFullPrice);
                if (fullError)
                  errs.obFullPrice = fullError.replace("the price", "the Full price");
              } else {
                const priceError = firstItemPriceError(itemPrice);
                if (priceError) errs.obPrice = priceError;
              }
              setErrors((p) => ({ ...p, ...errs }));
              if (Object.keys(errs).length > 0) return;
            }
            // Channel flags come from fresh branch + delivery reads
            // at save time, never wizard state (MF2): arriving here
            // before Step 6 was ever saved must not publish a food
            // orderable on no channel. No way on = plain direction
            // back to Step 6, nothing created.
            void (async () => {
              let flags = {
                dineIn: false,
                takeaway: false,
                whatsAppOrdering: false,
                delivery: false,
              };
              if (!skip) {
                setErr(null);
                setBusy(true);
                try {
                  const freshBranches = await storeApi.listBranches();
                  const main = mainBranch(freshBranches.items);
                  if (!main) {
                    setBusy(false);
                    setErr(
                      "Add your main branch first, then add your food. Go back to Your main branch (step 4).",
                    );
                    return;
                  }
                  const otherOn = main.dineInEnabled || main.takeawayEnabled || main.whatsAppOrderingEnabled;
                  let deliveryOn = false;
                  try {
                    const freshDelivery = await deliveryApi.getSettings(main.id);
                    deliveryOn = freshDelivery.enabled;
                  } catch (deliveryErr) {
                    // Only block when no other ordering way can carry the first food.
                    if (!otherOn) throw deliveryErr;
                  }
                  flags = {
                    dineIn: main.dineInEnabled,
                    takeaway: main.takeawayEnabled,
                    whatsAppOrdering: main.whatsAppOrderingEnabled,
                    delivery: deliveryOn,
                  };
                  if (!Object.values(flags).some(Boolean)) {
                    setBusy(false);
                    setErr(
                      "Turn on at least one way for customers to order first — go back to Ways to order (step 6), save, then add your food. A food with no way to order cannot be ordered.",
                    );
                    return;
                  }
                } catch (e) {
                  setBusy(false);
                  setErr(
                    `We could not check your ways to order just now, so nothing was added. Please try again: ${problemMessage(e)}`,
                  );
                  return;
                }
                setBusy(false);
              }
            // Partial-save truth: each stage that already saved is named
            // if a later call fails, and pressing Add again is safe —
            // the food, group and placement are all reused, not remade.
            let stage: "none" | "food" | "placed" | "sizes" = "none";
            // D3d: Half/Full sizes on the saved food, before publish.
            // Existing sizes with those names are updated in place;
            // other sizes are never deleted from here.
            const ensureSizes = async (productId: string) => {
              if (!itemHasSizes) return;
              const detail = await catalogApi.getProductDetail(productId);
              const wanted = [
                { name: "Half", price: Number(itemHalfPrice), displayOrder: 0 },
                { name: "Full", price: Number(itemFullPrice), displayOrder: 1 },
              ];
              for (const size of wanted) {
                const existing = detail.variants.find(
                  (v) => v.name.trim().toLowerCase() === size.name.toLowerCase(),
                );
                if (!existing) {
                  await catalogApi.createVariant(productId, size);
                } else if (existing.price !== size.price || !existing.isActive) {
                  await catalogApi.updateVariant(productId, existing.id, {
                    name: existing.name,
                    price: size.price,
                    displayOrder: existing.displayOrder,
                    concurrencyStamp: existing.concurrencyStamp ?? null,
                  });
                  if (!existing.isActive)
                    await catalogApi.toggleVariant(productId, existing.id, true);
                }
              }
            };
            const effectivePrice = itemHasSizes ? Number(itemHalfPrice) : Number(itemPrice);
            void next(
              async () => {
                if (skip || !itemName.trim()) return;
                // OB-08/MVP-02: a fresh first food goes through the
                // idempotent composite (ensure group + create + place
                // in one call). The attempt key is kept in the draft
                // with its payload fingerprint, so a retry after a
                // lost response or reload replays the same food
                // instead of duplicating it; edited details mint a
                // fresh key. An adopted unplaced food (created by an
                // older attempt) keeps the reuse path below.
                if (!createdItemId) {
                  const fingerprint = JSON.stringify({
                    sectionName: itemGroup.trim(),
                    productName: itemName.trim(),
                    price: effectivePrice,
                    sizes: itemHasSizes
                      ? [Number(itemHalfPrice), Number(itemFullPrice)]
                      : null,
                    ...flags,
                  });
                  const key = firstFoodKeyFor(
                    firstFoodAttempt.current
                      ? {
                          firstFoodKey: firstFoodAttempt.current.key,
                          firstFoodFingerprint: firstFoodAttempt.current.fingerprint,
                        }
                      : {},
                    fingerprint,
                  );
                  firstFoodAttempt.current = { key, fingerprint };
                  saveDraft(draftStorageKey, {
                    ...loadDraft(draftStorageKey),
                    firstFoodKey: key,
                    firstFoodFingerprint: fingerprint,
                  });
                  const created = await catalogApi.createFirstFood({
                    idempotencyKey: key,
                    sectionName: itemGroup.trim(),
                    productName: itemName.trim(),
                    price: effectivePrice,
                    dineIn: flags.dineIn,
                    takeaway: flags.takeaway,
                    whatsAppOrdering: flags.whatsAppOrdering,
                    delivery: flags.delivery,
                  });
                  setCreatedItemId(created.product.id);
                  setAdoptedProduct(created.product);
                  stage = "placed";
                  await ensureSizes(created.product.id);
                  stage = "sizes";
                  await catalogApi.publishMenu(created.menuId);
                  await queryClient.invalidateQueries({ queryKey: ["catalog", "menus"] });
                  return;
                }
                // Reuse the product if a previous attempt already
                // created it — in this session, or found unplaced on
                // resume after a reload. Never add it twice.
                let productId = createdItemId;
                // F-01: resolve the menu and group first — a create
                // carries its sectionId and placement is atomic, so
                // no addItem follows it (same group again 409s). The
                // placed-check below then only moves/re-flags an
                // already-placed food, or places an adopted one that
                // predates atomic placement.
                const menu = await catalogApi.getDefaultMenu();
                let detail = await catalogApi.getMenu(menu.id);
                // Create-or-reuse the group by name (the backend treats
                // group names case-insensitively and refuses a second
                // group with the same name).
                const groupName = itemGroup.trim();
                let section = detail.sections.find(
                  (sec) => sec.name.trim().toLowerCase() === groupName.toLowerCase(),
                );
                if (!section) {
                  try {
                    section = await catalogApi.createSection(menu.id, {
                      name: groupName,
                      displayOrder:
                        detail.sections.length === 0
                          ? 0
                          : Math.max(...detail.sections.map((sec) => sec.displayOrder)) + 1,
                    });
                  } catch (e) {
                    // A group with this name appeared since the read:
                    // reuse it instead of failing the step.
                    if (!(e instanceof ApiProblem && e.code === "catalog.section_name_taken"))
                      throw e;
                    detail = await catalogApi.getMenu(menu.id);
                    section = detail.sections.find(
                      (sec) => sec.name.trim().toLowerCase() === groupName.toLowerCase(),
                    );
                    if (!section) throw e;
                  }
                }
                if (!section.isActive) {
                  section = await catalogApi.toggleSection(menu.id, section.id, true);
                }
                // Preserve the adopted food's existing fields (MF3):
                // only name and price are this step's to change.
                const productFields = {
                  name: itemName.trim(),
                  description: adoptedProduct?.description ?? null,
                  imageUrl: adoptedProduct?.imageUrl ?? null,
                  basePrice: effectivePrice,
                  prepNotes: adoptedProduct?.prepNotes ?? null,
                  discountEnabled: adoptedProduct?.discountEnabled ?? false,
                  discountType: adoptedProduct?.discountType ?? null,
                  discountValue: adoptedProduct?.discountValue ?? null,
                  isDeal: false,
                  dealComponents: [] as { componentProductId: string; quantity: number }[],
                };
                if (!productId) {
                  const product = await catalogApi.createProduct({
                    ...productFields,
                    sectionId: section.id,
                    currency: store.data?.defaultCurrency ?? "PKR",
                  });
                  productId = product.id;
                  setCreatedItemId(product.id);
                  setAdoptedProduct(product);
                  // The create placed it; re-read so the placed-check
                  // below applies the Step 6 channel flags to that
                  // placement instead of adding it a second time.
                  detail = await catalogApi.getMenu(menu.id);
                } else {
                  // Retry: push the current name and price onto the
                  // already-created product, otherwise fixing the price
                  // here changes nothing and publish fails forever.
                  const updated = await catalogApi.updateProduct(
                    productId,
                    productWriteBody(adoptedProduct, productFields),
                  );
                  setAdoptedProduct(updated);
                }
                stage = "food";
                // Channel flags are the fresh Step 6 facts read above.
                const placed = detail.items.find((i) => i.productId === productId);
                if (!placed) {
                  // Append after the foods already in this group. A
                  // hard-coded 0 for every item is what broke
                  // up/down reordering.
                  const inGroup = detail.items.filter((i) => i.sectionId === section!.id);
                  const displayOrder =
                    inGroup.length === 0
                      ? 0
                      : Math.max(...inGroup.map((i) => i.displayOrder)) + 1;
                  await catalogApi.addItem(menu.id, {
                    productId,
                    sectionId: section.id,
                    price: null,
                    description: null,
                    displayOrder,
                    isAvailable: true,
                    ...flags,
                  });
                } else if (
                  placed.sectionId !== section.id ||
                  placed.dineIn !== flags.dineIn ||
                  placed.takeaway !== flags.takeaway ||
                  placed.whatsAppOrdering !== flags.whatsAppOrdering ||
                  placed.delivery !== flags.delivery
                ) {
                  // Already placed by an earlier attempt: move it into
                  // the chosen group with the Step 6 ways, in place.
                  await catalogApi.updateItem(menu.id, placed.id, {
                    sectionId: section.id,
                    price: placed.price ?? null,
                    description: placed.description ?? null,
                    displayOrder: placed.displayOrder,
                    isAvailable: placed.isAvailable,
                    ...flags,
                    concurrencyStamp: placed.concurrencyStamp ?? null,
                  });
                }
                stage = "placed";
                await ensureSizes(productId);
                stage = "sizes";
                await catalogApi.publishMenu(menu.id);
                await queryClient.invalidateQueries({ queryKey: ["catalog", "menus"] });
              },
              8,
              () =>
                stage === "sizes"
                  ? "Your food and its sizes are saved, but putting the menu live did not finish. Press Add and continue again:"
                  : stage === "placed"
                    ? "Your food is on the menu, but its sizes or putting the menu live did not finish. Press Add and continue again — it will not be added twice:"
                  : stage === "food"
                    ? "Your food was saved, but putting it on the menu did not finish. Press Add and continue again — it will not be added twice:"
                    : undefined,
            );
            })();
          }}
        />
      ) : null}

      {step === 8 ? (
        <FinishStep
          slug={store.data?.slug ?? slug}
          onStep={(n) => setStep(n)}
          onOpened={() => clearDraft(draftStorageKey)}
          onGo={() => {
            clearDraft(draftStorageKey);
            navigate("/app", { replace: true });
          }}
        />
      ) : null}
    </div>
  );
}

const EXAMPLE_GROUPS = ["Karahi", "BBQ", "Breads", "Burgers", "Drinks"] as const;

function FirstItemStep({
  currencyLabel,
  busy,
  itemName,
  itemPrice,
  itemGroup,
  itemHasSizes,
  itemHalfPrice,
  itemFullPrice,
  foundItem,
  adoptionState,
  onRetryAdoption,
  errors,
  onItemName,
  onItemPrice,
  onItemGroup,
  onItemHasSizes,
  onItemHalfPrice,
  onItemFullPrice,
  onBack,
  onDone,
}: {
  currencyLabel: string;
  busy: boolean;
  itemName: string;
  itemPrice: string;
  itemGroup: string;
  itemHasSizes: boolean;
  itemHalfPrice: string;
  itemFullPrice: string;
  foundItem: boolean;
  /** Add stays disabled until the unplaced-food read settles, so a
   *  fast tap can never duplicate a food from an earlier attempt. */
  adoptionState: "checking" | "error" | "ready";
  onRetryAdoption: () => void;
  errors: Record<string, string>;
  onItemName: (v: string) => void;
  onItemPrice: (v: string) => void;
  onItemGroup: (v: string) => void;
  onItemHasSizes: (v: boolean) => void;
  onItemHalfPrice: (v: string) => void;
  onItemFullPrice: (v: string) => void;
  onBack: () => void;
  onDone: (skip: boolean) => void;
}) {
  return (
    <section>
      <h1 className="mb-2 text-xl font-semibold">Add your first food item</h1>
      <p className="mb-4 text-muted">Just one to start — you can add the rest of your menu after. On the next step you open your shop with this item on the menu.</p>
      {adoptionState === "checking" ? (
        <p className="mb-4 text-sm text-muted" role="status">
          Checking if you already started a food…
        </p>
      ) : adoptionState === "error" ? (
        <div className="mb-4">
          <ErrorState
            message="We could not check if you already started a food, so adding is paused — adding now could make a duplicate. Please try again."
            onRetry={onRetryAdoption}
          />
        </div>
      ) : null}
      {foundItem ? (
        <p className="mb-4 rounded-control bg-brand-soft px-3 py-2 text-sm font-medium text-brand-deep" role="note">
          We found the food you started last time. Check it below and press Add and continue —
          it will not be added twice.
        </p>
      ) : null}
      <Field label="Item name" htmlFor="obItem" error={errors.obItem}>
        <Input id="obItem" maxLength={160} value={itemName} onChange={(e) => onItemName(e.target.value)} placeholder="e.g. Chicken Burger" />
      </Field>
      <Field
        label="Group"
        htmlFor="obGroup"
        helper="Foods are shown in groups on your menu, like Burgers or Drinks. We filled one in for you — you can change it."
        error={errors.obGroup}
      >
        <Input id="obGroup" maxLength={120} value={itemGroup} onChange={(e) => onItemGroup(e.target.value)} placeholder="e.g. Burgers" />
      </Field>
      {/* Example group chips: tap instead of typing (D3d). */}
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Example groups">
        {EXAMPLE_GROUPS.map((group) => (
          <button
            key={group}
            type="button"
            aria-pressed={itemGroup.trim().toLowerCase() === group.toLowerCase()}
            onClick={() => onItemGroup(group)}
            className={`min-h-touch rounded-control border px-3 py-2 text-sm font-semibold lg:min-h-control ${
              itemGroup.trim().toLowerCase() === group.toLowerCase()
                ? "border-brand bg-brand-soft text-brand-deep"
                : "border-line bg-surface text-ink"
            }`}
          >
            {group}
          </button>
        ))}
      </div>
      <Switch
        checked={itemHasSizes}
        onChange={onItemHasSizes}
        label="This food has sizes, like Half and Full"
      />
      {itemHasSizes ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`Half price (${currencyLabel})`} htmlFor="obHalfPrice" error={errors.obHalfPrice}>
            <Input id="obHalfPrice" type="number" inputMode="decimal" min={0} value={itemHalfPrice} onChange={(e) => onItemHalfPrice(e.target.value)} placeholder="e.g. 1450" />
          </Field>
          <Field label={`Full price (${currencyLabel})`} htmlFor="obFullPrice" error={errors.obFullPrice}>
            <Input id="obFullPrice" type="number" inputMode="decimal" min={0} value={itemFullPrice} onChange={(e) => onItemFullPrice(e.target.value)} placeholder="e.g. 2750" />
          </Field>
        </div>
      ) : (
        <Field label={`Price (${currencyLabel})`} htmlFor="obPrice" error={errors.obPrice}>
          <Input id="obPrice" type="number" inputMode="decimal" min={0} value={itemPrice} onChange={(e) => onItemPrice(e.target.value)} placeholder="e.g. 450" />
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" variant="outline" onClick={onBack}>Back</Button>
        <Button size="lg" variant="ghost" disabled={busy} onClick={() => onDone(true)}>Skip for now</Button>
        <Button
          size="lg"
          className="flex-1"
          disabled={busy || adoptionState !== "ready"}
          onClick={() => onDone(false)}
        >
          {busy ? "Please wait…" : "Add and continue"}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted">
        Saving adds this food to your menu and checks it before putting it live — on the next step you open your shop.
        You can skip this for now, but your shop will not open until your menu has food on it and is live.
      </p>
    </section>
  );
}

/** SubscriptionStatus: Pending=0, Trialing=1, Active=2, PastDue=3,
 *  Suspended=4, Expired=5, Cancelled=6. */
function subscriptionState(status: string | number | undefined): "trial" | "active" | "other" {
  if (status === 1 || status === "Trialing") return "trial";
  if (status === 2 || status === "Active") return "active";
  return "other";
}

/**
 * Step 8 — truthful ready + explicit open (UX-002/008, owner default
 * 2026-12-17). Arriving here never opens the shop by itself, and
 * "ready" is said only when every leg passes: plan on, contacts,
 * main branch complete, menu live with food, shop + main branch open
 * and public. Each missing leg is a card with one action deep-linking
 * to its fixing step; the Open tap itself is offered only when the
 * other legs pass (an Active-but-hidden shop gets the same Open tap,
 * which makes it public).
 */
function FinishStep({
  slug,
  onStep,
  onOpened,
  onGo,
}: {
  slug: string;
  onStep: (step: number) => void;
  onOpened?: () => void;
  onGo: () => void;
}) {
  const queryClient = useQueryClient();
  const gate = usePlanGate();
  const sub = useQuery({ queryKey: ["subscription", "current"], queryFn: subscriptionApi.current, retry: false });
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore });
  const branches = useQuery({ queryKey: ["store", "branches"], queryFn: storeApi.listBranches });
  const branch = mainBranch(branches.data?.items);
  const hours = useQuery({
    queryKey: ["store", "branches", branch?.id, "hours"],
    queryFn: () => storeApi.getHours(branch!.id),
    enabled: !!branch,
    retry: false,
  });
  const deliverySettings = useQuery({
    queryKey: qk.deliverySettings(branch?.id ?? ""),
    queryFn: () => deliveryApi.getSettings(branch!.id),
    enabled: !!branch,
    retry: false,
  });
  const defaultMenu = useQuery({
    queryKey: ["catalog", "menus", "default"],
    queryFn: catalogApi.getDefaultMenu,
    enabled: !!store.data,
    retry: false,
  });
  const menuDetail = useQuery({
    queryKey: ["catalog", "menus", "detail", defaultMenu.data?.id],
    queryFn: () => catalogApi.getMenu(defaultMenu.data!.id),
    enabled: !!defaultMenu.data?.id,
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // D4h printer test (the guided test ORDER needs backend design —
  // CONTRACT-VERIFICATION §4 — and is never faked with a real order).
  const [printBusy, setPrintBusy] = useState(false);
  const [printNote, setPrintNote] = useState<string | null>(null);
  const testPrinter = async () => {
    setPrintBusy(true);
    setPrintNote(null);
    try {
      const [{ printTestReceipt }, { loadPrinterPrefs }] = await Promise.all([
        import("@/features/printing/testPrint"),
        import("@/features/printing/printerPrefs"),
      ]);
      await printTestReceipt(loadPrinterPrefs().receiptWidthMm, {
        storeName: store.data?.name,
        branchName: branch?.name,
      });
      setPrintNote(
        "A test receipt was sent to your printer. If nothing printed, check the printer is on and connected — you can also set printing up later in Settings. This was only a test: no order was made.",
      );
    } catch {
      setPrintNote(
        "The test print could not start on this device. You can set printing up later in Settings — your shop can open without it.",
      );
    } finally {
      setPrintBusy(false);
    }
  };

  const facts: ResumeFacts = {
    hasBusiness: true,
    store: store.data ?? undefined,
    entitled: gate.state === "loading" ? null : gate.entitled,
    branches: branches.data?.items ?? null,
    // A failed read is unknown, never known-missing (MF1): the leg
    // says "We could not check…" with a retry, and ready/Open are
    // never offered on a guess.
    weekly: !branch
      ? []
      : hours.isFetched && !hours.isError
        ? (hours.data?.weekly ?? [])
        : undefined,
    delivery: !branch
      ? null
      : deliverySettings.isFetched && !deliverySettings.isError
        ? (deliverySettings.data ?? null)
        : undefined,
    menu:
      defaultMenu.isError || menuDetail.isError
        ? undefined
        : defaultMenu.isFetched && menuDetail.isFetched && menuDetail.data
          ? { itemCount: menuDetail.data.items.length, isPublished: menuDetail.data.menu.isPublished }
          : undefined,
  };
  const legs = finishLegs(facts);
  const ready = legs.every((leg) => leg.ok);
  const unknownLegs = legs.filter((leg) => leg.unknown);
  const knownMissing = legs.some((leg) => !leg.ok && !leg.unknown && leg.id !== "open");
  const retryChecks = () => {
    void hours.refetch();
    void deliverySettings.refetch();
    void defaultMenu.refetch();
    void menuDetail.refetch();
  };
  const otherLegsOk = legs.filter((leg) => leg.id !== "open").every((leg) => leg.ok);
  const menuLeg = legs.find((leg) => leg.id === "menu")!;
  const shopOpenAlready =
    !!store.data &&
    lifecycleState(store.data.status) === "active" &&
    !!branch &&
    lifecycleState(branch.status) === "active";
  const checking =
    gate.state === "loading" ||
    store.isLoading ||
    branches.isLoading ||
    (!!branch && !hours.isFetched && !hours.isError) ||
    (!!branch && !deliverySettings.isFetched && !deliverySettings.isError) ||
    (!!store.data && !defaultMenu.isFetched && !defaultMenu.isError) ||
    (!!defaultMenu.data && !menuDetail.isFetched && !menuDetail.isError);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["store"] });
    await queryClient.invalidateQueries({ queryKey: ["catalog", "menus"] });
  };

  // Explicit Open: main branch first, then shop, then make it public
  // if it was hidden. Fresh reads first so an already-open part is
  // left alone; a refusal (store.incomplete) is shown verbatim and
  // the shop stays honestly not open.
  const openShop = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const freshBranches = await storeApi.listBranches();
      const main = mainBranch(freshBranches.items);
      // MVP-02: a paused (suspended) branch/store turns back on from
      // here — Step 8 is an exit, never a loop.
      if (main && lifecycleState(main.status) === "draft") {
        await storeApi.branchLifecycle(main.id, "activate");
      } else if (main && isSuspended(main.status)) {
        await storeApi.branchLifecycle(main.id, "reactivate");
      }
      let freshStore = await storeApi.getStore();
      if (lifecycleState(freshStore.status) === "draft") {
        freshStore = await storeApi.lifecycle("activate");
      } else if (isSuspended(freshStore.status)) {
        freshStore = await storeApi.lifecycle("reactivate");
      }
      if (!freshStore.isPublic) {
        await storeApi.updateProfile({
          name: freshStore.name,
          descriptionShort: freshStore.descriptionShort ?? null,
          descriptionFull: freshStore.descriptionFull ?? null,
          phone: freshStore.phone ?? null,
          whatsAppNumber: freshStore.whatsAppNumber ?? null,
          email: freshStore.email ?? null,
          websiteUrl: freshStore.websiteUrl ?? null,
          defaultCurrency: freshStore.defaultCurrency ?? "PKR",
          defaultLocale: freshStore.defaultLocale ?? "en-PK",
          isPublic: true,
          businessType:
            freshStore.businessType == null
              ? null
              : enumIndex(BUSINESS_TYPES, enumName(freshStore.businessType, BUSINESS_TYPES)),
        });
      }
      onOpened?.();
      await refresh();
    } catch (e) {
      setActionError(problemMessage(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const putMenuLive = async () => {
    if (!defaultMenu.data) return;
    setBusy(true);
    setActionError(null);
    try {
      await catalogApi.publishMenu(defaultMenu.data.id);
      await refresh();
    } catch (e) {
      setActionError(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const s = sub.data;
  const subState = s ? subscriptionState(s.status) : null;

  if (store.isError || branches.isError) {
    return (
      <section>
        <ErrorState
          message="We could not load your shop just now, so we cannot say if it is ready. Please try again."
          onRetry={() => {
            void store.refetch();
            void branches.refetch();
          }}
        />
      </section>
    );
  }

  if (checking) {
    return (
      <section className="text-center">
        <h1 className="mb-2 text-xl font-semibold">Checking your shop…</h1>
        <p className="text-muted">One moment — we are checking every step before we call your shop ready.</p>
      </section>
    );
  }

  return (
    <section>
      <div className="text-center">
        {ready ? <PartyPopper className="mx-auto mb-3 h-12 w-12 text-brand" aria-hidden /> : null}
        {ready ? (
          <>
            <h1 className="mb-2 text-xl font-semibold">Your restaurant is ready!</h1>
            <p className="mb-4 text-muted">Your shop is open and your menu is live. Customers can find you at your online menu address:</p>
            <p className="mb-4">
              <a href={`/s/${slug}`} target="_blank" rel="noreferrer" className="break-all text-base font-bold text-brand">
                /s/{slug}
              </a>
            </p>
          </>
        ) : unknownLegs.length > 0 && !knownMissing ? (
          <>
            <h1 className="mb-2 text-xl font-semibold">We could not check your shop</h1>
            <p className="mb-4 text-muted">
              Something did not load, so we cannot say if your shop is ready. Nothing below is
              missing as far as we know — please try again.
            </p>
          </>
        ) : shopOpenAlready && !menuLeg.ok && !menuLeg.unknown ? (
          <>
            <h1 className="mb-2 text-xl font-semibold">Your shop is open, but customers cannot order yet</h1>
            <p className="mb-4 text-muted">
              {menuLeg.detail} Finish the step below, then customers can order at{" "}
              <span className="break-all font-semibold">/s/{slug}</span>.
            </p>
          </>
        ) : (
          <>
            <h1 className="mb-2 text-xl font-semibold">Your shop is set up, but not open yet</h1>
            <p className="mb-4 text-muted">
              Customers cannot order yet. Finish every step below, then open your shop. Your online
              menu address will be <span className="break-all font-semibold">/s/{slug}</span>.
            </p>
          </>
        )}
      </div>
      {actionError ? (
        <div className="mb-4">
          <ErrorState message={actionError} />
        </div>
      ) : null}
      {/* D2b/D2c: shared Checklist is the one readiness truth here;
          once ready (shop open + menu live) it retires and only the
          post-open next actions below remain. */}
      {!ready && otherLegsOk ? (
        <p className="mb-4 rounded-control bg-brand-soft px-3 py-2 text-sm text-ink" role="note">
          Everything is ready. Opening makes your menu visible so customers can order and pay
          cash — nothing is charged online. You can close online ordering any time later.
        </p>
      ) : null}
      {!ready ? (
        <div className="mb-4 rounded-card border border-line bg-surface px-3.5 py-2">
          <ChecklistSummary
            items={legs.map((leg) => ({
              id: leg.id,
              label: leg.title,
              state: leg.ok ? "done" : leg.unknown ? "unknown" : "blocked",
            }))}
            className="pt-1.5"
          />
          <Checklist
            label="What your shop still needs"
            items={legs.map((leg): GuidanceItem => ({
              id: leg.id,
              label: leg.title,
              state: leg.ok ? "done" : leg.unknown ? "unknown" : "blocked",
              consequence:
                !leg.ok && leg.id === "open" && !otherLegsOk
                  ? `${leg.detail} The Open button appears here when every step above is done.`
                  : leg.detail,
              action:
                !leg.ok && leg.actionLabel ? (
                  leg.unknown ? (
                    <Button size="sm" variant="outline" onClick={retryChecks}>
                      Try again
                    </Button>
                  ) : leg.id === "open" ? (
                    otherLegsOk ? (
                      <Button size="sm" disabled={busy} onClick={() => void openShop()}>
                        {busy ? "Please wait…" : "Open my shop"}
                      </Button>
                    ) : undefined
                  ) : leg.id === "menu" && leg.fixStep === null ? (
                    <Button size="sm" disabled={busy} onClick={() => void putMenuLive()}>
                      {busy ? "Please wait…" : leg.actionLabel}
                    </Button>
                  ) : leg.fixStep !== null ? (
                    <Button size="sm" variant="outline" onClick={() => onStep(leg.fixStep!)}>
                      {leg.actionLabel}
                    </Button>
                  ) : undefined
                ) : undefined,
            }))}
          />
        </div>
      ) : null}
      {s && subState === "trial" ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden /> Your free trial is on
          </p>
          <p className="mt-1 text-sm text-muted">
            Plan: {s.planName}
            {s.trialEndsAtUtc ? ` · trial ends ${new Date(s.trialEndsAtUtc).toLocaleDateString("en-PK")}` : ""}
          </p>
          <p className="mt-1 text-sm text-muted">
            When the trial ends, we will ask you to pay for this plan to keep your shop open. See “Plan &amp; bills” any time.
          </p>
        </div>
      ) : s && subState === "active" ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden /> Your plan is on
          </p>
          <p className="mt-1 text-sm text-muted">
            Plan: {s.planName}
            {s.currentPeriodEndsAtUtc ? ` · paid until ${new Date(s.currentPeriodEndsAtUtc).toLocaleDateString("en-PK")}` : ""}
          </p>
        </div>
      ) : null}
      <div className="mb-4 rounded-card border border-line bg-surface p-4">
        <p className="font-semibold">Try your printer (optional)</p>
        <p className="mt-1 text-sm text-muted">
          Print a test receipt to check your printer works. It is only a test — no order is
          made and nothing is charged.
        </p>
        {printNote ? (
          <p className="mt-2 text-sm font-medium text-ink" role="status">{printNote}</p>
        ) : null}
        <Button
          size="lg"
          variant="outline"
          className="mt-3 w-full sm:w-auto"
          disabled={printBusy}
          onClick={() => void testPrinter()}
        >
          {printBusy ? "Please wait…" : "Print a test receipt"}
        </Button>
      </div>
      <div className="mt-4 flex flex-col gap-2">
        {ready ? (
          <a href={`/s/${slug}`} target="_blank" rel="noreferrer" className={buttonClasses({ variant: "outline", className: "w-full" })}>
            See my shop as customers see it
          </a>
        ) : null}
        <Button size="lg" variant={ready ? "primary" : "outline"} className="w-full" onClick={onGo}>
          {ready ? "Go to my restaurant home" : "Finish later — go to home"}
        </Button>
        {!ready && branch ? (
          <Link to={`/app/store/branches/${branch.id}/basics`} className={buttonClasses({ variant: "outline", className: "w-full" })}>
            Finish my branch details
          </Link>
        ) : null}
        <Link to="/pricing" className="text-center text-sm font-semibold text-brand">
          See the plans
        </Link>
      </div>
    </section>
  );
}

/**
 * Plan selection (D-146F, owner directive 2026-12-10): required to
 * complete setup, from the real public catalogue (GET /subscription/plans).
 * Backend mechanics, mirrored exactly:
 *  - No current subscription → POST /subscription/plans with the chosen
 *    published version. The trial is opt-in (D-146F): only ticking the
 *    trial box starts Trialing (no payment now; the first bill comes
 *    when the trial ends). Without that tick (or a plan with no trial)
 *    it starts Pending with an invoice: operations stay
 *    paused until the manual payment (bank / JazzCash / Easypaisa) is
 *    submitted and verified — there is no online payment to invent.
 *  - A current entitled subscription (e.g. an auto-trial from before
 *    D-146F) is kept as-is; choosing a different plan schedules the
 *    change for the next renewal, never mid-period.
 * Continue is enabled only with an entitled plan, because the next steps
 * (branch, menu, opening) are refused by the backend without one.
 */
function PlanStep({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const queryClient = useQueryClient();
  const gate = usePlanGate();
  const plans = useQuery({ queryKey: ["subscription", "plans"], queryFn: subscriptionApi.plans });
  const [cycle, setCycle] = useState(0); // 0 = monthly, 1 = yearly
  const [selected, setSelected] = useState<string | null>(null);
  const [startTrial, setStartTrial] = useState(false); // Trial is opt-in (D-146F): an untouched choice never starts one
  // D1: choosing with the trial unticked is a one-way door (once the
  // Pending subscription exists there is no tick to go back to), so
  // it is confirmed first with a real way back to the tick box.
  const [confirmNoTrial, setConfirmNoTrial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // A submitted payment waiting for checking must never be described
  // as unpaid (UX-005): read the payments, like Plan & bills does.
  const payments = useQuery({
    queryKey: ["subscription", "payments"],
    queryFn: subscriptionApi.payments,
    enabled: gate.state === "pending-payment",
    retry: false,
  });
  const pendingPayment = (payments.data ?? [])
    .filter((pay) => isPendingReview(pay.status))
    .sort((a, b) => b.submittedAtUtc.localeCompare(a.submittedAtUtc))[0];
  const paymentsKnown = payments.isFetched && !payments.isError;

  const purchasable = sortPlansStartHereFirst((plans.data ?? []).filter((p) => p.publishedVersionId));
  const current = gate.subscription;
  // Choosing is only possible with NO subscription (POST /subscription/plans
  // refuses when one exists) or changing at renewal from an entitled one
  // (plan-change refuses Pending/Suspended/ended rows). Offering "Change to
  // X" for an unpaid/paused plan promised what the backend always refuses.
  const canChoose = !current || gate.entitled;
  const chosen = purchasable.find((p) => p.publishedVersionId === selected) ?? null;
  // The plan already chosen (Pending): its trial length from the same
  // catalogue, so copy can tell "plan has no trial" apart from
  // "trial exists but was not ticked" (D1).
  const currentPlanTrialDays = current
    ? (purchasable.find((p) => p.id === current.planId)?.trialDays ?? null)
    : null;
  const isCurrentChoice = !!chosen && !!current && chosen.id === current.planId;

  const choose = async () => {
    if (!chosen?.publishedVersionId) return;
    setBusy(true);
    setErr(null);
    setNotice(null);
    try {
      if (!current) {
        const created = await subscriptionApi.choosePlan(chosen.publishedVersionId, cycle, startTrial);
        if (created.trialAlreadyUsed) {
          setNotice(
            planPriceForCycle(chosen, cycle) === 0
              ? "Your shop already had its free trial, so there is no trial this time. This plan has no plan price, so no payment is due for the plan."
              : "Your shop already had its free trial, so there is no trial this time — your shop opens after your payment is checked and confirmed under “Plan & bills”.",
          );
        }
      } else if (!isCurrentChoice) {
        await subscriptionApi.planChange(chosen.publishedVersionId, cycle, null);
        setNotice(
          `Done. ${chosen.name} will start when your current plan period ends. Until then your shop keeps its current plan.`,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["subscription", "current"] });
      gate.refetch();
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h1 className="mb-2 text-xl font-semibold">Choose your plan</h1>
      <p className="mb-4 text-muted">
        Your shop needs a plan before it can open: the plan decides your branches, your menu and
        how customers can order. Nothing is charged online — when payment is due, you pay by bank
        transfer, JazzCash or Easypaisa and we confirm it.
      </p>
      {current && gate.entitled ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden />{" "}
            {subscriptionState(current.status) === "trial"
              ? `Your free trial is on: ${current.planName}`
              : `Your plan is on: ${current.planName}`}
          </p>
          <p className="mt-1 text-sm text-muted">
            {subscriptionState(current.status) === "trial" && current.trialEndsAtUtc
              ? `Your trial ends ${new Date(current.trialEndsAtUtc).toLocaleDateString("en-PK")}. `
              : ""}
            You can continue with this plan, or pick a different one below — a different plan
            starts when the current period ends.
          </p>
        </div>
      ) : current && !gate.entitled && gate.state !== "pending-payment" ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          <p className="font-semibold">Your plan ({current.planName}) is not on right now</p>
          <p className="mt-1 text-sm text-muted">
            {gate.state === "suspended"
              ? "Your plan is paused, so your shop cannot open yet. Please contact support, or see “Plan & bills”."
              : "Your plan has ended. Renew it under “Plan & bills” to open your shop — a new plan cannot be picked here while this one is on your account."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/app/subscription">
              <Button size="lg">Go to Plan &amp; bills</Button>
            </Link>
            <Button size="lg" variant="outline" onClick={() => gate.refetch()}>
              Check again
            </Button>
          </div>
        </div>
      ) : gate.state === "pending-payment" && current ? (
        <div className="mb-4 rounded-card border border-line bg-surface p-4">
          {pendingPayment ? (
            <>
              <p className="font-semibold">Payment waiting for checking</p>
              <p className="mt-1 text-sm text-muted">
                We received your payment of {money(pendingPayment.amount, pendingPayment.currency)}
                {pendingPayment.reference ? (
                  <>
                    {" "}
                    (reference <span className="break-all">{pendingPayment.reference}</span>)
                  </>
                ) : null}{" "}
                for{" "}
                {current.planName}. It is waiting for checking — please do not pay again. Your shop
                opens when the payment is confirmed.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => {
                    gate.refetch();
                    void payments.refetch();
                  }}
                >
                  Check again
                </Button>
                <Link to="/app/subscription">
                  <Button size="lg" variant="ghost">See it in Plan &amp; bills</Button>
                </Link>
              </div>
            </>
          ) : paymentsKnown ? (
            <>
              <p className="font-semibold">You chose {current.planName} — payment is still needed</p>
              <p className="mt-1 text-sm text-muted">
                {current.trialAlreadyUsed
                  ? "Your shop already had its free trial, so there is no trial this time. Your shop opens after your payment is checked and confirmed. Pay under “Plan & bills”, then come back here."
                  : currentPlanTrialDays != null && currentPlanTrialDays > 0
                    ? `This plan has a free ${currentPlanTrialDays}-day trial, but it was not ticked when you chose the plan, so no trial started. Your shop opens after your payment is checked and confirmed. Pay under “Plan & bills”, then come back here — or, if you wanted the free trial, contact support before you pay.`
                    : currentPlanTrialDays === 0
                      ? "This plan has no free trial, so your shop opens after your payment is checked and confirmed. Pay under “Plan & bills”, then come back here."
                      : "No free trial is running on this choice, so your shop opens after your payment is checked and confirmed. Pay under “Plan & bills”, then come back here."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link to="/app/subscription">
                  <Button size="lg">See how to pay</Button>
                </Link>
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => {
                    gate.refetch();
                    void payments.refetch();
                  }}
                >
                  I paid — check again
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="font-semibold">You chose {current.planName} — waiting for payment confirmation</p>
              <p className="mt-1 text-sm text-muted">
                Your shop opens after your payment is checked and confirmed. If you have already
                paid, please do not pay again — check again in a little while, or see “Plan &amp;
                bills”.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => {
                    gate.refetch();
                    void payments.refetch();
                  }}
                >
                  Check again
                </Button>
                <Link to="/app/subscription">
                  <Button size="lg" variant="ghost">Go to Plan &amp; bills</Button>
                </Link>
              </div>
            </>
          )}
        </div>
      ) : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
        </div>
      ) : null}
      {notice ? (
        <div className="mb-4">
          <SuccessNote>{notice}</SuccessNote>
        </div>
      ) : null}
      {plans.isLoading ? (
        <p className="text-muted">Loading plans…</p>
      ) : plans.isError ? (
        <ErrorState
          message="We could not load the plans. Please check your connection and try again."
          onRetry={() => void plans.refetch()}
        />
      ) : purchasable.length === 0 ? (
        <ErrorState message="No plan is available to choose just now. Please try again later, or contact support." />
      ) : (
        <>
          <div className="mb-4 flex gap-2" role="group" aria-label="Pay monthly or yearly">
            <Button
              variant={cycle === 0 ? "primary" : "outline"}
              aria-pressed={cycle === 0}
              onClick={() => setCycle(0)}
            >
              Pay monthly
            </Button>
            <Button
              variant={cycle === 1 ? "primary" : "outline"}
              aria-pressed={cycle === 1}
              onClick={() => setCycle(1)}
            >
              Pay yearly
            </Button>
          </div>
          <div className="flex flex-col gap-3" role="radiogroup" aria-label="Plans">
            {purchasable.map((plan) => {
              const price = planPriceForCycle(plan, cycle);
              const isSelected = selected === plan.publishedVersionId;
              const trialDays = plan.trialDays ?? 0;
              return (
                <button
                  key={plan.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelected(plan.publishedVersionId ?? null)}
                  className={`rounded-card border p-4 text-start ${
                    isSelected ? "border-brand bg-brand-soft" : "border-line bg-surface"
                  }`}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-base font-semibold">
                      {plan.name}
                      {plan.recommended ? (
                        <span className="ms-2 rounded-badge bg-brand px-2 py-0.5 text-xs font-bold text-on-brand">
                          Recommended
                        </span>
                      ) : null}
                      {current && plan.id === current.planId ? (
                        <span className="ms-2 text-sm font-semibold text-brand">Your plan now</span>
                      ) : null}
                    </span>
                    <span className="font-semibold">
                      {price == null ? "" : `${money(price, plan.currency)} / ${cycle === 1 ? "year" : "month"}`}
                    </span>
                  </span>
                  {plan.description ? (
                    <span className="mt-1 block text-sm text-muted">{plan.description}</span>
                  ) : null}
                  {isStartHerePlan(plan.entitlements) ? (
                    <span className="mt-1 block text-sm font-medium text-brand-deep">{START_HERE_LINE}</span>
                  ) : null}
                  {planCommissionLine(plan.commissionRatePercent) ? (
                    <span className="mt-1 block text-sm font-medium">
                      {planCommissionLine(plan.commissionRatePercent)}
                    </span>
                  ) : null}
                  <span className="mt-1 block text-sm font-medium">
                    {trialDays > 0 && current?.trialAlreadyUsed
                      ? price === 0
                        ? "Your shop already had its free trial, so there is no trial this time. No plan price, so no payment is due for the plan."
                        : `Your shop already had its free trial, so payment is due first: ${money(price, plan.currency)} every ${cycle === 1 ? "year" : "month"}, starting when we confirm your payment.`
                      : trialDays > 0 && current
                        ? // A subscription already exists: no tick box is
                          // offered on this screen, so never say "tick below".
                          `Free trial: ${trialDays} days on this plan (once per shop). It starts only when it is ticked while choosing the plan.`
                        : trialDays > 0
                          ? `${price === 0 ? `You can tick below to start free for ${trialDays} days first — no payment now. After that, no plan price.` : `You can tick below to start free for ${trialDays} days first — no payment now. After that, ${money(price, plan.currency)} every ${cycle === 1 ? "year" : "month"}.`}${trialCommissionLine(plan.commissionRatePercent) ? ` ${trialCommissionLine(plan.commissionRatePercent)}` : ""}`
                        : price === 0
                          ? "No free trial and no plan price, so no payment is due for the plan."
                          : "No free trial — your shop opens after your first payment is confirmed."}
                  </span>
                  {/* Ways to order, stated plainly on the card
                      (UX-007) — the owner must never first learn a
                      channel is missing from a refused save at
                      Step 6. Absent from the plan's list = not in
                      the plan, exactly like the backend gate. */}
                  {(() => {
                    const summary = planChannelSummary(plan.entitlements);
                    if (!summary.known)
                      return (
                        <span className="mt-2 block text-sm text-muted">
                          Ways customers can order are not listed for this plan yet.
                        </span>
                      );
                    return (
                      <span className="mt-2 block text-sm">
                        {summary.included.length > 0 ? (
                          <span className="font-medium">
                            Customers can order by: {summary.included.join(", ")}.
                          </span>
                        ) : (
                          <span className="font-medium text-warning">
                            No way for customers to order is in this plan yet.
                          </span>
                        )}
                        {summary.notIncluded.length > 0 && summary.included.length > 0 ? (
                          <span className="text-muted">
                            {" "}
                            Not in this plan: {summary.notIncluded.join(", ")}.
                          </span>
                        ) : null}
                      </span>
                    );
                  })()}
                  {plan.entitlements && plan.entitlements.length > 0 ? (
                    <span className="mt-2 block text-sm text-muted">
                      {plan.entitlements
                        // Channels are stated above in plain words;
                        // repeating their keys here would only bury it.
                        .filter((e) => !CHANNELS.some((c) => c.featureKey === e.featureKey))
                        .map((e) => {
                          const v = entitlementView(e);
                          return v.state === "included" ? v.label : `${v.label}: ${v.text}`;
                        })
                        .join(" · ")}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </>
      )}
      {chosen && !current && (chosen.trialDays ?? 0) > 0 ? (
        <label className="mt-4 flex min-h-touch items-center gap-2 text-base">
          <input type="checkbox" checked={startTrial} onChange={(e) => setStartTrial(e.target.checked)} />
          Start my free {chosen.trialDays}-day trial now (no payment today)
        </label>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button size="lg" variant="outline" onClick={onBack}>
          Back
        </Button>
        {chosen && !isCurrentChoice && canChoose ? (
          <Button
            size="lg"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (!current && !startTrial && (chosen.trialDays ?? 0) > 0)
                setConfirmNoTrial(true);
              else void choose();
            }}
          >
            {busy
              ? "Please wait…"
              : current
                ? `Change to ${chosen.name} at renewal`
                : `Choose ${chosen.name}`}
          </Button>
        ) : null}
        <Button
          size="lg"
          className="flex-1"
          disabled={!gate.entitled}
          onClick={onDone}
        >
          Continue
        </Button>
      </div>
      {!gate.entitled ? (
        <p className="mt-2 text-sm text-muted">
          {gate.state === "pending-payment"
            ? "Continue opens when your payment is confirmed."
            : canChoose
              ? "Choose a plan above to continue. Without a plan, your branch, menu and shop opening stay paused."
              : "Continue opens when your plan is on again. Without a plan, your branch, menu and shop opening stay paused."}
        </p>
      ) : null}
      <Dialog
        open={confirmNoTrial && !!chosen}
        onClose={() => setConfirmNoTrial(false)}
        title="Start without the free trial?"
        size="sm"
        footer={
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => {
                // Way back to the tick: close and tick it, so the box
                // below visibly shows the choice just made. Nothing
                // is chosen until they tap Choose again.
                setConfirmNoTrial(false);
                setStartTrial(true);
              }}
            >
              Go back — tick the free trial
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setConfirmNoTrial(false);
                void choose();
              }}
            >
              Continue without trial
            </Button>
          </div>
        }
      >
        <p className="text-sm leading-snug text-ink">
          {chosen
            ? `You have not ticked the free trial. ${chosen.name} can start free for ${chosen.trialDays} days first (once per shop, no payment today) if you tick the box. If you continue without ticking, no trial starts and your shop opens only after your payment is checked and confirmed — the tick cannot be added afterwards.`
            : ""}
        </p>
      </Dialog>
    </section>
  );
}

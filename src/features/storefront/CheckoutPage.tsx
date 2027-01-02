import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useShopRoute } from "./shopRoute";
import { shopPagePath } from "./shopLinks";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Banknote,
  Bike,
  Check,
  CheckCircle2,
  ClipboardList,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  ReceiptText,
  ShoppingBag,
  ShoppingBasket,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTimers } from "@/lib/useTimers";
import { Input, Textarea } from "@/components/ui/input";
import { BackIcon, Field, problemMessage } from "@/components/shared";
import { SHOP_CARD_CLASS } from "./shopCard";
import { ApiProblem } from "@/lib/api/problem";
import { useServerDown } from "@/lib/api/useServerDown";
import { money } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { cn } from "@/lib/utils";
import { getMenu, getOrderStatus, getProfile, placeOrder, firstPaintRetry } from "./api";
import { getPublicCustomerPolicy } from "./customerPolicies";
import { orderStatusPath, stashOrderAccess, stashedAccessToken, stashedOrderPhone } from "./orderAccess";
import { LocationGate } from "./LocationGate";
import { loadLocation, saveLocation } from "./location";
import { visibleRefetchInterval } from "@/lib/polling";
import {
  closeWhatsAppWindow,
  hasOrderWhatsApp,
  openWhatsAppForPlacedOrder,
  preOpenWhatsAppWindow,
  type WhatsAppHandoffState,
} from "./whatsappHandoff";
import { journeyHeaderStyle, ShopCoverStrip, ShopJourneyFooter, shopLookOf, shopLookRootProps } from "./shopLook";
import { ShopLogo, statusLineOf, telHref } from "./shopInfo";
import { BranchSwitchCartBanner, CartProvider, useCart, coveringBranch, dealComponentsLine, distanceKm, estimateTotals, insideAnyDeliveryZone, lineDisplayPrice, lineUnitDisplayPrice, menuItemForCartLine, moveCartToBranch, noteBranchSwitchCart, pointInPolygon, replaceCartLine, repriceLines, toPublicOrderLines, type CartLine } from "./cart";
import { ItemSheet, CheckoutSteps } from "./components";
import { ShopBottomNav } from "./BottomNav";
import { storedCartCount } from "./cart";
import { ORDER_STATUS } from "@/lib/enums";
import { enumName } from "@/lib/utils";
import { requestCurrentPosition } from "@/lib/geolocation";
import {
  channelName,
  closedReason,
  deliveryUnavailableReason,
  pickupUnavailableReason,
  isBranchClosed,
  isValidPkMobile,
  loadChoice,
  orderTypeLabel,
  orderTypeNumber,
  resolveBranch,
  saveChoice,
  unavailableLines,
  type OrderChoice,
} from "./orderType";
import type { PublicBranch, PublicOrderRequest, StoreProfile } from "./types";
import { clearGuestDetails, loadGuestDetails, saveGuestDetails } from "./guestDetails";

const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

/* One card language for the whole customer journey, built only from the
   token utilities .sf-root remaps to the shop's published colours, so the
   pages match the storefront whatever shared CSS the menu lane adds. */
const RADIO_CARD =
  "flex min-h-[64px] cursor-pointer items-center gap-3 rounded-card border-2 px-4 py-3 transition focus-within:[outline:3px_solid_var(--focus-ring)] focus-within:outline-offset-2 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100";

const ORDER_TYPE_TAKEAWAY = 0;
const ORDER_TYPE_DELIVERY = 2;
/** No fulfilment type chosen yet (both offered, none carried in from the
 *  storefront): nothing is preselected, so "please choose" is true. */
const ORDER_TYPE_UNCHOSEN = -1;

/** E-07 confirmation snapshot: exactly what the backend accepted
 *  (order number + status from its response; type, lines, payment
 *  and the total its expectedTotal guard validated). Kept in
 *  sessionStorage (this tab only, no address) so refreshing the
 *  confirmation still shows the complete order; the durable
 *  refresh-safe carrier is the S-01 token link to the status page,
 *  whose receipt is the server's own record.
 *  Round-4 P1-3 (shared-device safe): bound to the branch it was
 *  placed at, expires after 2 hours, cleared when a new cart/order
 *  starts, and a restore is labelled "your last order" with its
 *  LIVE status re-fetched — never a frozen "Waiting" presented as
 *  current after the order finished. Legacy snapshots without
 *  branch/placedAt are discarded, not trusted. */
interface PlacedSnapshot {
  orderNumber: string;
  status: number | string;
  orderType: number;
  lines: CartLine[];
  total: number;
  currency: string | null;
  paymentIntent: number | null;
  branchName: string | null;
  branchCode: string | null;
  placedAt: number;
}
const PLACED_SNAPSHOT_TTL_MS = 2 * 60 * 60 * 1000;
const placedSnapshotKey = (slug: string) => `dk.placedOrder.${slug}`;
function clearPlacedSnapshot(slug: string): void {
  try {
    sessionStorage.removeItem(placedSnapshotKey(slug));
  } catch {
    /* storage blocked — nothing saved to clear */
  }
}
function loadPlacedSnapshot(slug: string, branchCode: string | null): PlacedSnapshot | null {
  try {
    const raw = sessionStorage.getItem(placedSnapshotKey(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlacedSnapshot>;
    const fresh =
      typeof parsed.placedAt === "number" &&
      Number.isFinite(parsed.placedAt) &&
      Date.now() - parsed.placedAt >= -5 * 60 * 1000 &&
      Date.now() - parsed.placedAt <= PLACED_SNAPSHOT_TTL_MS;
    if (
      typeof parsed.orderNumber !== "string" ||
      !Array.isArray(parsed.lines) ||
      !fresh ||
      (parsed.branchCode ?? null) !== branchCode
    ) {
      // Expired / legacy / another branch's snapshot: expired and
      // legacy records are removed so they can never resurrect;
      // another branch's fresh record stays for that branch only.
      if (!fresh || typeof parsed.orderNumber !== "string" || !Array.isArray(parsed.lines))
        clearPlacedSnapshot(slug);
      return null;
    }
    return parsed as PlacedSnapshot;
  } catch {
    return null;
  }
}
/** Plain status words for the confirmation (never a raw enum name). */
function placedStatusText(status: number | string): string {
  switch (enumName(status, ORDER_STATUS)) {
    case "PendingConfirmation": return "Waiting — the shop has your order";
    case "Confirmed": return "Accepted — the shop said yes";
    case "Preparing": return "Your food is being made";
    case "Ready": return "Ready";
    case "Completed": return "Done — order finished";
    case "Rejected": return "The shop could not take this order";
    case "Cancelled": return "This order was cancelled";
    default: return enumName(status, ORDER_STATUS);
  }
}
function savePlacedSnapshot(slug: string, snapshot: PlacedSnapshot): void {
  try {
    sessionStorage.setItem(placedSnapshotKey(slug), JSON.stringify(snapshot));
  } catch {
    /* storage blocked — confirmation still shows for this visit */
  }
}

/** Q-13i (L9-24): checkout draft — form + pin survive a refresh /
 *  tab reclaim. sessionStorage only (this tab), per slug+branch,
 *  shape-validated on load, cleared the moment the order is placed.
 *  Device-local like the cart; the remember-details opt-in still
 *  governs anything kept beyond this tab. */
interface CheckoutDraft {
  values: Partial<FormValues>;
  coords: { lat: number; lng: number } | null;
  paymentIntent: number | null;
}
const checkoutDraftKey = (slug: string, branchCode?: string | null) =>
  `dk.checkoutDraft.${slug}.${branchCode || "default"}`;
function loadCheckoutDraft(slug: string, branchCode?: string | null): CheckoutDraft | null {
  try {
    const raw = sessionStorage.getItem(checkoutDraftKey(slug, branchCode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CheckoutDraft>;
    if (!parsed || typeof parsed !== "object" || !parsed.values || typeof parsed.values !== "object")
      return null;
    const v = parsed.values as Record<string, unknown>;
    const str = (x: unknown, max: number) =>
      typeof x === "string" ? x.slice(0, max) : undefined;
    const coords =
      parsed.coords &&
      Number.isFinite(parsed.coords.lat) && Number.isFinite(parsed.coords.lng) &&
      Math.abs(parsed.coords.lat) <= 90 && Math.abs(parsed.coords.lng) <= 180
        ? { lat: parsed.coords.lat, lng: parsed.coords.lng }
        : null;
    return {
      values: {
        customerName: str(v.customerName, 160),
        customerPhone: str(v.customerPhone, 32),
        orderType:
          v.orderType === ORDER_TYPE_DELIVERY || v.orderType === ORDER_TYPE_TAKEAWAY
            ? v.orderType
            : undefined,
        deliveryAddress: str(v.deliveryAddress, 1000),
        deliveryInstructions: str(v.deliveryInstructions, 1000),
        notes: str(v.notes, 1000),
      },
      coords,
      paymentIntent:
        parsed.paymentIntent === 0 || parsed.paymentIntent === 1
          ? parsed.paymentIntent
          : null,
    };
  } catch {
    return null;
  }
}
function saveCheckoutDraft(slug: string, branchCode: string | null | undefined, draft: CheckoutDraft): void {
  try {
    sessionStorage.setItem(checkoutDraftKey(slug, branchCode), JSON.stringify(draft));
  } catch {
    /* storage blocked — checkout still works for this visit */
  }
}
function clearCheckoutDraft(slug: string, branchCode?: string | null): void {
  try {
    sessionStorage.removeItem(checkoutDraftKey(slug, branchCode));
  } catch {
    /* nothing saved to clear */
  }
}

interface FormValues {
  customerName: string;
  customerPhone: string;
  orderType: number;
  deliveryAddress?: string;
  deliveryInstructions?: string;
  notes?: string;
}

function CheckoutForm({
  slug,
  profile,
  branch,
  allBranches,
  initialChoice,
}: {
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
  allBranches?: PublicBranch[];
  initialChoice: OrderChoice | null;
}) {
  const { base } = useShopRoute();
  const cart = useCart();
  const queryClient = useQueryClient();
  const termsQuery = useQuery({
    queryKey: ["public", "customer-policy", slug, "OrderingTerms"],
    queryFn: ({ signal }) => getPublicCustomerPolicy(slug, "OrderingTerms", signal),
    retry: firstPaintRetry,
    // Consent freshness: refetch when the customer returns to the tab
    // (and again on the place attempt, in onSubmit) so a republish or
    // unpublish mid-checkout is seen here, not only refused by the
    // server. The hash is the consent identity.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const termsRequired = !!termsQuery.data;
  const termsMissing = termsQuery.error instanceof ApiProblem && termsQuery.error.status === 404;
  const termsCheckFailed = termsQuery.isError && !termsMissing;
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsChecking, setTermsChecking] = useState(false);
  useEffect(() => { setTermsAccepted(false); }, [termsQuery.data?.contentSha256]);
  // Privacy Policy parity: readable at checkout whenever the shop
  // published one, even when no Ordering Terms are published. There
  // is no privacy checkbox — only the terms agreement gates placing.
  // A privacy load failure never blocks the order; the link stands.
  const privacyPublished = profile.hasPublishedPrivacyPolicy === true;
  const privacyQuery = useQuery({
    queryKey: ["public", "customer-policy", slug, "PrivacyPolicy"],
    queryFn: ({ signal }) => getPublicCustomerPolicy(slug, "PrivacyPolicy", signal),
    enabled: privacyPublished,
    retry: firstPaintRetry,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  // Q-13i: a same-tab draft (refresh mid-checkout) wins over the
  // remembered guest details — it is what the customer last typed.
  const [draft] = useState(() => loadCheckoutDraft(slug, branch?.code));
  // Refresh-safe confirmation (E-07): a same-tab reload after placing
  // restores the snapshot instead of an empty-cart dead end. A cart
  // with new items means a new order is being built — the old
  // confirmation never hijacks it.
  const [restoredSnapshot] = useState<PlacedSnapshot | null>(() =>
    cart.lines.length === 0 ? loadPlacedSnapshot(slug, branch?.code ?? null) : null,
  );
  // P1-3: a restored snapshot's status is re-fetched live (phone +
  // S-01 token stash); until/unless that answers it is labelled
  // "status when placed", never presented as current.
  const [liveStatusKnown, setLiveStatusKnown] = useState(false);
  const liveFetchRef = useRef(false);
  useEffect(() => {
    if (!restoredSnapshot || liveFetchRef.current) return;
    liveFetchRef.current = true;
    const phone = stashedOrderPhone(slug, restoredSnapshot.orderNumber);
    const token = stashedAccessToken(slug, restoredSnapshot.orderNumber);
    if (!phone || !token) return;
    void getOrderStatus(slug, restoredSnapshot.orderNumber, phone, token)
      .then((res) => {
        setLiveStatusKnown(true);
        setPlacedSnapshot((prev) => {
          if (!prev || prev.orderNumber !== restoredSnapshot.orderNumber) return prev;
          const next = { ...prev, status: res.status };
          // Persist the live status WITHOUT extending the expiry.
          savePlacedSnapshot(slug, next);
          return next;
        });
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // P1-3: building a new cart clears the old confirmation, so it
  // cannot resurrect when that cart is later emptied. (Placement
  // saves its own snapshot after the cart clears.)
  const cartLineCount = cart.lines.length;
  useEffect(() => {
    if (cartLineCount > 0) clearPlacedSnapshot(slug);
  }, [cartLineCount, slug]);
  const [placedSnapshot, setPlacedSnapshot] = useState<PlacedSnapshot | null>(restoredSnapshot);
  const [placedNumber, setPlacedNumber] = useState<string | null>(
    restoredSnapshot?.orderNumber ?? null,
  );
  const [placedPhone, setPlacedPhone] = useState(() =>
    restoredSnapshot ? stashedOrderPhone(slug, restoredSnapshot.orderNumber) : "",
  );
  // S-01: the per-order access token from the placement response —
  // the credential (with the phone) for status/receipt/cancel and the
  // WhatsApp link. Carried in the order link's fragment, never a URL
  // path/query.
  const [placedAccessToken, setPlacedAccessToken] = useState<string | null>(() =>
    restoredSnapshot ? stashedAccessToken(slug, restoredSnapshot.orderNumber) : null,
  );
  // E-14: cart "Change" at checkout reopens the item sheet prefilled.
  const [editingLine, setEditingLine] = useState<CartLine | null>(null);
  const [waState, setWaState] = useState<WhatsAppHandoffState>("idle");
  // Pre-opened WhatsApp window for the in-flight placement (§5.3): opened
  // synchronously in the tap handler, navigated only after the order is
  // saved, closed if placement fails.
  const waWindowRef = useRef<{ attempted: boolean; win: Window | null }>({
    attempted: false,
    win: null,
  });
  const [mapOpen, setMapOpen] = useState(false);
  // Synchronous double-tap guard: mutation.isPending only flips after a
  // render, so two fast taps could both reach onSubmit. One placement
  // attempt at a time; identical retries still reuse the idempotency key.
  const submittingRef = useRef(false);
  // L1: WhatsApp retry double-tap guard is a ref, like placement — the
  // waState check alone flips only after a render.
  const waRetryRef = useRef(false);
  const [mapSeed, setMapSeed] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(() => {
    // This visit's draft pin wins; else the pin saved with the guest
    // details from an earlier order.
    if (draft?.coords) return draft.coords;
    const saved = loadGuestDetails(slug);
    return saved?.latitude != null && saved?.longitude != null
      ? { lat: saved.latitude, lng: saved.longitude }
      : null;
  });
  const [locNote, setLocNote] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  // S-6: one idempotency key per attempt CONTENT. Retrying the identical
  // order reuses the key (safe); editing cart/name/phone after a failed or
  // lost attempt mints a new key instead of idempotency_conflict.
  const idemRef = useRef<{ key: string; fingerprint: string } | null>(null);
  const [priceNote, setPriceNote] = useState<string | null>(null);
  const [lineAnnouncement, setLineAnnouncement] = useState("");
  const schedule = useTimers();
  const removeLineWithFocus = (line: CartLine, index: number) => {
    setPriceNote(null);
    cart.remove(line.key);
    setLineAnnouncement(`${line.name} removed from your order.`);
    schedule(() => {
      const items = document.querySelectorAll<HTMLElement>("[data-checkout-line]");
      const target =
        items[Math.min(index, items.length - 1)]?.querySelector<HTMLElement>("[data-remove-line]") ??
        document.getElementById("checkout-summary-heading");
      if (target && !target.hasAttribute("tabindex") && target.tagName === "H2")
        target.setAttribute("tabindex", "-1");
      target?.focus();
    }, 0);
  };
  // Total of the last orders.price_changed refusal. A second refusal at
  // the SAME total means the refetched menu did not change anything —
  // claiming "prices updated, check the new total" then loops forever
  // (live-found: every order refused while the total never moved).
  const lastPriceChangedTotal = useRef<number | null>(null);

  const channels = branch?.channels;
  // E-03/E-04: never advertise a type placement will always refuse —
  // COD off / no live delivery area / counter cash off compose into
  // the verdict here, with the plain reason shown below.
  const deliveryReason = deliveryUnavailableReason(branch);
  const pickupReason = pickupUnavailableReason(branch);
  const canTakeaway = (channels?.takeaway ?? false) && !pickupReason;
  const canDelivery = (channels?.delivery ?? false) && !deliveryReason;
  const closed = isBranchClosed(branch);
  // The type chosen on the storefront (popup/pill) carries through; the
  // customer can still change it here, and the change is remembered.
  const preferredType = initialChoice ? orderTypeNumber(initialChoice) : null;
  // Browse-first consistency: when both types are offered and no valid
  // choice was carried in, preselect NOTHING — the customer chooses, and
  // the place-order button says why it waits until they do. A single
  // offered type needs no choice and is selected for them.
  const defaultType =
    preferredType === ORDER_TYPE_DELIVERY && canDelivery
      ? ORDER_TYPE_DELIVERY
      : preferredType === ORDER_TYPE_TAKEAWAY && canTakeaway
        ? ORDER_TYPE_TAKEAWAY
        : canDelivery && canTakeaway
          ? ORDER_TYPE_UNCHOSEN
          : canTakeaway
            ? ORDER_TYPE_TAKEAWAY
            : canDelivery
              ? ORDER_TYPE_DELIVERY
              : ORDER_TYPE_UNCHOSEN;

  const schema = useMemo(
    () =>
      z
        .object({
          customerName: z.string().trim().min(1, "Please write your name").max(160, "That name is too long"),
          customerPhone: z
            .string()
            .trim()
            .refine(isValidPkMobile, "Please write a Pakistani mobile number, for example 0300 1234567"),
          // Radio groups: react-hook-form's valueAsNumber is NOT applied
          // to radio inputs, so a customer who taps a fulfilment/payment
          // option submits the string "0"/"2" — z.number() then failed
          // silently (no error UI exists for these two fields) and the
          // order could never be placed. Coerce instead (found by the
          // completion-program Playwright battery, 2026-12-10).
          // Zod 4 types coerce input as unknown; <number> pins the form's
          // input type while runtime still coerces the radio string.
          orderType: z.coerce
            .number<number>()
            .refine(
              (v) => v === ORDER_TYPE_TAKEAWAY || v === ORDER_TYPE_DELIVERY,
              "Please choose delivery or pickup",
            ),
          deliveryAddress: z.string().max(1000, "That address is too long").optional(),
          deliveryInstructions: z.string().max(1000, "That is too long").optional(),
          notes: z.string().max(1000, "That is too long").optional(),
        })
        .superRefine((v, ctx) => {
          if (v.orderType === ORDER_TYPE_DELIVERY && !v.deliveryAddress?.trim()) {
            ctx.addIssue({
              code: "custom",
              path: ["deliveryAddress"],
              message: "Please write your delivery address so the rider can find you",
            });
          }
        }),
    [],
  );

  // Returning guest: name/phone/address remembered on this device only
  // (per store slug), prefilled and editable; same validation as typed.
  const [savedGuest, setSavedGuest] = useState(() => loadGuestDetails(slug));
  // Privacy opt-in (shared phones): details are saved ONLY when this box
  // is ticked. Unchecked by default; ticked on load only when details
  // are already saved on this phone, so unticking visibly removes them.
  const [rememberDetails, setRememberDetails] = useState(() => savedGuest !== null);
  const {
    register,
    handleSubmit,
    watch,
    getValues,
    setFocus,
    setValue,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      customerName: draft?.values.customerName ?? savedGuest?.name ?? "",
      customerPhone: draft?.values.customerPhone ?? savedGuest?.phone ?? "",
      deliveryAddress: draft?.values.deliveryAddress ?? savedGuest?.address ?? "",
      deliveryInstructions: draft?.values.deliveryInstructions ?? "",
      notes: draft?.values.notes ?? "",
      // Q-13 review fix: an explicit choice carried into checkout
      // (type= in the link / the location-gate method) wins over the
      // refresh draft's orderType — the draft restores what was
      // typed, it never silently re-decides delivery vs pickup
      // against the choice the customer just made. With no explicit
      // choice the draft's type still restores.
      orderType: initialChoice ? defaultType : draft?.values.orderType ?? defaultType,
    },
  });
  const forgetGuest = () => {
    clearGuestDetails(slug);
    clearCheckoutDraft(slug, branch?.code);
    setSavedGuest(null);
    setRememberDetails(false);
    setValue("customerName", "");
    setValue("customerPhone", "");
    setValue("deliveryAddress", "");
  };

  // ROOT CAUSE FIX (2026-12-11): RHF stores the tapped radio's value as
  // the STRING "2"/"0" (valueAsNumber is not applied to radios). The old
  // strict `watch("orderType") === 2` was therefore false exactly when
  // the customer tapped Delivery — the address block never rendered,
  // payment options/fee/channel menu stayed on pickup, and submit failed
  // validation on the hidden address field with no visible error and no
  // request. Coerce ONCE here; every comparison below (highlight,
  // payment options, channel menu, fee, location rules) and the submit
  // body read this same number.
  const formValues = watch();
  const orderType = Number(formValues.orderType);
  const hasChoice = orderType === ORDER_TYPE_TAKEAWAY || orderType === ORDER_TYPE_DELIVERY;
  const isDelivery = orderType === ORDER_TYPE_DELIVERY;
  // WhatsApp gating = the server rule (PS-06): this branch's number,
  // else the store number — one shared helper for every page.
  const usableWhatsApp = hasOrderWhatsApp(branch?.whatsAppNumber, profile.whatsAppNumber, branch?.whatsAppHandoffEnabled);
  // E-12: Call dials the configured phone (branch, then shop);
  // WhatsApp number only as the last call fallback.
  const shopPhone =
    branch?.phone ?? profile.phone ?? branch?.whatsAppNumber ?? profile.whatsAppNumber ?? null;
  // D-146B: the public profile now projects the branch's accepted payment
  // methods, so checkout offers only those and sends the chosen intent
  // (CashAtCounter=0, CashOnDelivery=1). No online payment exists. Cash-at-counter
  // only makes sense for pickup, cash-on-delivery only for delivery. When
  // the profile carries no toggles (older backend), no choice is offered
  // and the intent stays null. When toggles ARE known and none is enabled
  // for this type, that type is not offered at all (canDelivery/
  // canTakeaway above) — never promise pay-on-arrival into a refusal.
  const paymentMethods = branch?.paymentMethods ?? null;
  const paymentOptions: { value: number; label: string; hint?: string }[] = [];
  if (paymentMethods && hasChoice) {
    if (!isDelivery && paymentMethods.cashAtCounter)
      paymentOptions.push({ value: 0, label: "Cash at the counter", hint: "Pay when you collect your order" });
    if (isDelivery && paymentMethods.cashOnDelivery)
      paymentOptions.push({ value: 1, label: "Cash on delivery", hint: "Pay the rider when your order arrives" });
  }
  const [paymentIntent, setPaymentIntent] = useState<number | null>(draft?.paymentIntent ?? null);
  const paymentOptionValues = paymentOptions.map((o) => o.value).join(",");
  useEffect(() => {
    // Keep the selection inside the offered set when fulfilment type (or
    // the branch) changes; default to the first offered method.
    setPaymentIntent((current) =>
      current != null && paymentOptionValues.split(",").includes(String(current))
        ? current
        : paymentOptions[0]?.value ?? null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentOptionValues]);
  const currentChoice: OrderChoice = isDelivery ? "delivery" : "pickup";

  // Revalidate the cart against the chosen type's channel menu (same query
  // key as the storefront, so this is usually already cached). Order codes
  // are channel-agnostic (backend D-143), so they compare directly.
  const channelMenuQuery = useQuery({
    queryKey: ["public", "menu", slug, branch?.code ?? null, channelName(currentChoice)],
    queryFn: ({ signal }) => getMenu(slug, branch?.code ?? null, channelName(currentChoice), signal),
    retry: firstPaintRetry,
    enabled: !!branch && hasChoice && (isDelivery ? canDelivery : canTakeaway),
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  const unavailable = channelMenuQuery.data
    ? unavailableLines(cart.lines, channelMenuQuery.data)
    : [];
  // R-02 fail closed: until the chosen channel's menu has actually
  // loaded, the cart is unchecked — a finished line must not slip
  // through because unavailable[] is still empty. Only when the query
  // is meant to run (choice made + channel offered); a channel the
  // shop does not offer is blocked by its own reason below.
  const menuCheckExpected = !!branch && hasChoice && (isDelivery ? canDelivery : canTakeaway);
  const menuCheckPending = menuCheckExpected && !channelMenuQuery.data && !channelMenuQuery.isError;
  const menuCheckFailed = menuCheckExpected && !channelMenuQuery.data && channelMenuQuery.isError;
  const soldOutCodes = new Set(
    (channelMenuQuery.data?.sections.flatMap((s) => s.items) ?? [])
      .filter((i) => i.isAvailable === false)
      .map((i) => i.orderCode),
  );
  const soldOutUnavailable = unavailable.filter((l) => soldOutCodes.has(l.orderCode));

  // S-3: whenever a fresh channel menu arrives (checkout mount, type switch,
  // price_changed invalidation), reprice the cart from it instead of
  // resubmitting the sessionStorage snapshot.
  const menuData = channelMenuQuery.data;
  const cartLines = cart.lines;
  const cartReplace = cart.replace;
  useEffect(() => {
    if (!menuData || channelMenuQuery.isPlaceholderData || cartLines.length === 0) return;
    const result = repriceLines(cartLines, menuData);
    if (result.changed) {
      cartReplace(result.lines);
      setPriceNote(
        `Prices changed: your food total is now ${money(result.newTotal, shopCurrency)} (was ${money(result.oldTotal, shopCurrency)}). Please check the total below.`,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuData]);

  const subtotal = cart.displayTotal;
  // Q-16 (L10-10): the profile's projected currency is the seam;
  // cart/menu item currency stays as the older-payload fallback.
  const shopCurrency =
    profile.currency ??
    cart.lines.find((l) => l.currency)?.currency ??
    channelMenuQuery.data?.sections.flatMap((sec) => sec.items).find((i) => i.currency)?.currency ??
    null;
  // E-13 money honesty: an unknown fee/rate is never Rs. 0. The figure
  // below is then a labelled partial estimate ("+ ... to confirm") and
  // placement is blocked plainly below - expectedTotal (the backend
  // price_changed guard, D-09) must never assert a guessed total.
  const feeUnknown = isDelivery && branch?.deliveryFeeAmount == null;
  const taxUnknown = profile.taxRatePercent == null;
  const serviceUnknown = profile.serviceChargeRatePercent == null;
  const moneyUnknown = feeUnknown || taxUnknown || serviceUnknown;
  const deliveryFee = isDelivery ? (branch?.deliveryFeeAmount ?? 0) : 0;
  const taxRate = profile.taxRatePercent ?? 0;
  // Service charge applies to every order type server-side; omitting it
  // here made every placement from a service-charging shop fail with
  // orders.price_changed (live-found 2026-12-10). Integer-paisa math
  // (estimateTotals) mirrors the backend's decimal rounding exactly —
  // float rounding was a paisa off on real rate/subtotal combinations,
  // which bounced expectedTotal into a price_changed loop.
  const serviceRate = profile.serviceChargeRatePercent ?? 0;
  const estimate = estimateTotals(subtotal, deliveryFee, taxRate, serviceRate);
  const taxEstimate = estimate.tax;
  const serviceEstimate = estimate.serviceCharge;
  const estimatedTotal = estimate.total;
  // A branch with a delivery area (radius or B9 polygon) refuses
  // location-less delivery orders server-side — ask for the location
  // BEFORE submit, and for a polygon branch check the point against the
  // published ring here so out-of-area is said before placement, not
  // after a failed one. The server re-checks; its verdict wins.
  const polygonArea = branch?.deliveryAreaType === "polygon";
  const deliveryZones = branch?.deliveryZones ?? [];
  // Null/absent = no areas saved (legacy fields decide). An EMPTY list
  // means areas exist but every one is off: fail closed here exactly as
  // the server does — never fall back to the legacy geometry.
  const hasZones = branch?.deliveryZones != null;
  const locationRequired =
    isDelivery &&
    ((hasZones && deliveryZones.length > 0) ||
      branch?.deliveryRadiusKm != null ||
      polygonArea);
  const locationMissing = locationRequired && !coords;
  // Inside ANY active area = served (drawn shape, or distance circle
  // around the branch pin). Display-side only; server verdict wins.
  const insideAnyZone =
    !!coords &&
    insideAnyDeliveryZone(coords.lat, coords.lng, deliveryZones, branch?.latitude, branch?.longitude);
  const outsidePolygon =
    isDelivery && !!coords &&
    (hasZones && deliveryZones.length > 0
      ? !insideAnyZone
      : polygonArea && !pointInPolygon(coords.lat, coords.lng, branch?.deliveryPolygon));
  // Radius hint, same discipline: warn before placement using the branch
  // pin from the public profile; the server verdict is still final.
  const outsideRadius =
    isDelivery && !hasZones && !polygonArea && branch?.deliveryRadiusKm != null &&
    branch.latitude != null && branch.longitude != null && !!coords &&
    distanceKm(branch.latitude, branch.longitude, coords.lat, coords.lng) >
      branch.deliveryRadiusKm;
  const outsideArea = outsidePolygon || outsideRadius;
  // MVP-10: if another branch delivers to this pin, offer that branch
  // in plain words instead of a dead end.
  const coverBranch =
    outsideArea && coords
      ? coveringBranch(coords.lat, coords.lng, allBranches ?? [], branch?.code)
      : null;
  const navigate = useNavigate();

  const fulfilmentOptions: { value: number; label: string; hint?: string }[] = [];
  if (canDelivery)
    fulfilmentOptions.push({
      value: ORDER_TYPE_DELIVERY,
      label: "Delivery — deliver it to me",
      hint:
        branch?.deliveryFeeAmount != null
          ? branch.deliveryFeeAmount === 0
            ? "Free delivery"
            : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}`
          : "The shop will confirm the delivery fee",
    });
  if (canTakeaway)
    fulfilmentOptions.push({
      value: ORDER_TYPE_TAKEAWAY,
      label: "Pickup — I will collect it from the shop",
      hint: [profile.name, branch?.address?.locality, branch?.address?.city]
        .filter(Boolean)
        .join(", "),
    });

  // A disabled primary button always says why, directly above it —
  // never a silent grey button (design §5.1).
  const disabledReason = termsChecking
    ? "Checking this shop’s Ordering Terms…"
    : closed
    ? `${closedReason(branch)}. You cannot place an order yet — please come back when we open, or call the shop.`
    : fulfilmentOptions.length === 0
      ? (deliveryReason ??
        pickupReason ??
        "This shop does not take online orders for delivery or pickup. Please call the shop.")
      : isDelivery && deliveryReason
        ? deliveryReason
        : hasChoice && !isDelivery && pickupReason
          ? pickupReason
          : !hasChoice
        ? "Please choose delivery or pickup above to place your order."
      : moneyUnknown
        ? "The shop has not shown the full price here, so we cannot show your final total. Please call the shop to order."
      : unavailable.length > 0
        ? soldOutUnavailable.length > 0
          ? `Finished: ${soldOutUnavailable.map((l) => l.name).join(", ")}. Please remove ${soldOutUnavailable.length === 1 ? "it" : "them"} below to place your order — nothing was removed for you.`
          : `Some food in your order is not available for ${isDelivery ? "delivery" : "pickup"}. Please remove it or choose the other way.`
        : locationMissing
          ? "Add your location pin so the shop can check you are inside its delivery area."
          : outsideArea
            ? coverBranch
              ? `This branch does not deliver to your pin, but ${coverBranch.name} does. Switch to that branch below, move the pin, or choose pickup.`
              : "This pin looks outside the shop's delivery area. Move the pin, or choose pickup instead."
            : menuCheckPending
              ? "Checking the menu…"
              : menuCheckFailed
                ? "We could not check the menu just now. Please try again — your order has not been placed."
                : termsCheckFailed
                  ? "We could not load this shop’s Ordering Terms. Please try again before placing your order."
                  : termsQuery.isLoading
                    ? "Loading this shop’s Ordering Terms…"
                    : termsRequired && !termsAccepted
                      ? "Please agree to this shop’s Ordering Terms before placing your order."
                      : null;

  // Q-13i: keep the draft current on every edit (form, pin, payment);
  // placement clears it (onSuccess) and a placed confirmation never
  // re-saves it.
  const draftJson = JSON.stringify({
    values: {
      customerName: formValues.customerName ?? "",
      customerPhone: formValues.customerPhone ?? "",
      orderType: hasChoice ? orderType : undefined,
      deliveryAddress: formValues.deliveryAddress ?? "",
      deliveryInstructions: formValues.deliveryInstructions ?? "",
      notes: formValues.notes ?? "",
    },
    coords,
    paymentIntent,
  });
  useEffect(() => {
    if (placedNumber) return;
    saveCheckoutDraft(slug, branch?.code, JSON.parse(draftJson) as CheckoutDraft);
  }, [draftJson, placedNumber, slug, branch?.code]);

  const mutation = useMutation({
    mutationFn: (body: PublicOrderRequest) => placeOrder(slug, branch?.code ?? null, body),
    onSuccess: async (res, body) => {
      submittingRef.current = false;
      idemRef.current = null; // next order is a new attempt
      lastPriceChangedTotal.current = null;
      // Same-tab stash: phone + access token (S-01), so the status
      // page opens without asking again. The confirmation link's
      // fragment is the durable carrier.
      stashOrderAccess(slug, res.orderNumber, body.customerPhone, res.accessToken);
      // E-07: capture the accepted order BEFORE the cart clears.
      const snapshot: PlacedSnapshot = {
        orderNumber: res.orderNumber,
        status: res.status,
        orderType: body.orderType,
        lines: cart.lines,
        total: body.expectedTotal,
        currency: shopCurrency,
        paymentIntent: body.paymentIntent,
        branchName: branch?.name ?? null,
        branchCode: branch?.code ?? null,
        placedAt: Date.now(),
      };
      setPlacedSnapshot(snapshot);
      savePlacedSnapshot(slug, snapshot);
      clearCheckoutDraft(slug, branch?.code);
      cart.clear();
      // Remember for next time on this phone ONLY with the customer's
      // explicit tick (never payment — none exists; COD/cash only).
      // Pickup keeps any saved delivery address under the same tick.
      // Unticked = nothing saved, and anything saved before is removed.
      if (rememberDetails) {
        saveGuestDetails(slug, {
          name: body.customerName,
          phone: body.customerPhone,
          address: body.deliveryAddress ?? savedGuest?.address ?? "",
          latitude: body.deliveryLatitude ?? savedGuest?.latitude ?? null,
          longitude: body.deliveryLongitude ?? savedGuest?.longitude ?? null,
        });
      } else {
        clearGuestDetails(slug);
        setSavedGuest(null);
      }
      setServerError(null);
      // Keep the phone the customer already typed so the WhatsApp handoff
      // can use it — never ask for it again.
      setPlacedPhone(body.customerPhone);
      setPlacedAccessToken(res.accessToken ?? null);
      setPlacedNumber(res.orderNumber);
      // The order is saved. Only now may WhatsApp open, with the
      // server-composed message for THIS order; the customer presses
      // Send there. No usable number → no WhatsApp action at all.
      const win = waWindowRef.current.win;
      waWindowRef.current = { attempted: false, win: null };
      if (!usableWhatsApp) {
        closeWhatsAppWindow(win);
        setWaState("no-number");
        return;
      }
      setWaState("preparing");
      setWaState(
        await openWhatsAppForPlacedOrder({
          slug,
          orderNumber: res.orderNumber,
          phone: body.customerPhone,
          accessToken: res.accessToken ?? null,
          preOpened: win,
        }),
      );
    },
    onError: (err, body) => {
      submittingRef.current = false;
      // Order not placed: the pre-opened window must never become a
      // WhatsApp message for an order the shop does not have.
      closeWhatsAppWindow(waWindowRef.current.win);
      waWindowRef.current = { attempted: false, win: null };
      if (err instanceof ApiProblem) {
        switch (err.code) {
          case "orders.terms_changed":
            setTermsAccepted(false);
            void termsQuery.refetch();
            setServerError("The shop updated its Ordering Terms while you were checking out. Please read the new version and agree before placing your order.");
            return;
          case "orders.terms_acceptance_required":
            setTermsAccepted(false);
            setServerError("Please agree to this shop’s Ordering Terms before placing your order.");
            return;
          case "orders.price_changed": {
            // Fresh menu/profile refetch reprices the cart (effect above);
            // the customer then sees old -> new before resubmitting. But
            // if the same total is refused again, nothing actually
            // changed — say so honestly instead of looping the customer
            // through "check the new total" with the same total.
            idemRef.current = null;
            const refusedTotal = body.expectedTotal ?? null;
            if (refusedTotal !== null && lastPriceChangedTotal.current === refusedTotal) {
              setServerError(
                "The shop could not accept this order, and your total has not changed. Please wait a little and try again, or call the shop to order.",
              );
            } else {
              lastPriceChangedTotal.current = refusedTotal;
              setServerError("Prices changed. We updated your order with the new prices — please check the new total and place your order again.");
            }
            void queryClient.invalidateQueries({ queryKey: ["public", "menu", slug] });
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            return;
          }
          case "orders.idempotency_conflict":
            idemRef.current = null;
            // P2: a conflict means an earlier attempt may already be
            // with the shop — pressing again could duplicate it.
            // Route to checking with the shop, not to another press.
            setServerError("This order may already have been sent once with different details. Please do not place it again yet — call the shop to check first, so you do not order twice.");
            return;
          case "orders.validation":
            // Location-required validation the form could not pre-check
            // (e.g. profile changed after load). Name the fix instead of
            // a generic "check the details".
            if (isDelivery && !coords) {
              setLocNote("This shop needs your location pin to check delivery. Please add your pin, then place your order again.");
              setServerError("Please add your location so the shop can check it delivers to you, then place your order again.");
              return;
            }
            break;
          case "orders.delivery_out_of_area":
            setServerError("Sorry, the shop cannot deliver to this address — it is outside the delivery area. Your order was not placed. You can change the address or pin, or collect your order from the shop instead.");
            return;
          case "orders.delivery_area_not_set":
            // Canonical quote reason no_delivery_area (D-165): delivery
            // is on but no delivery area is live, so no address can
            // pass. Not the customer's pin — do not send them moving
            // it. Refetch the profile so delivery stops being offered.
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            idemRef.current = null;
            setServerError("Sorry, this shop is not delivering right now — no delivery area is turned on. Your order was not placed. Please choose pickup above, or call the shop.");
            return;
          case "orders.payment_method_not_eligible":
            // The method was switched off after the page loaded; refetch
            // the profile so the offered set is current. Never "press
            // again" - retrying the same type cannot succeed (E-03).
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            idemRef.current = null;
            setServerError(
              isDelivery
                ? "This shop does not take cash on delivery, so this delivery order was not placed. Please choose pickup above, or call the shop."
                : "This shop does not take cash at the counter, so this pickup order was not placed. Please choose delivery above, or call the shop.",
            );
            return;
          case "orders.branch_closed":
            // E-09: the shop closed after this page loaded. Say so with
            // the opening time (branch time) and refetch the profile so
            // the page itself flips to the closed state — never
            // "could not be found".
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            idemRef.current = null;
            setServerError(
              `${closedReason(branch)}. Your order was not placed — please come back when we open, or call the shop.`,
            );
            return;
          case "orders.channel_not_eligible":
            // E-09: channel off / plan leg, collapsed publicly. Refetch
            // so the offered order types match reality.
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            idemRef.current = null;
            setServerError(
              "The shop cannot take this kind of order right now. Your order was not placed. Please pick another way, or call the shop.",
            );
            return;
          case "orders.too_many_orders":
            // S-02 anti-spam refusal: plain slow-down guidance, never a
            // silent failure. The idempotency key is KEPT — retrying the
            // same order after the wait is the same attempt server-side.
            setServerError(
              "Too many orders were sent in a short time, so this order was not placed. Please wait a few minutes, then press Place order again. If you need your food now, please call the shop.",
            );
            return;
          default:
            break;
        }
      }
      // Duplicate/network honesty (E-07): a lost connection or server
      // error after sending is AMBIGUOUS — the shop may already have
      // the order. The idempotency key is kept, so pressing Place
      // order again with the same details is the same attempt and
      // cannot place it twice; changing details first could.
      if (
        err instanceof ApiProblem &&
        (err.code.startsWith("network.") || err.status >= 500)
      ) {
        setServerError(
          "Connection problem — we could not confirm your order. It may already be with the shop. Press Place order again without changing anything: the same order will not be placed twice. If it still does not work, call the shop before ordering again.",
        );
        return;
      }
      setServerError(problemMessage(err));
    },
  });

  const openMap = () => {
    setMapSeed((n) => n + 1);
    setMapOpen(true);
  };

  const useMyLocation = async () => {
    // Q-13h (L9-23): double-tap must not fire parallel geolocation.
    if (locating) return;
    setLocating(true);
    setLocNote(null);
    try {
    // Shared §19 helper: typed ok/denied/unavailable/timeout, both
    // coordinates or neither — a half location is never sent.
    const result = await requestCurrentPosition();
    if (result.status === "ok") {
      setCoords(result.coords);
      setLocNote("Location added. You can move the pin on the map if it is not exact.");
      if (mapOpen) setMapSeed((n) => n + 1);
      return;
    }
    // Denied/unavailable is not a dead end: the address still counts
    // and the pin can be dropped by hand. An existing pin is kept.
    setLocNote(
      result.status === "denied"
        ? "Location permission was not given. You can drop the pin yourself on the map — your address above is still needed."
        : "Your phone cannot share your location. You can drop the pin yourself on the map — your address above is still needed.",
    );
    openMap();
    } finally {
      setLocating(false);
    }
  };

  // Primary tap (§5.3): validate synchronously first; only a valid form
  // pre-opens the WhatsApp window, inside the tap's user gesture. An
  // invalid form falls through to RHF validation, which shows and
  // focuses the first error — no window is opened.
  const handlePlaceOrderClick = () => {
    if (mutation.isPending || waState === "preparing") return;
    if (!usableWhatsApp || disabledReason || submittingRef.current) return;
    if (waWindowRef.current.attempted) return;
    if (!schema.safeParse(getValues()).success) return;
    waWindowRef.current = { attempted: true, win: preOpenWhatsAppWindow() };
  };

  // Retry WhatsApp only — never resubmits the placed order.
  const retryWhatsApp = () => {
    if (!placedNumber || waState === "preparing" || waRetryRef.current) return;
    waRetryRef.current = true;
    const win = preOpenWhatsAppWindow();
    setWaState("preparing");
    void openWhatsAppForPlacedOrder({
      slug,
      orderNumber: placedNumber,
      phone: placedPhone,
      accessToken: placedAccessToken,
      preOpened: win,
    })
      .then(setWaState)
      .finally(() => {
        waRetryRef.current = false;
      });
  };

  const onInvalid = (fieldErrors: typeof errors) => {
    // Q-13b (L9-13): EVERY schema error is rendered at its field and
    // the first one (page order) takes focus — orderType and the
    // capped note fields included, never a silent failed submit.
    const order = [
      "orderType",
      "customerName",
      "customerPhone",
      "deliveryAddress",
      "deliveryInstructions",
      "notes",
    ] as const;
    const first = order.find((k) => fieldErrors[k]);
    if (!first) return;
    const ids: Record<(typeof order)[number], string> = {
      orderType: "co-order-type",
      customerName: "co-name",
      customerPhone: "co-phone",
      deliveryAddress: "co-address",
      deliveryInstructions: "co-delivery-notes",
      notes: "co-notes",
    };
    if (first === "orderType") {
      document
        .querySelector<HTMLInputElement>('input[name="orderType"]')
        ?.focus({ preventScroll: true });
    } else {
      setFocus(first);
    }
    document.getElementById(ids[first])?.scrollIntoView?.({
      block: "center",
      behavior:
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
    });
  };

  const onSubmit = async (values: FormValues) => {
    if (cart.lines.length === 0 || mutation.isPending || submittingRef.current) return;
    // Enter-key submit must honour the same blocks as the button
    // (closed shop, unchecked menu, finished lines, location…).
    if (disabledReason) return;
    submittingRef.current = true;
    // Consent freshness on the place attempt: re-read the published
    // terms before sending anything. A republish, a first publish, or
    // an unpublish since the customer ticked (or saw no terms) stops
    // this attempt with plain words and a fresh read — consent is
    // never silently carried to different words or silently dropped.
    // The server hash check stays the backstop.
    const seenTermsSha = termsQuery.data?.contentSha256 ?? null;
    setTermsChecking(true);
    const fresh = await termsQuery.refetch();
    setTermsChecking(false);
    const freshMissing =
      fresh.error instanceof ApiProblem && fresh.error.status === 404;
    const freshSha = freshMissing ? null : (fresh.data?.contentSha256 ?? null);
    if (!freshMissing && fresh.isError) {
      submittingRef.current = false;
      closeWhatsAppWindow(waWindowRef.current.win);
      waWindowRef.current = { attempted: false, win: null };
      setServerError(
        "We could not check this shop’s Ordering Terms just now, so your order has not been placed. Please try again in a moment.",
      );
      return;
    }
    if (freshSha !== seenTermsSha) {
      submittingRef.current = false;
      closeWhatsAppWindow(waWindowRef.current.win);
      waWindowRef.current = { attempted: false, win: null };
      setTermsAccepted(false);
      setServerError(
        freshSha === null
          ? "The shop has taken its Ordering Terms offline, so there is nothing to agree to now. Your order has not been placed yet — press Place order again when you are ready."
          : seenTermsSha === null
            ? "The shop has published Ordering Terms. Please read them and agree before placing your order. Your order has not been placed yet."
            : "The shop updated its Ordering Terms while you were checking out. Please read the new version and agree before placing your order. Your order has not been placed yet.",
      );
      return;
    }
    const freshTermsRequired = freshSha !== null;
    // Same coerced number the UI used — never the raw radio string.
    const submitType = Number(values.orderType);
    const submitIsDelivery = submitType === ORDER_TYPE_DELIVERY;
    // Enter-key submit has no click pre-open; try synchronously here.
    if (usableWhatsApp && !waWindowRef.current.attempted) {
      waWindowRef.current = { attempted: true, win: preOpenWhatsAppWindow() };
    }
    const fingerprint = JSON.stringify({
      lines: cart.lines.map((l) => [l.key, l.quantity]),
      name: values.customerName.trim(),
      phone: values.customerPhone.trim(),
      type: submitType,
      branch: branch?.code ?? "",
      address: values.deliveryAddress?.trim() ?? "",
      instructions: values.deliveryInstructions?.trim() ?? "",
      coords: submitIsDelivery && coords ? [coords.lat, coords.lng] : null,
      notes: values.notes?.trim() ?? "",
      total: estimatedTotal,
      paymentIntent,
      acceptedTermsSha256: freshSha,
    });
    if (!idemRef.current || idemRef.current.fingerprint !== fingerprint) {
      idemRef.current = { key: newIdempotencyKey(), fingerprint };
    }
    const body: PublicOrderRequest = {
      lines: toPublicOrderLines(cart.lines),
      customerName: values.customerName.trim(),
      customerPhone: values.customerPhone.trim(),
      orderType: submitType,
      idempotencyKey: idemRef.current.key,
      expectedTotal: estimatedTotal,
      deliveryAddress: submitIsDelivery ? (values.deliveryAddress?.trim() ?? null) : null,
      deliveryInstructions: submitIsDelivery ? (values.deliveryInstructions?.trim() || null) : null,
      notes: values.notes?.trim() || null,
      deliveryLatitude: submitIsDelivery && coords ? coords.lat : null,
      deliveryLongitude: submitIsDelivery && coords ? coords.lng : null,
      // D-146B: the customer's chosen method, from the branch's accepted
      // set only; null when no choice was offered (never refused).
      paymentIntent,
      acceptOrderingTerms: freshTermsRequired ? termsAccepted : false,
      acceptedTermsContentSha256: freshSha,
    };
    setServerError(null);
    mutation.mutate(body);
  };

  if (placedNumber) {
    return (
      <div className="mx-auto max-w-2xl overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div
          className="px-6 py-8 text-center text-white"
          style={{ background: "var(--sf-deep)" }}
        >
          <span className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-white/15">
            <CheckCircle2 className="h-9 w-9" aria-hidden />
          </span>
          <h1 className="text-3xl font-extrabold tracking-tight">
            {restoredSnapshot ? "Your last order" : "Order placed"}
          </h1>
          <p className="mt-1 text-[15px] font-medium text-white/85">
            {restoredSnapshot
              ? `The last order placed on this phone with ${profile.name}.`
              : `Thank you — ${profile.name} has your order.`}
          </p>
        </div>
        <div className="p-6">
          <div className="rounded-card border-2 border-dashed border-line bg-warm px-4 py-4 text-center">
            <p className="text-sm font-bold uppercase tracking-wide text-muted">
              Your order number
            </p>
            <p className="mt-1 text-4xl font-extrabold tracking-wide text-brand-deep">
              <bdi>{placedNumber}</bdi>
            </p>
            <p className="mt-1 text-sm text-muted">
              Keep this number — with your mobile number it opens your order page.
            </p>
          </div>
          {placedSnapshot ? (
            <div className="mt-4" aria-label="Order confirmation">
              <p className="text-base font-bold text-ink">
                {orderTypeLabel(placedSnapshot.orderType) ?? "Order"}
                {placedSnapshot.branchName
                  ? ` · ${profile.name} (${placedSnapshot.branchName})`
                  : ` · ${profile.name}`}
              </p>
              <ul className="mt-2 divide-y divide-line">
                {placedSnapshot.lines.map((line) => (
                  <li key={line.key} className="flex items-start justify-between gap-3 py-2 text-base">
                    <span className="min-w-0">
                      <span className="font-bold text-ink">{line.name}</span>
                      {line.variantName ? (
                        <span className="ms-2 rounded-badge bg-brand-soft px-2 py-0.5 align-middle text-xs font-extrabold text-brand-deep">
                          {line.variantName}
                        </span>
                      ) : null}
                      {line.isDeal && dealComponentsLine(line.components) ? (
                        <span className="block text-sm font-semibold text-brand-deep">
                          {dealComponentsLine(line.components)}
                        </span>
                      ) : null}
                      {line.modifiers.length > 0 ? (
                        <span className="block text-sm text-muted">
                          {line.modifiers.map((m) => m.name).join(", ")}
                        </span>
                      ) : null}
                      {line.notes ? (
                        <span className="block text-sm text-muted">“{line.notes}”</span>
                      ) : null}
                      <span className="block text-sm text-muted">
                        {money(lineUnitDisplayPrice(line), placedSnapshot.currency)} × {line.quantity}
                      </span>
                    </span>
                    <span className="shrink-0 font-extrabold text-ink">
                      {money(lineDisplayPrice(line), placedSnapshot.currency)}
                    </span>
                  </li>
                ))}
              </ul>
              <dl className="mt-2 space-y-1.5 border-t border-line pt-3 text-base">
                <div className="flex items-baseline justify-between">
                  <dt className="font-extrabold text-ink">Total to pay</dt>
                  <dd className="text-2xl font-extrabold tracking-tight text-brand-deep">
                    {money(placedSnapshot.total, placedSnapshot.currency)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Payment</dt>
                  <dd className="text-end font-semibold text-ink">
                    {placedSnapshot.paymentIntent === 1
                      ? "Cash on delivery — pay the rider when your order arrives"
                      : placedSnapshot.paymentIntent === 0
                        ? "Cash at the counter — pay when you collect your order"
                        : placedSnapshot.orderType === ORDER_TYPE_DELIVERY
                          ? "Pay the shop when your order arrives"
                          : "Pay the shop at the counter"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">
                    {restoredSnapshot && !liveStatusKnown ? "Status when placed" : "Status"}
                  </dt>
                  <dd className="text-end font-semibold text-ink">
                    {placedStatusText(placedSnapshot.status)}
                  </dd>
                </div>
                {shopPhone ? (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Shop phone</dt>
                    <dd className="text-end font-semibold text-ink">
                      <a href={telHref(shopPhone) ?? undefined} className="font-extrabold text-brand-deep underline">
                        Call {shopPhone}
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}
          {waState === "idle" && restoredSnapshot ? (
            <p role="status" className="mt-4 rounded-card bg-brand-soft px-4 py-3 text-base text-ink">
              Your order is saved with {profile.name}. Use Check my order below
              to see its latest status — do not place it again.
            </p>
          ) : waState === "opened" ? (
            <p role="status" className="mt-4 rounded-card bg-brand-soft px-4 py-3 text-base text-ink">
              Your order is saved with {profile.name}. WhatsApp has opened with your
              order message — press <strong>Send</strong> there so the shop also gets
              it on WhatsApp.
            </p>
          ) : waState === "preparing" ? (
            <p role="status" className="mt-4 rounded-card bg-brand-soft px-4 py-3 text-base text-ink">
              Your order is saved with {profile.name}. Preparing your WhatsApp
              message…
            </p>
          ) : waState === "no-number" ? (
            <p role="status" className="mt-4 rounded-card bg-brand-soft px-4 py-3 text-base text-ink">
              This shop has not set up WhatsApp ordering messages, so no WhatsApp
              message could be prepared. Your order is saved in the shop&apos;s
              system. Save this number — you can check your order with it and your
              mobile number.
            </p>
          ) : (
            <p role="status" className="mt-4 rounded-card bg-warning/10 px-4 py-3 text-base text-ink">
              Your order is saved with the shop, but WhatsApp did not open. Do not
              place the order again — tap below to try WhatsApp again.
            </p>
          )}

          <h2 className="mt-6 text-lg font-extrabold tracking-tight text-ink">
            What happens next
          </h2>
          <ol className="mt-3 space-y-3">
            {[
              "The shop confirms your order. Keep your phone nearby in case they call.",
              waState === "opened" || waState === "preparing"
                ? "Press Send in WhatsApp so the shop also gets your order there."
                : "Your order is already saved with the shop — you do not need to send it again.",
              "Check your order any time from the button below — it updates by itself.",
            ].map((step, i) => (
              <li key={step} className="flex items-start gap-3">
                <span
                  aria-hidden
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-deep"
                >
                  {i + 1}
                </span>
                <span className="pt-1 text-base text-ink">{step}</span>
              </li>
            ))}
          </ol>

          <div className="mt-6 flex flex-col gap-2">
            {waState === "blocked" || waState === "failed" ? (
              <Button variant="accent" size="lg" className="min-h-touchxl w-full rounded-control text-lg font-extrabold" onClick={retryWhatsApp}>
                <MessageCircle className="h-5 w-5" aria-hidden /> Try WhatsApp again
              </Button>
            ) : null}
            {waState === "opened" ? (
              <>
                <Button variant="accent" size="lg" className="min-h-touchxl w-full rounded-control text-lg font-extrabold" onClick={retryWhatsApp}>
                  <MessageCircle className="h-5 w-5" aria-hidden /> Open WhatsApp again
                </Button>
                <p className="text-center text-sm text-muted">
                  Only if you did not send it yet — check WhatsApp first so the shop
                  does not get it twice.
                </p>
              </>
            ) : null}
            {waState === "preparing" ? (
              <Button variant="accent" size="lg" className="min-h-touchxl w-full rounded-control text-lg font-extrabold" disabled>
                <MessageCircle className="h-5 w-5" aria-hidden /> Preparing WhatsApp
                message…
              </Button>
            ) : null}
            {waState === "no-number" && shopPhone ? (
              <a href={telHref(shopPhone) ?? undefined} className="block">
                <Button variant="accent" size="lg" className="min-h-touchxl w-full rounded-control text-lg font-extrabold">
                  <Phone className="h-5 w-5" aria-hidden /> Call the shop
                </Button>
              </a>
            ) : null}
            <Link to={orderStatusPath(base, placedNumber, placedAccessToken)} className="block">
              <Button size="lg" className="min-h-touchxl w-full rounded-control text-lg font-extrabold">
                <ClipboardList className="h-5 w-5" aria-hidden /> Check my order
              </Button>
            </Link>
            <Link
              to={branch?.code ? shopPagePath(base, "home") : shopPagePath(base, "home")}
              className="inline-flex min-h-touch lg:min-h-10 items-center justify-center px-3 text-base font-bold text-brand-deep underline"
            >
              Back to the menu
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className={`${SHOP_CARD_CLASS} mx-auto max-w-xl py-10 text-center`}>
        <span className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-brand-deep">
          <ShoppingBasket className="h-8 w-8" aria-hidden />
        </span>
        <p className="text-lg font-bold text-ink">Your order is empty.</p>
        <p className="mt-1 text-base text-muted">Tap Add on any food you like.</p>
        {/* After a branch switch this empty cart may be the new
            branch's own — say where the previous cart went. */}
        <div className="mt-3 text-start">
          <BranchSwitchCartBanner
            slug={slug}
            branchCode={branch?.code ?? null}
            branchName={branch?.name ?? null}
            lines={cart.lines}
            menu={channelMenuQuery.isPlaceholderData ? null : (menuData ?? null)}
            unavailableCount={0}
          />
        </div>
        <Link
          to={branch?.code ? shopPagePath(base, "home") : shopPagePath(base, "home")}
          className="mt-5 inline-block"
        >
          <Button size="lg" className="min-h-[52px] rounded-control px-7 font-extrabold">
            Back to the menu
          </Button>
        </Link>
      </div>
    );
  }

  const itemCount = cart.lines.reduce((sum, l) => sum + l.quantity, 0);
  const unavailableKeys = new Set(unavailable.map((l) => l.key));
  const payLine =
    paymentOptions.find((o) => o.value === paymentIntent)?.label ??
    (!hasChoice
      ? "Cash — pay the shop when you get your order"
      : isDelivery
        ? deliveryReason
          ? "Delivery is not available from this shop right now"
          : "Pay the shop when your order arrives"
        : pickupReason
          ? "Pickup is not available from this shop right now"
          : "Pay the shop at the counter");

  return (
    <form
      onSubmit={handleSubmit(onSubmit, onInvalid)}
      noValidate
      // Bottom padding clears the fixed place-order dock (button + hint,
      // plus one alert line) so no form content hides underneath it.
      className="pb-[calc(20.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(17rem+env(safe-area-inset-bottom))] lg:pb-[calc(13rem+env(safe-area-inset-bottom))]"
    >
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.12fr)_minmax(20rem,0.88fr)]">
        <div className="lg:col-span-2"><CheckoutSteps current={2} /></div>
      <div className="min-w-0 space-y-4 lg:col-start-1">
        {/* Compact order strip (mobile): the full summary sits below the
            details, so the total and a way to it stay in reach up top. The
            sticky place-order bar carries the total the whole way down. */}
        <a
          href="#checkout-summary"
          className="flex min-h-touchxl items-center justify-between gap-3 rounded-card border border-line bg-surface px-5 py-3 shadow-card lg:hidden"
        >
          <span className="flex items-center gap-2.5 text-base font-bold text-ink">
            <ReceiptText className="h-5 w-5 text-brand-deep" aria-hidden />
            Your order · {itemCount} {itemCount === 1 ? "item" : "items"}
          </span>
          <span className="text-base font-extrabold text-brand-deep">
            {money(estimatedTotal, shopCurrency)}
            {moneyUnknown ? " + amount to confirm" : ""}
          </span>
        </a>

        {/* Fulfilment */}
        <fieldset
          id="co-order-type"
          className={SHOP_CARD_CLASS}
          aria-invalid={errors.orderType ? true : undefined}
          aria-describedby={errors.orderType ? "co-order-type-error" : undefined}
        >
          <legend className="float-start mb-3 w-full text-lg font-extrabold tracking-tight text-ink">
            How will you get your order?
          </legend>
          {errors.orderType ? (
            <p id="co-order-type-error" role="alert" className="clear-both mb-3 text-base font-semibold text-danger">
              {errors.orderType.message}
            </p>
          ) : !initialChoice && fulfilmentOptions.length > 1 ? (
            <p className="clear-both mb-3 text-base font-semibold text-ink">
              Please choose delivery or pickup.
            </p>
          ) : null}
          {!closed && (deliveryReason || pickupReason) ? (
            <p className="clear-both mb-3 rounded-card bg-warning/10 px-3 py-2 text-base font-medium text-ink" role="note">
              {deliveryReason ?? pickupReason}
            </p>
          ) : null}
          {closed ? (
            // The full "cannot place an order" sentence is the alert right
            // above the button (disabledReason); saying it here too made
            // screen readers announce it twice.
            <p className="clear-both text-base font-semibold text-danger">{closedReason(branch)}</p>
          ) : fulfilmentOptions.length === 0 ? (
            <p className="clear-both text-base text-muted">
              {deliveryReason ??
                pickupReason ??
                "This shop does not take online orders for delivery or pickup. Please call the shop to order."}
            </p>
          ) : (
            <div className="clear-both grid gap-2 sm:grid-cols-2">
              {fulfilmentOptions.map((opt) => {
                const selected = orderType === opt.value;
                const Icon = opt.value === ORDER_TYPE_DELIVERY ? Bike : ShoppingBag;
                return (
                  <label
                    key={opt.value}
                    className={cn(
                      RADIO_CARD,
                      selected ? "border-brand bg-brand-soft shadow-card" : "border-strong bg-surface",
                    )}
                  >
                    <input
                      type="radio"
                      value={opt.value}
                      className="sr-only"
                      {...register("orderType", {
                        valueAsNumber: true,
                        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                          saveChoice(
                            slug,
                            branch?.code,
                            Number(e.target.value) === ORDER_TYPE_DELIVERY
                              ? "delivery"
                              : "pickup",
                          ),
                      })}
                      // RHF compares the numeric form value against the
                      // radio's string value and never checks the
                      // preselected option — AT announced no selection
                      // while the card showed one. Drive it from the
                      // same `selected` truth as the card (like the
                      // payment radios below).
                      checked={selected}
                    />
                    <span
                      aria-hidden
                      className={cn(
                        "grid h-12 w-12 shrink-0 place-items-center rounded-full",
                        selected ? "bg-brand text-on-brand" : "bg-brand-soft text-brand-deep",
                      )}
                    >
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-extrabold leading-tight text-ink">
                        {opt.label}
                      </span>
                      {opt.hint ? (
                        <span className="mt-0.5 block text-sm font-medium text-muted">{opt.hint}</span>
                      ) : null}
                    </span>
                    <span
                      aria-hidden
                      className={cn(
                        "grid h-7 w-7 shrink-0 place-items-center rounded-full border-2",
                        selected ? "border-brand bg-brand text-on-brand" : "border-strong text-transparent",
                      )}
                    >
                      <Check className="h-4 w-4" />
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        {/* Contact */}
        <section className={SHOP_CARD_CLASS} aria-labelledby="co-details-heading">
          <h2 id="co-details-heading" className="mb-1 flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-ink">
            <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <UserRound className="h-5 w-5" />
            </span>
            Your details
          </h2>
          <p className="mb-4 text-sm text-muted">
            The shop uses these to confirm your order. No account, no password.
          </p>
          {savedGuest ? (
            <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card bg-brand-soft px-3 py-2 text-sm font-semibold text-ink" role="status">
              <span>Saved on this phone from your last order — check them before you place this order.</span>
              <button type="button" onClick={forgetGuest} className="min-h-touch lg:min-h-10 px-1 font-extrabold text-brand-deep underline">
                Clear saved details
              </button>
            </p>
          ) : null}
          <Field label="Your name" htmlFor="co-name" helper={`${(formValues.customerName ?? "").length} of 160 letters`} error={errors.customerName?.message}>
            <Input
              id="co-name"
              maxLength={160}
              autoComplete="name"
              enterKeyHint="next"
              placeholder="Your full name"
              {...register("customerName")}
            />
          </Field>
          <Field
            label="Your mobile number"
            htmlFor="co-phone"
            helper="The shop may call this number about your order."
            error={errors.customerPhone?.message}
          >
            <Input
              id="co-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              enterKeyHint="next"
              placeholder="03XX XXXXXXX"
              {...register("customerPhone")}
            />
          </Field>
          {/* Explicit opt-in only: nothing is saved on this phone unless
              the customer ticks this. Unticking removes saved details
              straight away; the typed fields stay for this order. */}
          <label htmlFor="co-remember" className="flex min-h-touch lg:min-h-10 cursor-pointer items-start gap-3 rounded-card bg-warm px-3 py-3">
            <input
              id="co-remember"
              type="checkbox"
              className="mt-0.5 h-6 w-6 shrink-0 accent-[var(--sf-primary,#145A46)]"
              checked={rememberDetails}
              onChange={(e) => {
                setRememberDetails(e.target.checked);
                if (!e.target.checked) {
                  clearGuestDetails(slug);
                  setSavedGuest(null);
                }
              }}
            />
            <span className="text-base font-bold text-ink">
              Save my name and phone on this phone for next time
              <span className="mt-0.5 block text-sm font-normal text-muted">
                Only on this phone — your delivery address is saved too, so
                you do not type it again. Anyone who uses this phone can see
                them. Leave this unticked and nothing is kept after this visit — your typing is only held in this tab so a refresh does not lose it.
              </span>
            </span>
          </label>
        </section>

        {/* Delivery details — absent for takeaway */}
        {isDelivery ? (
          <section className={SHOP_CARD_CLASS} aria-labelledby="co-delivery-heading">
            <h2 id="co-delivery-heading" className="mb-4 flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-ink">
              <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand-deep">
                <Bike className="h-5 w-5" />
              </span>
              Where should we deliver?
            </h2>
            <Field
              label="Delivery address"
              htmlFor="co-address"
              helper={`Write enough detail so the shop or rider can find you. ${(formValues.deliveryAddress ?? "").length} of 1000 letters`}
              error={errors.deliveryAddress?.message}
            >
              <Textarea
                id="co-address"
                className="min-h-[88px]"
                rows={3}
                maxLength={1000}
                autoComplete="street-address"
                placeholder="House/flat, street, area, city and nearby landmark"
                {...register("deliveryAddress")}
              />
            </Field>

            {/* Location pin (§5.5): optional with no delivery area set,
                required when the branch set a distance or drew its area —
                driven by the public branch profile, never hardcoded. */}
            <div className="mb-4 rounded-card bg-warm p-4">
              <p className="mb-1 flex flex-wrap items-center gap-2 text-base font-bold text-ink">
                <MapPin className="h-5 w-5 text-brand-deep" aria-hidden />
                Location pin
                <span
                  className={cn(
                    "rounded-badge px-2.5 py-0.5 text-xs font-extrabold",
                    locationRequired
                      ? "bg-warning/15 text-warning"
                      : "bg-brand-soft text-brand-deep",
                  )}
                >
                  {locationRequired ? "Required" : "Optional"}
                </span>
              </p>
              <p className="mb-3 text-sm text-muted">
                {locationRequired
                  ? "This shop delivers in a fixed area, so we need your pin to check your address is inside it."
                  : "A pin helps the rider find you."}{" "}
                Please check the pin and your written address above are the same place — the rider follows both.
              </p>
              {coords ? (
                <p role="status" className="mb-3 flex items-center gap-1.5 text-base font-bold text-success">
                  <CheckCircle2 className="h-5 w-5" aria-hidden /> ✓ Location added
                </p>
              ) : null}
              {outsideArea ? (
                <div role="alert" className="mb-3 rounded-card bg-warning/10 px-3 py-2 text-base font-medium text-ink">
                  <p>
                    {coverBranch
                      ? `This branch does not deliver to your pin, but ${coverBranch.name} does.`
                      : "This pin looks outside the shop's delivery area. Move the pin if it is wrong, or choose pickup instead."}
                  </p>
                  {coverBranch?.code ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-2 min-h-touch w-full rounded-control font-bold"
                      onClick={() => {
                        // Tell the truth about the cart on arrival:
                        // moved across, or an existing cart at that
                        // branch kept (previous cart NOT merged) —
                        // then revalidated against its menu.
                        const moved = moveCartToBranch(slug, branch?.code, coverBranch.code as string);
                        noteBranchSwitchCart(slug, branch?.code, coverBranch.code as string, {
                          moved: moved === "moved",
                          keptExisting: moved === "kept-existing",
                        });
                        saveLocation(slug, {
                          method: "delivery",
                          branchCode: coverBranch.code as string,
                          city: coverBranch.address?.city ?? null,
                          area: coverBranch.address?.locality ?? null,
                        });
                        navigate(`${base}/checkout?branch=${coverBranch.code}&type=delivery`);
                      }}
                    >
                      Order from {coverBranch.name} instead
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-[52px] w-full rounded-control font-bold"
                  onClick={useMyLocation}
                  disabled={locating}
                  aria-busy={locating}
                >
                  <MapPin className="h-5 w-5" aria-hidden />{" "}
                  {locating ? "Finding your location…" : "Use my current location"}
                </Button>
                <p className="text-center text-sm text-muted">
                  Your phone will ask permission first.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-[52px] w-full rounded-control font-bold"
                  onClick={() => (mapOpen ? setMapOpen(false) : openMap())}
                  aria-expanded={mapOpen}
                >
                  <MapPin className="h-5 w-5" aria-hidden />{" "}
                  {coords ? "Change location on map" : "Choose location on map"}
                </Button>
                {coords ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-touch lg:min-h-10 w-full rounded-control font-bold"
                    onClick={() => {
                      setCoords(null);
                      setLocNote(null);
                    }}
                  >
                    Clear location pin
                  </Button>
                ) : null}
              </div>
              {locNote ? (
                <p role="status" className="mt-3 text-sm text-muted">
                  {locNote}
                </p>
              ) : null}
              {mapOpen ? (
                <div className="mt-3">
                  <Suspense fallback={<p role="status" className="text-base text-muted">Loading map…</p>}>
                    <MapPicker
                      key={`customer-pin-${mapSeed}`}
                      pinOnly
                      value={{
                        latitude: coords?.lat ?? null,
                        longitude: coords?.lng ?? null,
                        radiusKm: null,
                      }}
                      onChange={(v) => {
                        if (v.latitude != null && v.longitude != null) {
                          setCoords({ lat: v.latitude, lng: v.longitude });
                          setLocNote(null);
                        }
                      }}
                      center={
                        branch?.latitude != null && branch?.longitude != null
                          ? { latitude: branch.latitude, longitude: branch.longitude }
                          : null
                      }
                      overlayZones={
                        hasZones && deliveryZones.length > 0
                          ? deliveryZones.map((zone) => ({
                              polygon: zone.polygon ?? null,
                              radiusKm: zone.radiusKm ?? null,
                            }))
                          : null
                      }
                      overlayRadiusKm={hasZones || polygonArea ? null : (branch?.deliveryRadiusKm ?? null)}
                      overlayPolygon={
                        !hasZones && polygonArea
                          ? (branch?.deliveryPolygon ?? null)
                          : null
                      }
                      hint="Tap the map to drop your pin where the food should come. Drag the pin to fix it. The shaded part is where the shop delivers."
                    />
                  </Suspense>
                  {/* E-17/L9-07: the pin must be placeable without
                      tap/drag on the map (keyboard, switch, tremor).
                      Start at the shop, then nudge in ~100 m steps
                      with plain buttons; the map pin follows. */}
                  {!coords && branch?.latitude != null && branch?.longitude != null ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-3 min-h-[52px] w-full rounded-control font-bold"
                      onClick={() => {
                        setCoords({ lat: branch.latitude!, lng: branch.longitude! });
                        setLocNote("Pin is at the shop. Move it to your home with the buttons below, or drag it on the map.");
                      }}
                    >
                      <MapPin className="h-5 w-5" aria-hidden /> Start pin at the shop, then move it
                    </Button>
                  ) : null}
                  {coords ? (
                    <div className="mt-3">
                      <p className="mb-2 text-center text-sm font-semibold text-muted">
                        Move the pin to your home. Each tap moves it a short distance.
                      </p>
                      <div className="mx-auto grid w-fit grid-cols-3 gap-1" role="group" aria-label="Move location pin">
                        <span aria-hidden />
                        <Button type="button" variant="outline" className="min-h-touch min-w-touch rounded-control font-bold" aria-label="Move pin up" onClick={() => setCoords((c) => (c ? { ...c, lat: c.lat + 0.0009 } : c))}>↑ Up</Button>
                        <span aria-hidden />
                        <Button type="button" variant="outline" className="min-h-touch min-w-touch rounded-control font-bold" aria-label="Move pin left" onClick={() => setCoords((c) => (c ? { ...c, lng: c.lng - 0.0009 } : c))}>← Left</Button>
                        <Button type="button" variant="outline" className="min-h-touch min-w-touch rounded-control font-bold" aria-label="Move pin down" onClick={() => setCoords((c) => (c ? { ...c, lat: c.lat - 0.0009 } : c))}>↓ Down</Button>
                        <Button type="button" variant="outline" className="min-h-touch min-w-touch rounded-control font-bold" aria-label="Move pin right" onClick={() => setCoords((c) => (c ? { ...c, lng: c.lng + 0.0009 } : c))}>Right →</Button>
                      </div>
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    className="mt-3 min-h-[52px] w-full rounded-control font-extrabold"
                    disabled={!coords}
                    onClick={() => setMapOpen(false)}
                  >
                    Save location
                  </Button>
                  {!coords ? (
                    <p className="mt-2 text-center text-sm text-muted">
                      Tap the map to drop your pin first, or start the pin at the shop above.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <Field
              label="Landmark or anything to help the rider?"
              htmlFor="co-delivery-notes"
              optional
              helper={`${(formValues.deliveryInstructions ?? "").length} of 1000 letters`}
              error={errors.deliveryInstructions?.message}
            >
              <Input id="co-delivery-notes" maxLength={1000} enterKeyHint="next" {...register("deliveryInstructions")} />
            </Field>
          </section>
        ) : null}

        {/* Payment (D-146B): only the methods this branch accepts, from the
            public profile. No toggles / none enabled → no choice offered and
            no intent sent, exactly as before. Cash only — no online payment. */}
        <fieldset className={SHOP_CARD_CLASS}>
          <legend className="float-start mb-3 flex w-full items-center gap-2.5 text-lg font-extrabold tracking-tight text-ink">
            <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <Banknote className="h-5 w-5" />
            </span>
            How will you pay?
          </legend>
          {paymentOptions.length === 0 ? (
            <p className="clear-both rounded-card bg-warm px-4 py-3 text-base text-ink">
              {!hasChoice
                ? "Pay the shop in cash when you get your order. Choose delivery or pickup above and we will show how to pay."
                : isDelivery && deliveryReason
                  ? deliveryReason
                  : !isDelivery && pickupReason
                    ? pickupReason
                    : <>Pay the shop directly — {isDelivery ? "when your order arrives" : "at the counter"}. The shop
                        will confirm how to pay.</>}
            </p>
          ) : (
            <div className="clear-both space-y-2">
              {paymentOptions.map((opt) => {
                const selected = paymentIntent === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={cn(
                      RADIO_CARD,
                      selected ? "border-brand bg-brand-soft shadow-card" : "border-strong bg-surface",
                    )}
                  >
                    <input
                      type="radio"
                      name="paymentIntent"
                      value={opt.value}
                      checked={selected}
                      onChange={() => setPaymentIntent(opt.value)}
                      className="sr-only"
                    />
                    <span
                      aria-hidden
                      className={cn(
                        "grid h-12 w-12 shrink-0 place-items-center rounded-full",
                        selected ? "bg-brand text-on-brand" : "bg-brand-soft text-brand-deep",
                      )}
                    >
                      <Banknote className="h-6 w-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-extrabold leading-tight text-ink">{opt.label}</span>
                      {opt.hint ? <span className="mt-0.5 block text-sm font-medium text-muted">{opt.hint}</span> : null}
                    </span>
                    <span
                      aria-hidden
                      className={cn(
                        "grid h-7 w-7 shrink-0 place-items-center rounded-full border-2",
                        selected ? "border-brand bg-brand text-on-brand" : "border-strong text-transparent",
                      )}
                    >
                      <Check className="h-4 w-4" />
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {/* Exact cash amount only when it is actually exact and a
              cash option is actually offered (review P1-1): with an
              unknown fee/tax/service charge the total above is a
              partial estimate the summary labels as such — never
              "Pay Rs. X" beside it, and never blame the delivery
              fee on pickup or for a tax/service unknown. With no
              cash option offered, the plain line above already says
              how payment works; do not promise cash anyway. */}
          {!moneyUnknown && paymentOptions.length > 0 ? (
            <p className="clear-both mt-3 rounded-card bg-brand-soft px-4 py-3 text-base font-semibold text-brand-deep">
              Pay {money(estimatedTotal, shopCurrency)} in cash{" "}
              {isDelivery ? "when your food arrives" : "at the counter"}.
            </p>
          ) : null}
        </fieldset>

        <section className={SHOP_CARD_CLASS}>
          <Field label="Anything we should know?" htmlFor="co-notes" optional helper={`${(formValues.notes ?? "").length} of 1000 letters`} error={errors.notes?.message}>
            <Textarea
              id="co-notes"
              className="min-h-[72px]"
              maxLength={1000}
              placeholder="For example: less spicy, extra plates"
              {...register("notes")}
            />
          </Field>
        </section>
      </div>

      {/* Summary — DISPLAY estimate only; the shop's server total is final
          (expectedTotal guards it: a mismatch refuses, never re-prices
          silently). Discount is staff-only, so no discount line can appear
          here; delivery fee / service / tax show only as the branch and
          profile configure them. */}
      <section
        id="checkout-summary"
        className={`${SHOP_CARD_CLASS} scroll-mt-4 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1`}
        aria-label="Your order"
      >
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 id="checkout-summary-heading" className="text-xl font-extrabold tracking-tight text-ink">Your order</h2>
          <p role="status" aria-live="polite" className="sr-only">{lineAnnouncement}</p>
          <span className="rounded-badge bg-brand-soft px-3 py-1 text-sm font-extrabold text-brand-deep">
            {itemCount} {itemCount === 1 ? "item" : "items"}
          </span>
        </div>
        <p className="mb-3 flex items-start gap-2 text-base font-bold text-brand-deep">
          {isDelivery ? (
            <Bike className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          ) : (
            <ShoppingBag className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          )}
          <span>
            {!hasChoice
              ? `From ${profile.name}${branch ? ` (${branch.name})` : ""} — choose delivery or pickup above`
              : isDelivery
                ? `Delivery from ${profile.name}${branch ? ` (${branch.name})` : ""} to your address`
                : `Pickup from ${profile.name}${branch ? ` (${branch.name})` : ""}`}
            {hasChoice && !isDelivery && (branch?.address?.locality || branch?.address?.city) ? (
              <span className="block text-sm font-medium text-muted">
                {[branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ")}
              </span>
            ) : null}
          </span>
        </p>
        {/* Branch-switch cart revalidation notice: what happened to
            the cart on the switch + the check against this branch. */}
        <div className="mb-3 empty:mb-0">
          <BranchSwitchCartBanner
            slug={slug}
            branchCode={branch?.code ?? null}
            branchName={branch?.name ?? null}
            lines={cart.lines}
            menu={channelMenuQuery.isPlaceholderData ? null : (menuData ?? null)}
            unavailableCount={unavailable.length}
          />
        </div>
        {priceNote ? (
          <p role="status" className="mb-3 rounded-card bg-warning/10 px-3 py-2 text-base font-medium text-ink">{priceNote}</p>
        ) : null}
        {unavailable.length > 0 ? (
          <p className="mb-3 rounded-card bg-danger/10 px-3 py-2 text-sm font-semibold text-danger">
            {unavailable
              .map((l) => `${l.name} (${soldOutCodes.has(l.orderCode) ? "finished" : `not available for ${isDelivery ? "delivery" : "pickup"}`})`)
              .join(", ")}
            . Please remove {unavailable.length === 1 ? "it" : "them"} below
            {soldOutUnavailable.length === unavailable.length ? "" : ", or choose the other order type"}
            {" "}— nothing was removed for you.
          </p>
        ) : null}
        <ul className="divide-y divide-line">
          {cart.lines.map((line, lineIndex) => {
            const lineUnavailable = unavailableKeys.has(line.key);
            return (
              <li key={line.key} data-checkout-line className="py-3 first:pt-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-bold leading-snug text-ink">
                      <span>{line.name}</span>
                      {line.variantName ? (
                        <span className="ms-2 rounded-badge bg-brand-soft px-2 py-0.5 align-middle text-xs font-extrabold text-brand-deep">
                          {line.variantName}
                        </span>
                      ) : null}
                    </p>
                    {line.isDeal && dealComponentsLine(line.components) ? (
                      <p className="mt-1 text-sm font-semibold text-brand-deep">{dealComponentsLine(line.components)}</p>
                    ) : null}
                    {line.modifiers.length > 0 ? (
                      <ul className="mt-1 space-y-0.5 text-sm text-muted">
                        {line.modifiers.map((m) => (
                          <li key={m.orderCode}>
                            + {m.name}
                            {m.priceDelta ? ` · ${money(m.priceDelta, line.currency ?? shopCurrency)}` : " · Free"}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {line.notes ? <p className="mt-1 text-sm text-muted">Note: {line.notes}</p> : null}
                    {lineUnavailable ? (
                      <p className="mt-1 text-sm font-bold text-danger">
                        {soldOutCodes.has(line.orderCode)
                          ? "Finished — please remove this item"
                          : `Not available for ${isDelivery ? "delivery" : "pickup"}`}
                      </p>
                    ) : null}
                    <p className="mt-1 text-sm font-semibold text-muted">
                      {money(lineUnitDisplayPrice(line), line.currency ?? shopCurrency)} × {line.quantity}
                    </p>
                  </div>
                  <span className="shrink-0 text-base font-extrabold text-ink">
                    {money(lineDisplayPrice(line), line.currency ?? shopCurrency)}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Change ${line.name}`}
                    className="min-h-touch lg:min-h-10 px-2 text-sm font-bold text-brand-deep underline disabled:cursor-not-allowed disabled:text-muted disabled:opacity-60"
                    disabled={
                      lineUnavailable ||
                      mutation.isPending ||
                      waState === "preparing" ||
                      !menuItemForCartLine(channelMenuQuery.data, line)
                    }
                    onClick={() => setEditingLine(line)}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    data-remove-line
                    aria-label={`Remove ${line.name}`}
                    className="min-h-touch lg:min-h-10 px-2 text-sm font-bold text-danger underline"
                    disabled={mutation.isPending || waState === "preparing"}
                    onClick={() => removeLineWithFocus(line, lineIndex)}
                  >
                    Remove
                  </button>
                  </span>
                  <div
                    role="group"
                    aria-label={line.name}
                    className="inline-flex items-center gap-0.5 rounded-control bg-brand p-1 text-on-brand shadow-card"
                  >
                    <button
                      type="button"
                      aria-label={`One less ${line.name}`}
                      className="flex min-h-touch lg:min-h-10 min-w-touch lg:min-w-10 items-center justify-center rounded-control bg-white/15 transition hover:bg-white/25 disabled:opacity-40 motion-reduce:transition-none"
                      disabled={mutation.isPending || waState === "preparing"}
                      onClick={() => {
                        if (line.quantity <= 1) removeLineWithFocus(line, lineIndex);
                        else { setPriceNote(null); cart.setQty(line.key, line.quantity - 1); }
                      }}
                    >
                      <Minus className="h-5 w-5" aria-hidden />
                    </button>
                    <span role="status" aria-label={`Quantity ${line.quantity}`} className="min-w-8 text-center text-base font-extrabold">
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      aria-label={`One more ${line.name}`}
                      className="flex min-h-touch lg:min-h-10 min-w-touch lg:min-w-10 items-center justify-center rounded-control bg-white/15 transition hover:bg-white/25 disabled:opacity-40 motion-reduce:transition-none"
                      disabled={mutation.isPending || waState === "preparing"}
                      onClick={() => { setPriceNote(null); cart.setQty(line.key, line.quantity + 1); }}
                    >
                      <Plus className="h-5 w-5" aria-hidden />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <dl className="mt-2 space-y-1.5 border-t border-line pt-3 text-base">
          <div className="flex justify-between">
            <dt className="text-muted">Food total</dt>
            <dd className="font-semibold text-ink">{money(subtotal, shopCurrency)}</dd>
          </div>
          {isDelivery ? (
            <div className="flex justify-between">
              <dt className="text-muted">Delivery fee</dt>
              <dd className="font-semibold text-ink">
                {/* Unknown (null) fee is never "Free". */}
                {branch?.deliveryFeeAmount == null
                  ? "The shop will confirm the fee"
                  : deliveryFee === 0
                    ? "Free"
                    : money(deliveryFee, shopCurrency)}
              </dd>
            </div>
          ) : null}
          {serviceUnknown ? (
            <div className="flex justify-between">
              <dt className="text-muted">Service charge</dt>
              <dd className="font-semibold text-ink">The shop will confirm</dd>
            </div>
          ) : null}
          {taxUnknown ? (
            <div className="flex justify-between">
              <dt className="text-muted">Tax</dt>
              <dd className="font-semibold text-ink">The shop will confirm</dd>
            </div>
          ) : null}
          {serviceRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">Service charge ({serviceRate}%)</dt>
              <dd className="font-semibold text-ink">{money(serviceEstimate, shopCurrency)}</dd>
            </div>
          ) : null}
          {taxRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">Tax ({taxRate}%)</dt>
              <dd className="font-semibold text-ink">{money(taxEstimate, shopCurrency)}</dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between border-t-2 border-dashed border-line pt-3">
            <dt className="text-lg font-extrabold text-ink">
              {moneyUnknown ? "Total so far" : "Total"}
            </dt>
            <dd className="text-2xl font-extrabold tracking-tight text-brand-deep" aria-live="polite">
              {money(estimatedTotal, shopCurrency)}
              {moneyUnknown ? (
                <span className="block text-sm font-bold">
                  + {feeUnknown ? "delivery fee" : "tax/service"} to confirm
                </span>
              ) : null}
            </dd>
          </div>
        </dl>
        <p className="mt-3 flex items-center gap-2 text-base font-semibold text-ink">
          <Banknote className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          You will pay: {payLine}
        </p>
        <p className="mt-1 text-sm text-muted">
          {moneyUnknown
            ? "This total does not include the amount the shop will confirm above. The shop confirms your final total."
            : "This is an estimate. The shop confirms your final total."}
        </p>
      </section>

      </div>

      {/* E-14: Change reopens the item sheet prefilled over checkout —
          scroll and form place are preserved; saving replaces the one
          line and every total below recomputes from the new line. */}
      <ItemSheet
        item={editingLine ? menuItemForCartLine(channelMenuQuery.data, editingLine) : null}
        open={editingLine !== null}
        onClose={() => setEditingLine(null)}
        initialLine={editingLine}
        onAdd={(line) => {
          if (!editingLine) return;
          cart.replace(replaceCartLine(cart.lines, editingLine.key, line));
          setPriceNote(`Updated ${line.name}. Please check your new total below before you place your order.`);
        }}
      />

      {/* Place-order dock (PS-01): FIXED to the viewport bottom like the
          storefront CartBar — as the last grid row it had zero travel
          and could never stick. It stays inside the <form> so the submit
          button keeps its form semantics, outside the grid so it is
          always under the thumb; the form's bottom padding keeps the
          last content clear of it. Centred max-width on desktop. The
          reason a disabled button is disabled sits directly above it —
          never a silent grey button. */}
      <div
        data-testid="place-order-bar"
        className="fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-40 max-h-[50dvh] overflow-y-auto px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-3 sm:bottom-0 sm:px-7"
        style={{ background: "var(--sf-paper-2, #f6f1e7)" }}
      >
        <div className="mx-auto w-full max-w-3xl space-y-2">
          {termsQuery.isLoading || termsCheckFailed || termsRequired || privacyPublished ? (
            <div className="rounded-card border border-line bg-surface px-3 py-2">
              {termsQuery.data ? (
                <>
                  <details className="mb-2 rounded-control border border-line bg-warm px-3 py-2">
                    <summary className="flex min-h-touch cursor-pointer items-center py-2 text-sm font-bold text-ink">Read this shop’s Ordering Terms (version {termsQuery.data.version})</summary>
                    <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words border-t border-line py-2 text-sm leading-relaxed text-ink">{termsQuery.data.content}</div>
                    <Link to={`${base}/ordering-terms`} target="_blank" rel="noreferrer" className="inline-flex min-h-touch items-center text-sm font-bold text-brand underline">Open full page</Link>
                  </details>
                  <label htmlFor="accept-ordering-terms" className="flex min-h-touch items-center gap-3 text-sm text-ink">
                    <input id="accept-ordering-terms" type="checkbox" checked={termsAccepted} onChange={(event) => setTermsAccepted(event.target.checked)} className="h-5 w-5 shrink-0 accent-brand" />
                    <span>
                      I agree to this shop’s <Link to={`${base}/ordering-terms`} target="_blank" rel="noreferrer" className="font-bold text-brand underline">Ordering Terms</Link>.
                      {/* Link only a published policy (owner hybrid
                          ruling): an unpublished Privacy Policy gets
                          the plain honest state, never a link to a
                          not-published page. Consent snapshot
                          semantics are unchanged. */}
                      {privacyPublished ? (
                        <> <Link to={`${base}/privacy`} target="_blank" rel="noreferrer" className="font-bold text-brand underline">Privacy Policy</Link></>
                      ) : (
                        <span className="text-muted"> This shop has not published a Privacy Policy.</span>
                      )}
                    </span>
                  </label>
                </>
              ) : termsCheckFailed ? (
                <p role={termsQuery.isError ? "alert" : "status"} className="text-sm text-ink">
                  We could not load the shop’s Ordering Terms.
                  <button type="button" onClick={() => void termsQuery.refetch()} className="ms-2 min-h-touch font-bold text-brand underline">Try again</button>
                </p>
              ) : termsQuery.isLoading ? (
                <p role="status" className="text-sm text-ink">Loading this shop’s Ordering Terms…</p>
              ) : null}
              {privacyPublished ? (
                <details className="mt-2 rounded-control border border-line bg-warm px-3 py-2">
                  <summary className="flex min-h-touch cursor-pointer items-center py-2 text-sm font-bold text-ink">
                    Read this shop’s Privacy Policy{privacyQuery.data ? ` (version ${privacyQuery.data.version})` : ""}
                  </summary>
                  {privacyQuery.data ? (
                    <>
                      <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words border-t border-line py-2 text-sm leading-relaxed text-ink">{privacyQuery.data.content}</div>
                      <Link to={`${base}/privacy`} target="_blank" rel="noreferrer" className="inline-flex min-h-touch items-center text-sm font-bold text-brand underline">Open full page</Link>
                    </>
                  ) : privacyQuery.isError ? (
                    <p className="border-t border-line py-2 text-sm text-ink">
                      We could not load the Privacy Policy here.{" "}
                      <Link to={`${base}/privacy`} target="_blank" rel="noreferrer" className="inline-flex min-h-touch items-center font-bold text-brand underline">Open the Privacy Policy page</Link>
                    </p>
                  ) : (
                    <p role="status" className="border-t border-line py-2 text-sm text-ink">Loading the Privacy Policy…</p>
                  )}
                </details>
              ) : null}
            </div>
          ) : null}
          {serverError ? (
            <p role="alert" className="rounded-card bg-danger/10 px-3 py-2 text-base font-semibold text-danger">
              {serverError}
            </p>
          ) : null}
          {disabledReason && !mutation.isPending ? (
            <p className="rounded-card bg-warning/10 px-3 py-2 text-base font-semibold text-ink">
              {disabledReason}
            </p>
          ) : null}
          {menuCheckFailed && !mutation.isPending ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="min-h-[52px] w-full rounded-control font-extrabold"
              onClick={() => void channelMenuQuery.refetch()}
              disabled={channelMenuQuery.isFetching}
            >
              {channelMenuQuery.isFetching ? "Checking…" : "Check the menu again"}
            </Button>
          ) : null}
          <Button
            type="submit"
            size="lg"
            className="min-h-[64px] w-full justify-between gap-3 rounded-control px-5 text-start text-[17px] font-extrabold shadow-bar"
            disabled={mutation.isPending || waState === "preparing" || disabledReason !== null}
            onClick={handlePlaceOrderClick}
          >
            <span className="leading-tight">
              {mutation.isPending
                ? "Placing your order…"
                : waState === "preparing"
                  ? "Preparing WhatsApp message…"
                  : usableWhatsApp
                    ? "Place order & continue to WhatsApp"
                    : "Place order"}
            </span>
            <span className="shrink-0 rounded-control bg-white/15 px-4 py-2 text-base font-extrabold">
              {money(estimatedTotal, shopCurrency)}
              {moneyUnknown ? " + amount to confirm" : ""}
            </span>
          </Button>
          {!disabledReason ? (
            <p className="text-center text-sm text-muted">
              {usableWhatsApp
                ? "Your order is saved with the shop, then WhatsApp opens — just press Send there."
                : "This shop has not set up WhatsApp ordering messages — your order still goes straight to the shop."}
            </p>
          ) : null}
        </div>
      </div>
    </form>
  );
}

function CheckoutInner({
  slug,
  branchCode,
  typeParam,
}: {
  slug: string;
  branchCode?: string | null;
  typeParam?: string | null;
}) {
  const { base } = useShopRoute();
  const navigate = useNavigate();
  // Banner "Try again now" is the single retry while it shows.
  const serverDown = useServerDown();
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: ({ signal }) => getProfile(slug, signal),
    retry: firstPaintRetry,
    staleTime: 60_000,
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  const profile = profileQuery.data;
  // The public profile already contains the authoritative branch list.
  const branches = profile?.branches ?? [];
  const { branch, unknownBranch } = (() => {
    if (!profile) return { branch: undefined, unknownBranch: false };
    if (branchCode) return resolveBranch(branches, branchCode);
    // No ?branch=: the saved location's branch is the checkout branch
    // (deep link / refresh must not lose it); stale saved falls back
    // and the gate re-asks instead of a not-found page.
    const savedCode = loadLocation(slug)?.branchCode;
    const effective =
      savedCode && branches.some((b) => b.code === savedCode) ? savedCode : undefined;
    return resolveBranch(branches, effective);
  })();

  // Q-12h: per-shop title, restored on leave.
  const shopNameForTitle = profile?.name;
  useEffect(() => {
    if (!shopNameForTitle) return;
    const previous = document.title;
    document.title = `Place your order — ${shopNameForTitle}`;
    return () => { document.title = previous; };
  }, [shopNameForTitle]);
  const area = [branch?.address?.locality, branch?.address?.city]
    .filter(Boolean)
    .join(", ");
  // E-12 phone-only card: branch phone, then shop phone, WhatsApp last.
  const shopPhone =
    branch?.phone ?? profile?.phone ?? branch?.whatsAppNumber ?? profile?.whatsAppNumber ?? null;

  const page = (
    <main id="main-content" tabIndex={-1} className="sf-root sf-journey sf-has-bottom-nav w-full outline-none" {...shopLookRootProps(profile)}>
      <ShopCoverStrip profile={profile} config={shopLookOf(profile)} />
      {/* Journey header: the restaurant's own colours and name stay on
          screen from menu to confirmation, so checkout never feels like
          leaving the restaurant for an admin form. */}
      <header
        className="sf-journey-header text-white shadow-card"
        style={journeyHeaderStyle(profile, shopLookOf(profile))}
      >
        <div className="mx-auto w-full max-w-6xl px-4 pb-6 pt-3 sm:px-7">
          <div className="flex items-center justify-between gap-3">
            <BackIcon
              label="Back to menu"
              tone="dark"
              to={branchCode ? shopPagePath(base, "home") : shopPagePath(base, "home")}
            />
            {profile ? (
              <span className="flex min-w-0 items-center gap-2.5">
                <ShopLogo
                  logoUrl={profile.logoUrl}
                  name={profile.name}
                  className="aspect-square h-10 w-10 shrink-0 rounded-card object-cover"
                  fallbackClassName="grid h-10 w-10 shrink-0 place-items-center rounded-card bg-white/15 text-base font-extrabold"
                />
                <span className="truncate text-base font-extrabold">{profile.name}</span>
              </span>
            ) : null}
          </div>
          <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">
            Place your order
          </h1>
          {profile ? (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-medium text-white/85">
              <span>
                from {profile.name}
                {branch ? ` · ${branch.name}` : ""}
                {area ? ` · ${area}` : ""}
              </span>
              {branch?.availability ? (
                <span className="inline-flex min-h-6 items-center rounded-badge bg-white/15 px-2 py-[3px] text-xs font-semibold text-white">
                  {statusLineOf(branch) ?? (branch.availability.isOpen ? "Open now" : closedReason(branch))}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      </header>
      <div className="mx-auto w-full max-w-6xl px-4 pt-5 sm:px-7">
        {profileQuery.isLoading ? (
          <div role="status" aria-label="Loading checkout" className="grid gap-4 lg:grid-cols-2">
            <span className="sr-only">Loading…</span>
            <div aria-hidden className="space-y-4">
              <div className="h-36 rounded-card bg-surface shadow-card motion-safe:animate-pulse" />
              <div className="h-52 rounded-card bg-surface shadow-card motion-safe:animate-pulse" />
            </div>
            <div aria-hidden className="h-64 rounded-card bg-surface shadow-card motion-safe:animate-pulse" />
          </div>
        ) : profileQuery.isError || !profile ? (
          <div role="alert" className={`${SHOP_CARD_CLASS} mx-auto max-w-xl py-10 text-center`}>
            <p className="text-lg font-bold text-ink">This shop could not be loaded.</p>
            <p className="mt-1 text-base text-muted">
              Your connection may have dropped, or the link may be old.
            </p>
            {!serverDown ? (
              <Button size="lg" className="mt-5 min-h-touch rounded-control px-6 text-base font-extrabold" onClick={() => void profileQuery.refetch()}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : profile && !profile.digitalMenuEnabled ? (
          <div role="alert" className={`${SHOP_CARD_CLASS} mx-auto max-w-xl py-10 text-center`}>
            <span className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <Phone className="h-8 w-8" aria-hidden />
            </span>
            <p className="text-lg font-bold text-ink">
              This shop takes orders by phone.
            </p>
            <p className="mt-1 text-base text-muted">
              Please call {profile.name} to order.
            </p>
            {shopPhone ? (
              <a href={telHref(shopPhone) ?? undefined} className="mt-5 inline-block">
                <Button size="lg" className="min-h-touchxl rounded-control px-7 text-lg font-extrabold">
                  <Phone className="h-5 w-5" aria-hidden /> Call {shopPhone}
                </Button>
              </a>
            ) : null}
          </div>
        ) : unknownBranch ? (
          <div role="alert" className={`${SHOP_CARD_CLASS} mx-auto max-w-xl py-10 text-center`}>
            <p className="text-lg font-bold text-ink">
              We could not find this branch of {profile.name}.
            </p>
            <p className="mt-1 text-base text-muted">The link may be old.</p>
            <Link to={shopPagePath(base, "home")} className="mt-5 inline-block">
              <Button size="lg" className="min-h-[52px] rounded-control px-7 font-extrabold">
                Go to the shop page
              </Button>
            </Link>
          </div>
        ) : (
          // Cart keyed by the RESOLVED branch code (same key the storefront
          // used), so a direct checkout URL without ?branch= still finds
          // the customer's cart instead of showing it empty.
          <CartProvider slug={slug} branchCode={branch?.code ?? branchCode}>
            <CheckoutForm
              slug={slug}
              profile={profile}
              branch={branch}
              allBranches={branches}
              initialChoice={
                typeParam === "delivery" || typeParam === "pickup"
                  ? typeParam
                  : (loadLocation(slug)?.branchCode === branch?.code &&
                      loadLocation(slug)!.method !== "dinein"
                      ? (loadLocation(slug)!.method as "delivery" | "pickup")
                      : loadChoice(slug, branch?.code))
              }
            />
          </CartProvider>
        )}
      </div>
      {/* Footer branch facts only for the real order branch
          (explicit ?branch= or the saved location) — never a
          default-resolved guess (redesign footer, hybrid ruling). */}
      <ShopJourneyFooter
        profile={profile}
        branch={
          (branchCode || loadLocation(slug)?.branchCode === branch?.code)
            ? branch
            : undefined
        }
      />
      <ShopBottomNav
        base={base}
        profile={profile}
        active="cart"
        cartCount={storedCartCount(slug, branch?.code ?? branchCode)}
        onCart={() => document.getElementById("checkout-summary")?.scrollIntoView({ behavior: "smooth" })}
      />
    </main>
  );

  // Mandatory location gate (owner 2026-12-16): a checkout deep link
  // cannot bypass city+branch selection. Loading / shop-not-found /
  // unknown-branch states render as before; the gate itself exempts
  // phone-only shops and shops with no orderable branch.
  if (!profile || unknownBranch) return page;
  return (
    <LocationGate
      slug={slug}
      profile={profile}
      branches={branches}
      branchesLoading={false}
      branchesError={false}
      onRetryBranches={() => void profileQuery.refetch()}
      // Only an explicit ?branch= is required/preselected; without
      // it the saved branch (already resolved above) is the branch.
      requiredBranchCode={branchCode ? (branch?.code ?? null) : null}
      onConfirmed={(next) => {
        // FA-RW-12: a dine-in selection has no checkout — back to the
        // branch menu with its honest order-at-table state.
        if (next.method === "dinein") {
          navigate(shopPagePath(base, "home"), { replace: true });
          return;
        }
        if (next.branchCode !== branchCode || next.method !== typeParam) {
          navigate(
            `${base}/checkout?branch=${next.branchCode}&type=${next.method}`,
            { replace: true },
          );
        }
      }}
    >
      {(loc) =>
        loc?.method === "dinein" ? (
          <main id="main-content" tabIndex={-1} className="sf-root mx-auto w-full max-w-3xl px-4 py-10 outline-none" {...shopLookRootProps(profile)}>
            <div role="alert" className="rounded-card border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
              <h1 className="mb-1 text-xl font-bold text-ink">{profile.name}</h1>
              <p className="text-base text-ink">
                This branch is dine-in only. Please scan the QR code on your table to
                order, or call the shop.
              </p>
              <Link to={shopPagePath(base, "home")} className="mt-3 inline-block">
                <Button size="sm">See the menu</Button>
              </Link>
            </div>
          </main>
        ) : (
          page
        )
      }
    </LocationGate>
  );
}

export default function CheckoutPage() {
  useEffect(() => { document.title = "Place your order — Dastarkhwan"; }, []);
  const { slug } = useShopRoute();
  const [searchParams] = useSearchParams();
  const branchCode = searchParams.get("branch");
  return (
    <CheckoutInner slug={slug} branchCode={branchCode} typeParam={searchParams.get("type")} />
  );
}

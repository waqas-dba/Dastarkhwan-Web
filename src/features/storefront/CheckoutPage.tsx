import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, MapPin, MessageCircle, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { money } from "@/lib/format";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { newIdempotencyKey } from "@/lib/idempotency";
import { cn } from "@/lib/utils";
import { getMenu, getProfile, placeOrder } from "./api";
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";
import {
  closeWhatsAppWindow,
  openWhatsAppForPlacedOrder,
  preOpenWhatsAppWindow,
  type WhatsAppHandoffState,
} from "./whatsappHandoff";
import { sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";
import type { CSSProperties } from "react";
import { CartProvider, useCart, distanceKm, estimateTotals, lineDisplayPrice, pointInPolygon, repriceLines } from "./cart";
import {
  channelName,
  closedReason,
  isBranchClosed,
  isValidPkMobile,
  loadChoice,
  orderTypeNumber,
  resolveBranch,
  saveChoice,
  unavailableLines,
  type OrderChoice,
} from "./orderType";
import type { PublicBranch, PublicOrderRequest, StoreProfile } from "./types";

const MapPicker = lazy(() =>
  import("@/components/shared/MapPicker").then((m) => ({ default: m.MapPicker })),
);

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";
const ORDER_TYPE_TAKEAWAY = 0;
const ORDER_TYPE_DELIVERY = 2;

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
  initialChoice,
}: {
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
  initialChoice: OrderChoice | null;
}) {
  const cart = useCart();
  const queryClient = useQueryClient();
  const [placedNumber, setPlacedNumber] = useState<string | null>(null);
  const [placedPhone, setPlacedPhone] = useState("");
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
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locNote, setLocNote] = useState<string | null>(null);
  // S-6: one idempotency key per attempt CONTENT. Retrying the identical
  // order reuses the key (safe); editing cart/name/phone after a failed or
  // lost attempt mints a new key instead of idempotency_conflict.
  const idemRef = useRef<{ key: string; fingerprint: string } | null>(null);
  const [priceNote, setPriceNote] = useState<string | null>(null);
  // Total of the last orders.price_changed refusal. A second refusal at
  // the SAME total means the refetched menu did not change anything —
  // claiming "prices updated, check the new total" then loops forever
  // (live-found: every order refused while the total never moved).
  const lastPriceChangedTotal = useRef<number | null>(null);

  const channels = branch?.channels;
  const canTakeaway = channels?.takeaway ?? false;
  const canDelivery = channels?.delivery ?? false;
  const closed = isBranchClosed(branch);
  // The type chosen on the storefront (popup/pill) carries through; the
  // customer can still change it here, and the change is remembered.
  const preferredType = initialChoice ? orderTypeNumber(initialChoice) : null;
  const defaultType =
    preferredType === ORDER_TYPE_DELIVERY && canDelivery
      ? ORDER_TYPE_DELIVERY
      : preferredType === ORDER_TYPE_TAKEAWAY && canTakeaway
        ? ORDER_TYPE_TAKEAWAY
        : canTakeaway
          ? ORDER_TYPE_TAKEAWAY
          : ORDER_TYPE_DELIVERY;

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
          orderType: z.coerce
            .number()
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
              code: z.ZodIssueCode.custom,
              path: ["deliveryAddress"],
              message: "Please write your delivery address so the rider can find you",
            });
          }
        }),
    [],
  );

  const {
    register,
    handleSubmit,
    watch,
    getValues,
    setFocus,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      customerName: "",
      customerPhone: "",
      orderType: defaultType,
    },
  });

  // ROOT CAUSE FIX (2026-12-11): RHF stores the tapped radio's value as
  // the STRING "2"/"0" (valueAsNumber is not applied to radios). The old
  // strict `watch("orderType") === 2` was therefore false exactly when
  // the customer tapped Delivery — the address block never rendered,
  // payment options/fee/channel menu stayed on pickup, and submit failed
  // validation on the hidden address field with no visible error and no
  // request. Coerce ONCE here; every comparison below (highlight,
  // payment options, channel menu, fee, location rules) and the submit
  // body read this same number.
  const orderType = Number(watch("orderType"));
  const isDelivery = orderType === ORDER_TYPE_DELIVERY;
  // WhatsApp handoff is offered only when THIS BRANCH has its own
  // usable number — branch contacts are branch-own only, the shop
  // number is never used for a branch.
  const usableWhatsApp = hasUsableWhatsAppNumber(
    branch?.whatsAppNumber?.trim() ? branch.whatsAppNumber : null,
  );
  const shopPhone = branch?.phone ?? null;
  // D-146B: the public profile now projects the branch's accepted payment
  // methods, so checkout offers only those and sends the chosen intent
  // (CashAtCounter=0, CashOnDelivery=1). No online payment exists. Cash-at-counter
  // only makes sense for pickup, cash-on-delivery only for delivery. When
  // the profile carries no toggles (older backend) or none is enabled for
  // this fulfilment type, no choice is offered and the intent stays null —
  // an absent intent is never refused.
  const paymentMethods = branch?.paymentMethods ?? null;
  const paymentOptions: { value: number; label: string; hint?: string }[] = [];
  if (paymentMethods) {
    if (!isDelivery && paymentMethods.cashAtCounter)
      paymentOptions.push({ value: 0, label: "Cash at the counter", hint: "Pay when you collect your order" });
    if (isDelivery && paymentMethods.cashOnDelivery)
      paymentOptions.push({ value: 1, label: "Cash on delivery", hint: "Pay the rider when your order arrives" });
  }
  const [paymentIntent, setPaymentIntent] = useState<number | null>(null);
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
    queryFn: () => getMenu(slug, branch?.code ?? null, channelName(currentChoice)),
    enabled: !!branch && (isDelivery ? canDelivery : canTakeaway),
  });
  const unavailable = channelMenuQuery.data
    ? unavailableLines(cart.lines, channelMenuQuery.data)
    : [];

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
  const shopCurrency =
    cart.lines.find((l) => l.currency)?.currency ??
    channelMenuQuery.data?.sections.flatMap((sec) => sec.items).find((i) => i.currency)?.currency ??
    null;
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
  const locationRequired = isDelivery && (branch?.deliveryRadiusKm != null || polygonArea);
  const locationMissing = locationRequired && !coords;
  const outsidePolygon =
    isDelivery && polygonArea && !!coords &&
    !pointInPolygon(coords.lat, coords.lng, branch?.deliveryPolygon);
  // Radius hint, same discipline: warn before placement using the branch
  // pin from the public profile; the server verdict is still final.
  const outsideRadius =
    isDelivery && !polygonArea && branch?.deliveryRadiusKm != null &&
    branch.latitude != null && branch.longitude != null && !!coords &&
    distanceKm(branch.latitude, branch.longitude, coords.lat, coords.lng) >
      branch.deliveryRadiusKm;
  const outsideArea = outsidePolygon || outsideRadius;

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
          : undefined,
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
  const disabledReason = closed
    ? `${closedReason(branch)}. You cannot place an order yet — please come back when we open, or call the shop.`
    : fulfilmentOptions.length === 0
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0
        ? `Some food in your order is not available for ${isDelivery ? "delivery" : "pickup"}. Please remove it or choose the other way.`
        : locationMissing
          ? "Add your location pin so the shop can check you are inside its delivery area."
          : outsideArea
            ? "This pin looks outside the shop's delivery area. Move the pin, or choose pickup instead."
            : null;

  const mutation = useMutation({
    mutationFn: (body: PublicOrderRequest) => placeOrder(slug, branch?.code ?? null, body),
    onSuccess: async (res, body) => {
      submittingRef.current = false;
      idemRef.current = null; // next order is a new attempt
      lastPriceChangedTotal.current = null;
      try {
        sessionStorage.setItem(`dk.orderPhone.${slug}.${res.orderNumber}`, body.customerPhone);
      } catch { /* storage blocked — status page will ask again */ }
      cart.clear();
      setServerError(null);
      // Keep the phone the customer already typed so the WhatsApp handoff
      // can use it — never ask for it again.
      setPlacedPhone(body.customerPhone);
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
            setServerError("This order was already sent once with different details. Please press Place order once more.");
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
          case "orders.payment_method_not_eligible":
            // The method was switched off after the page loaded; refetch
            // the profile so the offered set is current, then retry.
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            idemRef.current = null;
            setServerError("The shop could not accept that payment choice. Please press Place order once more — you pay the shop directly.");
            return;
          case "orders.channel_not_eligible":
            setServerError(
              "The shop cannot take this kind of order right now. Please pick another way, or call the shop.",
            );
            return;
          default:
            break;
        }
      }
      setServerError(problemMessage(err));
    },
  });

  const openMap = () => {
    setMapSeed((n) => n + 1);
    setMapOpen(true);
  };

  const useMyLocation = () => {
    setLocNote(null);
    if (!("geolocation" in navigator)) {
      setLocNote(
        "Your phone cannot share your location. You can drop the pin yourself on the map — your address above is still needed.",
      );
      openMap();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Both coordinates or neither — a half location is never sent.
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocNote("Location added. You can move the pin on the map if it is not exact.");
        if (mapOpen) setMapSeed((n) => n + 1);
      },
      () => {
        // Denied/unavailable is not a dead end: the address still counts
        // and the pin can be dropped by hand. An existing pin is kept.
        setLocNote(
          "Location permission was not given. You can drop the pin yourself on the map — your address above is still needed.",
        );
        openMap();
      },
      { timeout: 10_000 },
    );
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
      preOpened: win,
    })
      .then(setWaState)
      .finally(() => {
        waRetryRef.current = false;
      });
  };

  const onInvalid = (fieldErrors: typeof errors) => {
    const first = (["customerName", "customerPhone", "deliveryAddress"] as const).find(
      (k) => fieldErrors[k],
    );
    if (first) {
      setFocus(first);
      document
        .getElementById(
          first === "customerName"
            ? "co-name"
            : first === "customerPhone"
              ? "co-phone"
              : "co-address",
        )
        ?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    }
  };

  const onSubmit = (values: FormValues) => {
    if (cart.lines.length === 0 || mutation.isPending || submittingRef.current) return;
    submittingRef.current = true;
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
    });
    if (!idemRef.current || idemRef.current.fingerprint !== fingerprint) {
      idemRef.current = { key: newIdempotencyKey(), fingerprint };
    }
    const body: PublicOrderRequest = {
      lines: cart.lines.map((line) => ({
        menuItemId: EMPTY_GUID,
        variantId: null,
        modifierIds: [],
        quantity: line.quantity,
        notes: line.notes ?? null,
        orderCode: line.orderCode,
        variantOrderCode: line.variantOrderCode ?? null,
        modifierOrderCodes: line.modifiers.map((m) => m.orderCode),
      })),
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
    };
    setServerError(null);
    mutation.mutate(body);
  };

  if (placedNumber) {
    return (
      <div className="rounded-xl border border-line bg-surface p-6 text-center">
        <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
        <h1 className="text-2xl font-bold text-ink">Order placed</h1>
        <p className="mt-3 text-sm text-muted">Your order number</p>
        <p className="text-4xl font-bold tracking-wide text-brand-deep">
          <bdi>{placedNumber}</bdi>
        </p>
        {waState === "opened" ? (
          <p role="status" className="mx-auto mt-3 max-w-sm text-base text-ink">
            Your order is saved with {profile.name}. WhatsApp has opened with your
            order message — press <strong>Send</strong> there so the shop also gets
            it on WhatsApp.
          </p>
        ) : waState === "preparing" ? (
          <p role="status" className="mx-auto mt-3 max-w-sm text-base text-ink">
            Your order is saved with {profile.name}. Preparing your WhatsApp
            message…
          </p>
        ) : waState === "no-number" ? (
          <p role="status" className="mx-auto mt-3 max-w-sm text-base text-ink">
            This shop has not set up WhatsApp ordering messages, so no WhatsApp
            message could be prepared. Your order is saved in the shop&apos;s
            system. Save this number — you can check your order with it and your
            mobile number.
          </p>
        ) : (
          <p role="status" className="mx-auto mt-3 max-w-sm text-base text-ink">
            Your order is saved with the shop, but WhatsApp did not open. Do not
            place the order again — tap below to try WhatsApp again.
          </p>
        )}
        <div className="mt-5 flex flex-col gap-2">
          {waState === "blocked" || waState === "failed" ? (
            <Button variant="accent" size="lg" className="w-full" onClick={retryWhatsApp}>
              <MessageCircle className="h-5 w-5" aria-hidden /> Try WhatsApp again
            </Button>
          ) : null}
          {waState === "opened" ? (
            <>
              <Button variant="accent" size="lg" className="w-full" onClick={retryWhatsApp}>
                <MessageCircle className="h-5 w-5" aria-hidden /> Open WhatsApp again
              </Button>
              <p className="text-sm text-muted">
                Only if you did not send it yet — check WhatsApp first so the shop
                does not get it twice.
              </p>
            </>
          ) : null}
          {waState === "preparing" ? (
            <Button variant="accent" size="lg" className="w-full" disabled>
              <MessageCircle className="h-5 w-5" aria-hidden /> Preparing WhatsApp
              message…
            </Button>
          ) : null}
          {waState === "no-number" && shopPhone ? (
            <a href={`tel:${shopPhone}`} className="block">
              <Button variant="accent" size="lg" className="w-full">
                <Phone className="h-5 w-5" aria-hidden /> Call the shop
              </Button>
            </a>
          ) : null}
          <Link to={`/s/${slug}/order/${encodeURIComponent(placedNumber)}`}>
            <Button size="lg" className="w-full">
              Check my order
            </Button>
          </Link>
          <Link to={branch?.code ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}>
            <Button variant="outline" className="w-full">
              Back to the menu
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface p-6 text-center">
        <p className="text-base text-ink">Your order is empty. Tap Add on any food you like.</p>
        <Link
          to={branch?.code ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}
          className="mt-4 inline-block"
        >
          <Button>Back to the menu</Button>
        </Link>
      </div>
    );
  }


  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} noValidate className="sf-checkout-form space-y-4 [&>div]:rounded-[20px] [&>div]:bg-surface [&>div]:p-5 [&>div]:shadow-card [&>div]:ring-1 [&>div]:ring-black/5 [&>fieldset]:rounded-[20px] [&>fieldset]:bg-surface [&>fieldset]:p-5 [&>fieldset]:shadow-card [&>fieldset]:ring-1 [&>fieldset]:ring-black/5 [&>fieldset>legend]:float-left [&>fieldset>legend]:w-full">
      {/* Fulfilment */}
      <fieldset>
        <legend className="mb-3 text-lg font-extrabold tracking-tight text-ink">
          {"How will you get your order?"}
        </legend>
        {closed ? (
          // The full "cannot place an order" sentence is the alert right
          // above the button (disabledReason); saying it here too made
          // screen readers announce it twice.
          <p className="text-base font-medium text-danger">{closedReason(branch)}</p>
        ) : fulfilmentOptions.length === 0 ? (
          <p className="text-base text-muted">
            This shop does not take online orders for delivery or pickup. Please call
            the shop to order.
          </p>
        ) : (
          <div className="space-y-2">
            {fulfilmentOptions.map((opt) => (
              <label
                key={opt.value}
                className={cn(
                  "flex min-h-touch cursor-pointer items-center gap-2 rounded-lg border px-3 py-2",
                  orderType === opt.value ? "border-brand bg-brand-soft" : "border-strong bg-surface",
                )}
              >
                <input
                  type="radio"
                  value={opt.value}
                  className="h-5 w-5 accent-brand"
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
                />
                <span>
                  <span className="block text-base text-ink">{opt.label}</span>
                  {opt.hint ? (
                    <span className="block text-sm text-muted">{opt.hint}</span>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {/* Contact */}
      <div>
        <Field label="Your name" htmlFor="co-name" error={errors.customerName?.message}>
          <Input id="co-name" maxLength={160} autoComplete="name" {...register("customerName")} />
        </Field>
        <Field
          label="Your mobile number"
          htmlFor="co-phone"
          error={errors.customerPhone?.message}
        >
          <Input
            id="co-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="03XX XXXXXXX"
            {...register("customerPhone")}
          />
        </Field>
      </div>

      {/* Delivery details — absent for takeaway */}
      {isDelivery ? (
        <div>
          <Field
            label="Delivery address"
            htmlFor="co-address"
            helper="Write enough detail so the shop or rider can find you."
            error={errors.deliveryAddress?.message}
          >
            <Textarea
              id="co-address"
              rows={3}
              placeholder="House/flat, street, area, city and nearby landmark"
              {...register("deliveryAddress")}
            />
          </Field>

          {/* Location pin (§5.5): optional with no delivery area set,
              required when the branch set a distance or drew its area —
              driven by the public branch profile, never hardcoded. */}
          <div className="mb-4">
            <p className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
              Location pin
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-extrabold",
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
                : "A pin helps the rider find you. You can order with your address only."}
            </p>
            {coords ? (
              <p role="status" className="mb-3 text-base font-semibold text-success">
                ✓ Location added
              </p>
            ) : null}
            {outsideArea ? (
              <p role="alert" className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-base font-medium text-ink">
                This pin looks outside the shop&apos;s delivery area. Move the pin
                if it is wrong, or choose pickup instead.
              </p>
            ) : null}
            <div className="flex flex-col gap-2">
              <Button type="button" variant="outline" className="min-h-touch w-full" onClick={useMyLocation}>
                <MapPin className="h-5 w-5" aria-hidden /> Use my current location
              </Button>
              <p className="text-center text-sm text-muted">
                Your phone will ask permission first.
              </p>
              <Button
                type="button"
                variant="outline"
                className="min-h-touch w-full"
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
                  className="min-h-touch w-full"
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
                    overlayRadiusKm={polygonArea ? null : (branch?.deliveryRadiusKm ?? null)}
                    overlayPolygon={
                      polygonArea
                        ? (branch?.deliveryPolygon?.map(
                            (pt) => [pt.latitude, pt.longitude] as [number, number],
                          ) ?? null)
                        : null
                    }
                    hint="Tap the map to drop your pin where the food should come. Drag the pin to fix it. The shaded part is where the shop delivers."
                  />
                </Suspense>
                <Button
                  type="button"
                  className="mt-3 min-h-touch w-full"
                  disabled={!coords}
                  onClick={() => setMapOpen(false)}
                >
                  Save location
                </Button>
                {!coords ? (
                  <p className="mt-2 text-center text-sm text-muted">
                    Tap the map to drop your pin first.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <Field
            label="Landmark or anything to help the rider?"
            htmlFor="co-delivery-notes"
            optional
          >
            <Input id="co-delivery-notes" maxLength={1000} {...register("deliveryInstructions")} />
          </Field>
        </div>
      ) : null}

      {/* Payment (D-146B): only the methods this branch accepts, from the
          public profile. No toggles / none enabled → no choice offered and
          no intent sent, exactly as before. */}
      <fieldset>
        <legend className="mb-3 text-lg font-extrabold tracking-tight text-ink">How will you pay?</legend>
        {paymentOptions.length === 0 ? (
          <p className="rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink">
            Pay the shop directly — {isDelivery ? "when your order arrives" : "at the counter"}. The shop
            will confirm how to pay.
          </p>
        ) : (
          <div className="space-y-2">
            {paymentOptions.map((opt) => (
              <label
                key={opt.value}
                className={cn(
                  "flex min-h-touch cursor-pointer items-center gap-2 rounded-lg border px-3 py-2",
                  paymentIntent === opt.value ? "border-brand bg-brand-soft" : "border-strong bg-surface",
                )}
              >
                <input
                  type="radio"
                  name="paymentIntent"
                  value={opt.value}
                  checked={paymentIntent === opt.value}
                  onChange={() => setPaymentIntent(opt.value)}
                  className="h-5 w-5 accent-brand"
                />
                <span>
                  <span className="block text-base text-ink">{opt.label}</span>
                  {opt.hint ? <span className="block text-sm text-muted">{opt.hint}</span> : null}
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <Field label="Anything we should know? (optional)" htmlFor="co-notes" optional>
        <Textarea id="co-notes" maxLength={1000} {...register("notes")} />
      </Field>

      {priceNote ? (
        <p role="status" className="rounded-lg bg-warning/10 px-3 py-2 text-base font-medium text-ink">{priceNote}</p>
      ) : null}

      {/* Summary — DISPLAY estimate only; the shop confirms the final total. */}
      <section className="rounded-[20px] bg-surface p-5 shadow-card ring-1 ring-black/5" aria-label="Your order">
        <h2 className="mb-2 text-base font-semibold text-ink">Your order</h2>
        <p className="mb-2 text-base font-semibold text-brand-deep">
          {isDelivery
            ? "Delivery to your address"
            : `Pickup from ${profile.name}${branch ? ` (${branch.name})` : ""}`}
        </p>
        {unavailable.length > 0 ? (
          <p role="alert" className="mb-2 text-sm font-medium text-danger">
            Not available for {isDelivery ? "delivery" : "pickup"}:{" "}
            {unavailable.map((l) => l.name).join(", ")}. Please remove
            {unavailable.length === 1 ? " it" : " them"} below, or choose the other order type.
          </p>
        ) : null}
        <ul className="space-y-2 text-sm text-muted">
          {cart.lines.map((line) => (
            <li key={line.key} className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="font-medium text-ink">
                  {line.name}
                  {line.variantName ? ` (${line.variantName})` : ""}
                </span>
                {line.modifiers.length > 0 ? (
                  <span className="block">
                    {line.modifiers.map((m) => `${m.name}${m.priceDelta ? ` (+ ${money(m.priceDelta, line.currency ?? shopCurrency)})` : ""}`).join(", ")}
                  </span>
                ) : null}
                {line.notes ? <span className="block">Note: {line.notes}</span> : null}
                <span className="mt-1 flex items-center gap-2">
                  <button type="button" aria-label={`One less ${line.name}`} className="flex min-h-touch min-w-touch items-center justify-center rounded-full border border-strong font-bold text-ink" disabled={mutation.isPending || waState === "preparing"} onClick={() => cart.setQty(line.key, line.quantity - 1)}>−</button>
                  <span aria-label={`Quantity ${line.quantity}`} className="font-semibold text-ink">{line.quantity}</span>
                  <button type="button" aria-label={`One more ${line.name}`} className="flex min-h-touch min-w-touch items-center justify-center rounded-full border border-strong font-bold text-ink" disabled={mutation.isPending || waState === "preparing"} onClick={() => cart.setQty(line.key, line.quantity + 1)}>+</button>
                  <button type="button" aria-label={`Remove ${line.name}`} className="min-h-touch font-semibold text-danger" disabled={mutation.isPending || waState === "preparing"} onClick={() => cart.remove(line.key)}>Remove</button>
                </span>
              </span>
              <span className="shrink-0">{money(lineDisplayPrice(line), line.currency ?? shopCurrency)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-line pt-3 text-base">
          <div className="flex justify-between">
            <dt className="text-muted">Food total</dt>
            <dd>{money(subtotal, shopCurrency)}</dd>
          </div>
          {isDelivery ? (
            <div className="flex justify-between">
              <dt className="text-muted">Delivery fee</dt>
              <dd>{deliveryFee === 0 ? "Free" : money(deliveryFee, shopCurrency)}</dd>
            </div>
          ) : null}
          {serviceRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">
                {"Service charge"} ({serviceRate}%)
              </dt>
              <dd>{money(serviceEstimate, shopCurrency)}</dd>
            </div>
          ) : null}
          {taxRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">
                {"Tax"} ({taxRate}%)
              </dt>
              <dd>{money(taxEstimate, shopCurrency)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between text-lg font-bold text-ink">
            <dt>Total</dt>
            <dd>{money(estimatedTotal, shopCurrency)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-sm text-muted">
          {"This is an estimate. The shop confirms your final total."}
        </p>
      </section>

      {serverError ? (
        <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-base font-medium text-danger">
          {serverError}
        </p>
      ) : null}

      {disabledReason && !mutation.isPending ? (
        <p role="alert" className="rounded-lg bg-warning/10 px-3 py-2 text-base font-medium text-ink">
          {disabledReason}
        </p>
      ) : null}
      <div>
        <Button
          type="submit"
          size="lg"
          className="min-h-[60px] w-full rounded-full text-lg font-extrabold shadow-bar"
          disabled={mutation.isPending || waState === "preparing" || disabledReason !== null}
          onClick={handlePlaceOrderClick}
        >
          {mutation.isPending
            ? "Placing your order…"
            : waState === "preparing"
              ? "Preparing WhatsApp message…"
              : usableWhatsApp
                ? `Place order & continue to WhatsApp · ${money(estimatedTotal, shopCurrency)}`
                : `Place order · ${money(estimatedTotal, shopCurrency)}`}
        </Button>
        {usableWhatsApp && !disabledReason ? (
          <p className="mt-2 text-center text-sm text-muted">
            Your order is saved with the shop, then WhatsApp opens — just press
            Send there.
          </p>
        ) : null}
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
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug),
  });
  const profile = profileQuery.data;
  const { branch, unknownBranch } = profile
    ? resolveBranch(profile.branches, branchCode)
    : { branch: undefined, unknownBranch: false };

  return (
    <main className="sf-root sf-journey w-full pb-10" style={themeCssVars(sanitizeConfig(profile?.theme)) as CSSProperties}>
      <header className="sf-checkout-intro text-white">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-7">
          <Link
            to={branchCode ? `/s/${slug}/b/${branchCode}` : `/s/${slug}`}
            className="inline-flex min-h-touch items-center gap-1.5 rounded-full px-3.5 text-sm font-extrabold transition hover:bg-white/10"
          >
            ← Back to menu
          </Link>
          <ThemeToggle onDarkBar />
        </div>
        <div className="mx-auto w-full max-w-6xl px-4 pb-5 sm:px-7">
          <h1 className="text-3xl font-extrabold tracking-tight">Place your order</h1>
          {profile ? (
            <p className="mt-1 text-[15px] font-medium text-white/85">from {profile.name}</p>
          ) : null}
        </div>
      </header>
      <div className="mx-auto w-full max-w-6xl px-4 pt-5 sm:px-7">
      {profileQuery.isLoading ? (
        <p role="status" className="text-base text-muted">
          {"Loading…"}
        </p>
      ) : profileQuery.isError || !profile ? (
        <p role="alert" className="text-base text-danger">
          {"We could not find this shop."}
        </p>
      ) : profile && !profile.digitalMenuEnabled ? (
        <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
          <p className="text-base text-ink">This shop takes orders by phone. Please call {profile.name} to order.</p>
          {profile.phone ? (
            <a href={`tel:${profile.phone}`} className="mt-4 inline-block">
              <Button>Call {profile.phone}</Button>
            </a>
          ) : null}
        </div>
      ) : unknownBranch ? (
        <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
          <p className="text-base text-ink">We could not find this branch of {profile.name}. The link may be old.</p>
          <Link to={`/s/${slug}`} className="mt-4 inline-block">
            <Button>Go to the shop page</Button>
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
          initialChoice={
            typeParam === "delivery" || typeParam === "pickup"
              ? typeParam
              : loadChoice(slug, branch?.code)
          }
        />
        </CartProvider>
      )}
      </div>
    </main>
  );
}

export default function CheckoutPage() {
  useEffect(() => { document.title = "Place your order — Dastarkhwan"; }, []);
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const branchCode = searchParams.get("branch");
  return (
    <CheckoutInner slug={slug} branchCode={branchCode} typeParam={searchParams.get("type")} />
  );
}

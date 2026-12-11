import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, MapPin, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { pkr } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { cn } from "@/lib/utils";
import { getMenu, getOrderWhatsAppLink, getProfile, placeOrder, whatsAppLink } from "./api";
import { sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";
import type { CSSProperties } from "react";
import { CartProvider, useCart, estimateTotals, lineDisplayPrice, pointInPolygon, repriceLines } from "./cart";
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
  const [waBusy, setWaBusy] = useState(false);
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
  const [waFallback, setWaFallback] = useState(false);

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
          orderType: z.coerce.number(),
          deliveryAddress: z.string().max(1000, "That address is too long").optional(),
          deliveryInstructions: z.string().max(1000, "That is too long").optional(),
          notes: z.string().max(1000, "That is too long").optional(),
        })
        .superRefine((v, ctx) => {
          if (v.orderType === ORDER_TYPE_DELIVERY && !v.deliveryAddress?.trim()) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["deliveryAddress"],
              message: "Please write where we should deliver",
            });
          }
        }),
    [],
  );

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      customerName: "",
      customerPhone: "",
      orderType: defaultType,
    },
  });

  const orderType = watch("orderType");
  const isDelivery = orderType === ORDER_TYPE_DELIVERY;
  // D-146B: the public profile now projects the branch's accepted payment
  // methods, so checkout offers only those and sends the chosen intent
  // (CashAtCounter=0, CashOnDelivery=1, ManualTransfer=2). Cash-at-counter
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
    if (paymentMethods.manualTransfer)
      paymentOptions.push({ value: 2, label: "Bank transfer", hint: "Ask the shop for its account details" });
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
        `Prices changed: your food total is now ${pkr(result.newTotal)} (was ${pkr(result.oldTotal)}). Please check the total below.`,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuData]);

  const subtotal = cart.displayTotal;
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

  const mutation = useMutation({
    mutationFn: (body: PublicOrderRequest) => placeOrder(slug, branch?.code ?? null, body),
    onSuccess: (res, body) => {
      idemRef.current = null; // next order is a new attempt
      lastPriceChangedTotal.current = null;
      try {
        sessionStorage.setItem(`dk.orderPhone.${slug}.${res.orderNumber}`, body.customerPhone);
      } catch { /* storage blocked — status page will ask again */ }
      cart.clear();
      setServerError(null);
      // Keep the phone the customer already typed so the WhatsApp button can
      // use it — never ask for it again.
      setPlacedPhone(body.customerPhone);
      setPlacedNumber(res.orderNumber);
    },
    onError: (err, body) => {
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
              setLocNote("This shop needs your location to check delivery. Please tap \u201cUse my location\u201d, then place your order again.");
              setServerError("Please add your location so the shop can check it delivers to you, then place your order again.");
              return;
            }
            break;
          case "orders.delivery_out_of_area":
            setServerError("Sorry, we cannot deliver to this area. You can collect your order from the shop instead.");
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

  const useMyLocation = () => {
    setLocNote(null);
    if (!("geolocation" in navigator)) {
      setLocNote("Your phone cannot share your location. Please write your address.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Both coordinates or neither — a half location is never sent.
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocNote("Location added. It helps the rider find you.");
      },
      () => {
        setCoords(null);
        setLocNote("Your phone cannot share your location. Please write your address.");
      },
      { timeout: 10_000 },
    );
  };

  const onSubmit = (values: FormValues) => {
    if (cart.lines.length === 0) return;
    const fingerprint = JSON.stringify({
      lines: cart.lines.map((l) => [l.key, l.quantity]),
      name: values.customerName.trim(),
      phone: values.customerPhone.trim(),
      type: values.orderType,
      branch: branch?.code ?? "",
      address: values.deliveryAddress?.trim() ?? "",
      instructions: values.deliveryInstructions?.trim() ?? "",
      coords: isDelivery && coords ? [coords.lat, coords.lng] : null,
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
      orderType: values.orderType,
      idempotencyKey: idemRef.current.key,
      expectedTotal: estimatedTotal,
      deliveryAddress: isDelivery ? (values.deliveryAddress?.trim() ?? null) : null,
      deliveryInstructions: isDelivery ? (values.deliveryInstructions?.trim() || null) : null,
      notes: values.notes?.trim() || null,
      deliveryLatitude: isDelivery && coords ? coords.lat : null,
      deliveryLongitude: isDelivery && coords ? coords.lng : null,
      // D-146B: the customer's chosen method, from the branch's accepted
      // set only; null when no choice was offered (never refused).
      paymentIntent,
    };
    setServerError(null);
    mutation.mutate(body);
  };

  if (placedNumber) {
    const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
    return (
      <div className="rounded-xl border border-line bg-surface p-6 text-center">
        <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
        <h1 className="text-2xl font-bold text-ink">Your order is placed!</h1>
        <p className="mt-3 text-sm text-muted">Your order number</p>
        <p className="text-4xl font-bold tracking-wide text-brand-deep">
          <bdi>{placedNumber}</bdi>
        </p>
        <p className="mx-auto mt-3 max-w-sm text-base text-ink">Save this number. You can check your order with this number and your mobile number.</p>
        <div className="mt-5 flex flex-col gap-2">
          <Link to={`/s/${slug}/order/${encodeURIComponent(placedNumber)}`}>
            <Button size="lg" className="w-full">
              {"Check my order"}
            </Button>
          </Link>
          <Button
            variant="accent"
            size="lg"
            className="w-full"
            disabled={waBusy}
            onClick={() => {
              // The shop composes the order message; WhatsApp opens with it
              // written out and the customer presses send themselves.
              // If composing fails, fall back to a plain chat with the shop.
              setWaBusy(true);
              getOrderWhatsAppLink(slug, placedNumber, placedPhone)
                .then((r) => window.open(r.url, "_blank", "noreferrer"))
                .catch(() => {
                  // Plain chat fallback: the shop receives nothing unless
                  // the customer types it — label it honestly (S-11).
                  setWaFallback(true);
                  if (wa) window.open(wa, "_blank", "noreferrer");
                })
                .finally(() => setWaBusy(false));
            }}
          >
            <MessageCircle className="h-5 w-5" aria-hidden />{" "}
            {waBusy ? "Loading…" : waFallback ? "Message the shop on WhatsApp" : "Send order on WhatsApp"}
          </Button>
          <Link to={branch?.code ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}>
            <Button variant="outline" className="w-full">
              {"Back to the menu"}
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

  const fulfilmentOptions: { value: number; label: string; hint?: string }[] = [];
  if (canDelivery)
    fulfilmentOptions.push({
      value: ORDER_TYPE_DELIVERY,
      label: "Delivery — deliver it to me",
      hint:
        branch?.deliveryFeeAmount != null
          ? branch.deliveryFeeAmount === 0
            ? "Free delivery"
            : `Delivery fee ${pkr(branch.deliveryFeeAmount)}`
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

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 [&>div]:rounded-[20px] [&>div]:bg-surface [&>div]:p-5 [&>div]:shadow-card [&>div]:ring-1 [&>div]:ring-black/5 [&>fieldset]:rounded-[20px] [&>fieldset]:bg-surface [&>fieldset]:p-5 [&>fieldset]:shadow-card [&>fieldset]:ring-1 [&>fieldset]:ring-black/5 [&>fieldset>legend]:float-left [&>fieldset>legend]:w-full">
      {/* Fulfilment */}
      <fieldset>
        <legend className="mb-3 text-lg font-extrabold tracking-tight text-ink">
          {"How will you get your order?"}
        </legend>
        {closed ? (
          <p role="alert" className="text-base font-medium text-danger">
            {closedReason(branch)}. You cannot place an order yet — please come back when we
            open, or call the shop.
          </p>
        ) : fulfilmentOptions.length === 0 ? (
          <p className="text-base text-muted">
            This shop does not take online orders for delivery or pickup. Please call the shop
            or message on WhatsApp to order.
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
        {channels?.whatsAppOrdering
          ? (() => {
              const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
              return wa ? (
                <a href={wa} target="_blank" rel="noreferrer" className="mt-3 block">
                  <Button variant="accent" className="w-full">
                    <MessageCircle className="h-5 w-5" aria-hidden />{" "}
                    {"Order on WhatsApp instead"}
                  </Button>
                </a>
              ) : null;
            })()
          : null}
      </fieldset>

      {/* Contact */}
      <div>
        <Field label="Your name" htmlFor="co-name" error={errors.customerName?.message}>
          <Input id="co-name" autoComplete="name" {...register("customerName")} />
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

      {/* Delivery details */}
      {isDelivery ? (
        <div>
          <Field
            label="Where should we deliver?"
            htmlFor="co-address"
            error={errors.deliveryAddress?.message}
          >
            <Textarea
              id="co-address"
              placeholder="House, street, area — and a nearby landmark, for example: near Jamia Masjid"
              {...register("deliveryAddress")}
            />
          </Field>
          {locationRequired ? (
            <p role="status" className="mb-3 text-base font-medium text-ink">
              {polygonArea
                ? "This shop delivers inside its delivery area. Please add your location so we can check we deliver to you."
                : `This shop delivers within ${branch?.deliveryRadiusKm} km. Please add your location so we can check we deliver to you.`}
            </p>
          ) : null}
          {outsidePolygon ? (
            <p role="alert" className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-base font-medium text-warning">
              Sorry, this location is outside the shop&apos;s delivery area. You can collect your
              order from the shop instead, or update your location if it is wrong.
            </p>
          ) : null}
          <Button type="button" variant="outline" className="mb-4 w-full" onClick={useMyLocation}>
            <MapPin className="h-5 w-5" aria-hidden />{" "}
            {coords ? "Location added — tap to update" : "Use my location"}
          </Button>
          {locNote ? (
            <p role="status" className="mb-4 text-sm text-muted">
              {locNote}
            </p>
          ) : null}
          <Field
            label="Landmark or anything to help the rider?"
            htmlFor="co-delivery-notes"
            optional
          >
            <Input id="co-delivery-notes" {...register("deliveryInstructions")} />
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
        <Textarea id="co-notes" {...register("notes")} />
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
            {unavailable.map((l) => l.name).join(", ")}. Please go back to the menu and remove
            {unavailable.length === 1 ? " it" : " them"}, or choose the other order type.
          </p>
        ) : null}
        <ul className="space-y-1 text-sm text-muted">
          {cart.lines.map((line) => (
            <li key={line.key} className="flex justify-between gap-3">
              <span>
                {line.name}
                {line.variantName ? ` (${line.variantName})` : ""} × {line.quantity}
              </span>
              <span>{pkr(lineDisplayPrice(line))}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-line pt-3 text-base">
          <div className="flex justify-between">
            <dt className="text-muted">Food total</dt>
            <dd>{pkr(subtotal)}</dd>
          </div>
          {isDelivery ? (
            <div className="flex justify-between">
              <dt className="text-muted">Delivery fee</dt>
              <dd>{deliveryFee === 0 ? "Free" : pkr(deliveryFee)}</dd>
            </div>
          ) : null}
          {serviceRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">
                {"Service charge"} ({serviceRate}%)
              </dt>
              <dd>{pkr(serviceEstimate)}</dd>
            </div>
          ) : null}
          {taxRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">
                {"Tax"} ({taxRate}%)
              </dt>
              <dd>{pkr(taxEstimate)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between text-lg font-bold text-ink">
            <dt>Total</dt>
            <dd>{pkr(estimatedTotal)}</dd>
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

      <Button
        type="submit"
        size="lg"
        className="min-h-[60px] w-full rounded-full text-lg font-extrabold shadow-bar"
        disabled={mutation.isPending || fulfilmentOptions.length === 0 || closed || unavailable.length > 0 || locationMissing || outsidePolygon}
      >
        {mutation.isPending ? "Loading…" : `${"Place order"} · ${pkr(estimatedTotal)}`}
      </Button>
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
    <main className="sf-root w-full pb-10" style={themeCssVars(sanitizeConfig(profile?.theme)) as CSSProperties}>
      <div className="bg-brand-deep text-white">
        <div className="mx-auto w-full max-w-3xl px-4 py-6">
          <Link
            to={branchCode ? `/s/${slug}/b/${branchCode}` : `/s/${slug}`}
            className="inline-flex min-h-touch items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-sm font-extrabold transition hover:bg-white/20"
          >
            ← Back to menu
          </Link>
          <h1 className="mt-3 text-3xl font-extrabold tracking-tight">Place order</h1>
          {profile ? (
            <p className="mt-1 text-[15px] font-medium text-white/85">from {profile.name}</p>
          ) : null}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-4 pt-5">
      {profileQuery.isLoading ? (
        <p role="status" className="text-base text-muted">
          {"Loading…"}
        </p>
      ) : profileQuery.isError || !profile ? (
        <p role="alert" className="text-base text-danger">
          {"We could not find this shop."}
        </p>
      ) : unknownBranch ? (
        <div role="alert" className="rounded-xl border border-line bg-surface p-6 text-center">
          <p className="text-base text-ink">We could not find this branch of {profile.name}. The link may be old.</p>
          <Link to={`/s/${slug}`} className="mt-4 inline-block">
            <Button>Go to the shop page</Button>
          </Link>
        </div>
      ) : (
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
      )}
      </div>
    </main>
  );
}

export default function CheckoutPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const branchCode = searchParams.get("branch");
  return (
    <CartProvider slug={slug} branchCode={branchCode}>
      <CheckoutInner slug={slug} branchCode={branchCode} typeParam={searchParams.get("type")} />
    </CartProvider>
  );
}

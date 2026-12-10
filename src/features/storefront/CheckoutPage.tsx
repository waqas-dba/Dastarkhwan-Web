import { useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import { CheckCircle2, MapPin, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { pkr } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { cn } from "@/lib/utils";
import { getOrderWhatsAppLink, getProfile, placeOrder, whatsAppLink } from "./api";
import { CartProvider, useCart, lineDisplayPrice } from "./cart";
import type { PublicBranch, PublicOrderRequest, StoreProfile } from "./types";

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";
const ORDER_TYPE_TAKEAWAY = 0;
const ORDER_TYPE_DELIVERY = 2;

interface FormValues {
  customerName: string;
  customerPhone: string;
  orderType: number;
  paymentIntent: number;
  deliveryAddress?: string;
  deliveryInstructions?: string;
  notes?: string;
}

function CheckoutForm({
  slug,
  profile,
  branch,
}: {
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
}) {
  const { t } = useTranslation();
  const cart = useCart();
  const queryClient = useQueryClient();
  const [placedNumber, setPlacedNumber] = useState<string | null>(null);
  const [placedPhone, setPlacedPhone] = useState("");
  const [waBusy, setWaBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locNote, setLocNote] = useState<string | null>(null);
  // ONE idempotency key per logical order attempt: created lazily, reused if
  // the same attempt is retried, replaced only when a new attempt begins.
  const idemRef = useRef<string | null>(null);

  const channels = branch?.channels;
  const canTakeaway = channels?.takeaway ?? false;
  const canDelivery = channels?.delivery ?? false;
  const defaultType = canTakeaway ? ORDER_TYPE_TAKEAWAY : ORDER_TYPE_DELIVERY;

  const schema = useMemo(
    () =>
      z
        .object({
          customerName: z.string().trim().min(2, t("storefront.nameRequired", "Please write your name")),
          customerPhone: z
            .string()
            .trim()
            .min(10, t("storefront.phoneRequired", "Please write your mobile number")),
          // Radio groups: react-hook-form's valueAsNumber is NOT applied
          // to radio inputs, so a customer who taps a fulfilment/payment
          // option submits the string "0"/"2" — z.number() then failed
          // silently (no error UI exists for these two fields) and the
          // order could never be placed. Coerce instead (found by the
          // completion-program Playwright battery, 2026-12-10).
          orderType: z.coerce.number(),
          paymentIntent: z.coerce.number(),
          deliveryAddress: z.string().optional(),
          deliveryInstructions: z.string().optional(),
          notes: z.string().optional(),
        })
        .superRefine((v, ctx) => {
          if (v.orderType === ORDER_TYPE_DELIVERY && !v.deliveryAddress?.trim()) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["deliveryAddress"],
              message: t("storefront.addressRequired", "Please write where we should deliver"),
            });
          }
        }),
    [t],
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
      paymentIntent: defaultType === ORDER_TYPE_DELIVERY ? 1 : 0,
    },
  });

  const orderType = watch("orderType");
  const isDelivery = orderType === ORDER_TYPE_DELIVERY;

  const subtotal = cart.displayTotal;
  const deliveryFee = isDelivery ? (branch?.deliveryFeeAmount ?? 0) : 0;
  const taxRate = profile.taxRatePercent ?? 0;
  const taxEstimate = Math.round(subtotal * (taxRate / 100) * 100) / 100;
  const estimatedTotal = Math.round((subtotal + deliveryFee + taxEstimate) * 100) / 100;

  const mutation = useMutation({
    mutationFn: (body: PublicOrderRequest) => placeOrder(slug, branch?.code ?? null, body),
    onSuccess: (res, body) => {
      idemRef.current = newIdempotencyKey(); // next order is a new attempt
      cart.clear();
      setServerError(null);
      // Keep the phone the customer already typed so the WhatsApp button can
      // use it — never ask for it again.
      setPlacedPhone(body.customerPhone);
      setPlacedNumber(res.orderNumber);
    },
    onError: (err) => {
      if (err instanceof ApiProblem) {
        switch (err.code) {
          case "orders.price_changed":
            idemRef.current = newIdempotencyKey();
            setServerError(t("storefront.pricesChanged"));
            void queryClient.invalidateQueries({ queryKey: ["public", "menu", slug] });
            void queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] });
            return;
          case "orders.delivery_out_of_area":
            setServerError(t("storefront.outOfArea"));
            return;
          case "orders.payment_method_not_eligible":
            setServerError(
              t(
                "storefront.paymentNotAllowed",
                "This way of paying is not allowed for this order. Please pick another way to pay.",
              ),
            );
            return;
          case "orders.channel_not_eligible":
            setServerError(
              t(
                "storefront.channelNotAllowed",
                "The shop cannot take this kind of order right now. Please pick another way, or call the shop.",
              ),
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
      setLocNote(t("storefront.noLocation", "Your phone cannot share your location. Please write your address."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Both coordinates or neither — a half location is never sent.
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocNote(t("storefront.locationAdded", "Location added. It helps the rider find you."));
      },
      () => {
        setCoords(null);
        setLocNote(t("storefront.noLocation", "Your phone cannot share your location. Please write your address."));
      },
      { timeout: 10_000 },
    );
  };

  const onSubmit = (values: FormValues) => {
    if (cart.lines.length === 0) return;
    if (!idemRef.current) idemRef.current = newIdempotencyKey();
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
      idempotencyKey: idemRef.current,
      expectedTotal: estimatedTotal,
      deliveryAddress: isDelivery ? (values.deliveryAddress?.trim() ?? null) : null,
      deliveryInstructions: isDelivery ? (values.deliveryInstructions?.trim() || null) : null,
      notes: values.notes?.trim() || null,
      deliveryLatitude: isDelivery && coords ? coords.lat : null,
      deliveryLongitude: isDelivery && coords ? coords.lng : null,
      paymentIntent: values.paymentIntent,
    };
    setServerError(null);
    mutation.mutate(body);
  };

  if (placedNumber) {
    const wa = whatsAppLink(branch?.whatsAppNumber ?? profile.whatsAppNumber);
    return (
      <div className="rounded-xl border border-line bg-surface p-6 text-center">
        <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-success" aria-hidden />
        <h1 className="text-2xl font-bold text-ink">{t("storefront.orderPlaced")}</h1>
        <p className="mt-3 text-sm text-muted">{t("storefront.orderNumber")}</p>
        <p className="text-4xl font-bold tracking-wide text-brand-deep">
          <bdi>{placedNumber}</bdi>
        </p>
        <p className="mx-auto mt-3 max-w-sm text-base text-ink">{t("storefront.saveNumber")}</p>
        <div className="mt-5 flex flex-col gap-2">
          <Link to={`/s/${slug}/order/${encodeURIComponent(placedNumber)}`}>
            <Button size="lg" className="w-full">
              {t("storefront.checkOrder")}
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
                  if (wa) window.open(wa, "_blank", "noreferrer");
                })
                .finally(() => setWaBusy(false));
            }}
          >
            <MessageCircle className="h-5 w-5" aria-hidden />{" "}
            {waBusy ? t("common.loading") : t("storefront.sendOnWhatsApp", "Send order on WhatsApp")}
          </Button>
          <Link to={branch?.code ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}>
            <Button variant="outline" className="w-full">
              {t("storefront.backToMenu", "Back to the menu")}
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface p-6 text-center">
        <p className="text-base text-ink">{t("storefront.emptyCart")}</p>
        <Link
          to={branch?.code ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}
          className="mt-4 inline-block"
        >
          <Button>{t("storefront.backToMenu", "Back to the menu")}</Button>
        </Link>
      </div>
    );
  }

  const fulfilmentOptions: { value: number; label: string }[] = [];
  if (canTakeaway)
    fulfilmentOptions.push({
      value: ORDER_TYPE_TAKEAWAY,
      label: t("storefront.collectFromShop", "I will collect it from the shop"),
    });
  if (canDelivery)
    fulfilmentOptions.push({
      value: ORDER_TYPE_DELIVERY,
      label: t("storefront.deliverToMe", "Deliver it to me"),
    });

  const paymentOptions: { value: number; label: string }[] = [
    { value: 0, label: t("storefront.cashAtCounter") },
    { value: 1, label: t("storefront.cashOnDelivery") },
    { value: 2, label: t("storefront.bankTransfer") },
  ];

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
      {/* Fulfilment */}
      <fieldset>
        <legend className="mb-2 text-lg font-semibold text-ink">
          {t("storefront.howGetOrder", "How will you get your order?")}
        </legend>
        {fulfilmentOptions.length === 0 ? (
          <p className="text-base text-muted">
            {t("storefront.noFulfilment", "Please call the shop or message on WhatsApp to order.")}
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
                  className="h-5 w-5 accent-[#145A46]"
                  {...register("orderType", { valueAsNumber: true })}
                />
                <span className="text-base text-ink">{opt.label}</span>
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
                    {t("storefront.orderOnWhatsApp", "Order on WhatsApp instead")}
                  </Button>
                </a>
              ) : null;
            })()
          : null}
      </fieldset>

      {/* Contact */}
      <div>
        <Field label={t("storefront.yourName")} htmlFor="co-name" error={errors.customerName?.message}>
          <Input id="co-name" autoComplete="name" {...register("customerName")} />
        </Field>
        <Field
          label={t("storefront.yourPhone")}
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
            label={t("storefront.deliveryAddress")}
            htmlFor="co-address"
            error={errors.deliveryAddress?.message}
          >
            <Textarea id="co-address" {...register("deliveryAddress")} />
          </Field>
          <Button type="button" variant="outline" className="mb-4 w-full" onClick={useMyLocation}>
            <MapPin className="h-5 w-5" aria-hidden />{" "}
            {t("storefront.useMyLocation", "Use my location")}
          </Button>
          {locNote ? (
            <p role="status" className="mb-4 text-sm text-muted">
              {locNote}
            </p>
          ) : null}
          <Field
            label={t("storefront.deliveryHelp", "Anything to help the rider?")}
            htmlFor="co-delivery-notes"
            optional
          >
            <Input id="co-delivery-notes" {...register("deliveryInstructions")} />
          </Field>
        </div>
      ) : null}

      {/* Payment */}
      <fieldset>
        <legend className="mb-2 text-lg font-semibold text-ink">{t("storefront.howToPay")}</legend>
        <div className="space-y-2">
          {paymentOptions.map((opt) => (
            <label
              key={opt.value}
              className="flex min-h-touch cursor-pointer items-center gap-2 rounded-lg border border-strong bg-surface px-3 py-2"
            >
              <input
                type="radio"
                value={opt.value}
                className="h-5 w-5 accent-[#145A46]"
                {...register("paymentIntent", { valueAsNumber: true })}
              />
              <span className="text-base text-ink">{opt.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field label={t("storefront.notes")} htmlFor="co-notes" optional>
        <Textarea id="co-notes" {...register("notes")} />
      </Field>

      {/* Summary — DISPLAY estimate only; the shop confirms the final total. */}
      <section className="rounded-xl border border-line bg-surface p-4" aria-label={t("storefront.yourOrder")}>
        <h2 className="mb-2 text-base font-semibold text-ink">{t("storefront.yourOrder")}</h2>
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
            <dt className="text-muted">{t("storefront.subtotal", "Food total")}</dt>
            <dd>{pkr(subtotal)}</dd>
          </div>
          {isDelivery ? (
            <div className="flex justify-between">
              <dt className="text-muted">{t("storefront.deliveryFee", "Delivery fee")}</dt>
              <dd>{deliveryFee === 0 ? t("common.free") : pkr(deliveryFee)}</dd>
            </div>
          ) : null}
          {taxRate > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">
                {t("storefront.tax", "Tax")} ({taxRate}%)
              </dt>
              <dd>{pkr(taxEstimate)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between text-lg font-bold text-ink">
            <dt>{t("storefront.total")}</dt>
            <dd>{pkr(estimatedTotal)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-sm text-muted">
          {t("storefront.finalTotalNote", "This is an estimate. The shop confirms your final total.")}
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
        className="w-full"
        disabled={mutation.isPending || fulfilmentOptions.length === 0}
      >
        {mutation.isPending ? t("common.loading") : `${t("storefront.checkout")} · ${pkr(estimatedTotal)}`}
      </Button>
    </form>
  );
}

function CheckoutInner({ slug, branchCode }: { slug: string; branchCode?: string | null }) {
  const { t } = useTranslation();
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug),
  });
  const profile = profileQuery.data;
  const branch = profile
    ? (profile.branches.find((b) => b.code === branchCode) ??
      profile.branches.find((b) => b.isMain) ??
      profile.branches[0])
    : undefined;

  return (
    <main className="mx-auto max-w-3xl p-4 pb-10">
      <h1 className="mb-4 text-2xl font-bold text-ink">{t("storefront.checkout")}</h1>
      {profileQuery.isLoading ? (
        <p role="status" className="text-base text-muted">
          {t("common.loading")}
        </p>
      ) : profileQuery.isError || !profile ? (
        <p role="alert" className="text-base text-danger">
          {t("storefront.shopNotFound", "We could not find this shop.")}
        </p>
      ) : (
        <CheckoutForm slug={slug} profile={profile} branch={branch} />
      )}
    </main>
  );
}

export default function CheckoutPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const branchCode = searchParams.get("branch");
  return (
    <CartProvider slug={slug} branchCode={branchCode}>
      <CheckoutInner slug={slug} branchCode={branchCode} />
    </CartProvider>
  );
}

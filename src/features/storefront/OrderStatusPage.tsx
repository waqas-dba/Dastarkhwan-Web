import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useShopRoute } from "./shopRoute";
import { shopPagePath } from "./shopLinks";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BadgeCheck,
  Banknote,
  Bike,
  Check,
  ChefHat,
  Clock,
  MessageCircle,
  PartyPopper,
  Phone,
  Printer,
  ReceiptText,
  Route,
  ShoppingBag,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTimers } from "@/lib/useTimers";
import { Badge } from "@/components/ui/misc";
import { Input, Textarea } from "@/components/ui/input";
import { BackIcon, ConfirmDialog, Field } from "@/components/shared";
import { SHOP_CARD_CLASS } from "./shopCard";
import { FULFILLMENT_STATUS, ORDER_STATUS, PAYMENT_INTENT, PAYMENT_STATUS } from "@/lib/enums";
import { formatDateTime, money } from "@/lib/format";
import { cn, enumName } from "@/lib/utils";
import { cancelOrder, getOrderStatus, getProfile, getReceipt, whatsAppLink, firstPaintRetry } from "./api";
import {
  accessTokenFromHash,
  stashAccessToken,
  stashOrderAccess,
  stashedAccessToken,
  stashedOrderPhone,
} from "./orderAccess";
import {
  hasOrderWhatsApp,
  openWhatsAppForPlacedOrder,
  preOpenWhatsAppWindow,
  type WhatsAppHandoffState,
} from "./whatsappHandoff";
import { journeyHeaderStyle, ShopCoverStrip, ShopJourneyFooter, shopLookOf, shopLookRootProps } from "./shopLook";
import { isValidPkMobile, orderTypeLabel } from "./orderType";
import { dealComponentsLine, receiptPriceHistory } from "./cart";
import { pollDelayMs, visibleRefetchInterval } from "@/lib/polling";
import type { PublicOrderStatus, PublicReceipt } from "./types";
import { ShopLogo, telHref } from "./shopInfo";
import { ShopBottomNav } from "./BottomNav";
import { storedCartCount } from "./cart";
import { loadLocation } from "./location";

/* One identical message for a wrong phone, a wrong/expired order link
 * and an unknown order — the lookup must never reveal which was wrong
 * (S-01: number + phone alone is no longer a credential). */
const NOT_FOUND_DEFAULT =
  "We could not find this order. Please open the order link you got when you placed it, check your mobile number, then try again.";

/* Same card language as checkout / table (token utilities .sf-root remaps
   to the shop's colours) — one customer journey, not three admin pages. */

function orderStatusText(name: string, fulfillmentName?: string): string {
  switch (name) {
    case "PendingConfirmation":
      return "Waiting — the shop has your order";
    case "Confirmed":
      return "Accepted — the shop said yes";
    case "Preparing":
      return "Your food is being made";
    case "Ready":
      return fulfillmentName === "AwaitingDispatch" || fulfillmentName === "Dispatched"
        ? "Ready — the rider will bring it to you"
        : "Ready — please come and collect it";
    case "Completed":
      return "Done — order finished";
    case "Rejected":
      return "The shop could not take this order";
    case "Cancelled":
      return "This order was cancelled";
    default:
      // Q-04 (L2-12): an unknown/future status never renders the raw
      // enum/number to the customer.
      return "Ask the shop about this order";
  }
}

function paymentStatusText(name: string): string {
  switch (name) {
    case "Unpaid":
      return "Not paid yet";
    case "Pending":
      return "Payment is being checked";
    case "Paid":
      return "Paid";
    case "Failed":
      return "Payment did not go through";
    case "Refunded":
      return "Money was returned to you";
    default:
      return "Ask the shop about payment";
  }
}

function paymentIntentText(name: string): string {
  switch (name) {
    case "CashAtCounter": return "Cash at the counter";
    case "CashOnDelivery": return "Cash when the order arrives";
    case "ManualTransfer": return "Bank transfer";
    default: return "Ask the shop how to pay";
  }
}

function fulfillmentText(name: string): string {
  switch (name) {
    case "AwaitingPickup":
      return "Waiting for you to collect";
    case "HandedOver":
      return "Given to you";
    case "AwaitingDispatch":
      return "Waiting for the rider";
    case "Dispatched":
      return "On its way to you";
    case "Delivered":
      return "Delivered";
    case "DeliveryFailed":
      return "Delivery could not be completed";
    default:
      return "Ask the shop about this order";
  }
}


/** Plain-language "what happens next" for every real backend status —
 *  no ETA is ever promised (the contract carries none). */
function whatNextText(name: string, fulfillmentName: string): string {
  switch (name) {
    case "PendingConfirmation":
      return "The shop will accept your order, or call you if something is not available. Keep your phone nearby.";
    case "Confirmed":
      return "The shop said yes to your order. They will start making your food.";
    case "Preparing":
      return "Your food is being made now. This page will show when it is ready.";
    case "Ready":
      if (fulfillmentName === "Dispatched")
        return "Your food is on its way. Keep your phone nearby so the rider can reach you.";
      if (fulfillmentName === "AwaitingDispatch")
        return "Your food is ready. The rider will bring it to your address.";
      if (fulfillmentName === "Delivered")
        return "Your food has been delivered. Enjoy your meal!";
      return "Please come to the shop and give your order number at the counter.";
    case "Completed":
      return "Enjoy your food. Thank you for ordering with us.";
    case "Rejected":
      return "Please call the shop if you need help, or place a new order from the menu.";
    case "Cancelled":
      return "Nothing more will happen with this order. You can order again from the menu any time.";
    default:
      return "Please call the shop if you need help with this order.";
  }
}

const JOURNEY = [
  { status: "PendingConfirmation", label: "Waiting", sub: "The shop has your order", Icon: Clock },
  { status: "Confirmed", label: "Accepted", sub: "The shop said yes", Icon: BadgeCheck },
  { status: "Preparing", label: "Being made", sub: "Your food is being made", Icon: ChefHat },
  { status: "Ready", label: "Ready", sub: "Ready for you", Icon: ShoppingBag },
  { status: "Completed", label: "Done", sub: "Order finished", Icon: PartyPopper },
] as const;

function ReceiptView({ receipt }: { receipt: PublicReceipt }) {
  const rows: { label: string; value: number }[] = [];
  if (receipt.discountAmount) rows.push({ label: "Discount", value: -receipt.discountAmount });
  if (receipt.taxAmount)
    rows.push({
      label: receipt.taxRatePercent ? `Tax (${receipt.taxRatePercent}%)` : "Tax",
      value: receipt.taxAmount,
    });
  if (receipt.serviceChargeAmount)
    rows.push({
      label: receipt.serviceChargeRatePercent
        ? `Service charge (${receipt.serviceChargeRatePercent}%)`
        : "Service charge",
      value: receipt.serviceChargeAmount,
    });
  if (receipt.deliveryCharge)
    rows.push({ label: "Delivery fee", value: receipt.deliveryCharge });
  return (
    <section id="os-receipt" className={`${SHOP_CARD_CLASS} scroll-mt-4 overflow-hidden p-0`} aria-label="Receipt">
      <div className="border-b-2 border-dashed border-line bg-warm px-5 py-4 text-center">
        <h2 id="os-receipt-heading" tabIndex={-1} className="text-xl font-extrabold tracking-tight text-ink outline-none">{receipt.storeName ?? "Your bill"}</h2>
        {receipt.branchName ? <p className="text-sm font-medium text-muted">{receipt.branchName}</p> : null}
        {orderTypeLabel(receipt.orderType, receipt.tableName) ? (
          <p className="mt-1 text-sm font-extrabold text-brand-deep">
            {orderTypeLabel(receipt.orderType, receipt.tableName)}
          </p>
        ) : null}
        <p className="mt-1 text-sm text-muted">
          Your order number:{" "}
          <bdi className="font-extrabold text-brand-deep">{receipt.orderNumber}</bdi>
          {receipt.createdAtUtc ? <> · {formatDateTime(receipt.createdAtUtc)}</> : null}
        </p>
      </div>
      <div className="px-5 py-4">
        <ul className="divide-y divide-line">
          {receipt.items.map((item, i) => (
            <li key={`${item.productName}-${i}`} className="py-3 first:pt-0">
              <div className="flex items-start justify-between gap-3 text-base">
                <span className="min-w-0">
                  <span className="font-bold text-ink">{item.productName}</span>
                  {item.variantName ? (
                    <span className="ms-2 rounded-badge bg-brand-soft px-2 py-0.5 align-middle text-xs font-extrabold text-brand-deep">
                      {item.variantName}
                    </span>
                  ) : null}
                  {item.isDeal && dealComponentsLine(item.components) ? (
                    <span className="block text-sm font-semibold text-brand-deep">
                      {dealComponentsLine(item.components)}
                    </span>
                  ) : null}
                  <span className="block text-sm font-medium text-muted">
                    {money(item.unitPrice, receipt.currency)} × {item.quantity}
                  </span>
                  {receiptPriceHistory(item) ? (
                    <span className="mt-0.5 block">
                      <span className="inline-block rounded-badge bg-brand px-2 py-0.5 text-xs font-extrabold text-on-brand">
                        {receiptPriceHistory(item)!.kind === "save"
                          ? `Save ${money(receiptPriceHistory(item)!.amount, receipt.currency)}`
                          : `Was ${money(receiptPriceHistory(item)!.amount, receipt.currency)}`}
                      </span>
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 font-extrabold text-ink">{money(item.lineTotal, receipt.currency)}</span>
              </div>
              {item.modifiers && item.modifiers.length > 0 ? (
                <ul className="mt-1 space-y-0.5 text-sm text-muted">
                  {item.modifiers.map((m, mi) => (
                    <li key={`${m.modifierName}-${mi}`}>
                      + {m.modifierName}
                      {m.priceDelta ? ` · ${money(m.priceDelta, receipt.currency)}` : " · Free"}
                    </li>
                  ))}
                </ul>
              ) : null}
              {item.notes ? <p className="mt-1 text-sm text-muted">“{item.notes}”</p> : null}
            </li>
          ))}
        </ul>
        <dl className="mt-2 space-y-1.5 border-t border-line pt-3 text-base">
          <div className="flex justify-between">
            <dt className="text-muted">Food total</dt>
            <dd className="font-semibold text-ink">{money(receipt.subtotal, receipt.currency)}</dd>
          </div>
          {rows.map((row) => (
            <div key={row.label} className="flex justify-between">
              <dt className="text-muted">{row.label}</dt>
              <dd className="font-semibold text-ink">{row.value < 0 ? `−${money(-row.value, receipt.currency)}` : money(row.value, receipt.currency)}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between border-t-2 border-dashed border-line pt-3">
            <dt className="text-lg font-extrabold text-ink">Total</dt>
            <dd className="text-2xl font-extrabold tracking-tight text-brand-deep">{money(receipt.total, receipt.currency)}</dd>
          </div>
          {receipt.customerName ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Name</dt>
              <dd className="text-end font-semibold text-ink">{receipt.customerName}</dd>
            </div>
          ) : null}
          {receipt.deliveryAddress ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Deliver to</dt>
              <dd className="text-end font-semibold text-ink">
                {receipt.deliveryAddress}
                {receipt.deliveryInstructions ? (
                  <span className="block font-medium text-muted">{receipt.deliveryInstructions}</span>
                ) : null}
              </dd>
            </div>
          ) : receipt.deliveryInstructions ? (
            // Instructions can exist without an address (independent
            // backend fields) — never hide them (R2-FE-08).
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Delivery instructions</dt>
              <dd className="text-end font-semibold text-ink">{receipt.deliveryInstructions}</dd>
            </div>
          ) : null}
          {receipt.notes ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Your note</dt>
              <dd className="text-end font-semibold text-ink">{receipt.notes}</dd>
            </div>
          ) : null}
          {receipt.status != null ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Order status</dt>
              <dd className="text-end font-semibold text-ink">{orderStatusText(enumName(receipt.status, ORDER_STATUS))}</dd>
            </div>
          ) : null}
          {receipt.statusReason ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Reason</dt>
              <dd className="text-end font-semibold text-ink">{receipt.statusReason}</dd>
            </div>
          ) : null}
          {receipt.paymentStatus != null ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Payment</dt>
              <dd className="text-end font-semibold text-ink">{paymentStatusText(enumName(receipt.paymentStatus, PAYMENT_STATUS))}</dd>
            </div>
          ) : null}
          {receipt.paymentIntent != null ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Paying by</dt>
              <dd className="text-end font-semibold text-ink">{paymentIntentText(enumName(receipt.paymentIntent, PAYMENT_INTENT))}</dd>
            </div>
          ) : null}
          {receipt.amountPaid != null && receipt.amountPaid > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">Paid</dt>
              <dd className="font-semibold text-ink">{money(receipt.amountPaid, receipt.currency)}</dd>
            </div>
          ) : null}
          {receipt.outstandingAmount != null && receipt.outstandingAmount > 0 ? (
            <div className="flex justify-between font-extrabold text-ink">
              <dt>Still to pay</dt>
              <dd>{money(receipt.outstandingAmount, receipt.currency)}</dd>
            </div>
          ) : null}
          {receipt.amountRefunded != null && receipt.amountRefunded > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted">Refunded</dt>
              <dd className="font-semibold text-ink">{money(receipt.amountRefunded, receipt.currency)}</dd>
            </div>
          ) : null}
        </dl>
        <Button variant="outline" className="mt-4 min-h-touch lg:min-h-10 w-full rounded-control font-bold print:hidden" onClick={() => window.print()}>
          <Printer className="h-5 w-5" aria-hidden /> Print receipt
        </Button>
      </div>
    </section>
  );
}

export default function OrderStatusPage() {
  const { base } = useShopRoute();
  useEffect(() => { document.title = "Check my order — Dastarkhwan"; }, []);
  const { slug } = useShopRoute();
  const { orderNumber = "" } = useParams<{ orderNumber: string }>();
  const location = useLocation();
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: ({ signal }) => getProfile(slug, signal),
    retry: firstPaintRetry,
    enabled: !!slug,
    // Q-01: open-state/contact truth refreshes while visible and on return.
    staleTime: 60_000,
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  // S-10: checkout already asked for the phone — carry it over (same tab,
  // sessionStorage) instead of asking again.
  const [phone, setPhone] = useState(() => stashedOrderPhone(slug, orderNumber));
  // S-01 (L4-01): the per-order access token — from the link fragment
  // (#t=…, never sent to a server) or the same-tab placement stash.
  // Without it there is NO lookup: number + phone alone was the
  // guessable credential, so the page shows recovery via the shop
  // instead of a phone-only form that can only fail (or worse, work).
  // Derived per render, not captured once: pasting a fresh order link
  // over a stale one (hash-only navigation) must take effect.
  const fragmentToken = accessTokenFromHash(location.hash);
  const accessToken = fragmentToken ?? stashedAccessToken(slug, orderNumber);
  useEffect(() => {
    // A fragment token survives a stripped URL in this tab.
    if (accessToken) stashAccessToken(slug, orderNumber, accessToken);
    // S-01 fix cycle 1: once the fragment token is safely stashed,
    // scrub it from the address bar (same posture as the table QR
    // page) so the credential does not linger in history,
    // screenshots or a copied URL. A refresh in this tab still works
    // from the stash; a copied scrubbed link lands on recovery, as a
    // tokenless link should. If storage is blocked the readback
    // fails and the fragment stays, so a refresh keeps working.
    if (
      fragmentToken &&
      stashedAccessToken(slug, orderNumber) === fragmentToken &&
      accessTokenFromHash(window.location.hash) === fragmentToken
    ) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
  }, [slug, orderNumber, accessToken, fragmentToken]);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [status, setStatus] = useState<PublicOrderStatus | null>(null);
  const [receipt, setReceipt] = useState<PublicReceipt | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelDone, setCancelDone] = useState(false);
  const [waState, setWaState] = useState<WhatsAppHandoffState>("idle");
  // PS-09: a failed background refresh must not wipe the verified
  // order — it only earns this quiet note beside the last good status.
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  // PS-06: the ORDER's branch (from the credential-verified receipt — the
  // status DTO carries no branch) decides WhatsApp gating with the
  // store fallback, exactly like the server. null = not learned yet,
  // "unknown" = receipt could not be read, server decides on tap.
  const [orderBranch, setOrderBranch] = useState<
    { code: string | null; name: string | null } | "unknown" | null
  >(null);
  const orderBranchRef = useRef(orderBranch);
  orderBranchRef.current = orderBranch;
  const statusRef = useRef<PublicOrderStatus | null>(null);
  // Q-01: a lookup (manual, poll or refresh) already in flight —
  // the poll loop skips instead of overlapping, so a slow earlier
  // response can never overwrite a newer status.
  const lookupInFlightRef = useRef(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // M2: the phone that actually verified this order, captured at lookup
  // success. The WhatsApp handoff (and receipt/cancel/refresh) use THIS,
  // never the live field — editing the field afterwards must not turn a
  // wrong-phone 404 into a permanent "shop has no WhatsApp" verdict.
  const [verifiedPhone, setVerifiedPhone] = useState<string | null>(null);
  // L1: ref guard — state flips only after a render, so a double-tap
  // could otherwise open two windows and fetch two links.
  const waRetryRef = useRef(false);

  // One mutation, two error meanings (PS-09): a MANUAL lookup failure
  // is the oracle-free not-found; a background POLL/refresh failure is
  // transient — the verified order stays on screen with a quiet note.
  type LookupKind = "manual" | "auto" | "poll" | "refresh";
  // Q-01: consecutive background-refresh failures drive the poll
  // backoff; any success resets it.
  const pollFailuresRef = useRef(0);
  const learnOrderBranch = (lookupPhone: string) => {
    if (orderBranchRef.current !== null) return;
    orderBranchRef.current = "unknown"; // one attempt; replaced below
    // E-07: the verified lookup loads the complete receipt by itself
    // (type, items, total to pay, branch, payment, status, reason) —
    // refresh-safe via the S-01 token link, no extra "See my bill"
    // tap needed to answer what/where/how much/next.
    void getReceipt(slug, orderNumber, lookupPhone, accessToken)
      .then((r) => {
        setReceipt(r);
        setReceiptError(null);
        setOrderBranch({ code: r.branchCode ?? null, name: r.branchName ?? null });
      })
      .catch(() => setOrderBranch("unknown"));
  };
  const statusMutation = useMutation({
    mutationFn: async (vars: { phone: string; kind: LookupKind }) => {
      lookupInFlightRef.current = true;
      try {
        return await getOrderStatus(slug, orderNumber, vars.phone, accessToken);
      } finally {
        lookupInFlightRef.current = false;
      }
    },
    onSuccess: (res, vars) => {
      pollFailuresRef.current = 0;
      setStatus(res);
      setLookupError(null);
      setRefreshNote(null);
      setVerifiedPhone(vars.phone);
      // Q-13i (L9-24): remember the verified phone in this tab so a
      // refresh reopens the order instead of asking again.
      stashOrderAccess(slug, orderNumber, vars.phone, accessToken);
      if (vars.kind === "manual" || vars.kind === "auto") learnOrderBranch(vars.phone);
    },
    onError: (_err, vars) => {
      if ((vars.kind === "poll" || vars.kind === "refresh") && statusRef.current) {
        pollFailuresRef.current += 1;
        setRefreshNote(
          "We could not refresh just now — this is the last update we received. This page will try again by itself.",
        );
        return;
      }
      setStatus(null);
      setReceipt(null);
      setRefreshNote(null);
      setLookupError(NOT_FOUND_DEFAULT);
    },
  });

  const receiptMutation = useMutation({
    mutationFn: () => getReceipt(slug, orderNumber, verifiedPhone ?? phone.trim(), accessToken),
    onSuccess: (res) => {
      setReceipt(res);
      setReceiptError(null);
      setOrderBranch({ code: res.branchCode ?? null, name: res.branchName ?? null });
    },
    onError: () => setReceiptError(NOT_FOUND_DEFAULT),
  });

  // Same handoff mechanics as checkout (§5.3): pre-open synchronously in
  // the tap, fetch the credential-verified link for this already-placed order,
  // navigate the pre-opened window. Retry never touches the order.
  const openWhatsApp = () => {
    if (waState === "preparing" || waRetryRef.current) return;
    waRetryRef.current = true;
    const win = preOpenWhatsAppWindow();
    setWaState("preparing");
    void openWhatsAppForPlacedOrder({
      slug,
      orderNumber,
      phone: verifiedPhone ?? phone.trim(),
      accessToken,
      preOpened: win,
    })
      .then(setWaState)
      .finally(() => {
        waRetryRef.current = false;
      });
  };
  // WhatsApp gating = the server rule (PS-06): the ORDER's branch
  // number, else the store number — another branch's number never
  // counts. While the profile loads, or if the order's branch could
  // not be learned, attempt and let the server's link answer decide;
  // while the branch is still being learned, wait rather than promise
  // a button that may not exist.
  const profile = profileQuery.data;
  // Q-12h: per-shop title, restored on leave.
  const shopNameForTitle = profile?.name;
  useEffect(() => {
    if (!shopNameForTitle) return;
    const previous = document.title;
    document.title = `Check my order — ${shopNameForTitle}`;
    return () => { document.title = previous; };
  }, [shopNameForTitle]);
  const orderBranchProfile =
    profile && orderBranch && orderBranch !== "unknown"
      ? orderBranch.code
        ? profile.branches.find((b) => b.code === orderBranch.code)
        : profile.branches.find((b) => b.name === orderBranch.name)
      : undefined;
  const usableWhatsApp = !profile
    ? true
    : orderBranch === null
      ? false
      : orderBranch === "unknown"
        ? true
        : hasOrderWhatsApp(orderBranchProfile?.whatsAppNumber, profile.whatsAppNumber, orderBranchProfile?.whatsAppHandoffEnabled);
  const knownNoWhatsApp =
    !!profile && !!orderBranch && orderBranch !== "unknown" && !usableWhatsApp;

  const schedule = useTimers();
  const cancelMutation = useMutation({
    mutationFn: () =>
      cancelOrder(slug, orderNumber, verifiedPhone ?? phone.trim(), accessToken, cancelReason.trim() || undefined),
    onSuccess: () => {
      setConfirmCancel(false);
      setCancelDone(true);
      // Q-13h/Q-12e: focus lands on the status headline, not <body>.
      schedule(() => document.getElementById("os-status-heading")?.focus(), 0);
      setCancelError(null);
      statusMutation.mutate({ phone: verifiedPhone ?? phone.trim(), kind: "refresh" });
    },
    onError: () =>
      setCancelError("We could not cancel this order. Please call the shop."),
  });

  const submitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidPkMobile(phone)) {
      setPhoneError("Please write a Pakistani mobile number, for example 0300 1234567");
      document.getElementById("os-phone")?.focus();
      return;
    }
    setPhoneError(null);
    setReceipt(null);
    statusMutation.mutate({ phone: phone.trim(), kind: "manual" });
  };

  // Auto-load when checkout stashed the phone from placement and the
  // access token is present — the customer already proved both by
  // placing the order in this tab.
  const autoLoadedRef = useRef(false);
  const autoLoad = statusMutation.mutate;
  useEffect(() => {
    if (autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    if (accessToken && phone && isValidPkMobile(phone))
      autoLoad({ phone: phone.trim(), kind: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const statusName = status ? enumName(status.status, ORDER_STATUS) : "";
  const fulfillmentName = status
    ? enumName(status.fulfillmentStatus, FULFILLMENT_STATUS)
    : "";
  // Tracking (Q-01 polling discipline): refresh every 30s while the
  // order is still moving, so the customer does not have to keep
  // tapping. Visible-only: a backgrounded tab makes NO status
  // requests, and returning to it polls immediately instead of
  // waiting out the interval. Never overlaps a lookup already in
  // flight (manual or poll — a slow earlier response cannot regress
  // the status), backs off with jitter on repeated failure, and
  // stops at a terminal status. Well inside the public rate limit.
  statusRef.current = status;
  const verifiedPhoneRef = useRef(verifiedPhone);
  verifiedPhoneRef.current = verifiedPhone;
  const refreshStatus = statusMutation.mutate;
  useEffect(() => {
    if (!status) return;
    if (["Completed", "Rejected", "Cancelled"].includes(statusName)) return;
    let timer: number | undefined;
    let disposed = false;
    const pollNow = () => {
      if (disposed || document.hidden) return;
      if (!statusRef.current || lookupInFlightRef.current) return;
      refreshStatus({ phone: verifiedPhoneRef.current ?? phone.trim(), kind: "poll" });
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        pollNow();
        if (!disposed) schedule();
      }, pollDelayMs(pollFailuresRef.current));
    };
    const onVisible = () => {
      if (document.hidden) return;
      pollNow();
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusName, status !== null]);
  // E-07 truth + Round-4 P2: whenever the polled status (or payment)
  // CHANGES — not only at a terminal state — refresh the receipt
  // once for that state, so its status/reason/payment rows never
  // contradict the status above it (e.g. receipt stuck on
  // "Waiting / Not paid yet" after acceptance or collection).
  const receiptRefreshedForRef = useRef<string | null>(null);
  const refreshReceipt = receiptMutation.mutate;
  const paymentName = status ? enumName(status.paymentStatus, PAYMENT_STATUS) : "";
  useEffect(() => {
    if (!statusName || !receipt || !verifiedPhone) return;
    const stateKey = `${statusName}|${paymentName}`;
    if (receiptRefreshedForRef.current === stateKey) return;
    if (
      enumName(receipt.status, ORDER_STATUS) === statusName &&
      enumName(receipt.paymentStatus, PAYMENT_STATUS) === paymentName
    )
      return;
    receiptRefreshedForRef.current = stateKey;
    refreshReceipt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusName, paymentName, receipt !== null, verifiedPhone]);

  const canCancel = status !== null && statusName === "PendingConfirmation" && !cancelDone;
  const lookupPending =
    statusMutation.isPending &&
    statusMutation.variables?.kind !== "poll" &&
    statusMutation.variables?.kind !== "refresh";

  const terminal = ["Completed", "Rejected", "Cancelled"].includes(statusName);
  const stage = JOURNEY.findIndex((s) => s.status === statusName);
  // Q-10d (L8-10): call the FULFILLING branch first — its own number
  // when it has one, else the shop number. Before this the status page
  // only ever offered the store number (and none when only the branch
  // had one).
  const shopPhone = orderBranchProfile?.phone ?? profile?.phone ?? null;
  const callLabel = orderBranchProfile?.phone
    ? `Call ${orderBranchProfile.name}`
    : "Call the shop";
  const deliveryJourney =
    fulfillmentName === "AwaitingDispatch" ||
    fulfillmentName === "Dispatched" ||
    fulfillmentName === "Delivered" ||
    fulfillmentName === "DeliveryFailed";

  return (
    <main id="main-content" tabIndex={-1} className="sf-root sf-journey sf-has-bottom-nav w-full outline-none" {...shopLookRootProps(profile)}>
      <ShopCoverStrip profile={profile} config={shopLookOf(profile)} />
      {/* Same restaurant journey header as checkout: shop identity and the
          order number stay in view; this page is the order's home. */}
      <header
        className="sf-journey-header text-white shadow-card"
        style={journeyHeaderStyle(profile, shopLookOf(profile))}
      >
        <div className="mx-auto w-full max-w-5xl px-4 pb-6 pt-3 sm:px-7">
          <div className="flex items-center justify-between gap-3">
            <BackIcon label="Back to menu" tone="dark" to={shopPagePath(base, "home")} />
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
            Check my order
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-[15px] font-medium text-white/85">
            <span>Your order number</span>
            <bdi className="inline-flex min-h-6 items-center rounded-badge bg-white/15 px-2 py-[3px] text-sm font-extrabold tracking-wide text-white">
              {orderNumber}
            </bdi>
            {profile ? <span>from {profile.name}</span> : null}
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl space-y-4 px-4 pt-5 sm:px-7">
        {/* Lookup (S-01): the order link's secret token plus the mobile
            number open the order — the same oracle-free check the
            backend makes, said in plain words. Without the token there
            is no phone-only lookup any more (that pair was guessable);
            the customer is pointed at their link, or at the shop. */}
        {!accessToken ? (
          <section className={SHOP_CARD_CLASS} aria-labelledby="os-recovery-heading">
            <h2 id="os-recovery-heading" className="text-lg font-extrabold tracking-tight text-ink">
              Open your order link
            </h2>
            <p className="mb-3 mt-1 text-base text-muted">
              For your safety, this order opens only from the link you got
              when you placed it, together with your mobile number. Please
              open that link again.
            </p>
            <p className="mb-4 text-base text-muted">
              If you lost the link, contact the shop and tell them your
              order number and mobile number — they can help you with
              this order.
            </p>
            <div className="flex flex-col gap-2">
              {shopPhone ? (
                <a href={telHref(shopPhone) ?? undefined} className="block">
                  <Button variant="outline" size="lg" className="min-h-[52px] w-full rounded-control font-extrabold">
                    <Phone className="h-5 w-5" aria-hidden /> {callLabel}
                  </Button>
                </a>
              ) : null}
              {whatsAppLink(profile?.whatsAppNumber) ? (
                <a
                  href={whatsAppLink(profile?.whatsAppNumber) ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="block"
                >
                  <Button variant="outline" size="lg" className="min-h-[52px] w-full rounded-control font-extrabold">
                    <MessageCircle className="h-5 w-5" aria-hidden /> Message the shop on WhatsApp
                  </Button>
                </a>
              ) : null}
            </div>
          </section>
        ) : (
        <section className={SHOP_CARD_CLASS} aria-labelledby="os-lookup-heading">
          <h2 id="os-lookup-heading" className="text-lg font-extrabold tracking-tight text-ink">
            {status ? "Your order" : "Find your order"}
          </h2>
          <p className="mb-3 mt-1 text-sm text-muted">
            Write the mobile number you ordered with. Your order link and
            that number together open this order.
          </p>
          <form onSubmit={submitLookup} noValidate className="sm:flex sm:items-end sm:gap-3">
            <div className="flex-1">
              <Field label="Your mobile number" htmlFor="os-phone" error={phoneError ?? undefined}>
                <Input
                  id="os-phone"
                  className="min-h-touch lg:min-h-10 rounded-card text-base"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  enterKeyHint="go"
                  placeholder="03XX XXXXXXX"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    if (phoneError) setPhoneError(null);
                    if (waState !== "preparing" && waState !== "idle") setWaState("idle");
                  }}
                />
              </Field>
            </div>
            <Button
              type="submit"
              size="lg"
              className="mb-3 min-h-[52px] w-full rounded-control px-7 font-extrabold sm:w-auto"
              disabled={lookupPending}
            >
              {lookupPending ? "Loading…" : "Check my order"}
            </Button>
          </form>
          {lookupError ? (
            <p role="alert" className="mt-2 rounded-card bg-danger/10 px-3 py-2 text-base font-semibold text-danger">
              {lookupError}
            </p>
          ) : null}
        </section>
        )}

        {status ? (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(19rem,0.85fr)]">
            {/* Status journey: real backend stages, icon + plain words. */}
            <section className={SHOP_CARD_CLASS} aria-label="Check my order">
              <p id="os-status-heading" tabIndex={-1} className="text-2xl font-extrabold leading-tight tracking-tight text-brand-deep outline-none" role="status">
                {orderStatusText(statusName, fulfillmentName)}
              </p>
              {/* DS-06: order, fulfilment and money are three separate
                  badges everywhere an order shows (doc 08 §3.3-3.4).
                  Words are this page's shipped customer words, not
                  staff words ("New — needs your answer" is the
                  shop's move, never the customer's). */}
              <p className="mt-3 flex flex-wrap items-center gap-1.5">
                <Badge tone="brand" size="status">
                  {stage >= 0
                    ? (JOURNEY[stage]?.label ?? "Ask the shop")
                    : statusName === "Cancelled"
                      ? "Cancelled"
                      : statusName === "Rejected"
                        ? "Refused"
                        : "Ask the shop"}
                </Badge>
                <Badge tone="neutral" size="status">
                  <Route className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {fulfillmentText(fulfillmentName)}
                </Badge>
                <Badge
                  tone={
                    paymentName === "Paid"
                      ? "success"
                      : paymentName === "Failed"
                        ? "danger"
                        : paymentName === "Refunded"
                          ? "neutral"
                          : "warning"
                  }
                  size="status"
                >
                  <Banknote className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  {paymentStatusText(paymentName)}
                </Badge>
              </p>
              <div className="mt-3 rounded-card bg-brand-soft px-4 py-3">
                <p className="text-sm font-extrabold uppercase tracking-wide text-brand-deep">
                  What happens next
                </p>
                <p className="mt-1 text-base text-ink">
                  {whatNextText(statusName, fulfillmentName)}
                </p>
              </div>

              {statusName === "Cancelled" || statusName === "Rejected" ? (
                <p className="mt-4 flex items-center gap-2.5 rounded-card bg-danger/10 px-4 py-3 text-base font-semibold text-danger">
                  <XCircle className="h-6 w-6 shrink-0" aria-hidden />
                  {statusName === "Cancelled"
                    ? "This order was cancelled — the kitchen will not make it."
                    : "The shop could not take this order — the kitchen will not make it."}
                </p>
              ) : (
                <ol className="mt-5" aria-label="Order progress">
                  {JOURNEY.map((step, i) => {
                    const state = i < stage ? "done" : i === stage ? "now" : "todo";
                    const Icon =
                      step.status === "Ready" && deliveryJourney ? Bike : step.Icon;
                    return (
                      <li key={step.status} className="relative flex gap-3.5 pb-5 last:pb-0">
                        {i < JOURNEY.length - 1 ? (
                          <span
                            aria-hidden
                            className={cn(
                              "absolute bottom-0 left-[23px] top-12 w-0.5 rounded",
                              i < stage ? "bg-brand" : "bg-line",
                            )}
                          />
                        ) : null}
                        <span
                          aria-hidden
                          className={cn(
                            "relative z-10 grid h-12 w-12 shrink-0 place-items-center rounded-full border-2",
                            state === "done" && "border-brand bg-brand text-on-brand",
                            state === "now" &&
                              "border-brand bg-brand-soft text-brand-deep ring-4 ring-brand-soft",
                            state === "todo" && "border-line bg-surface text-muted",
                          )}
                        >
                          {state === "done" ? (
                            <Check className="h-5 w-5" />
                          ) : (
                            <Icon className="h-5 w-5" />
                          )}
                        </span>
                        <span className="min-w-0 pt-1.5">
                          <span
                            aria-current={state === "now" ? "step" : undefined}
                            className={cn(
                              "block text-base leading-tight",
                              state === "todo"
                                ? "font-semibold text-muted"
                                : "font-extrabold text-ink",
                            )}
                          >
                            {step.label}
                            {state === "now" ? (
                              <span className="ms-2 inline-flex min-h-5 items-center rounded-badge bg-brand px-1.5 py-0.5 align-middle text-xs font-semibold text-on-brand">
                                Now
                              </span>
                            ) : null}
                          </span>
                          <span className="mt-0.5 block text-sm text-muted">
                            {step.status === "Ready" && deliveryJourney
                              ? "The rider brings it to you"
                              : step.sub}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
              {refreshNote ? (
                <p role="status" className="mt-4 flex items-center gap-2 text-sm font-medium text-muted">
                  <Clock className="h-4 w-4 shrink-0" aria-hidden />
                  {refreshNote}
                </p>
              ) : !terminal ? (
                <p className="mt-4 flex items-center gap-2 text-sm font-medium text-muted">
                  <Clock className="h-4 w-4 shrink-0" aria-hidden />
                  This page updates by itself — you do not need to reload it.
                </p>
              ) : null}
            </section>

            {/* Order snapshot + actions */}
            <section className={SHOP_CARD_CLASS} aria-label="Order details">
              <h2 className="mb-3 flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-ink">
                <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand-deep">
                  <ReceiptText className="h-5 w-5" />
                </span>
                Order details
              </h2>
              <dl className="space-y-2.5 text-base">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">Total to pay</dt>
                  <dd className="text-xl font-extrabold text-brand-deep">
                    {money(status.total, status.currency)}
                  </dd>
                </div>
                {orderTypeLabel(status.orderType ?? receipt?.orderType, receipt?.tableName) ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted">Order type</dt>
                    <dd className="text-end font-semibold text-ink">
                      {orderTypeLabel(status.orderType ?? receipt?.orderType, receipt?.tableName)}
                      {receipt?.branchName ? ` · ${receipt.branchName}` : ""}
                    </dd>
                  </div>
                ) : null}
                {(status.statusReason ?? receipt?.statusReason) ? (
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted">Reason</dt>
                    <dd className="text-end font-semibold text-ink">
                      {status.statusReason ?? receipt?.statusReason}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <dt className="flex items-center gap-1.5 text-muted">
                    <Banknote className="h-4 w-4" aria-hidden /> Payment
                  </dt>
                  <dd className="text-end font-semibold text-ink">
                    {paymentStatusText(enumName(status.paymentStatus, PAYMENT_STATUS))}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="flex items-center gap-1.5 text-muted">
                    <Route className="h-4 w-4" aria-hidden /> Progress
                  </dt>
                  <dd className="text-end font-semibold text-ink">
                    {fulfillmentText(fulfillmentName)}
                  </dd>
                </div>
                {status.createdAtUtc ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-1.5 text-muted">
                      <Clock className="h-4 w-4" aria-hidden /> Ordered at
                    </dt>
                    <dd className="text-end font-semibold text-ink">
                      {formatDateTime(status.createdAtUtc)}
                    </dd>
                  </div>
                ) : null}
              </dl>

              <div className="mt-5 flex flex-col gap-2">
                {statusName !== "Cancelled" && statusName !== "Rejected" && usableWhatsApp && waState !== "no-number" ? (
                  <>
                    <Button variant="accent" size="lg" className="min-h-touchxl w-full rounded-control text-lg font-extrabold" onClick={openWhatsApp} disabled={waState === "preparing"}>
                      <MessageCircle className="h-5 w-5" aria-hidden />{" "}
                      {waState === "preparing"
                        ? "Preparing WhatsApp message…"
                        : waState === "opened"
                          ? "Open WhatsApp again"
                          : waState === "blocked" || waState === "failed"
                            ? "Try WhatsApp again"
                            : "Send order on WhatsApp"}
                    </Button>
                    {waState === "opened" ? (
                      <p role="status" className="text-center text-sm text-muted">
                        WhatsApp has opened with your order message — press Send there.
                        Only open it again if you did not send it yet.
                      </p>
                    ) : null}
                    {waState === "blocked" || waState === "failed" ? (
                      <p role="alert" className="text-center text-sm font-semibold text-danger">
                        WhatsApp did not open. Your order is safe with the shop — please
                        try WhatsApp again, or call the shop.
                      </p>
                    ) : null}
                  </>
                ) : null}
                {waState === "no-number" ||
                (knownNoWhatsApp && statusName !== "Cancelled" && statusName !== "Rejected") ? (
                  <p role="status" className="rounded-card bg-warm px-3 py-2 text-center text-sm text-muted">
                    This shop has not set up WhatsApp ordering messages. Your order is
                    saved in the shop&apos;s system.
                  </p>
                ) : null}
                {shopPhone ? (
                  <a href={telHref(shopPhone) ?? undefined} className="block">
                    <Button variant="outline" size="lg" className="min-h-[52px] w-full rounded-control font-extrabold">
                      <Phone className="h-5 w-5" aria-hidden /> {callLabel}
                    </Button>
                  </a>
                ) : null}
                <Button
                  variant="outline"
                  className="min-h-[52px] w-full rounded-control font-extrabold"
                  aria-expanded={receipt !== null}
                  aria-controls="os-receipt"
                  onClick={() => {
                    // Q-13h/Q-13c: already-loaded bill just scrolls into
                    // view + takes focus; repeat taps never refetch.
                    if (receipt) {
                      document.getElementById("os-receipt")?.scrollIntoView?.({
                        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
                        block: "start",
                      });
                      document.getElementById("os-receipt-heading")?.focus({ preventScroll: true });
                    } else {
                      receiptMutation.mutate();
                    }
                  }}
                  disabled={receiptMutation.isPending}
                >
                  <ReceiptText className="h-5 w-5" aria-hidden /> {receiptMutation.isPending ? "Loading your bill…" : "See my bill"}
                </Button>
                {receiptError ? (
                  <p role="alert" className="text-center text-sm font-semibold text-danger">
                    {receiptError}
                  </p>
                ) : null}
              </div>

              {canCancel ? (
                <div className="mt-6 border-t border-line pt-5">
                  <h3 className="mb-1 text-base font-extrabold text-ink">Need to cancel?</h3>
                  <p className="mb-3 text-sm text-muted">
                    You can cancel while the shop has not accepted your order yet.
                  </p>
                  <Field label="Why do you want to cancel?" htmlFor="os-cancel-reason" optional>
                    <Textarea
                      id="os-cancel-reason"
                      className="min-h-[72px] rounded-card text-base"
                      maxLength={500}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                    />
                  </Field>
                  <Button variant="destructive" className="min-h-[52px] w-full rounded-control font-extrabold" onClick={() => { setCancelError(null); setConfirmCancel(true); }}>
                    <XCircle className="h-5 w-5" aria-hidden /> Cancel this order
                  </Button>
                  {cancelError ? (
                    <p role="alert" className="mt-2 text-center text-sm font-semibold text-danger">
                      {cancelError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {cancelDone ? (
                <p role="status" className="mt-4 rounded-card bg-brand-soft px-3 py-2 text-center text-base font-bold text-brand-deep">
                  Your order is cancelled.
                </p>
              ) : null}
            </section>
          </div>
        ) : null}

        <p role="status" aria-live="polite" className="sr-only">
          {receipt ? "Your bill is shown below." : ""}
        </p>
        {receipt ? <ReceiptView receipt={receipt} /> : null}

        <p className="pt-2 text-center">
          <Link
            to={shopPagePath(base, "home")}
            className="inline-flex min-h-touch lg:min-h-10 items-center px-3 text-base font-bold text-brand-deep underline"
          >
            Back to the menu
          </Link>
        </p>
      </div>

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this order"
        body="Are you sure? The shop will stop making your order."
        confirmLabel="Cancel this order"
        destructive
        busy={cancelMutation.isPending}
        onConfirm={() => cancelMutation.mutate()}
        onClose={() => setConfirmCancel(false)}
      >
        {/* Q-13h (L9-23): failure shows INSIDE the still-open dialog,
            never hidden behind it on the page. */}
        {cancelError ? (
          <p role="alert" className="mt-3 rounded-card bg-danger/10 px-3 py-2 text-base font-semibold text-danger">
            {cancelError}
          </p>
        ) : null}
      </ConfirmDialog>
      <ShopJourneyFooter profile={profile} branch={orderBranchProfile} />
      <ShopBottomNav
        base={base}
        profile={profile}
        active="track"
        cartCount={storedCartCount(slug, loadLocation(slug)?.branchCode)}
      />
    </main>
  );
}

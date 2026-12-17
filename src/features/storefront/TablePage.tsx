import { visibleRefetchInterval } from "@/lib/polling";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  ReceiptText,
  Search,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, Field, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { SkeletonPage } from "@/components/ui/misc";
import { ORDER_STATUS, SESSION_STATUS } from "@/lib/enums";
import { money } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { newIdempotencyKey } from "@/lib/idempotency";
import {
  getProfile,
  getTableBill,
  getTableMenu,
  placeTableOrder,
  validateTable,
  type TableLocationStatus,
  type TableOrderLocation,
} from "./api";
import { isGeolocationSupported, requestCurrentPosition } from "@/lib/geolocation";
import {
  closeWhatsAppWindow,
  hasOrderWhatsApp,
  openWhatsAppForPlacedOrder,
  preOpenWhatsAppWindow,
  type WhatsAppHandoffState,
} from "./whatsappHandoff";
import { journeyHeaderStyle, ShopCoverStrip, ShopJourneyFooter, shopLookOf, shopLookRootProps } from "./shopLook";
import {
  addLine,
  buildCartLine,
  cartCount,
  cartDisplayTotal,
  estimateTotals,
  loadTableLines,
  removeLine,
  repriceLines,
  saveTableLines,
  setQty,
  toPublicOrderLines,
  type CartLine,
} from "./cart";
import { resolveMediaUrl } from "@/lib/mediaUrl";
import { CartDrawer, ItemCard, ItemSheet } from "./components";
import { isValidPkMobile, unavailableLines } from "./orderType";
import type { PublicMenuItem, TableBill } from "./types";

/* Same card language as checkout / order status (token utilities .sf-root
   remaps to the shop's colours) — the table guest is in the same
   restaurant experience as the storefront customer. */
const CARD = "rounded-card border border-line bg-surface p-5 shadow-card";


function billOrderStatusText(name: string): string {
  switch (name) {
    case "PendingConfirmation": return "Waiting for staff to accept";
    case "Confirmed": return "Accepted";
    case "Preparing": return "Being made";
    case "Ready": return "Ready";
    case "Completed": return "Done";
    case "Rejected": return "Shop could not take it";
    case "Cancelled": return "Cancelled";
    default: return name;
  }
}

function BillView({ bill }: { bill: TableBill }) {
  const grand =
    bill.total ??
    bill.grandTotal ??
    bill.orders.reduce((sum, o) => sum + (o.total ?? 0), 0);
  const rows: { label: string; value: number; strong?: boolean }[] = [];
  if (bill.subtotal != null) rows.push({ label: "Items total", value: bill.subtotal });
  if (bill.discountAmount) rows.push({ label: "Discount", value: -bill.discountAmount });
  if (bill.taxAmount) rows.push({ label: "Tax", value: bill.taxAmount });
  if (bill.serviceChargeAmount)
    rows.push({ label: "Service charge", value: bill.serviceChargeAmount });
  rows.push({ label: "Total", value: grand, strong: true });
  if (bill.amountPaid) rows.push({ label: "Paid", value: bill.amountPaid });
  if (bill.amountRefunded) rows.push({ label: "Refunded", value: -bill.amountRefunded });
  if (bill.outstandingAmount != null && bill.outstandingAmount > 0)
    rows.push({ label: "Still to pay", value: bill.outstandingAmount, strong: true });
  return (
    <section className={`${CARD} overflow-hidden p-0`} aria-label="My bill">
      <div className="flex items-center justify-between gap-3 border-b-2 border-dashed border-line bg-warm px-5 py-4">
        <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight text-ink">
          <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand-deep">
            <ReceiptText className="h-5 w-5" />
          </span>
          My bill
        </h2>
        {bill.orders.length > 0 ? (
          <span className="rounded-badge bg-brand-soft px-3 py-1 text-sm font-extrabold text-brand-deep">
            {bill.orders.length} {bill.orders.length === 1 ? "order" : "orders"}
          </span>
        ) : null}
      </div>
      <div className="px-5 py-4">
        {bill.orders.length === 0 ? (
          <p className="text-base text-muted">You have not ordered anything yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {bill.orders.map((o) => {
                const oStatus = enumName(o.status, ORDER_STATUS);
                const excluded = oStatus === "Cancelled" || oStatus === "Rejected";
                return (
                  <li key={o.orderNumber} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                    <span className="min-w-0 text-base">
                      <bdi className="font-bold text-ink">{o.orderNumber}</bdi>
                      <span className="ms-2 rounded-badge bg-brand-soft px-2 py-0.5 align-middle text-xs font-extrabold text-brand-deep">
                        {billOrderStatusText(oStatus)}
                      </span>
                      {excluded ? (
                        <span className="block text-sm text-muted">not counted in the total</span>
                      ) : null}
                    </span>
                    <span className={`shrink-0 font-extrabold ${excluded ? "text-muted line-through" : "text-ink"}`}>
                      {money(o.total, bill.currency)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <dl className="mt-2 space-y-1.5 border-t border-line pt-3 text-base">
              {rows.map((row) => (
                <div
                  key={row.label}
                  className={
                    row.strong
                      ? "flex items-baseline justify-between border-t-2 border-dashed border-line pt-2.5"
                      : "flex justify-between"
                  }
                >
                  <dt className={row.strong ? "text-lg font-extrabold text-ink" : "text-muted"}>
                    {row.label}
                  </dt>
                  <dd
                    className={
                      row.strong
                        ? "text-2xl font-extrabold tracking-tight text-brand-deep"
                        : "font-semibold text-ink"
                    }
                  >
                    {row.value < 0 ? `−${money(-row.value, bill.currency)}` : money(row.value, bill.currency)}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 rounded-card bg-warm px-3 py-2 text-center text-sm font-medium text-muted">
              Please pay your waiter or at the counter when you are ready.
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * Dine-in table page (QR on the table). Dine-in and the table are locked by
 * the QR code — no order-type choice, no account. The guest can browse the
 * menu straight away; ordering joins the table session staff opened
 * (backend rule: a guest can never open a session, call a waiter, ask for
 * the bill, or pay from here — those have no backend endpoint, so this page
 * does not pretend otherwise). Name + mobile are asked once, at the first
 * send, because the order contract requires them.
 */
export default function TablePage() {
  useEffect(() => { document.title = "Order at your table — Dastarkhwan"; }, []);
  const { token: tokenParam = "" } = useParams<{ token: string }>();
  // The QR token is a bearer secret in the URL. Once the table validates,
  // it is kept in sessionStorage (this tab only, so reload still works)
  // and stripped from the address bar/history below.
  const [token] = useState(() => {
    if (tokenParam) return tokenParam;
    try {
      return sessionStorage.getItem("dk.tableToken") ?? "";
    } catch {
      return "";
    }
  });
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<CartLine[]>(() => loadTableLines(token));
  useEffect(() => {
    saveTableLines(token, lines);
  }, [token, lines]);
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);
  // S-01: accessToken is the per-order credential from the placement
  // response, needed (with the phone) for the WhatsApp-link fetch.
  const [sentOrder, setSentOrder] = useState<{
    number: string;
    phone: string;
    accessToken: string | null;
  } | null>(null);
  const [waState, setWaState] = useState<WhatsAppHandoffState>("idle");
  const sendingRef = useRef(false);
  // L1: retry double-tap guard must be a ref — state flips only after a
  // render, so two fast taps could open two windows / fetch two links.
  const waRetryRef = useRef(false);
  const waWindowRef = useRef<{ attempted: boolean; win: Window | null }>({
    attempted: false,
    win: null,
  });
  const [sendError, setSendError] = useState<string | null>(null);
  const [bill, setBill] = useState<TableBill | null>(null);
  const [billError, setBillError] = useState<string | null>(null);
  const [guestOpen, setGuestOpen] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestNameError, setGuestNameError] = useState<string | null>(null);
  const [guestPhoneError, setGuestPhoneError] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState("");
  const [search, setSearch] = useState("");
  // Dine-in location verification (only when the branch policy is not
  // QR-only): asked once, at send, from the guest's explicit tap —
  // never on page load, and the menu/cart are untouched before the
  // ask. `pendingLocation` is what the next order carries; a denial
  // is remembered for this tab session so the guest is not nagged on
  // every round.
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyPhase, setVerifyPhase] = useState<"explain" | "locating" | "failed">("explain");
  const [verifyFailure, setVerifyFailure] = useState<string | null>(null);
  const pendingLocation = useRef<{
    location?: TableOrderLocation;
    locationStatus?: TableLocationStatus;
  }>({});
  const verifyGenRef = useRef(0);
  const locationDeniedKey = `dk.tableLocationDenied.${token}`;
  const rememberedDenial = () => {
    try {
      return sessionStorage.getItem(locationDeniedKey) === "1";
    } catch {
      return false;
    }
  };
  const rememberDenial = (remember: boolean) => {
    try {
      if (remember) sessionStorage.setItem(locationDeniedKey, "1");
      else sessionStorage.removeItem(locationDeniedKey);
    } catch {
      /* storage blocked — the in-page flow still avoids re-prompts */
    }
  };
  // S-6: key per attempt content, not per page mount.
  const idem = useRef<{ key: string; fingerprint: string } | null>(null);
  function idemKey(): string {
    const fingerprint = JSON.stringify({
      lines: lines.map((l) => [l.key, l.quantity]),
      name: guestName.trim(), phone: guestPhone.trim(), notes: orderNotes.trim(),
    });
    if (!idem.current || idem.current.fingerprint !== fingerprint) {
      idem.current = { key: newIdempotencyKey(), fingerprint };
    }
    return idem.current.key;
  }

  const tableQuery = useQuery({
    queryKey: ["public", "table", token],
    queryFn: () => validateTable(token),
    retry: 0,
    // B9: validate carries live session state — poll it (the /qr/table
    // partition now allows 120/min/IP) instead of probing the bill.
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const ctx = tableQuery.data;
  const slug = ctx?.storeSlug ?? ctx?.slug ?? null;

  // Dine-in menu for this table's branch, addressed by the QR token
  // alone (POST /qr/table/menu) — branch assignment, branch
  // price/availability overrides and dine-in item legs are the
  // backend's to apply. No slug-route fallback: a failure here is the
  // honest "menu is not ready" state below.
  const menuQuery = useQuery({
    queryKey: ["public", "table-menu", token],
    queryFn: () => getTableMenu(token),
    enabled: !!ctx,
  });

  // B9: session state comes from validate (sessionStatus/hasOpenSession),
  // not from probing the bill. Older backends omit it — then fall back to
  // the bill probe so the page still tells the truth.
  const hasValidateSession = ctx?.sessionStatus != null;
  const sessionProbe = useQuery({
    queryKey: ["public", "table", token, "bill-probe"],
    queryFn: () => getTableBill(token),
    enabled: !!ctx && !hasValidateSession,
    retry: 0,
    refetchInterval: visibleRefetchInterval(30_000),
  });
  const sessionOpen = hasValidateSession
    ? ctx?.hasOpenSession === true || ctx?.sessionStatus === "Open"
    : sessionProbe.isSuccess;

  const probeBill = sessionProbe.data;
  useEffect(() => {
    if (probeBill) setBill((prev) => (prev ? probeBill : prev));
  }, [probeBill]);

  // Tax/service rates for the guest's expected total: B9 validate carries
  // them; the public profile is only the old-backend fallback.
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug ?? ""),
    enabled: !!slug, // also carries the published theme for .sf-root
  });
  useEffect(() => {
    if (!ctx || !token) return;
    try {
      sessionStorage.setItem("dk.tableToken", token);
    } catch {
      /* storage blocked — keep the URL token so reload still works */
      return;
    }
    if (window.location.pathname !== "/t") {
      window.history.replaceState(null, "", "/t");
    }
  }, [ctx, token]);

  // WhatsApp handoff when the shop has a usable number (branch override
  // for this table's branch, else the store number). While the profile
  // is unknown — still loading, or errored because the store is not
  // public while QR ordering still works — attempt the handoff and let
  // the server's answer decide (a 404 becomes the no-number state);
  // only a loaded profile with no usable number suppresses it (M1,
  // same unknown→attempt posture as OrderStatusPage).
  const profileBranch = profileQuery.data?.branches.find(
    (b) => b.code === ctx?.branchCode,
  );
  // Same shared rule (PS-06): table's branch number, else store number.
  // Branch/profile unknown → attempt, server decides (see above).
  const usableWhatsApp =
    !profileQuery.data || !ctx?.branchCode || !profileBranch
      ? true
      : hasOrderWhatsApp(profileBranch.whatsAppNumber, profileQuery.data.whatsAppNumber);
  const billAsked = hasValidateSession
    ? ctx?.sessionStatus === "BillRequested"
    : sessionProbe.data != null &&
      enumName(sessionProbe.data.status, SESSION_STATUS) === "BillRequested";

  const orderMutation = useMutation({
    mutationFn: () => {
      const taxRate = ctx?.taxRatePercent ?? profileQuery.data?.taxRatePercent;
      const serviceRate = ctx?.serviceChargeRatePercent ?? profileQuery.data?.serviceChargeRatePercent;
      // Always sent: the backend validator requires expectedTotal, and a
      // mismatch answers orders.price_changed for the reconfirm loop
      // below — omitting it only failed validation. Unknown rates count
      // as 0 in the estimate; price_changed then corrects the guest.
      const expectedTotal = estimateTotals(
        cartDisplayTotal(lines),
        0,
        taxRate ?? 0,
        serviceRate ?? 0,
      ).total;
      return placeTableOrder(token, toPublicOrderLines(lines), {
        customerName: guestName.trim(),
        customerPhone: guestPhone.trim(),
        idempotencyKey: idemKey(),
        notes: orderNotes,
        expectedTotal,
        // Verification result gathered at send (empty under QR-only,
        // so that payload carries no location fields at all).
        location: pendingLocation.current.location,
        locationStatus: pendingLocation.current.locationStatus,
      });
    },
    onSuccess: async (res) => {
      sendingRef.current = false;
      idem.current = null;
      // The fix was for this send only — the next round asks again
      // (a remembered denial still spares the guest the prompt).
      pendingLocation.current = {};
      setLines([]);
      setOrderNotes("");
      setDrawerOpen(false);
      setGuestOpen(false);
      setSendError(null);
      setSentOrder({
        number: res.orderNumber,
        phone: guestPhone.trim(),
        accessToken: res.accessToken ?? null,
      });
      setSentNote(
        `Sent! Your order number is ${res.orderNumber}. The shop will confirm it. You can order more any time — it all goes on your table's bill.`,
      );
      void tableQuery.refetch();
      // Running bill auto-refreshes after every send (silently — a bill
      // hiccup must not look like the order failed).
      void getTableBill(token)
        .then((fresh) => {
          setBill(fresh);
          setBillError(null);
        })
        .catch(() => undefined);
      // WhatsApp handoff for the order just saved (§5.6): same mechanics
      // as checkout — pre-opened in the tap, navigated only now, the
      // guest presses Send. Retry never sends a second order.
      const win = waWindowRef.current.win;
      waWindowRef.current = { attempted: false, win: null };
      if (!slug || !usableWhatsApp) {
        closeWhatsAppWindow(win);
        setWaState("no-number");
        return;
      }
      setWaState("preparing");
      setWaState(
        await openWhatsAppForPlacedOrder({
          slug,
          orderNumber: res.orderNumber,
          phone: guestPhone.trim(),
          accessToken: res.accessToken ?? null,
          preOpened: win,
        }),
      );
    },
    onError: (err) => {
      sendingRef.current = false;
      // Order not sent: never navigate the pre-opened window.
      closeWhatsAppWindow(waWindowRef.current.win);
      waWindowRef.current = { attempted: false, win: null };
      setGuestOpen(false);
      // S-5: only the collapsed not-found means "table not open / bill
      // asked"; validation, price and selection errors say what they are.
      if (err instanceof ApiProblem && err.code === "orders.price_changed") {
        // Prices moved since the menu was read: refetch menu + rates,
        // reprice the guest's lines from the fresh menu, and let them
        // check the new total before sending again — never resubmit the
        // stale snapshot (the checkout S-3 discipline).
        idem.current = null;
        void (async () => {
          const [freshMenu] = await Promise.all([
            queryClient.fetchQuery({
              queryKey: ["public", "table-menu", token],
              queryFn: () => getTableMenu(token),
            }).catch(() => null),
            queryClient.invalidateQueries({ queryKey: ["public", "profile", slug] }),
          ]);
          if (freshMenu) {
            const result = repriceLines(lines, freshMenu);
            setLines(result.lines);
            setSendError(
              result.missing.length > 0
                ? `Prices changed, and ${result.missing.map((l) => l.name).join(", ")} is no longer on the menu. Please check your order and send again.`
                : result.newTotal !== result.oldTotal
                  ? `Prices changed: your food total is now ${money(result.newTotal, lines.find((l) => l.currency)?.currency)} (was ${money(result.oldTotal, lines.find((l) => l.currency)?.currency)}). Please check and send again.`
                  : // Refused again at the same total: nothing changed, so
                    // do not claim new prices — that only loops the guest.
                    "The shop could not accept this order, and your total has not changed. Please tell our staff — they can take your order.",
            );
          } else {
            setSendError("Prices changed. Please check your order and send again.");
          }
        })();
      } else if (
        err instanceof ApiProblem &&
        (err.code === "orders.dine_in_outside_area" ||
          err.code === "orders.dine_in_accuracy_too_low" ||
          err.code === "orders.dine_in_location_required")
      ) {
        // Verification refused the order — nothing was sent and the
        // cart is exactly as the guest left it. Each reason gets its
        // own plain words and next step; the next Send asks for a
        // fresh fix (and a location-required answer clears any
        // remembered denial, because the restaurant's rule changed).
        idem.current = null;
        pendingLocation.current = {};
        if (err.code === "orders.dine_in_location_required") rememberDenial(false);
        setSendError(
          err.code === "orders.dine_in_outside_area"
            ? "Your phone's location looks outside this restaurant, so the order was not sent. If you are sitting here, please move near a window and send again — or ask our staff for help. Your food list is saved."
            : err.code === "orders.dine_in_accuracy_too_low"
              ? "Your phone's location is not exact enough yet, so the order was not sent. Please move near a window, wait a moment, and send again — or ask our staff for help. Your food list is saved."
              : "This restaurant needs your location to accept a table order from your phone, and it was not shared, so the order was not sent. Please send again and allow location — or ask our staff for help. Your food list is saved.",
        );
      } else if (err instanceof ApiProblem && err.code === "orders.too_many_orders") {
        // S-02 anti-spam refusal: plain slow-down guidance, never a
        // silent failure. The idempotency key is KEPT — retrying the
        // same order after the wait is the same attempt server-side.
        setSendError(
          "Too many orders were sent in a short time, so this order was not sent. Please wait a few minutes, then press Send again. If you need your food now, please ask our staff. Your food list is saved.",
        );
      } else if (err instanceof ApiProblem && err.code === "orders.idempotency_conflict") {
        idem.current = null;
        setSendError("This order was already sent once with different details. Please press Send once more.");
      } else if (err instanceof ApiProblem && err.code !== "orders.not_found") {
        setSendError(problemMessage(err));
      } else {
        setSendError(
          "We could not send your order. Please ask our staff to open your table, then try again.",
        );
      }
      void tableQuery.refetch();
    },
  });

  const billMutation = useMutation({
    mutationFn: () => getTableBill(token),
    onSuccess: (res) => {
      setBill(res);
      setBillError(null);
    },
    onError: () =>
      setBillError("There is no open bill for this table yet. Please ask our staff to open your table."),
  });

  const count = cartCount(lines);
  const total = cartDisplayTotal(lines);
  const sections = useMemo(() => {
    const all = menuQuery.data?.sections ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all
      .map((section) => ({ ...section, items: section.items.filter((i) => i.name.toLowerCase().includes(q) || (i.description ?? "").toLowerCase().includes(q)) }))
      .filter((section) => section.items.length > 0);
  }, [menuQuery.data, search]);

  // R-01: persisted lines (sessionStorage) are revalidated against the
  // dine-in menu on every render — a dish finished or removed since the
  // line was saved is flagged for the guest to remove, never sent.
  // While the menu is absent (loading/error) sending fails closed.
  const menuReady = menuQuery.data != null;
  const unavailable = menuQuery.data ? unavailableLines(lines, menuQuery.data) : [];
  const finishedCodes = new Set(
    (menuQuery.data?.sections.flatMap((sec) => sec.items) ?? [])
      .filter((i) => i.isAvailable === false)
      .map((i) => i.orderCode),
  );
  const unavailableReasons = new Map(
    unavailable.map((l) => [
      l.key,
      finishedCodes.has(l.orderCode)
        ? "Finished — please remove this item"
        : "Not on the menu — please remove this item",
    ]),
  );
  const sendBlockedReason = !menuReady
    ? "Checking the menu…"
    : unavailable.length > 0
      ? unavailable.some((l) => finishedCodes.has(l.orderCode))
        ? `Finished — please remove ${unavailable.map((l) => l.name).join(", ")} from your order.`
        : `Please remove ${unavailable.map((l) => l.name).join(", ")} — not on the menu now.`
      : null;

  const verificationPolicy = ctx?.verification?.policy ?? "qr_only";
  const guestKnown = () => !!guestName.trim() && isValidPkMobile(guestPhone);

  const preOpenWhatsAppOnly = () => {
    if (usableWhatsApp && !waWindowRef.current.attempted) {
      waWindowRef.current = { attempted: true, win: preOpenWhatsAppWindow() };
    }
  };

  const mutateNow = () => {
    sendingRef.current = true;
    preOpenWhatsAppOnly();
    orderMutation.mutate();
  };

  /** Verification is settled (or not required): send now, or ask the
   *  guest's name/mobile first when we do not have them yet. */
  const proceedAfterVerification = () => {
    setVerifyOpen(false);
    if (guestKnown()) {
      mutateNow();
    } else {
      setDrawerOpen(false);
      setGuestNameError(null);
      setGuestPhoneError(null);
      setGuestOpen(true);
    }
  };

  /**
   * The send gate. QR-only sends exactly as before and never asks.
   * Check/strict explain first and ask only from the guest's tap on
   * "Use my location" — the browser prompt never fires on load or on
   * opening this dialog. A denial remembered this session is not
   * re-asked: check proceeds without location, strict shows the
   * plain message with an explicit Retry tap.
   */
  const beginSend = () => {
    if (verificationPolicy === "qr_only") {
      pendingLocation.current = {};
      proceedAfterVerification();
      return;
    }
    if (pendingLocation.current.locationStatus === "granted") {
      // A fix from moments ago (guest backed out of the name dialog,
      // or a retry after a non-location refusal) — do not ask twice.
      proceedAfterVerification();
      return;
    }
    if (rememberedDenial() && verificationPolicy === "check") {
      pendingLocation.current = { locationStatus: "denied" };
      proceedAfterVerification();
      return;
    }
    setDrawerOpen(false);
    if (rememberedDenial()) {
      setVerifyPhase("failed");
      setVerifyFailure(
        "Location permission was not given earlier, so we cannot check that you are here. This restaurant needs that check to accept a table order from your phone. Please allow location and try again, or ask our staff for help — they can take your order. Your food list is saved.",
      );
    } else {
      setVerifyPhase("explain");
      setVerifyFailure(null);
    }
    setVerifyOpen(true);
  };

  const closeVerify = () => {
    verifyGenRef.current += 1; // a late fix after closing changes nothing
    setVerifyOpen(false);
    setVerifyPhase("explain");
    if (!sendingRef.current) {
      closeWhatsAppWindow(waWindowRef.current.win);
      waWindowRef.current = { attempted: false, win: null };
    }
  };

  const verifyUseLocation = () => {
    const generation = ++verifyGenRef.current;
    setVerifyPhase("locating");
    setVerifyFailure(null);
    // Pre-open WhatsApp inside this tap when the order will send
    // straight after the fix (guest details already known).
    if (guestKnown()) preOpenWhatsAppOnly();
    void (async () => {
      const result = isGeolocationSupported()
        ? await requestCurrentPosition({ highAccuracy: true, timeout: 15_000 })
        : ({ status: "unsupported" } as const);
      if (generation !== verifyGenRef.current) return; // dialog closed meanwhile
      if (result.status === "ok" && result.accuracyMeters != null) {
        // The backend judges inside/outside and exactness; even a
        // weak fix is sent honestly with its accuracy.
        pendingLocation.current = {
          location: {
            latitude: result.coords.lat,
            longitude: result.coords.lng,
            accuracyMeters: result.accuracyMeters,
          },
          locationStatus: "granted",
        };
        rememberDenial(false);
        proceedAfterVerification();
        return;
      }
      const status =
        result.status === "ok" ? "unavailable" : result.status;
      if (status === "denied") rememberDenial(true);
      const locationStatus: TableLocationStatus =
        status === "timeout" ? "unavailable" : status;
      if (verificationPolicy === "check") {
        // Check policy: no location is not a dead end — the order
        // goes through and staff can see it was not checked.
        pendingLocation.current = { locationStatus };
        proceedAfterVerification();
        return;
      }
      // Strict: no order without the check. Cart stays exactly as
      // left; Retry is the guest's explicit tap, never a loop.
      closeWhatsAppWindow(waWindowRef.current.win);
      waWindowRef.current = { attempted: false, win: null };
      setVerifyPhase("failed");
      setVerifyFailure(
        status === "denied"
          ? "Location permission was not given, so we cannot check that you are here. This restaurant needs that check to accept a table order from your phone. Please allow location and try again, or ask our staff for help — they can take your order. Your food list is saved."
          : status === "unsupported"
            ? "This phone or browser cannot share location, so we cannot check that you are here. Please ask our staff for help — they can take your order. Your food list is saved."
            : "Your phone could not find your location just now, so we cannot check that you are here. Please move near a window and try again, or ask our staff for help — they can take your order. Your food list is saved.",
      );
    })();
  };

  const verifyNotNow = () => {
    // Check policy only: the guest chose not to share. Remember it
    // for this session so later rounds do not nag.
    rememberDenial(true);
    pendingLocation.current = { locationStatus: "denied" };
    if (guestKnown()) preOpenWhatsAppOnly();
    proceedAfterVerification();
  };

  const startSend = () => {
    if (lines.length === 0 || billAsked || orderMutation.isPending || sendingRef.current) return;
    if (sendBlockedReason) {
      setSendError(sendBlockedReason);
      return;
    }
    setSendError(null);
    beginSend();
  };

  const confirmGuestAndSend = () => {
    if (orderMutation.isPending || sendingRef.current) return;
    if (sendBlockedReason) {
      setGuestOpen(false);
      setSendError(sendBlockedReason);
      return;
    }
    if (!guestName.trim() || guestName.trim().length > 160) {
      setGuestNameError("Please write your name.");
      document.getElementById("guestName")?.focus();
      return;
    }
    setGuestNameError(null);
    if (!isValidPkMobile(guestPhone)) {
      setGuestPhoneError("Please write a Pakistani mobile number, for example 0300 1234567.");
      document.getElementById("guestPhone")?.focus();
      return;
    }
    setGuestPhoneError(null);
    mutateNow();
  };

  // Retry WhatsApp only — never sends a second table order.
  const retryWhatsApp = () => {
    if (!sentOrder || !slug || waState === "preparing" || waRetryRef.current) return;
    waRetryRef.current = true;
    const win = preOpenWhatsAppWindow();
    setWaState("preparing");
    void openWhatsAppForPlacedOrder({
      slug,
      orderNumber: sentOrder.number,
      phone: sentOrder.phone,
      accessToken: sentOrder.accessToken,
      preOpened: win,
    })
      .then(setWaState)
      .finally(() => {
        waRetryRef.current = false;
      });
  };

  if (tableQuery.isLoading) return <SkeletonPage />;
  if (tableQuery.isError || !ctx) {
    // No valid table token → no dine-in surface at all. The resolver is
    // oracle-free (every failure looks the same), so the page says only
    // "ask staff" — never why the code failed.
    return (
      <main className="sf-root sf-journey grid min-h-[70dvh] place-items-center p-4">
        <div className={`${CARD} w-full max-w-md py-10 text-center`}>
          <span className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-brand-deep">
            <UtensilsCrossed className="h-8 w-8" aria-hidden />
          </span>
          <h1 className="mb-2 text-2xl font-extrabold tracking-tight text-ink">
            Please ask our staff for help
          </h1>
          <p className="text-base text-muted">
            This table code is not working right now. Please ask our staff — they
            will open your table and help you order.
          </p>
        </div>
      </main>
    );
  }

  const tableLabel = [ctx.sectionName, ctx.tableName].filter(Boolean).join(" · ");
  const cartCurrency = lines.find((l) => l.currency)?.currency ?? null;
  const profile = profileQuery.data;
  // PS-13: plain items (no sizes/extras/notes line) one-tap add and
  // step in place, exactly like the storefront — the sheet is only
  // for items with choices.
  const plainQtyByCode = new Map<string, number>();
  for (const line of lines) {
    if (!line.variantOrderCode && line.modifiers.length === 0 && !line.notes) {
      plainQtyByCode.set(line.orderCode, (plainQtyByCode.get(line.orderCode) ?? 0) + line.quantity);
    }
  }
  const setPlainQty = (item: PublicMenuItem, qty: number) => {
    const line = lines.find(
      (l) => l.orderCode === item.orderCode && !l.variantOrderCode && l.modifiers.length === 0 && !l.notes,
    );
    if (line) setLines((prev) => setQty(prev, line.key, qty));
  };

  return (
    <main className="sf-root sf-journey w-full pb-8" {...shopLookRootProps(profile)}>
      <ShopCoverStrip profile={profile} config={shopLookOf(profile)} />
      {/* Restaurant + table identity, in the shop's own colours: the guest
          always knows whose menu this is and which table the food goes to. */}
      <header
        className="sf-journey-header text-white shadow-card"
        style={journeyHeaderStyle(profile, shopLookOf(profile))}
      >
        <div className="mx-auto w-full max-w-5xl px-4 pb-6 pt-5 sm:px-7">
          {/* Identity wins at 360px: the name gets a 16rem basis and
              wraps (never truncates to "Karachi…"); the shop-page link
              stacks below it instead of squeezing it. */}
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
              {profile?.logoUrl ? (
                <img
                  src={resolveMediaUrl(profile.logoUrl) ?? undefined}
                  alt=""
                  width={48}
                  height={48}
                  decoding="async"
                  className="aspect-square h-12 w-12 shrink-0 rounded-card object-cover"
                 referrerPolicy="no-referrer"/>
              ) : (
                <span
                  aria-hidden
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-card bg-white/15 text-lg font-extrabold"
                >
                  {(ctx.storeName ?? "").trim().charAt(0).toUpperCase() || "?"}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-white/75">
                  {ctx.branchName ?? "Dining here"}
                </p>
                <h1 className="line-clamp-2 break-words text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">
                  {ctx.storeName ?? ""}
                </h1>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={`Cart, ${count} ${count === 1 ? "item" : "items"}`}
              className="inline-flex min-h-touch shrink-0 items-center gap-2 rounded-control bg-white px-4 text-base font-extrabold text-brand-deep shadow-card"
            >
              Cart
              {count > 0 ? (
                <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-accent px-1 text-xs font-extrabold text-accent-foreground">{count}</span>
              ) : null}
            </button>
            {slug ? (
              <Link
                to={`/s/${slug}`}
                className="-ml-3 inline-flex min-h-touch sm:min-h-10 shrink-0 items-center rounded-control px-3 text-sm font-extrabold underline transition hover:bg-white/10 motion-reduce:transition-none sm:ml-0"
              >
                See the shop page
              </Link>
            ) : null}
          </div>
          <p className="mt-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-control bg-white px-4 py-2.5 text-lg font-extrabold text-brand-deep shadow-card">
              <UtensilsCrossed className="h-5 w-5 shrink-0" aria-hidden />
              Dine-in · {ctx.tableName ?? "Your table"}
            </span>
            {ctx.sectionName ? (
              <span className="text-[15px] font-medium text-white/85">{ctx.sectionName}</span>
            ) : null}
          </p>
          <p className="mt-2.5 text-[15px] font-medium text-white/85">
            You are ordering for {ctx.tableName ?? "your table"} — eating here.
            Pick your food, send the order, and it comes to this table.
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl px-4 pt-5 sm:px-7">
        {sessionOpen && !billAsked ? (
          <p
            role="status"
            className="mb-4 flex items-center gap-2.5 rounded-card border border-line bg-brand-soft px-4 py-3 text-base font-semibold text-brand-deep"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
            Your table is open — send your order and it goes on your table&apos;s bill.
          </p>
        ) : null}
        {!tableQuery.isLoading && !sessionOpen && !billAsked ? (
          <div className="mb-5 rounded-card border border-warning/60 bg-warning/10 p-5 shadow-card" role="status">
            <p className="flex items-center gap-2.5 text-lg font-extrabold text-ink">
              <Clock className="h-6 w-6 shrink-0 text-warning" aria-hidden />
              Please ask our staff to open your table.
            </p>
            <p className="mt-1.5 text-base text-muted">
              You can look at the menu now. Once our staff open{" "}
              {ctx.tableName ?? "your table"}, you can send your order from here and
              it will go on your table&apos;s bill.
            </p>
            <Button
              variant="outline"
              className="mt-3 min-h-[52px] rounded-control px-6 font-extrabold"
              onClick={() => void sessionProbe.refetch()}
              disabled={tableQuery.isFetching}
            >
              {sessionProbe.isFetching ? "Checking…" : "Check again"}
            </Button>
          </div>
        ) : null}
        {billAsked ? (
          <div className={`${CARD} mb-5`} role="status">
            <p className="flex items-center gap-2.5 text-lg font-extrabold text-ink">
              <ReceiptText className="h-6 w-6 shrink-0 text-brand-deep" aria-hidden />
              Your bill has been asked for.
            </p>
            <p className="mt-1.5 text-base text-muted">
              Please pay your waiter or at the counter. If you want to order more,
              please tell our staff.
            </p>
          </div>
        ) : null}

        {sentNote ? (
          <div className="mb-4 overflow-hidden rounded-card border border-line bg-surface shadow-card">
            <p role="status" className="flex items-start gap-3 bg-brand-soft px-5 py-4 text-base font-semibold text-brand-deep">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
              <span>{sentNote}</span>
            </p>
            {sentOrder && waState !== "idle" ? (
              <div className="px-5 py-4">
                {waState === "no-number" ? (
                  <p role="status" className="text-base text-ink">
                    This shop has not set up WhatsApp ordering messages, so no
                    WhatsApp message could be prepared. Your order is with the
                    kitchen and on your table bill.
                  </p>
                ) : waState === "opened" ? (
                  <p role="status" className="text-base text-ink">
                    WhatsApp has opened with your order message — press{" "}
                    <strong>Send</strong> there so the shop also gets it on WhatsApp.
                  </p>
                ) : waState === "preparing" ? (
                  <p role="status" className="text-base text-ink">
                    Preparing your WhatsApp message…
                  </p>
                ) : (
                  <p role="status" className="text-base text-ink">
                    Your order is with the kitchen and on your table bill, but
                    WhatsApp did not open. Do not send the order again — tap below
                    to try WhatsApp again.
                  </p>
                )}
                {waState !== "no-number" ? (
                <Button
                  variant="accent"
                  className="mt-3 min-h-[56px] w-full rounded-control text-lg font-extrabold"
                  disabled={waState === "preparing"}
                  onClick={retryWhatsApp}
                >
                  <MessageCircle className="h-5 w-5" aria-hidden />{" "}
                  {waState === "preparing"
                    ? "Preparing WhatsApp message…"
                    : waState === "opened"
                      ? "Open WhatsApp again"
                      : "Try WhatsApp again"}
                </Button>
                ) : null}
                {waState === "opened" ? (
                  <p className="mt-2 text-center text-sm text-muted">
                    Only if you did not send it yet — check WhatsApp first so the
                    shop does not get it twice.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {sendError ? (
          <p role="alert" className="mb-4 flex items-start gap-2.5 rounded-card bg-danger/10 px-4 py-3 text-base font-semibold text-danger">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <span>{sendError}</span>
          </p>
        ) : null}

        <Button
          variant="outline"
          className="mb-5 min-h-[52px] w-full rounded-control text-base font-extrabold"
          onClick={() => billMutation.mutate()}
          disabled={billMutation.isPending}
        >
          <ReceiptText className="h-5 w-5" aria-hidden />{" "}
          {billMutation.isPending ? "Loading your bill…" : "See my bill"}
        </Button>
        {billError ? (
          <p role="alert" className="mb-4 rounded-card bg-danger/10 px-3 py-2 text-center text-sm font-semibold text-danger">
            {billError}
          </p>
        ) : null}
        {bill ? (
          <div className="mb-5" id="table-bill">
            <BillView bill={bill} />
          </div>
        ) : null}

        {/* Menu: the same item cards / sheet / cart as the storefront.
            Finished food stays on the published dine-in menu greyed
            (isAvailable=false) and cannot be added; saved lines are
            revalidated above so a finished dish is never sent. */}
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="Search food" htmlFor="table-search" optional>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  id="table-search"
                  type="search"
                  inputMode="search"
                  enterKeyHint="search"
                  className="min-h-[52px] rounded-control ps-11 text-base"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search food…"
                />
              </div>
            </Field>
          </div>
          {search ? (
            <Button
              variant="outline"
              className="mb-3 min-h-[52px] rounded-control px-4 font-bold"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              <X className="h-5 w-5" aria-hidden /> Clear
            </Button>
          ) : null}
        </div>
        {menuQuery.isLoading ? (
          <div role="status" aria-label="Loading menu" className="space-y-3 pt-2">
            <span className="sr-only">Loading…</span>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                aria-hidden
                className="h-[128px] rounded-card bg-surface shadow-card motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : menuQuery.isError ? (
          <ErrorState
            message="The menu is not ready yet. Please ask our staff."
            onRetry={() => void menuQuery.refetch()}
          />
        ) : sections.length === 0 ? (
          <div className={`${CARD} py-10 text-center`}>
            <span className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-brand-deep">
              <UtensilsCrossed className="h-8 w-8" aria-hidden />
            </span>
            <p className="text-base font-semibold text-ink">
              {search.trim()
                ? "No food found. Try another word."
                : "The menu is empty right now. Please ask our staff what is available today."}
            </p>
            {search.trim() ? (
              <Button
                variant="outline"
                className="mt-4 min-h-[52px] rounded-control px-6 font-extrabold"
                onClick={() => setSearch("")}
              >
                See the whole menu
              </Button>
            ) : null}
          </div>
        ) : (
          sections.map((section, idx) => (
            <section key={`${section.name ?? "menu"}-${idx}`} className="pt-6 first:pt-2">
              <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-line pb-2">
                <h2 className="text-2xl font-extrabold tracking-tight text-ink">
                  {section.name ?? "Menu"}
                </h2>
                <span className="shrink-0 text-sm font-bold text-muted">
                  {section.items.length} {section.items.length === 1 ? "item" : "items"}
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-2 [&>*]:h-full">
                {section.items.map((item) => (
                  <ItemCard
                    key={item.orderCode}
                    item={item}
                    plainQty={plainQtyByCode.get(item.orderCode) ?? 0}
                    onSelect={setSelectedItem}
                    onQuickAdd={(it) =>
                      setLines((prev) => addLine(prev, buildCartLine(it, { quantity: 1 })))
                    }
                    onPlainQty={setPlainQty}
                    disabledReason={
                      billAsked
                        ? "Bill asked for — please tell our staff to order more"
                        : null
                    }
                  />
                ))}
              </div>
            </section>
          ))
        )}

        {lines.length > 0 && !billAsked ? (
          <section className={`${CARD} mt-6`}>
            <Field
              label="Anything we should know?"
              htmlFor="table-notes"
              optional
              helper="Food total shown below — tax and service charge are added on your bill."
            >
              <Input
                id="table-notes"
                value={orderNotes}
                maxLength={1000}
                placeholder="For example: less spicy, extra plates"
                onChange={(e) => setOrderNotes(e.target.value)}
              />
            </Field>
          </section>
        ) : null}
      </div>

      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        disabledReason={billAsked ? "Your bill has been asked for — please tell our staff to order more" : null}
        onAdd={(line) => setLines((prev) => addLine(prev, line))}
      />
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={lines}
        unavailableKeys={new Set(unavailable.map((l) => l.key))}
        unavailableReasons={unavailableReasons}
        onSetQty={(key, qty) => setLines((prev) => setQty(prev, key, qty))}
        onRemove={(key) => setLines((prev) => removeLine(prev, key))}
        checkoutLabel={billAsked ? "Bill asked for" : orderMutation.isPending ? "Sending…" : usableWhatsApp ? "Send order & continue to WhatsApp" : "Send order"}
        identityLabel={`Dine-in · ${ctx.tableName ?? "Your table"}`}
        identityDetail={[ctx.storeName, ctx.branchName, ctx.sectionName].filter(Boolean).join(" · ") || null}
        totalNote="Food total — tax and service charge are added on your bill."
        checkoutBlockedReason={
          billAsked
            ? "Your bill has been asked for. Please tell our staff if you want to order more."
            : !tableQuery.isLoading && !sessionOpen
              ? "Please ask our staff to open your table first, then you can send your order."
              : sendBlockedReason
        }
        onCheckout={startSend}
      />

      <Dialog open={guestOpen} onClose={() => setGuestOpen(false)} title="Your name and mobile">
        <p className="mb-3 flex items-center gap-2 rounded-card bg-brand-soft px-4 py-3 text-base font-semibold text-brand-deep">
          <UtensilsCrossed className="h-5 w-5 shrink-0" aria-hidden />
          <span>
            {count} {count === 1 ? "item" : "items"} · {money(total, cartCurrency)} for{" "}
            {ctx.tableName ?? "your table"}
            {tableLabel && ctx.sectionName ? ` (${ctx.sectionName})` : ""}
          </span>
        </p>
        <p className="mb-4 text-sm text-muted">
          We need these once so the kitchen knows whose order this is. No account,
          no password.
        </p>
        {/* A real form: Enter in either field sends, like the button. */}
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            confirmGuestAndSend();
          }}
        >
        <Field label="Your name" htmlFor="guestName" error={guestNameError ?? undefined}>
          <Input
            id="guestName"
            data-dialog-initial={guestName.trim() ? undefined : ""}
            autoComplete="name"
            enterKeyHint="next"
            maxLength={160}
            placeholder="Your full name"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
          />
        </Field>
        <Field label="Your mobile number" htmlFor="guestPhone" error={guestPhoneError ?? undefined}>
          <Input
            id="guestPhone"
            data-dialog-initial={guestName.trim() ? "" : undefined}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            enterKeyHint="go"
            placeholder="0300 1234567"
            value={guestPhone}
            onChange={(e) => setGuestPhone(e.target.value)}
          />
        </Field>
        <Button
          type="submit"
          className="min-h-[56px] w-full rounded-control text-lg font-extrabold"
          disabled={orderMutation.isPending}
        >
          {orderMutation.isPending
            ? "Sending…"
            : usableWhatsApp
              ? "Send order & continue to WhatsApp"
              : "Send order"}
        </Button>
        </form>
      </Dialog>

      {/* Dine-in location verification: explain first, ask only from
          the guest's tap. Menu and cart behind this dialog are
          untouched, and closing it sends nothing. */}
      <Dialog open={verifyOpen} onClose={closeVerify} title="Check you are here">
        <p className="mb-3 flex items-center gap-2 rounded-card bg-brand-soft px-4 py-3 text-base font-extrabold text-brand-deep">
          <UtensilsCrossed className="h-5 w-5 shrink-0" aria-hidden />
          Dine-in · {ctx.tableName ?? "Your table"}
          {ctx.branchName ? <span className="font-semibold">· {ctx.branchName}</span> : null}
        </p>
        {verifyPhase === "failed" && verifyFailure ? (
          <>
            <p role="alert" className="mb-4 flex items-start gap-2.5 rounded-card bg-danger/10 px-4 py-3 text-base font-semibold text-danger">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
              <span>{verifyFailure}</span>
            </p>
            <Button
              className="min-h-[56px] w-full rounded-control text-lg font-extrabold"
              onClick={verifyUseLocation}
            >
              <MapPin className="h-5 w-5" aria-hidden /> Try location again
            </Button>
            <Button
              variant="outline"
              className="mt-2 min-h-[52px] w-full rounded-control text-base font-extrabold"
              onClick={closeVerify}
            >
              Go back to my food
            </Button>
          </>
        ) : (
          <>
            <p className="mb-2 text-base text-ink">
              Allow location access to verify that you are ordering from this
              restaurant.
            </p>
            <p className="mb-4 text-sm text-muted">
              {verificationPolicy === "strict"
                ? "This restaurant needs that check before it can accept a table order from your phone. Your location is used only for this check."
                : "You can still send your order if you do not want to share it. Your location is used only for this check."}
            </p>
            {verifyPhase === "locating" ? (
              <p role="status" className="mb-3 rounded-card bg-warm px-4 py-3 text-center text-base font-semibold text-ink">
                Finding your location…
              </p>
            ) : null}
            <Button
              data-dialog-initial
              className="min-h-[56px] w-full rounded-control text-lg font-extrabold"
              disabled={verifyPhase === "locating"}
              onClick={verifyUseLocation}
            >
              <MapPin className="h-5 w-5" aria-hidden />
              {verifyPhase === "locating" ? "Finding your location…" : "Use my location"}
            </Button>
            {verificationPolicy === "check" ? (
              <Button
                variant="outline"
                className="mt-2 min-h-[52px] w-full rounded-control text-base font-extrabold"
                disabled={verifyPhase === "locating"}
                onClick={verifyNotNow}
              >
                Not now
              </Button>
            ) : (
              <Button
                variant="outline"
                className="mt-2 min-h-[52px] w-full rounded-control text-base font-extrabold"
                disabled={verifyPhase === "locating"}
                onClick={closeVerify}
              >
                Go back to my food
              </Button>
            )}
          </>
        )}
      </Dialog>
      <ShopJourneyFooter profile={profile} branch={profileBranch} />
    </main>
  );
}

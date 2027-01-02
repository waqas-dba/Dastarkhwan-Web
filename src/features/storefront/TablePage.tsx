import { circuitPollDelay, visibleRefetchInterval } from "@/lib/polling";
import { useTimers } from "@/lib/useTimers";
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
import { SHOP_CARD_CLASS } from "./shopCard";
import { GroupTabs } from "./GroupTabs";
import { TableBottomNav } from "./BottomNav";
import { ApiProblem } from "@/lib/api/problem";
import { useServerDown } from "@/lib/api/useServerDown";
import { CountBadge, SkeletonPage } from "@/components/ui/misc";
import { ORDER_STATUS, SESSION_STATUS } from "@/lib/enums";
import { formatDateTime, money } from "@/lib/format";
import { enumName } from "@/lib/utils";
import { newIdempotencyKey } from "@/lib/idempotency";
import {
  getProfile,
  getTableBill,
  getTableMenu,
  getTablePolicy,
  placeTableOrder,
  validateTable,
  type TableLocationStatus,
  firstPaintRetry,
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
  lineDisplayPrice,
  loadTableLines,
  menuItemForCartLine,
  removeLine,
  replaceCartLine,
  repriceLines,
  saveTableLines,
  setQty,
  toPublicOrderLines,
  type CartLine,
} from "./cart";
import { ShopLogo, telHref } from "./shopInfo";
import { loadGuestDetails, saveGuestDetails } from "./guestDetails";
import { CartDrawer, ItemCard, ItemSheet, MENU_GROUP_GRID_GAP_CLASS, MENU_GROUP_SECTION_CLASS, MenuGroupHeader } from "./components";
import { dealComponentsLine, receiptPriceHistory } from "./cart";
import { formatClock, isValidPkMobile, unavailableLines } from "./orderType";
import type { PublicMenuItem, TableBill } from "./types";

/* Same card language as checkout / order status (token utilities .sf-root
   remaps to the shop's colours) — the table guest is in the same
   restaurant experience as the storefront customer. */

/** E-11: a failure the guest can retry — no connection, timeout,
 *  rate limit or server error — as opposed to the oracle-free 404
 *  that means this code cannot be used. Transient must never be
 *  shown as a dead QR. */
function isTransientError(err: unknown): boolean {
  if (err instanceof ApiProblem)
    return err.status === 0 || err.status === 429 || err.status >= 500;
  return true;
}


/** Shop contact remembered on THIS device after a successful scan,
 *  so a later dead-code screen for that SAME table code can still
 *  offer the shop's number. The record is bound to the shop slug and
 *  the table token it was learned from: an invalid code knows no shop
 *  (oracle-free), so the contact is shown only when the stored token
 *  is exactly the code just scanned. A different shop's code, a
 *  different table, or an older unbound record shows no contact at
 *  all — never another shop's number. Q-06 review: the record is
 *  cleared with every other token copy when the sitting ends or
 *  the code is dead (the dead screen then reads it from memory for
 *  that visit only), so the binding never outlives the token. */
interface TableShopContact {
  slug: string;
  token: string;
  name: string;
  phone: string | null;
  whatsApp: string | null;
}
function loadTableShopContact(token: string): TableShopContact | null {
  try {
    if (!token) return null;
    const raw = sessionStorage.getItem("dk.tableShopContact");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TableShopContact>;
    return typeof parsed.name === "string" && parsed.name
      && typeof parsed.slug === "string" && parsed.slug
      && parsed.token === token
      ? {
          slug: parsed.slug,
          token: parsed.token,
          name: parsed.name,
          phone: parsed.phone ?? null,
          whatsApp: parsed.whatsApp ?? null,
        }
      : null;
  } catch {
    return null;
  }
}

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

/** E-07 table confirmation snapshot: what the backend accepted
 *  (number, status, lines, total the expectedTotal guard validated),
 *  kept in sessionStorage bound to this table's token — token as a
 *  value, never in the key name (table-cart posture) — so a reload
 *  still shows the complete confirmation. The guest bill itself is
 *  E-08, not this snapshot.
 *  Round-4 P1-3 (shared-device safe): expires after 2 hours, is
 *  cleared when the sitting ends / a new cart starts, and a restore
 *  is labelled "your last order" with "status when sent" — never a
 *  frozen "Waiting" presented as current. Validate carries no
 *  sitting id, so sitting-binding is lifecycle-based (clear on
 *  session None/closed, below) plus the expiry. Legacy snapshots
 *  without sentAt are discarded, not trusted. */
interface SentSnapshot {
  number: string;
  status: number | string;
  lines: CartLine[];
  total: number;
  currency: string | null;
  sentAt: number;
}
const SENT_SNAPSHOT_KEY = "dk.tableSentOrder";
const SENT_SNAPSHOT_TTL_MS = 2 * 60 * 60 * 1000;
function clearSentSnapshot(): void {
  try {
    sessionStorage.removeItem(SENT_SNAPSHOT_KEY);
  } catch {
    /* storage blocked — nothing saved to clear */
  }
}
function loadSentSnapshot(token: string): SentSnapshot | null {
  try {
    if (!token) return null;
    const raw = sessionStorage.getItem(SENT_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; snapshot?: SentSnapshot };
    const snap = parsed.snapshot;
    const fresh =
      typeof snap?.sentAt === "number" &&
      Number.isFinite(snap.sentAt) &&
      Date.now() - snap.sentAt >= -5 * 60 * 1000 &&
      Date.now() - snap.sentAt <= SENT_SNAPSHOT_TTL_MS;
    if (parsed.token !== token || !snap?.number || !Array.isArray(snap.lines) || !fresh) {
      if (parsed.token === token) clearSentSnapshot();
      return null;
    }
    return snap;
  } catch {
    return null;
  }
}
function saveSentSnapshot(token: string, snapshot: SentSnapshot): void {
  try {
    sessionStorage.setItem(SENT_SNAPSHOT_KEY, JSON.stringify({ token, snapshot }));
  } catch {
    /* storage blocked — confirmation still shows for this visit */
  }
}

/** E-08 guest bill: every round itemized (lines as sold, quantities,
 *  unit/line prices, modifiers, deal composition), each round's
 *  tax/discount/service/paid/still-to-pay, and the backend's
 *  authoritative totals — never recomputed here. A final bill (staff
 *  closed/cancelled the sitting) is read-only: it names that state and
 *  the paid position, and offers no settle/close action. */
function BillView({ bill }: { bill: TableBill }) {
  const grand = bill.total ?? bill.grandTotal ?? 0;
  const sessionStatus = enumName(bill.status ?? "", SESSION_STATUS);
  const isFinal = bill.isFinal === true || sessionStatus === "Closed" || sessionStatus === "Cancelled";
  const outstanding = bill.outstandingAmount ?? 0;
  // "Paid in full" is a money claim: only when something was owed
  // and something was actually paid. A cancelled sitting (total 0,
  // paid 0, nothing outstanding) must never claim it.
  const paidInFull = grand > 0 && (bill.amountPaid ?? 0) > 0 && outstanding <= 0;
  const rows: { label: string; value: number; strong?: boolean }[] = [];
  if (bill.subtotal != null) rows.push({ label: "Items total", value: bill.subtotal });
  if (bill.discountAmount) rows.push({ label: "Discount", value: -bill.discountAmount });
  if (bill.taxAmount) rows.push({ label: "Tax", value: bill.taxAmount });
  if (bill.serviceChargeAmount)
    rows.push({ label: "Service charge", value: bill.serviceChargeAmount });
  rows.push({ label: "Total", value: grand, strong: true });
  if (bill.amountPaid) rows.push({ label: "Paid", value: bill.amountPaid });
  if (bill.amountRefunded) rows.push({ label: "Refunded", value: -bill.amountRefunded });
  if (outstanding > 0)
    rows.push({ label: "Still to pay", value: outstanding, strong: true });
  return (
    <section className={`${SHOP_CARD_CLASS} overflow-hidden p-0`} aria-label="My bill">
      <div className="flex items-center justify-between gap-3 border-b-2 border-dashed border-line bg-warm px-5 py-4">
        <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight text-ink">
          <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand-deep">
            <ReceiptText className="h-5 w-5" />
          </span>
          {isFinal ? "Final bill" : "My bill"}
        </h2>
        {bill.orders.length > 0 ? (
          <span className="rounded-badge bg-brand-soft px-3 py-1 text-sm font-extrabold text-brand-deep">
            {bill.orders.length} {bill.orders.length === 1 ? "order" : "orders"}
          </span>
        ) : null}
      </div>
      <div className="px-5 py-4">
        {isFinal ? (
          <p role="status" className="mb-3 rounded-card bg-warm px-3 py-2 text-center text-sm font-semibold text-muted">
            {sessionStatus === "Cancelled"
              ? "This sitting was cancelled by our staff. This is your final bill."
              : "This table is closed. This is your final bill."}
            {outstanding > 0
              ? " Please pay your waiter or at the counter."
              : paidInFull
                ? " Paid in full — thank you."
                : ""}
          </p>
        ) : null}
        {bill.orders.length === 0 ? (
          <p className="text-base text-muted">You have not ordered anything yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {bill.orders.map((o, roundIndex) => {
                const oStatus = enumName(o.status, ORDER_STATUS);
                const excluded = oStatus === "Cancelled" || oStatus === "Rejected";
                const roundRows: { label: string; value: number }[] = [];
                if (o.discountAmount) roundRows.push({ label: "Discount", value: -o.discountAmount });
                if (o.taxAmount) roundRows.push({ label: "Tax", value: o.taxAmount });
                if (o.serviceChargeAmount)
                  roundRows.push({ label: "Service charge", value: o.serviceChargeAmount });
                if (o.amountPaid) roundRows.push({ label: "Paid", value: o.amountPaid });
                if (o.amountRefunded) roundRows.push({ label: "Refunded", value: -o.amountRefunded });
                if (!excluded && (o.outstandingAmount ?? 0) > 0)
                  roundRows.push({ label: "Still to pay on this order", value: o.outstandingAmount ?? 0 });
                return (
                  <li key={o.orderNumber} className="py-3 first:pt-0">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 text-base">
                        <span className="font-extrabold text-ink">
                          Order {roundIndex + 1}
                        </span>{" "}
                        <bdi className="font-bold text-muted">{o.orderNumber}</bdi>
                        <span className="ms-2 rounded-badge bg-brand-soft px-2 py-0.5 align-middle text-xs font-extrabold text-brand-deep">
                          {billOrderStatusText(oStatus)}
                        </span>
                        {o.createdAtUtc ? (
                          <span className="block text-sm text-muted">
                            Sent {formatDateTime(o.createdAtUtc)}
                          </span>
                        ) : null}
                        {excluded ? (
                          <span className="block text-sm text-muted">not counted in the total</span>
                        ) : null}
                      </span>
                      <span className={`shrink-0 font-extrabold ${excluded ? "text-muted line-through" : "text-ink"}`}>
                        {money(o.total, bill.currency)}
                      </span>
                    </div>
                    {o.items && o.items.length > 0 ? (
                      <ul className="mt-2 space-y-1.5">
                        {o.items.map((item, i) => (
                          <li key={`${item.productName}-${i}`} className="text-base">
                            <div className="flex items-start justify-between gap-3">
                              <span className="min-w-0">
                                <span className="font-semibold text-ink">{item.productName}</span>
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
                                <span className="block text-sm text-muted">
                                  {money(item.unitPrice, bill.currency)} × {item.quantity}
                                </span>
                                {receiptPriceHistory(item) ? (
                                  <span className="mt-0.5 block">
                                    <span className="inline-block rounded-badge bg-brand px-2 py-0.5 text-xs font-extrabold text-on-brand">
                                      {receiptPriceHistory(item)!.kind === "save"
                                        ? `Save ${money(receiptPriceHistory(item)!.amount, bill.currency)}`
                                        : `Was ${money(receiptPriceHistory(item)!.amount, bill.currency)}`}
                                    </span>
                                  </span>
                                ) : null}
                                {item.modifiers && item.modifiers.length > 0 ? (
                                  <span className="block text-sm text-muted">
                                    {item.modifiers
                                      .map((m) => `+ ${m.modifierName}${m.priceDelta ? ` · ${money(m.priceDelta, bill.currency)}` : " · Free"}`)
                                      .join(", ")}
                                  </span>
                                ) : null}
                                {item.notes ? (
                                  <span className="block text-sm text-muted">“{item.notes}”</span>
                                ) : null}
                              </span>
                              <span className={`shrink-0 font-semibold ${excluded ? "text-muted line-through" : "text-ink"}`}>
                                {money(item.lineTotal, bill.currency)}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {roundRows.length > 0 ? (
                      <dl className="mt-2 space-y-0.5 text-sm">
                        {roundRows.map((row) => (
                          <div key={row.label} className="flex justify-between">
                            <dt className="text-muted">{row.label}</dt>
                            <dd className="font-semibold text-ink">
                              {row.value < 0 ? `−${money(-row.value, bill.currency)}` : money(row.value, bill.currency)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}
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
            {!isFinal ? (
              <p className="mt-3 rounded-card bg-warm px-3 py-2 text-center text-sm font-medium text-muted">
                {outstanding > 0
                  ? "Please pay your waiter or at the counter when you are ready."
                  : paidInFull
                    ? "Paid in full — thank you. You can order more any time."
                    : "You can order more any time."}
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

/**
 * Dine-in table page (QR on the table). Dine-in and the table are locked by
 * the QR code — no order-type choice, no account. E-01: in scan-and-order
 * mode (the branch default) resolving the QR auto-opens the table session
 * server-side and the guest orders with no staff action; in waiter mode
 * the page shows the waiting-for-staff state until staff open the table.
 * E-02: name + mobile are OPTIONAL — the first send succeeds with
 * neither; details are remembered on this device ONLY with the
 * guest's explicit "Remember my details on this phone" tick
 * (unticked by default, checkout posture; already-saved details
 * prefill, unticking or Clear removes them, never re-demanded).
 * E-11: invalid code,
 * connection problem and waiting-for-staff are three plain, distinct
 * states; a transient failure never looks like a dead QR and never
 * loses the cart. S-03: only the first validate after arriving via
 * the QR link is a fresh scan that may auto-open (an explicit
 * pre-live Check again re-arms it once); polls are join-only, even
 * before any sitting was live, and stop once a live sitting
 * closes, so this page can never reopen a table staff closed —
 * a new scan starts again.
 * A location-verification branch opens at send, after the check.
 * S-04: a send that loses the close/bill race gets plain
 * table-closed words, cart saved. E-08: the guest bill section is
 * itemized per round and polls live while open/visible, stopping on
 * the read-only final bill after staff close/cancel. No guest
 * settle/close or ask-for-bill exists here.
 */
/** Q-13i (L9-24): guest name/phone kept for THIS tab session only,
 *  bound to the table token (value, never key) so a reload does not
 *  re-ask; cleared when the sitting ends. Keeping them on the phone
 *  beyond the visit stays the explicit remember tick. */
const TABLE_GUEST_KEY = "dk.tableGuest";
function loadTableGuest(token: string): { name: string; phone: string } {
  try {
    const raw = sessionStorage.getItem(TABLE_GUEST_KEY);
    if (!raw) return { name: "", phone: "" };
    const parsed = JSON.parse(raw) as { token?: unknown; name?: unknown; phone?: unknown };
    if (parsed.token !== token) return { name: "", phone: "" };
    return {
      name: typeof parsed.name === "string" ? parsed.name.slice(0, 160) : "",
      phone: typeof parsed.phone === "string" ? parsed.phone.slice(0, 32) : "",
    };
  } catch {
    return { name: "", phone: "" };
  }
}

export default function TablePage() {
  // Banner "Try again now" is the single retry while it shows.
  const serverDown = useServerDown();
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
  // E-11/S-03: scrub the token from the address bar/history as soon
  // as it is safely in sessionStorage — before validate answers, so
  // even a dead or unreachable code does not leave the secret in the
  // URL, history or screenshots. Storage blocked = keep the URL
  // token so reload still works.
  useEffect(() => {
    if (!tokenParam) return;
    try {
      sessionStorage.setItem("dk.tableToken", tokenParam);
    } catch {
      return;
    }
    if (window.location.pathname !== "/t") {
      window.history.replaceState(null, "", "/t");
    }
    // Mount only: the token for this page instance never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<CartLine[]>(() => loadTableLines(token));
  // Q-06: once the sitting ends / code is dead, storage stays
  // cleared — later in-page edits must not re-persist the cart.
  const tableStorageClearedRef = useRef(false);
  // Q-06 review: the same cleared flag guards EVERY token copy
  // (dk.tableToken, the shop-contact record, the location-denied
  // key, the sent snapshot). A validate refetch after close/dead
  // (Check again, focus return) must never re-persist any of them.
  const tokenClearedRef = useRef(false);
  // Dead-code screen keeps offering the shop's number for THIS
  // visit from memory, while the stored contact (which carries a
  // token copy) is cleared with everything else.
  const [deadContact, setDeadContact] = useState<TableShopContact | null>(null);
  useEffect(() => {
    saveTableLines(token, tableStorageClearedRef.current ? [] : lines);
  }, [token, lines]);
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  // E-14: cart "Change" reopens the item sheet prefilled from the line.
  const [editingLine, setEditingLine] = useState<CartLine | null>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [sentSnapshot, setSentSnapshot] = useState<SentSnapshot | null>(() =>
    loadSentSnapshot(token),
  );
  // P1-3: restored (not just-sent) snapshots are labelled as the
  // last order; a fresh send clears the flag.
  const [snapshotRestored, setSnapshotRestored] = useState(sentSnapshot !== null);
  // P1-3: starting a new cart (next round) clears the old
  // confirmation so it cannot resurrect or pose as current.
  const tableLineCount = lines.length;
  useEffect(() => {
    if (tableLineCount > 0) {
      clearSentSnapshot();
      setSentSnapshot(null);
      setSnapshotRestored(false);
      setSentNote(null);
    }
  }, [tableLineCount]);
  // S-01: accessToken is the per-order credential from the placement
  // response, needed (with the phone) for the WhatsApp-link fetch.
  const [sentOrder, setSentOrder] = useState<{
    number: string;
    phone: string;
    accessToken: string | null;
  } | null>(null);
  const [waState, setWaState] = useState<WhatsAppHandoffState | "idle" | "no-phone">("idle");
  const sendingRef = useRef(false);
  // L1: retry double-tap guard must be a ref — state flips only after a
  // render, so two fast taps could open two windows / fetch two links.
  const waRetryRef = useRef(false);
  const waWindowRef = useRef<{ attempted: boolean; win: Window | null }>({
    attempted: false,
    win: null,
  });
  const [sendError, setSendError] = useState<string | null>(null);
  // E-08: the guest bill section opens on tap (and after every send)
  // and then stays live by polling — see billQuery below.
  const [billOpen, setBillOpen] = useState(false);
  const [guestName, setGuestName] = useState(() => loadTableGuest(token).name);
  const [guestPhone, setGuestPhone] = useState(() => loadTableGuest(token).phone);
  // E-02: details remembered on this device (per shop, shared with
  // checkout remembering) prefill once the shop is known. Saving is
  // explicit opt-in only (checkout posture): unticked by default,
  // ticked on load only when details are already saved on this
  // phone, so unticking visibly removes them.
  const [guestSaved, setGuestSaved] = useState(false);
  const [rememberDetails, setRememberDetails] = useState(false);
  const guestLoadedFor = useRef<string | null>(null);
  const [guestNameError, setGuestNameError] = useState<string | null>(null);
  const [guestPhoneError, setGuestPhoneError] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState("");
  const [search, setSearch] = useState("");
  // Ordering Terms consent (checkout parity): only when the shop
  // has published terms (validate says so). The tick is bound to
  // the exact content hash the guest read — a hash change on a
  // validate poll, or a terms refusal at send, unticks it and the
  // guest agrees again to the new version. Terms taken offline or
  // first published mid-visit are announced in plain words, never
  // silently dropped or silently appeared; a ticked-then-withdrawn
  // consent also holds the next Send tap (checkout stops the place
  // attempt the same way), so sending again is a fresh, informed
  // tap. Unpublished = no consent block and the order sends
  // false/null, exactly like checkout.
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [consentNote, setConsentNote] = useState<string | null>(null);
  const [consentHold, setConsentHold] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  useEffect(() => {
    if (!token || tokenClearedRef.current) return;
    try {
      if (guestName.trim() || guestPhone.trim())
        sessionStorage.setItem(TABLE_GUEST_KEY, JSON.stringify({ token, name: guestName, phone: guestPhone }));
      else sessionStorage.removeItem(TABLE_GUEST_KEY);
    } catch { /* storage blocked — details still work for this visit */ }
  }, [token, guestName, guestPhone]);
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
    /** Q-07 (L3-08): when the fix was taken — a stale fix from
     *  elsewhere must never judge a later round. */
    fixAt?: number;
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
    // After close/dead the key (which embeds the token) stays gone.
    if (remember && tokenClearedRef.current) return;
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

  // Q-06: one clear for every stored token copy, run once when the
  // sitting ends or the code is definitively dead. Only copies
  // bound to THIS token go (another shop's contact stays). The
  // in-page token, cart and final bill for this visit are memory
  // only and untouched; a reload plainly restarts at scan-again.
  const clearTableStorage = (preserveContactForVisit: boolean) => {
    if (tokenClearedRef.current) return;
    tokenClearedRef.current = true;
    tableStorageClearedRef.current = true;
    try {
      const contact = loadTableShopContact(token);
      if (preserveContactForVisit && contact) setDeadContact(contact);
      if (sessionStorage.getItem("dk.tableToken") === token)
        sessionStorage.removeItem("dk.tableToken");
      if (contact) sessionStorage.removeItem("dk.tableShopContact");
      sessionStorage.removeItem(locationDeniedKey);
    } catch { /* storage blocked — nothing saved to clear */ }
    try { sessionStorage.removeItem(TABLE_GUEST_KEY); } catch { /* already gone */ }
    clearSentSnapshot();
    setSentSnapshot(null);
    setSnapshotRestored(false);
    setSentNote(null);
    saveTableLines(token, []);
  };

  // S-03 fresh-scan vs join-only: arriving via the printed QR link
  // (token in the URL) is a fresh scan and may auto-open. The flag
  // is captured by that validate and cleared once it settles —
  // success OR failure — so every later validate from this page
  // instance is join-only: pre-live polls included. A page opened
  // while the branch was closed (or the open-table cap was full)
  // must not auto-open by itself when the branch opens or the cap
  // slides, and a first response lost after the server opened the
  // sitting must not let a poll reopen it after staff closed it.
  // Reloading from sessionStorage (no token in the URL) is not a
  // new scan either. Check again before any sitting was live is
  // the guest's explicit tap and re-arms the fresh scan once
  // (branch was closed, now serving); that validate consumes it
  // the same way, so the polls after it are join-only again.
  const freshScanRef = useRef(!!tokenParam);
  const liveSeenRef = useRef(false);
  const [liveSeen, setLiveSeen] = useState(false);
  const tableQuery = useQuery({
    queryKey: ["public", "table", token],
    queryFn: async () => {
      const freshScan = freshScanRef.current;
      try {
        return await validateTable(token, freshScan);
      } finally {
        // Consumed on settle, not on dispatch: a validate React
        // Query cancels and restarts still carries the fresh scan,
        // but no validate after this one settles ever does. Only
        // the validate that captured the flag clears it, so a
        // join-only validate settling late cannot eat a re-arm.
        if (freshScan) freshScanRef.current = false;
      }
    },
    retry: 0,
    // B9: validate carries live session state — poll it (the /qr/table
    // partition now allows 120/min/IP) instead of probing the bill.
    // E-11: while the table is not open yet (waiting for staff, or
    // scan mode refused by a closed branch) poll every 10s so the
    // guest is not stranded on a stale waiting screen.
    // S-03: once a sitting was live and is now gone (staff closed
    // it), polling stops entirely — no auto-open poll can reopen
    // the table; Check again (join-only) or a new scan is next.
    // Q-01: no document.hidden disarm — TanStack pauses interval
    // refetches in background tabs and resumes on return.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (liveSeenRef.current && data?.sessionStatus === "None") return false;
      return circuitPollDelay(data && data.sessionStatus !== "Open" ? 10_000 : 30_000);
    },
  });
  const ctx = tableQuery.data;
  // Q-12h: per-shop title, restored on leave.
  const shopNameForTitle = ctx?.storeName;
  useEffect(() => {
    if (!shopNameForTitle) return;
    const previous = document.title;
    document.title = `Order at your table — ${shopNameForTitle}`;
    return () => { document.title = previous; };
  }, [shopNameForTitle]);
  const slug = ctx?.storeSlug ?? ctx?.slug ?? null;

  // Published Ordering Terms content, read by QR token alone (the
  // store may not be public — never the slug policy route). The
  // validate hash is part of the key: when a poll sees new terms,
  // the new content is fetched and consent below resets, so the
  // guest can never agree to words they have not been shown.
  const termsPublished = ctx?.hasPublishedOrderingTerms === true;
  const privacyPublished = ctx?.hasPublishedPrivacyPolicy === true;
  const termsSha = ctx?.orderingTermsContentSha256 ?? null;
  const termsQuery = useQuery({
    queryKey: ["public", "table-policy", token, "terms", termsSha],
    queryFn: () => getTablePolicy(token, "terms"),
    enabled: !!ctx && termsPublished,
    retry: 0,
  });
  // Privacy Policy content is fetched only when the guest opens
  // it; a failure there never blocks the order (checkout parity —
  // only the terms agreement gates sending).
  const privacyQuery = useQuery({
    queryKey: ["public", "table-policy", token, "privacy"],
    queryFn: () => getTablePolicy(token, "privacy"),
    enabled: !!ctx && privacyPublished && privacyOpen,
    retry: 0,
  });
  // Consent resets whenever the published terms hash changes
  // (validate poll) — including first sight, so a tick can never
  // carry over to different words. A mid-visit change also drops
  // the idempotency key: the next send is a new attempt content.
  const seenTermsShaRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ctx) return;
    const previous = seenTermsShaRef.current;
    seenTermsShaRef.current = termsSha;
    if (previous === termsSha) return;
    const wasAccepted = termsAccepted;
    setTermsAccepted(false);
    if (previous === undefined) return; // first sight this visit
    // Any mid-visit change is new attempt content.
    idem.current = null;
    if (previous !== null && termsSha !== null) {
      setConsentHold(false);
      setConsentNote(
        "The shop updated its Ordering Terms. Please read the new version and agree before sending your order. Your food list is saved.",
      );
    } else if (previous !== null && termsSha === null) {
      // Taken offline mid-visit (checkout copy, table words). A
      // ticked consent is never silently dropped: announce it and
      // hold the next Send tap, so the guest sends again knowing
      // there is nothing to agree to now.
      setConsentHold(wasAccepted);
      setConsentNote(
        "The shop has taken its Ordering Terms offline, so there is nothing to agree to now. Your order has not been sent yet. Your food list is saved.",
      );
    } else if (previous === null && termsSha !== null) {
      // First published mid-visit: the agree box appearing must be
      // explained, not just block Send unexplained. Ticking it and
      // sending is the fresh explicit send.
      setConsentHold(false);
      setConsentNote(
        "The shop has published Ordering Terms. Please read them and agree before sending your order. Your food list is saved.",
      );
    }
    // termsAccepted is read for the ticked-then-withdrawn case; a
    // tick change alone re-runs this with previous === termsSha
    // and returns above, so it can never announce by itself.
  }, [ctx, termsSha, termsAccepted]);
  // The terms on screen must be the terms validate named: content
  // whose hash differs from the validate hash is stale (the shop
  // republished between the two reads) and never sendable.
  const termsStale =
    termsPublished &&
    !!termsQuery.data &&
    termsSha !== null &&
    termsQuery.data.contentSha256 !== termsSha;
  const consentBlockedReason = !termsPublished
    ? null
    : termsQuery.isError || termsStale
      ? "We could not load this shop’s Ordering Terms. Please try again before sending your order."
      : !termsQuery.data
        ? "Loading this shop’s Ordering Terms…"
        : !termsAccepted
          ? "Please agree to this shop’s Ordering Terms before sending your order."
          : null;

  // Privacy Policy access (checkout parity): shown whenever the shop
  // published one — including when no Ordering Terms are published.
  // No privacy checkbox; only the terms agreement gates sending.
  const privacyPolicyBlock = privacyPublished ? (
    <>
      <button
        type="button"
        aria-expanded={privacyOpen}
        onClick={() => setPrivacyOpen((open) => !open)}
        className="inline-flex min-h-touch items-center text-sm font-bold text-brand-deep underline"
      >
        Privacy Policy
      </button>
      {privacyOpen ? (
        <div className="mb-2 rounded-control border border-line bg-warm px-3 py-2">
          {privacyQuery.data ? (
            <>
              <p className="py-1 text-sm font-bold text-ink">
                Privacy Policy (version {privacyQuery.data.version})
              </p>
              <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words border-t border-line py-2 text-sm leading-relaxed text-ink">
                {privacyQuery.data.content}
              </div>
            </>
          ) : privacyQuery.isError ? (
            <p role="alert" className="text-sm text-ink">
              We could not load the shop’s Privacy Policy.
              <button
                type="button"
                onClick={() => void privacyQuery.refetch()}
                className="ms-2 inline-flex min-h-touch items-center font-bold text-brand-deep underline"
              >
                Try again
              </button>
            </p>
          ) : (
            <p role="status" className="py-2 text-sm text-ink">
              Loading the shop’s Privacy Policy…
            </p>
          )}
        </div>
      ) : null}
    </>
  ) : (
    <p className="flex min-h-touch items-center text-sm text-muted">
      This shop has not published a Privacy Policy.
    </p>
  );

  // Dine-in menu for this table's branch, addressed by the QR token
  // alone (POST /qr/table/menu) — branch assignment, branch
  // price/availability overrides and dine-in item legs are the
  // backend's to apply. No slug-route fallback: a failure here is the
  // honest "menu is not ready" state below.
  const menuQuery = useQuery({
    queryKey: ["public", "table-menu", token],
    queryFn: () => getTableMenu(token),
    enabled: !!ctx,
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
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

  // E-08 live guest bill: fetched only while the bill section is open
  // (tap, or auto-opened after a send), polled every 15s while the
  // page is visible, and stopped for good once the FINAL bill arrives
  // (staff closed/cancelled — the read-only final state must not be
  // replaced by a newer sitting's bill on this guest's phone) or when
  // the guest hides the section. TanStack dedupes in-flight fetches
  // and refetches on return to the tab; a failed refresh keeps the
  // last bill on screen with a plain note, never a blank section.
  const billQuery = useQuery({
    queryKey: ["public", "table", token, "bill"],
    queryFn: () => getTableBill(token),
    enabled: !!ctx && billOpen,
    retry: 0,
    refetchInterval: (query) => {
      const data = query.state.data;
      const status = data ? enumName(data.status ?? "", SESSION_STATUS) : "";
      if (data?.isFinal === true || status === "Closed" || status === "Cancelled")
        return false;
      return circuitPollDelay(15_000);
    },
  });
  const bill = billQuery.data ?? null;
  const billError =
    billOpen && billQuery.isError && !billQuery.data
      ? isTransientError(billQuery.error)
        ? "Connection problem — your bill could not be loaded. Please check your connection and tap See my bill again."
        : (ctx?.activationMode ?? "waiter_activation") === "waiter_activation"
          ? "There is no open bill for this table yet. Please ask our staff to open your table."
          : "There is no open bill for this table yet. Send your first order, or ask our staff for help."
      : null;
  const billStale = billOpen && billQuery.isError && !!billQuery.data;

  // Tax/service rates for the guest's expected total: B9 validate carries
  // them; the public profile is only the old-backend fallback.
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: ({ signal }) => getProfile(slug ?? "", signal),
    retry: firstPaintRetry,
    enabled: !!slug, // also carries the published theme for .sf-root
    staleTime: 60_000,
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    // Cleared-ref guard: a validate refetch after close/dead gives
    // a fresh ctx — it must not re-persist the cleared token.
    if (!ctx || !token || tokenClearedRef.current) return;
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
      : hasOrderWhatsApp(profileBranch.whatsAppNumber, profileQuery.data.whatsAppNumber, profileBranch.whatsAppHandoffEnabled);
  useEffect(() => {
    if (!ctx?.storeName || !profileQuery.data || !slug || !token || tokenClearedRef.current) return;
    try {
      sessionStorage.setItem(
        "dk.tableShopContact",
        JSON.stringify({
          // Bound to this shop + this table code: a later invalid
          // scan shows this contact only for the same token.
          slug,
          token,
          name: ctx.storeName,
          phone: profileBranch?.phone ?? profileQuery.data.phone ?? null,
          whatsApp: profileBranch?.whatsAppNumber ?? profileQuery.data.whatsAppNumber ?? null,
        } satisfies TableShopContact),
      );
    } catch {
      /* storage blocked — the ask-staff state still stands */
    }
  }, [ctx?.storeName, profileQuery.data, profileBranch, slug, token]);
  const billAsked = hasValidateSession
    ? ctx?.sessionStatus === "BillRequested"
    : sessionProbe.data != null &&
      enumName(sessionProbe.data.status, SESSION_STATUS) === "BillRequested";
  // E-01: absent mode = older backend = waiter activation (truthful
  // fallback — those backends really do gate on staff opening).
  const waiterMode = (ctx?.activationMode ?? "waiter_activation") === "waiter_activation";
  // E-09: validate now carries coarse availability — a closed kitchen
  // or dine-in switched off must say so, never "ask staff to open your
  // table" for a problem opening the table cannot fix. Absent fields
  // (older backend) stay unknown and change nothing.
  const branchClosed = ctx?.isOpen === false;
  const dineInOff = ctx?.dineInAvailable === false && !branchClosed;
  const closedOpens = branchClosed
    ? formatClock(ctx?.nextOpeningUtc, ctx?.timezone)
    : "";
  const closedWords = branchClosed
    ? closedOpens
      ? `Closed now · Opens ${closedOpens}`
      : "Closed now"
    : null;
  const orderingPaused = ctx?.orderingPaused === true && !branchClosed;
  const orderingOffReason = branchClosed
    ? `${closedWords}. You cannot send an order yet — please ask our staff, or come back when we open.`
    : dineInOff
      ? "Table ordering is not available right now. Please ask our staff — they can take your order."
      : null;
  // Paused table: menu + cart stay usable, only sending waits. The
  // banner/checkout words are the prototype's exact plain state.
  const pausedReason = orderingPaused
    ? "Ordering paused, ask waiter. You can look at the menu and keep your food list — it is saved. Our staff can take your order, or resume ordering here."
    : null;
  // Q-07 (L3-08): respect areaMode — a disabled area means no
  // location ask whatever the policy word says (the backend treats
  // it as not-required). An unknown policy word fails closed as
  // strict on this page, matching the backend evaluator.
  const rawVerificationPolicy = ctx?.verification?.policy ?? "qr_only";
  const verificationPolicy =
    rawVerificationPolicy === "qr_only" || ctx?.verification?.areaMode === "disabled"
      ? "qr_only"
      : rawVerificationPolicy === "check"
        ? "check"
        : "strict";
  const verificationMaxAccuracy = ctx?.verification?.maxAccuracyMeters;
  // S-03: remember a live sitting was seen; after that this page
  // never fresh-scans again and a vanished sitting reads as closed.
  useEffect(() => {
    if (ctx?.sessionStatus === "Open" || ctx?.sessionStatus === "BillRequested") {
      liveSeenRef.current = true;
      freshScanRef.current = false;
      setLiveSeen(true);
    }
  }, [ctx?.sessionStatus]);
  const closedAfterLive = liveSeen && ctx?.sessionStatus === "None";
  // Q-06 (L3-16) + review: when the sitting ends, every stored
  // token copy and the cart are cleared so a later visit in this
  // tab cannot reopen the previous table (shared-device privacy) —
  // including the shop-contact record, whose token copy would
  // otherwise survive. The in-page token still shows the final
  // bill (E-08) and in-page food stays (S-03); only storage goes.
  useEffect(() => {
    if (closedAfterLive) clearTableStorage(false);
    // clearTableStorage is stable in effect (refs + setters only).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedAfterLive]);
  // Q-06: a definitively dead code (revoked/rotated, not a
  // connection problem) clears the same way; the shop contact is
  // kept in memory so this visit's ask-staff screen still offers
  // the number, with no token copy left in storage.
  const deadCode = !ctx && tableQuery.isError && !isTransientError(tableQuery.error);
  useEffect(() => {
    if (deadCode) clearTableStorage(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadCode]);
  // P1-3 sitting-binding: the sitting ended (closed after live), or
  // a restored snapshot meets a table with no live sitting (a new
  // party / not-yet-opened table) — the old confirmation goes.
  // A just-sent snapshot in deferred-open mode is NOT cleared by
  // session None alone: its sitting opens at send.
  useEffect(() => {
    if (closedAfterLive || (snapshotRestored && ctx?.sessionStatus === "None")) {
      clearSentSnapshot();
      setSentSnapshot(null);
      setSnapshotRestored(false);
      setSentNote(null);
    }
  }, [closedAfterLive, snapshotRestored, ctx?.sessionStatus]);
  // S-03 verification-aware open: a check/strict branch does not
  // auto-open on validate — the sitting opens at send, after the
  // location verdict — so no session yet is READY, not blocked.
  const deferredOpen =
    !waiterMode && verificationPolicy !== "qr_only" &&
    ctx?.sessionStatus === "None" && !closedAfterLive;
  const checkAgain = () => {
    // Explicit guest tap before any sitting was live may fresh-scan
    // (branch opened since); after a live sitting it stays
    // join-only — staff reopening shows, this page never reopens.
    if (!liveSeenRef.current) freshScanRef.current = true;
    void tableQuery.refetch();
    if (!hasValidateSession) void sessionProbe.refetch();
  };

  // E-02: prefill remembered details once the shop is known; never
  // re-demand them. Already-saved details tick the remember box
  // (checkout posture) so unticking removes them in one tap.
  useEffect(() => {
    if (!slug || guestLoadedFor.current === slug) return;
    guestLoadedFor.current = slug;
    const saved = loadGuestDetails(slug);
    if (saved && (saved.name || saved.phone)) {
      // Session guest (typed this visit) wins over remembered.
      setGuestName((cur) => cur || saved.name);
      setGuestPhone((cur) => cur || saved.phone);
      setGuestSaved(true);
      setRememberDetails(true);
    }
  }, [slug]);

  // Remove the remembered name/phone only; any checkout delivery
  // address saved under the same shop key is untouched.
  const forgetGuestNamePhone = () => {
    setGuestSaved(false);
    if (!slug) return;
    const existing = loadGuestDetails(slug);
    saveGuestDetails(slug, { name: "", phone: "", address: existing?.address ?? "" });
  };

  const rememberGuestDetails = () => {
    if (!slug) return;
    // Explicit opt-in only: unticked saves nothing, and anything
    // remembered before is removed (unticking already removed it;
    // this keeps the send path honest too).
    if (!rememberDetails) {
      forgetGuestNamePhone();
      return;
    }
    const existing = loadGuestDetails(slug);
    saveGuestDetails(slug, {
      name: guestName.trim(),
      phone: guestPhone.trim(),
      address: existing?.address ?? "",
    });
    setGuestSaved(!!(guestName.trim() || guestPhone.trim()));
  };

  const clearGuestDetailsOnDevice = () => {
    setGuestName("");
    setGuestPhone("");
    setGuestNameError(null);
    setGuestPhoneError(null);
    setRememberDetails(false);
    forgetGuestNamePhone();
  };

  /** Optional details, but what IS typed must be usable — a mistyped
   *  mobile is named here so the guest can fix or clear it, never
   *  silently dropped. Empty name + empty mobile always pass. */
  const guestDetailsProblem = (): boolean => {
    if (guestName.trim().length > 160) {
      setGuestNameError("Please write a shorter name.");
      document.getElementById("guestName")?.focus();
      return true;
    }
    setGuestNameError(null);
    if (guestPhone.trim() && !isValidPkMobile(guestPhone)) {
      setGuestPhoneError(
        "This mobile number does not look right. Please fix it, or clear it and send without a number.",
      );
      document.getElementById("guestPhone")?.focus();
      return true;
    }
    setGuestPhoneError(null);
    return false;
  };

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
        customerName: guestName.trim() || undefined,
        customerPhone: guestPhone.trim() || undefined,
        idempotencyKey: idemKey(),
        notes: orderNotes,
        expectedTotal,
        // Verification result gathered at send (empty under QR-only,
        // so that payload carries no location fields at all).
        location: pendingLocation.current.location,
        locationStatus: pendingLocation.current.locationStatus,
        // Consent snapshot, always explicit: the hash of the exact
        // terms shown in the drawer when published (send is blocked
        // until loaded + ticked, so this is never a blind agree),
        // false/null when the shop has published no terms.
        acceptOrderingTerms: termsPublished ? termsAccepted : false,
        acceptedTermsContentSha256: termsPublished
          ? (termsQuery.data?.contentSha256 ?? termsSha)
          : null,
      });
    },
    onSuccess: async (res) => {
      sendingRef.current = false;
      idem.current = null;
      // E-07: capture the accepted order BEFORE the cart clears —
      // confirmation shows type/items/total/payment/status, and the
      // snapshot survives a reload of this tab.
      const snapshot: SentSnapshot = {
        number: res.orderNumber,
        status: res.status,
        lines,
        total: estimateTotals(
          cartDisplayTotal(lines),
          0,
          ctx?.taxRatePercent ?? profileQuery.data?.taxRatePercent ?? 0,
          ctx?.serviceChargeRatePercent ?? profileQuery.data?.serviceChargeRatePercent ?? 0,
        ).total,
        currency: lines.find((l) => l.currency)?.currency ?? null,
        sentAt: Date.now(),
      };
      setSnapshotRestored(false);
      setSentSnapshot(snapshot);
      // Q-06 review: a send settling after close/dead cleared
      // storage shows its confirmation in memory only.
      if (!tokenClearedRef.current) saveSentSnapshot(token, snapshot);
      // The fix was for this send only — the next round asks again
      // (a remembered denial still spares the guest the prompt).
      pendingLocation.current = {};
      setLines([]);
      setOrderNotes("");
      setDrawerOpen(false);
      setSendError(null);
      setConsentNote(null);
      setConsentHold(false);
      setSentOrder({
        number: res.orderNumber,
        phone: guestPhone.trim(),
        accessToken: res.accessToken ?? null,
      });
      setSentNote(
        `Sent! Your order number is ${res.orderNumber}. The shop will confirm it. You can order more any time — it all goes on your table's bill.`,
      );
      void tableQuery.refetch();
      // E-08: the running bill opens and auto-refreshes after every
      // send, then keeps polling live (silently — a bill hiccup must
      // not look like the order failed).
      setBillOpen(true);
      void queryClient.invalidateQueries({
        queryKey: ["public", "table", token, "bill"],
      });
      // WhatsApp handoff for the order just saved (§5.6): same mechanics
      // as checkout — pre-opened in the tap, navigated only now, the
      // guest presses Send. Retry never sends a second order.
      const win = waWindowRef.current.win;
      waWindowRef.current = { attempted: false, win: null };
      if (!isValidPkMobile(guestPhone)) {
        // E-02 anonymous send: no mobile was given, so no WhatsApp
        // message can be prepared — the order itself is with the
        // kitchen and on the table bill.
        closeWhatsAppWindow(win);
        setWaState("no-phone");
        return;
      }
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
      // S-5: only the collapsed not-found means "table not open / bill
      // asked"; validation, price and selection errors say what they are.
      if (
        err instanceof ApiProblem &&
        (err.code === "orders.terms_changed" ||
          err.code === "orders.terms_acceptance_required")
      ) {
        // Terms moved (409) or the agreement was missing (400):
        // nothing was sent, the cart is exactly as left. Untick,
        // drop the idempotency key (new attempt content, like a
        // price change), and refetch validate + terms so the guest
        // reads and agrees to the current version before resending.
        idem.current = null;
        setTermsAccepted(false);
        const words =
          err.code === "orders.terms_changed"
            ? "The shop updated its Ordering Terms. Please read the new version and agree before sending your order. Your food list is saved."
            : "Please agree to this shop’s Ordering Terms before sending your order. Your food list is saved.";
        setConsentNote(words);
        setSendError(words);
        void (async () => {
          const fresh = await tableQuery.refetch();
          await termsQuery.refetch();
          // The refusal may mean the terms were taken offline, or
          // first published, between the last poll and this send —
          // say which, in the same plain words as the poll path and
          // checkout. This stopped attempt is the fresh-send gate:
          // the next Send tap is the guest's informed one.
          if (fresh.data && fresh.data.hasPublishedOrderingTerms !== true) {
            const offline =
              "The shop has taken its Ordering Terms offline, so there is nothing to agree to now. Your order has not been sent yet — press Send order again when you are ready. Your food list is saved.";
            setConsentNote(offline);
            setSendError(offline);
          } else if (fresh.data && !termsPublished) {
            const published =
              "The shop has published Ordering Terms. Please read them and agree before sending your order. Your food list is saved.";
            setConsentNote(published);
            setSendError(published);
          }
        })();
      } else if (err instanceof ApiProblem && err.code === "orders.price_changed") {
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
      } else if (err instanceof ApiProblem && err.code === "orders.branch_closed") {
        // E-09: kitchen closed (possibly mid-meal). Real reason +
        // opening time in branch time; cart kept; validate refetch
        // below flips the banner to the closed state.
        idem.current = null;
        setSendError(
          `${closedWords ?? "Closed now"}. Your order was not sent — please ask our staff for help. Your food list is saved.`,
        );
      } else if (err instanceof ApiProblem && err.code === "orders.channel_not_eligible") {
        idem.current = null;
        setSendError(
          "Table ordering is not available right now, so your order was not sent. Please ask our staff — they can take your order. Your food list is saved.",
        );
      } else if (err instanceof ApiProblem && err.code === "orders.table_not_open") {
        // S-04: placement lost the close/request-bill race (or the
        // table was never opened) — plain table-closed words, cart
        // exactly as left, idempotency key kept for a staff-reopened
        // retry. The validate refetch below shows the closed state.
        setSendError(
          "This table is closed, or its bill has been asked for, so your order was not sent. Please ask our staff for help. Your food list is saved.",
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
        // P2: a conflict means an earlier send may already be with
        // the kitchen — route to staff checking, not another press.
        setSendError("This order may already have been sent once with different details. Please do not send it again yet — ask our staff to check first, so you do not order twice. Your food list is saved.");
      } else if (isTransientError(err)) {
        // E-11: connection problem is not a dead table code. The
        // idempotency key is KEPT so Send again is the same attempt.
        setSendError(
          "Connection problem — we could not confirm your order. It may already be with the kitchen. Press Send again without changing your food: the same order will not be sent twice. Your food list is saved.",
        );
      } else if (err instanceof ApiProblem && err.code !== "orders.not_found") {
        setSendError(problemMessage(err));
      } else {
        setSendError(
          waiterMode
            ? "We could not send your order. Please ask our staff to open your table, then try again."
            : "We could not send your order right now. The shop may be closed — please ask our staff for help. Your food list is saved.",
        );
      }
      void tableQuery.refetch();
    },
  });

  const count = cartCount(lines);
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
      : // Consent gate last: published terms must be loaded, current
        // and ticked — never a blind send (checkout parity).
        consentBlockedReason;

  // E-14: Change actually edits, over the drawer (scroll/category
  // preserved, focus returns to Change). Saving replaces that one
  // line; a different configuration stays its own line.
  const editCartLine = (line: CartLine) => {
    const item = menuItemForCartLine(menuQuery.data, line);
    if (!item) {
      setEditNote(
        `${line.name} cannot be changed now — it is finished or no longer on this menu. Please remove it, or add it again from the menu. Nothing was changed.`,
      );
      return;
    }
    setEditNote(null);
    setEditingLine(line);
    setSelectedItem(item);
  };

  // WhatsApp handoff needs the guest's mobile (phone+token gated
  // link); an anonymous send simply skips it.
  const guestPhoneGiven = () => isValidPkMobile(guestPhone);

  const preOpenWhatsAppOnly = () => {
    if (usableWhatsApp && guestPhoneGiven() && !waWindowRef.current.attempted) {
      waWindowRef.current = { attempted: true, win: preOpenWhatsAppWindow() };
    }
  };

  const mutateNow = () => {
    sendingRef.current = true;
    // E-02: name/phone are remembered on this device at send ONLY
    // when the guest ticked "Remember my details on this phone";
    // unticked saves nothing and removes anything saved before.
    rememberGuestDetails();
    preOpenWhatsAppOnly();
    orderMutation.mutate();
  };

  /** Verification is settled (or not required): send now. Guest
   *  name/mobile are optional (E-02) — never a gate here. */
  const proceedAfterVerification = () => {
    setVerifyOpen(false);
    mutateNow();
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
    if (
      pendingLocation.current.locationStatus === "granted" &&
      pendingLocation.current.fixAt != null &&
      Date.now() - pendingLocation.current.fixAt <= 2 * 60 * 1000
    ) {
      // A fix from moments ago (guest backed out of the name dialog,
      // or a retry after a non-location refusal) — do not ask twice.
      // Q-07: older than two minutes it is stale and re-asked.
      proceedAfterVerification();
      return;
    }
    if (pendingLocation.current.locationStatus === "granted")
      pendingLocation.current = {};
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
    preOpenWhatsAppOnly();
    void (async () => {
      const result = isGeolocationSupported()
        ? await requestCurrentPosition({ highAccuracy: true, timeout: 15_000 })
        : ({ status: "unsupported" } as const);
      if (generation !== verifyGenRef.current) return; // dialog closed meanwhile
      if (result.status === "ok" && result.accuracyMeters != null) {
        // Q-07 (L3-08): respect the branch maximum exactness. Under
        // strict a fix weaker than the maximum can only be refused
        // by the backend, so say it plainly here with a retry —
        // cart saved, staff can still take the order. Under check
        // the weak fix is sent honestly and staff see it was
        // uncertain.
        if (
          verificationPolicy === "strict" &&
          verificationMaxAccuracy != null &&
          result.accuracyMeters > verificationMaxAccuracy
        ) {
          closeWhatsAppWindow(waWindowRef.current.win);
          waWindowRef.current = { attempted: false, win: null };
          setVerifyPhase("failed");
          setVerifyFailure(
            "Your phone location is not exact enough to check you are at the restaurant. Please move near a window and try again, or ask our staff for help — they can take your order. Your food list is saved.",
          );
          return;
        }
        pendingLocation.current = {
          location: {
            latitude: result.coords.lat,
            longitude: result.coords.lng,
            accuracyMeters: result.accuracyMeters,
          },
          locationStatus: "granted",
          fixAt: Date.now(),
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
    preOpenWhatsAppOnly();
    proceedAfterVerification();
  };

  const schedule = useTimers();
  const startSend = () => {
    if (lines.length === 0 || billAsked || pausedReason || orderMutation.isPending || sendingRef.current) return;
    if (sendBlockedReason) {
      setSendError(sendBlockedReason);
      return;
    }
    if (consentHold) {
      // Ticked consent was withdrawn mid-visit: this tap only
      // acknowledges the announcement (checkout stops the place
      // attempt the same way). Nothing is sent; the next tap is
      // the fresh explicit send.
      setConsentHold(false);
      const words =
        "The shop has taken its Ordering Terms offline, so there is nothing to agree to now. Your order has not been sent yet — press Send order again when you are ready. Your food list is saved.";
      setConsentNote(words);
      setSendError(words);
      return;
    }
    if (guestDetailsProblem()) {
      // Show the field problem where the guest can fix or clear it.
      setDrawerOpen(false);
      setSendError(
        "Your mobile number does not look right. Please fix it below, or clear it and send without a number.",
      );
      schedule(() => document.getElementById("guestPhone")?.focus(), 50);
      return;
    }
    setSendError(null);
    beginSend();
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

  if (tableQuery.isLoading && !ctx) return <SkeletonPage />;
  if (!ctx) {
    // E-11 three plain states, first two here (waiting-for-staff is
    // in-page below): a transient failure is a connection problem
    // with a working Retry — never a dead QR; the oracle-free 404
    // is the invalid-code state — ask staff, scan again, and the
    // shop contact only when the stored contact is bound to this
    // exact table code from an earlier successful scan of it. Any
    // other binding (another shop/table, or none) shows the generic
    // ask-staff state only — never another shop's contact.
    const transient = isTransientError(tableQuery.error);
    // Q-06 review: after the clear, the contact lives only in
    // memory for this visit (deadContact); before it runs, the
    // stored record bound to this exact token answers.
    const contact = transient ? null : deadContact ?? loadTableShopContact(token);
    const contactNumber = contact?.phone ?? contact?.whatsApp ?? null;
    return (
      <main id="main-content" tabIndex={-1} className="sf-root sf-journey grid min-h-[70dvh] place-items-center p-4 outline-none">
        <div className={`${SHOP_CARD_CLASS} w-full max-w-md py-10 text-center`}>
          <span className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-brand-soft text-brand-deep">
            <UtensilsCrossed className="h-8 w-8" aria-hidden />
          </span>
          {transient ? (
            <>
              <h1 className="mb-2 text-2xl font-extrabold tracking-tight text-ink">
                Connection problem
              </h1>
              <p className="text-base text-muted">
                We could not reach the shop just now. This does not mean your
                table code is wrong. Please check your connection and try again.
                {count > 0
                  ? ` Your food list (${count} ${count === 1 ? "item" : "items"}) is saved on this phone.`
                  : ""}
              </p>
              {!serverDown ? (
                <Button
                  className="mt-5 min-h-touchxl w-full rounded-control text-lg font-extrabold"
                  disabled={tableQuery.isFetching}
                  onClick={() => void tableQuery.refetch()}
                >
                  {tableQuery.isFetching ? "Trying again…" : "Try again"}
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <h1 className="mb-2 text-2xl font-extrabold tracking-tight text-ink">
                Please ask our staff for help
              </h1>
              <p className="text-base text-muted">
                This table code is not working. Please scan the code on your
                table again, or ask our staff — they will help you order.
                {count > 0
                  ? ` Your food list (${count} ${count === 1 ? "item" : "items"}) is saved on this phone.`
                  : ""}
              </p>
              {contact && contactNumber ? (
                <p className="mt-4 text-base text-ink">
                  {contact.name}:{" "}
                  <a className="font-extrabold text-brand-deep underline" href={telHref(contactNumber) ?? undefined}>
                    Call {contactNumber}
                  </a>
                </p>
              ) : null}
            </>
          )}
        </div>
      </main>
    );
  }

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
    <main id="main-content" tabIndex={-1} className="sf-root sf-journey sf-has-bottom-nav w-full outline-none" {...shopLookRootProps(profile)}>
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
              <ShopLogo
                logoUrl={profile?.logoUrl}
                name={ctx.storeName ?? ""}
                className="aspect-square h-12 w-12 shrink-0 rounded-card object-cover"
                fallbackClassName="grid h-12 w-12 shrink-0 place-items-center rounded-card bg-white/15 text-lg font-extrabold"
              />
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
              aria-label={`Cart ${count} ${count === 1 ? "item" : "items"}`}
              className="hidden min-h-touch shrink-0 items-center gap-2 rounded-control bg-white px-4 text-base font-extrabold text-brand-deep shadow-card sm:inline-flex"
            >
              Cart{" "}
              <CountBadge count={count} tone="brand" label="items in cart" />
            </button>
            {slug ? (
              <Link
                to={`/s/${slug}`}
                className="-ms-3 inline-flex min-h-touch lg:min-h-10 shrink-0 items-center rounded-control px-3 text-sm font-extrabold underline transition hover:bg-white/10 motion-reduce:transition-none sm:ms-0"
              >
                Leave table ordering — shop page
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
        {tableQuery.isError ? (
          // E-11: a background poll failure keeps the loaded page and
          // cart — connection problem with a working Retry, never a
          // dead-QR replacement screen.
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-card bg-danger/10 px-4 py-3" role="alert">
            <p className="flex min-w-0 flex-1 items-start gap-2.5 text-base font-semibold text-danger">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
              <span>Connection problem — we could not refresh your table just now. Your food list is saved.</span>
            </p>
            {!serverDown ? (
              <Button
                variant="outline"
                className="min-h-[48px] rounded-control px-5 font-extrabold"
                disabled={tableQuery.isFetching}
                onClick={() => void tableQuery.refetch()}
              >
                {tableQuery.isFetching ? "Trying again…" : "Try again"}
              </Button>
            ) : null}
          </div>
        ) : null}
        {(orderingOffReason || pausedReason) && !billAsked ? (
          <div className="mb-5 rounded-card border border-warning/60 bg-warning/10 p-5 shadow-card" role="status">
            <p className="flex items-center gap-2.5 text-lg font-extrabold text-ink">
              <Clock className="h-6 w-6 shrink-0 text-warning" aria-hidden />
              {branchClosed ? `${closedWords}.` : orderingPaused ? "Ordering paused, ask waiter" : "Table ordering is not available right now."}
            </p>
            <p className="mt-1.5 text-base text-muted">
              You can look at the menu now. {orderingOffReason ?? pausedReason} Your food list is saved.
            </p>
            <Button
              variant="outline"
              className="mt-3 min-h-[52px] rounded-control px-6 font-extrabold"
              onClick={checkAgain}
              disabled={tableQuery.isFetching || sessionProbe.isFetching}
            >
              {tableQuery.isFetching || sessionProbe.isFetching ? "Checking…" : "Check again"}
            </Button>
          </div>
        ) : null}
        {sessionOpen && !billAsked && !orderingOffReason && !pausedReason ? (
          <p
            role="status"
            className="mb-4 flex items-center gap-2.5 rounded-card border border-line bg-brand-soft px-4 py-3 text-base font-semibold text-brand-deep"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
            Your table is open — send your order and it goes on your table&apos;s bill.
          </p>
        ) : null}
        {deferredOpen && !billAsked && !orderingOffReason && !pausedReason ? (
          <p
            role="status"
            className="mb-4 flex items-center gap-2.5 rounded-card border border-line bg-brand-soft px-4 py-3 text-base font-semibold text-brand-deep"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
            Pick your food and send your order — we will check you are here when you send.
          </p>
        ) : null}
        {!sessionOpen && !billAsked && !deferredOpen && !orderingOffReason && !pausedReason ? (
          <div className="mb-5 rounded-card border border-warning/60 bg-warning/10 p-5 shadow-card" role="status">
            <p className="flex items-center gap-2.5 text-lg font-extrabold text-ink">
              <Clock className="h-6 w-6 shrink-0 text-warning" aria-hidden />
              {closedAfterLive
                ? "This table is closed."
                : waiterMode
                  ? "Please ask our staff to open your table."
                  : "Ordering is not open right now."}
            </p>
            <p className="mt-1.5 text-base text-muted">
              {closedAfterLive ? (
                <>
                  Please ask our staff for help. To order again, scan the QR
                  code on your table again. Your food list is saved.
                </>
              ) : waiterMode ? (
                <>
                  You can look at the menu now. Once our staff open{" "}
                  {ctx.tableName ?? "your table"}, you can send your order from here and
                  it will go on your table&apos;s bill.
                </>
              ) : (
                <>
                  You can look at the menu now. The shop may be closed — please
                  ask our staff, or check again in a little while. Your food
                  list is saved.
                </>
              )}
            </p>
            <Button
              variant="outline"
              className="mt-3 min-h-[52px] rounded-control px-6 font-extrabold"
              onClick={checkAgain}
              disabled={tableQuery.isFetching || sessionProbe.isFetching}
            >
              {tableQuery.isFetching || sessionProbe.isFetching ? "Checking…" : "Check again"}
            </Button>
          </div>
        ) : null}
        {billAsked ? (
          <div className={`${SHOP_CARD_CLASS} mb-5`} role="status">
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

        {sentNote || sentSnapshot ? (
          <div className="mb-4 overflow-hidden rounded-card border border-line bg-surface shadow-card">
            <p role="status" className="flex items-start gap-3 bg-brand-soft px-5 py-4 text-base font-semibold text-brand-deep">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
              <span>
                {sentNote ??
                  (snapshotRestored
                    ? `Your last order ${sentSnapshot?.number ?? ""} was sent from this phone. Ask our staff for its latest status. You can order more any time — it all goes on your table's bill.`
                    : `Your order ${sentSnapshot?.number ?? ""} was sent to the kitchen. You can order more any time — it all goes on your table's bill.`)}
              </span>
            </p>
            {sentSnapshot ? (
              <div className="px-5 py-4" aria-label="Order confirmation">
                <p className="text-base font-bold text-ink">
                  Table{ctx.tableName ? ` · ${ctx.tableName}` : ""}
                  {ctx.branchName ? ` · ${ctx.branchName}` : ""}
                </p>
                <ul className="mt-2 divide-y divide-line">
                  {sentSnapshot.lines.map((line) => (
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
                        <span className="block text-sm text-muted">× {line.quantity}</span>
                      </span>
                      <span className="shrink-0 font-extrabold text-ink">
                        {money(lineDisplayPrice(line), sentSnapshot.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
                <dl className="mt-2 space-y-1.5 border-t border-line pt-3 text-base">
                  <div className="flex items-baseline justify-between">
                    <dt className="font-extrabold text-ink">Total for this order</dt>
                    <dd className="text-xl font-extrabold text-brand-deep">
                      {money(sentSnapshot.total, sentSnapshot.currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Payment</dt>
                    <dd className="text-end font-semibold text-ink">
                      On your table bill — pay your waiter or at the counter
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">
                      {snapshotRestored ? "Status when sent" : "Status"}
                    </dt>
                    <dd className="text-end font-semibold text-ink">
                      {billOrderStatusText(enumName(sentSnapshot.status, ORDER_STATUS))}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2 text-sm text-muted">
                  {snapshotRestored
                    ? "This is the last order sent from this phone — its status may have moved on since. Ask our staff if you need anything."
                    : "What happens next: the shop confirms your order, then the kitchen makes it. Ask our staff if you need anything."}
                </p>
              </div>
            ) : null}
            {sentOrder && waState !== "idle" ? (
              <div className="px-5 py-4">
                {waState === "no-phone" ? (
                  <p role="status" className="text-base text-ink">
                    No mobile number was given, so no WhatsApp message could be
                    prepared. Your order is with the kitchen and on your table
                    bill — nothing more to do.
                  </p>
                ) : waState === "no-number" ? (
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
                {waState !== "no-number" && waState !== "no-phone" ? (
                <Button
                  variant="accent"
                  className="mt-3 min-h-touchxl w-full rounded-control text-lg font-extrabold"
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
          onClick={() => setBillOpen((open) => !open)}
          aria-expanded={billOpen}
          aria-controls="table-bill"
        >
          <ReceiptText className="h-5 w-5" aria-hidden />{" "}
          {billOpen && billQuery.isFetching && !bill
            ? "Loading your bill…"
            : billOpen
              ? "Hide my bill"
              : "See my bill"}
        </Button>
        {billError ? (
          <p role="alert" className="mb-4 rounded-card bg-danger/10 px-3 py-2 text-center text-sm font-semibold text-danger">
            {billError}
          </p>
        ) : null}
        {billStale ? (
          <p role="alert" className="mb-4 rounded-card bg-danger/10 px-3 py-2 text-center text-sm font-semibold text-danger">
            Connection problem — this bill may not be up to date. We will keep trying.
          </p>
        ) : null}
        <p role="status" aria-live="polite" className="sr-only">
          {billOpen && bill ? "Your bill is shown below." : ""}
        </p>
        {billOpen && bill ? (
          <div className="mb-5" id="table-bill">
            <BillView bill={bill} />
          </div>
        ) : null}

        {/* Menu: the same item cards / sheet / cart as the storefront.
            Finished food stays on the published dine-in menu greyed
            (isAvailable=false) and cannot be added; saved lines are
            revalidated above so a finished dish is never sent. */}
        <div id="table-menu" className="flex scroll-mt-4 items-end gap-2">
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
        {search.trim() && !menuQuery.isLoading ? (
          <p role="status" className="py-1 text-sm text-muted">
            {sections.reduce((n, s) => n + s.items.length, 0)} food found for “{search.trim()}”
          </p>
        ) : null}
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
        ) : menuQuery.isError && !menuQuery.data ? (
          <ErrorState
            message={
              isTransientError(menuQuery.error)
                ? "Connection problem — the menu could not be loaded. Your food list is saved. Please check your connection and try again."
                : "The menu is not ready yet. Please ask our staff."
            }
            onRetry={() => void menuQuery.refetch()}
          />
        ) : sections.length === 0 ? (
          <div className={`${SHOP_CARD_CLASS} py-10 text-center`}>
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
          <>
            {/* L3-18 category jump tabs (E-14 ride-along): one tap to a
                menu section; search/edit keep the guest's place. */}
            {sections.length > 1 ? (
              <GroupTabs
                className="sticky top-0 z-30 -mx-1 gap-1 border-b border-line bg-surface px-1 py-1"
                groups={sections.map((section, idx) => ({ idx, name: section.name ?? "Menu" }))}
                activeIdx={-1}
                onSelect={(idx) =>
                  document
                    .getElementById(`table-section-${idx}`)
                    ?.scrollIntoView?.({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })
                }
              />
            ) : null}
            {sections.map((section, idx) => (
            <section key={`${section.name ?? "menu"}-${idx}`} id={`table-section-${idx}`} className={`${MENU_GROUP_SECTION_CLASS} scroll-mt-16`}>
              <MenuGroupHeader headingLevel={2} name={section.name ?? "Menu"} count={section.items.length} />
              <div className={`grid ${MENU_GROUP_GRID_GAP_CLASS} md:grid-cols-2 [&>*]:h-full`}>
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
                        : orderingOffReason
                    }
                  />
                ))}
              </div>
            </section>
            ))}
          </>
        )}

        {lines.length > 0 && !billAsked ? (
          <section className={`${SHOP_CARD_CLASS} mt-6`}>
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
            {/* E-02: name/mobile optional — send without them. They are
                remembered on this phone ONLY with the explicit tick
                below (unticked by default; already-saved details
                prefill, unticking or Clear removes them). */}
            <div className="mt-2 border-t border-line pt-4">
              <h2 className="text-base font-extrabold text-ink">
                Your name and mobile <span className="font-semibold text-muted">(optional)</span>
              </h2>
              <p className="mb-3 mt-1 text-sm text-muted">
                You can send your order without these — your table is enough.
                No account, no password.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Your name" htmlFor="guestName" optional error={guestNameError ?? undefined}>
                  <Input
                    id="guestName"
                    autoComplete="name"
                    enterKeyHint="next"
                    maxLength={160}
                    placeholder="Your name"
                    value={guestName}
                    onChange={(e) => { setGuestName(e.target.value); if (guestNameError) setGuestNameError(null); }}
                  />
                </Field>
                <Field label="Your mobile number" htmlFor="guestPhone" optional error={guestPhoneError ?? undefined}>
                  <Input
                    id="guestPhone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    enterKeyHint="done"
                    placeholder="0300 1234567"
                    value={guestPhone}
                    onChange={(e) => { setGuestPhone(e.target.value); if (guestPhoneError) setGuestPhoneError(null); }}
                  />
                </Field>
              </div>
              {/* Explicit opt-in only: nothing is saved on this phone
                  unless the guest ticks this. Unticking removes saved
                  name/phone straight away; the typed fields stay for
                  this order. */}
              <label htmlFor="guestRemember" className="mt-3 flex min-h-touch cursor-pointer items-start gap-3 rounded-card bg-warm px-3 py-3 lg:min-h-10">
                <input
                  id="guestRemember"
                  type="checkbox"
                  className="mt-0.5 h-6 w-6 shrink-0 accent-[var(--sf-primary,#145A46)]"
                  checked={rememberDetails}
                  onChange={(e) => {
                    setRememberDetails(e.target.checked);
                    if (!e.target.checked) forgetGuestNamePhone();
                  }}
                />
                <span className="text-base font-bold text-ink">
                  Remember my details on this phone
                  <span className="mt-0.5 block text-sm font-normal text-muted">
                    Only on this phone, so you do not type your name and
                    mobile again. Anyone who uses this phone can see them.
                    Leave this unticked and nothing is kept after this visit.
                  </span>
                </span>
              </label>
              {guestSaved || guestName.trim() || guestPhone.trim() ? (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {guestSaved ? (
                    <p className="text-sm font-medium text-muted" role="status">
                      Saved on this phone.
                    </p>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-[48px] rounded-control px-4 font-bold"
                    onClick={clearGuestDetailsOnDevice}
                  >
                    Clear my details
                  </Button>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => {
          setSelectedItem(null);
          setEditingLine(null);
        }}
        disabledReason={
          billAsked
            ? "Your bill has been asked for — please tell our staff to order more"
            : orderingOffReason
        }
        initialLine={editingLine}
        onAdd={(line) =>
          setLines((prev) =>
            editingLine ? replaceCartLine(prev, editingLine.key, line) : addLine(prev, line),
          )
        }
      />
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={lines}
        unavailableKeys={new Set(unavailable.map((l) => l.key))}
        unavailableReasons={unavailableReasons}
        note={editNote}
        onSetQty={(key, qty) => setLines((prev) => setQty(prev, key, qty))}
        onRemove={(key) => setLines((prev) => removeLine(prev, key))}
        onEdit={editCartLine}
        checkoutLabel={billAsked ? "Bill asked for" : orderMutation.isPending ? "Sending…" : usableWhatsApp && guestPhoneGiven() ? "Send order & continue to WhatsApp" : "Send order"}
        identityLabel={`Dine-in · ${ctx.tableName ?? "Your table"}`}
        identityDetail={[ctx.storeName, ctx.branchName, ctx.sectionName].filter(Boolean).join(" · ") || null}
        totalNote="Food total — tax and service charge are added on your bill."
        checkoutBlockedReason={
          billAsked
            ? "Your bill has been asked for. Please tell our staff if you want to order more."
            : orderingOffReason
              ? orderingOffReason
              : pausedReason
                ? pausedReason
              : !sessionOpen && !deferredOpen
              ? closedAfterLive
                ? "This table is closed. Please ask our staff, or scan the QR code on your table again."
                : waiterMode
                  ? "Please ask our staff to open your table first, then you can send your order."
                  : "Ordering is not open right now. Please ask our staff, or check again in a little while."
              : sendBlockedReason
        }
        onCheckout={startSend}
        footer={
          termsPublished || privacyPublished || consentNote ? (
            // Ordering Terms consent beside the send action
            // (checkout parity): readable terms with version, the
            // agree tick, and the Privacy Policy only when the shop
            // published one — otherwise the plain honest state.
            // Content comes by QR token, never the slug route. A
            // consent announcement (terms taken offline / first
            // published mid-visit) renders even when neither policy
            // is published now, so it can never vanish with the
            // consent block it explains.
            <div className="rounded-card border border-line bg-surface px-3 py-2">
              {consentNote ? (
                <p role="alert" className="mb-2 rounded-card bg-warning/10 px-3 py-2 text-sm font-semibold text-ink">
                  {consentNote}
                </p>
              ) : null}
              {termsQuery.data && !termsStale ? (
                <>
                  <details className="mb-2 rounded-control border border-line bg-warm px-3 py-2">
                    <summary className="flex min-h-touch cursor-pointer items-center py-2 text-sm font-bold text-ink">
                      Read this shop’s Ordering Terms (version {termsQuery.data.version})
                    </summary>
                    <div className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words border-t border-line py-2 text-sm leading-relaxed text-ink">
                      {termsQuery.data.content}
                    </div>
                  </details>
                  <label
                    htmlFor="accept-table-ordering-terms"
                    className="flex min-h-touch cursor-pointer items-center gap-3 text-sm text-ink"
                  >
                    <input
                      id="accept-table-ordering-terms"
                      type="checkbox"
                      checked={termsAccepted}
                      onChange={(event) => {
                        setTermsAccepted(event.target.checked);
                        if (event.target.checked) {
                          setConsentNote(null);
                          setConsentHold(false);
                        }
                      }}
                      className="h-6 w-6 shrink-0 accent-[var(--sf-primary,#145A46)]"
                    />
                    <span>I agree to this shop’s Ordering Terms.</span>
                  </label>
                  {privacyPolicyBlock}
                </>
              ) : termsQuery.isError || termsStale ? (
                <p role="alert" className="text-sm text-ink">
                  We could not load the shop’s Ordering Terms.
                  <button
                    type="button"
                    onClick={() =>
                      void (async () => {
                        await tableQuery.refetch();
                        await termsQuery.refetch();
                      })()
                    }
                    className="ms-2 inline-flex min-h-touch items-center font-bold text-brand-deep underline"
                  >
                    Try again
                  </button>
                </p>
              ) : termsPublished ? (
                <p role="status" className="flex min-h-touch items-center text-sm text-ink">
                  Loading this shop’s Ordering Terms…
                </p>
              ) : (
                privacyPolicyBlock
              )}
            </div>
          ) : null
        }
      />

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
              className="min-h-touchxl w-full rounded-control text-lg font-extrabold"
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
                : "You can still send your order if you do not want to share it — but if your phone shows you are far from the restaurant, the order cannot be sent from here. Your location is used only for this check."}
            </p>
            {verifyPhase === "locating" ? (
              <p role="status" className="mb-3 rounded-card bg-warm px-4 py-3 text-center text-base font-semibold text-ink">
                Finding your location…
              </p>
            ) : null}
            <Button
              data-dialog-initial
              className="min-h-touchxl w-full rounded-control text-lg font-extrabold"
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
      <ShopJourneyFooter profile={profile} branch={profileBranch} hideDeliveryFee />
      <TableBottomNav
        tableName={ctx.tableName}
        cartCount={count}
        onMenu={() => document.getElementById("table-menu")?.scrollIntoView({ behavior: "smooth" })}
        onSearch={() => {
          const el = document.getElementById("table-search");
          el?.scrollIntoView({ behavior: "smooth", block: "center" });
          el?.focus({ preventScroll: true });
        }}
        onCart={() => setDrawerOpen(true)}
        onBill={() => {
          setBillOpen(true);
          requestAnimationFrame(() =>
            document.getElementById("table-bill")?.scrollIntoView({ behavior: "smooth" }),
          );
        }}
        shopHref={slug ? `/s/${slug}` : null}
      />
    </main>
  );
}

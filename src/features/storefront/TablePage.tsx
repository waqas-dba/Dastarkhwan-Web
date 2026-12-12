import { visibleRefetchInterval } from "@/lib/polling";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, Field, SuccessNote, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { SkeletonPage } from "@/components/ui/misc";
import { ORDER_STATUS, SESSION_STATUS } from "@/lib/enums";
import { money } from "@/lib/format";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { enumName } from "@/lib/utils";
import { newIdempotencyKey } from "@/lib/idempotency";
import { getMenu, getProfile, getTableBill, placeTableOrder, validateTable } from "./api";
import { hasUsableWhatsAppNumber } from "@/lib/whatsapp";
import {
  closeWhatsAppWindow,
  openWhatsAppForPlacedOrder,
  preOpenWhatsAppWindow,
  type WhatsAppHandoffState,
} from "./whatsappHandoff";
import { sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";
import {
  addLine,
  cartCount,
  cartDisplayTotal,
  estimateTotals,
  loadTableLines,
  removeLine,
  repriceLines,
  saveTableLines,
  setQty,
  type CartLine,
} from "./cart";
import { CartBar, CartDrawer, ItemCard, ItemSheet } from "./components";
import { isValidPkMobile } from "./orderType";
import type { PublicMenuItem, PublicOrderLineRequest, TableBill } from "./types";

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

function toOrderLines(lines: CartLine[]): PublicOrderLineRequest[] {
  return lines.map((line) => ({
    menuItemId: EMPTY_GUID,
    variantId: null,
    modifierIds: [],
    quantity: line.quantity,
    notes: line.notes ?? null,
    orderCode: line.orderCode,
    variantOrderCode: line.variantOrderCode ?? null,
    modifierOrderCodes: line.modifiers.map((m) => m.orderCode),
  }));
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
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="My bill">
      <h2 className="mb-3 text-lg font-bold text-ink">My bill</h2>
      {bill.orders.length === 0 ? (
        <p className="text-base text-muted">You have not ordered anything yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {bill.orders.map((o) => {
              const oStatus = enumName(o.status, ORDER_STATUS);
              const excluded = oStatus === "Cancelled" || oStatus === "Rejected";
              return (
                <li key={o.orderNumber} className="flex items-center justify-between py-2">
                  <span className="text-base">
                    <bdi>{o.orderNumber}</bdi>
                    <span className="ms-2 text-sm text-muted">
                      {oStatus === "PendingConfirmation" ? "Waiting for staff to accept" : oStatus}
                    </span>
                    {excluded ? (
                      <span className="block text-sm text-muted">not counted in the total</span>
                    ) : null}
                  </span>
                  <span className={`font-semibold ${excluded ? "text-muted line-through" : ""}`}>
                    {money(o.total, bill.currency)}
                  </span>
                </li>
              );
            })}
          </ul>
          <dl className="mt-3 space-y-1 border-t border-line pt-3">
            {rows.map((row) => (
              <div
                key={row.label}
                className={`flex justify-between ${row.strong ? "text-lg font-bold text-ink" : ""}`}
              >
                <dt>{row.label}</dt>
                <dd>{row.value < 0 ? `−${money(-row.value, bill.currency)}` : money(row.value, bill.currency)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-sm text-muted">
            Please pay your waiter or at the counter when you are ready.
          </p>
        </>
      )}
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
  const [sentOrder, setSentOrder] = useState<{ number: string; phone: string } | null>(null);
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
  const [guestError, setGuestError] = useState<string | null>(null);
  const [orderNotes, setOrderNotes] = useState("");
  const [search, setSearch] = useState("");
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

  // Dine-in menu for this table's branch: validate returns branchCode
  // (backend 5fe034e), so branch assignment, branch price/availability
  // overrides and dine-in item legs all apply to what the guest sees.
  // Store-menu fallback only if an older backend omits branchCode.
  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, ctx?.branchCode ?? null, "DineIn"],
    queryFn: () => getMenu(slug ?? "", ctx?.branchCode ?? null, "DineIn"),
    enabled: !!slug,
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
  const usableWhatsApp = !profileQuery.data
    ? true
    : hasUsableWhatsAppNumber(
        profileBranch?.whatsAppNumber?.trim()
          ? profileBranch.whatsAppNumber
          : profileQuery.data.whatsAppNumber,
      );
  const billAsked = hasValidateSession
    ? ctx?.sessionStatus === "BillRequested"
    : sessionProbe.data != null &&
      enumName(sessionProbe.data.status, SESSION_STATUS) === "BillRequested";

  const orderMutation = useMutation({
    mutationFn: () => {
      const taxRate = ctx?.taxRatePercent ?? profileQuery.data?.taxRatePercent;
      const serviceRate = ctx?.serviceChargeRatePercent ?? profileQuery.data?.serviceChargeRatePercent;
      const expectedTotal =
        taxRate != null || serviceRate != null
          ? estimateTotals(cartDisplayTotal(lines), 0, taxRate ?? 0, serviceRate ?? 0).total
          : null;
      return placeTableOrder(token, toOrderLines(lines), {
        customerName: guestName.trim(),
        customerPhone: guestPhone.trim(),
        idempotencyKey: idemKey(),
        notes: orderNotes,
        expectedTotal,
      });
    },
    onSuccess: async (res) => {
      sendingRef.current = false;
      idem.current = null;
      setLines([]);
      setOrderNotes("");
      setDrawerOpen(false);
      setGuestOpen(false);
      setSendError(null);
      setSentOrder({ number: res.orderNumber, phone: guestPhone.trim() });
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
              queryKey: ["public", "menu", slug, ctx?.branchCode ?? null, "DineIn"],
              queryFn: () => getMenu(slug ?? "", ctx?.branchCode ?? null, "DineIn"),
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

  const preOpenForSend = () => {
    sendingRef.current = true;
    if (usableWhatsApp && !waWindowRef.current.attempted) {
      waWindowRef.current = { attempted: true, win: preOpenWhatsAppWindow() };
    }
  };

  const startSend = () => {
    if (lines.length === 0 || billAsked || orderMutation.isPending || sendingRef.current) return;
    setSendError(null);
    if (guestName.trim() && isValidPkMobile(guestPhone)) {
      preOpenForSend();
      orderMutation.mutate();
    } else {
      setDrawerOpen(false);
      setGuestError(null);
      setGuestOpen(true);
    }
  };

  const confirmGuestAndSend = () => {
    if (orderMutation.isPending || sendingRef.current) return;
    if (!guestName.trim() || guestName.trim().length > 160) {
      setGuestError("Please write your name.");
      return;
    }
    if (!isValidPkMobile(guestPhone)) {
      setGuestError("Please write a Pakistani mobile number, for example 0300 1234567.");
      return;
    }
    setGuestError(null);
    preOpenForSend();
    orderMutation.mutate();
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
      preOpened: win,
    })
      .then(setWaState)
      .finally(() => {
        waRetryRef.current = false;
      });
  };

  if (tableQuery.isLoading) return <SkeletonPage />;
  if (tableQuery.isError || !ctx) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <div className="rounded-xl border border-line bg-surface p-6 text-center">
          <h1 className="mb-2 text-xl font-bold text-ink">Please ask our staff for help</h1>
          <p className="text-base text-muted">
            This table code is not working right now. Please ask our staff — they
            will open your table and help you order.
          </p>
        </div>
      </main>
    );
  }

  const tableLabel = [ctx.sectionName, ctx.tableName].filter(Boolean).join(" · ");

  return (
    <main className="sf-root sf-journey mx-auto max-w-3xl p-4 pb-28" style={themeCssVars(sanitizeConfig(profileQuery.data?.theme)) as CSSProperties}>
      <header className="sf-info-panel mb-4">
        <div className="flex items-start justify-between gap-3">
          <div><p className="section-kicker">Dining here</p><h1 className="text-2xl font-bold text-ink">{ctx.storeName ?? ""}</h1></div>
          <ThemeToggle />
        </div>
        <p className="text-base text-muted">
          {[ctx.branchName, tableLabel].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-1 text-base font-semibold text-brand">
          You are ordering for {ctx.tableName ?? "your table"} — eating here.
        </p>
        {slug ? (
          <Link
            to={`/s/${slug}`}
            className="mt-1 inline-block text-base font-semibold text-brand underline"
          >
            See the shop page
          </Link>
        ) : null}
      </header>

      {!tableQuery.isLoading && !sessionOpen && !billAsked ? (
        <div className="mb-5 rounded-xl border border-warning/60 bg-warning/10 p-4" role="status">
          <p className="text-base font-semibold text-ink">
            Please ask our staff to open your table.
          </p>
          <p className="mt-1 text-base text-muted">
            You can look at the menu now. Once our staff open{" "}
            {ctx.tableName ?? "your table"}, you can send your order from here and
            it will go on your table&apos;s bill.
          </p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void sessionProbe.refetch()}
            disabled={tableQuery.isFetching}
          >
            {sessionProbe.isFetching ? "Checking…" : "Check again"}
          </Button>
        </div>
      ) : null}
      {billAsked ? (
        <div className="mb-5 rounded-xl border border-line bg-surface p-4" role="status">
          <p className="text-base font-semibold text-ink">Your bill has been asked for.</p>
          <p className="mt-1 text-base text-muted">
            Please pay your waiter or at the counter. If you want to order more,
            please tell our staff.
          </p>
        </div>
      ) : null}

      {sentNote ? (
        <div className="mb-4">
          <SuccessNote>{sentNote}</SuccessNote>
          {sentOrder && waState !== "no-number" && waState !== "idle" ? (
            <div className="mt-3 rounded-xl border border-line bg-surface p-4">
              {waState === "opened" ? (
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
              <Button
                variant="accent"
                className="mt-3 min-h-touch w-full"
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
              {waState === "opened" ? (
                <p className="mt-2 text-sm text-muted">
                  Only if you did not send it yet — check WhatsApp first so the
                  shop does not get it twice.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {sendError ? (
        <p role="alert" className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-base font-medium text-danger">
          {sendError}
        </p>
      ) : null}

      <Button
        variant="outline"
        className="mb-5 w-full"
        onClick={() => billMutation.mutate()}
        disabled={billMutation.isPending}
      >
        <ReceiptText className="h-5 w-5" aria-hidden /> See my bill
      </Button>
      {billError ? (
        <p role="alert" className="mb-4 text-sm font-medium text-danger">
          {billError}
        </p>
      ) : null}
      {bill ? (
        <div className="mb-5" id="table-bill">
          <BillView bill={bill} />
        </div>
      ) : null}

      <div className="mb-3">
        <Field label="Search food" htmlFor="table-search" optional>
          <Input id="table-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search food…" />
        </Field>
      </div>
      {menuQuery.isLoading ? (
        <p role="status" className="text-base text-muted">Loading…</p>
      ) : menuQuery.isError ? (
        <ErrorState
          message="The menu is not ready yet. Please ask our staff."
          onRetry={() => void menuQuery.refetch()}
        />
      ) : sections.length === 0 ? (
        <p className="text-base text-muted">
          {search.trim() ? "No food found. Try another word." : "The menu is empty right now. Please ask our staff what is available today."}
        </p>
      ) : (
        sections.map((section, idx) => (
          <section key={`${section.name ?? "menu"}-${idx}`} className="pt-4">
            <h2 className="mb-3 text-lg font-bold text-ink">{section.name ?? "Menu"}</h2>
            <div className="space-y-3">
              {section.items.map((item) => (
                <ItemCard key={item.orderCode} item={item} onSelect={setSelectedItem} disabledReason={billAsked ? "Bill asked for — please tell our staff to order more" : null} />
              ))}
            </div>
          </section>
        ))
      )}

      {lines.length > 0 && !billAsked ? (
        <div className="mt-4">
          <Field label="Anything we should know? (optional)" htmlFor="table-notes" optional
            helper="Food total shown below — tax and service charge are added on your bill.">
            <Input id="table-notes" value={orderNotes} maxLength={1000}
              onChange={(e) => setOrderNotes(e.target.value)} />
          </Field>
        </div>
      ) : null}
      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        disabledReason={billAsked ? "Your bill has been asked for — please tell our staff to order more" : null}
        onAdd={(line) => setLines((prev) => addLine(prev, line))}
      />
      <CartBar count={count} total={total} onView={() => setDrawerOpen(true)} />
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={lines}
        onSetQty={(key, qty) => setLines((prev) => setQty(prev, key, qty))}
        onRemove={(key) => setLines((prev) => removeLine(prev, key))}
        checkoutLabel={billAsked ? "Bill asked for" : orderMutation.isPending ? "Sending…" : usableWhatsApp ? "Send order & continue to WhatsApp" : "Send order"}
        totalNote="Food total — tax and service charge are added on your bill."
        checkoutBlockedReason={
          billAsked
            ? "Your bill has been asked for. Please tell our staff if you want to order more."
            : !tableQuery.isLoading && !sessionOpen
              ? "Please ask our staff to open your table first, then you can send your order."
              : null
        }
        onCheckout={startSend}
      />

      <Dialog open={guestOpen} onClose={() => setGuestOpen(false)} title="Your name and mobile">
        <p className="mb-4 text-sm text-muted">
          We need these once so the kitchen knows whose order this is. No account,
          no password.
        </p>
        {guestError ? (
          <p role="alert" className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-base font-medium text-danger">
            {guestError}
          </p>
        ) : null}
        <Field label="Your name" htmlFor="guestName">
          <Input
            id="guestName"
            autoComplete="name"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
          />
        </Field>
        <Field label="Your mobile number" htmlFor="guestPhone">
          <Input
            id="guestPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0300 1234567"
            value={guestPhone}
            onChange={(e) => setGuestPhone(e.target.value)}
          />
        </Field>
        <Button
          className="w-full"
          disabled={orderMutation.isPending}
          onClick={confirmGuestAndSend}
        >
          {orderMutation.isPending
            ? "Sending…"
            : usableWhatsApp
              ? "Send order & continue to WhatsApp"
              : "Send order"}
        </Button>
      </Dialog>
    </main>
  );
}

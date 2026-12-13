import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Banknote,
  Bike,
  Check,
  Clock,
  MapPin,
  MessageCircle,
  QrCode,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { money } from "@/lib/format";
import { applyShareMeta } from "@/lib/shareMeta";
import { cn } from "@/lib/utils";
import { getMenu, getProfile, whatsAppLink } from "./api";
import { buildCartLine, CartProvider, replaceCartLine, useCart, type CartLine } from "./cart";
import {
  CartBar,
  CartDrawer,
  CartRail,
  ItemCard,
  ItemSheet,
  OrderTypeSegmented,
  OrderTypeSheet,
  itemSoldOut,
} from "./components";
import {
  channelName,
  choiceLabel,
  choiceStillValid,
  closedReason,
  isBranchClosed,
  loadChoice,
  orderOptions,
  resolveBranch,
  saveChoice,
  unavailableLines,
  weeklyHoursOf,
  type OrderChoice,
} from "./orderType";
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";
import { hasOrderWhatsApp, orderWhatsAppNumber } from "./whatsappHandoff";
import { CategoryTabs } from "./CategoryTabs";
import { ShopBar, ShopHero } from "./ShopHeader";
import {
  CallLink,
  OpenDot,
  areaOf,
  branchLabel,
  formatIntervalTime,
  fullAddress,
  statusLineOf,
} from "./shopInfo";
import { orderedSections, sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";

/* ── Loading skeletons (mirror real layout so data causes ~zero CLS) ─────── */

function ItemRowSkeleton() {
  // Mirrors ItemCard: copy first, fixed-width photo tile on the end side.
  return (
    <div aria-hidden className="flex min-h-[128px] overflow-hidden rounded-[20px] border border-line bg-surface shadow-card sm:min-h-[142px]">
      <div className="min-w-0 flex-1 p-3.5 sm:p-4">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="mt-1 h-5 w-full" />
        <Skeleton className="mt-1 h-5 w-4/5" />
        <Skeleton className="mt-3 h-12 w-40 rounded-full" />
      </div>
      <Skeleton className="w-[104px] shrink-0 self-stretch rounded-none" />
    </div>
  );
}

function MenuSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-1 h-12 w-full rounded-full" />
      <div className="flex gap-2 py-2">
        <Skeleton className="h-11 w-32 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-24 shrink-0 rounded-full" />
        <Skeleton className="h-11 w-28 shrink-0 rounded-full" />
      </div>
      {[0, 1].map((section) => (
        <div key={section} className="pt-6">
          <Skeleton className="mb-3 h-8 w-40" />
          <div className="sf-menu-list">
            {[0, 1, 2, 3].map((item) => (
              <ItemRowSkeleton key={item} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function StorefrontSkeleton() {
  return (
    <main className="sf-root w-full" role="status" aria-label="Loading menu">
      <Skeleton className="h-[68px] w-full rounded-none" />
      <Skeleton className="h-[300px] w-full rounded-none sm:h-[460px]" />
      <div className="sf-content">
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="mt-6 h-12 w-full rounded-full" />
        <MenuSkeleton />
      </div>
    </main>
  );
}

/** Inner component: needs CartProvider ancestor (useCart) and does menu + choice logic. */
function StorefrontInner({
  slug,
  _branchCode,
  profile,
  branch,
  _unknownBranch,
}: {
  slug: string;
  _branchCode: string | undefined;
  profile: StoreProfile;
  branch?: PublicBranch;
  _unknownBranch: boolean;
}) {
  const cart = useCart();
  const theme = useMemo(() => sanitizeConfig(profile.theme), [profile.theme]);
  const sectionOrder = orderedSections(theme);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeSection, setActiveSection] = useState(0);
  const [storedChoice, setStoredChoice] = useState<OrderChoice | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Browse-first: no order-type sheet interrupts first paint. The sheet
  // is only a prompt when the customer heads to checkout with no valid
  // choice yet (pendingCheckout), or asks to change type.
  const [pendingCheckout, setPendingCheckout] = useState(false);
  const [editingLine, setEditingLine] = useState<CartLine | null>(null);

  useEffect(() => {
    if (!branch) return;
    setStoredChoice(loadChoice(slug, branch.code));
    setSheetOpen(false);
    setPendingCheckout(false);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const choice = choiceStillValid(storedChoice, branch) ? storedChoice : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);

  const menuEnabled = !!profile && profile.digitalMenuEnabled;
  const menuQuery = useQuery({
    queryKey: ["public", "menu", slug, branch?.code ?? null, choice ? channelName(choice) : null],
    queryFn: () => getMenu(slug, branch?.code ?? null, choice ? channelName(choice) : null),
    enabled: menuEnabled,
    placeholderData: (prev) => prev,
  });
  const menu = menuQuery.data;
  const shopCurrency =
    cart.lines.find((l) => l.currency)?.currency ??
    menu?.sections.flatMap((sec) => sec.items).find((i) => i.currency)?.currency ??
    null;
  const menuLoading = menuEnabled && menuQuery.isLoading;
  const menuUpdating = menuQuery.isPlaceholderData && menuQuery.isFetching;
  const menuError = menuQuery.isError;
  const menuMissing = menuError && menuQuery.error instanceof ApiProblem && menuQuery.error.isNotFound;

  const totalItems = useMemo(() => menu?.sections.reduce((sum, s) => sum + s.items.length, 0) ?? 0, [menu]);
  const filteredSections = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.sections
      .map((section, idx) => ({ idx, section: q ? { ...section, items: section.items.filter((item) => item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q) || item.variants.some((v) => v.name.toLowerCase().includes(q))) } : section }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, search]);

  const sectionIds = filteredSections.map(({ idx }) => idx).join(",");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !sectionIds) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) setActiveSection(Number(entry.target.id.replace("menu-section-", "")));
    }, { rootMargin: "-96px 0px -65% 0px" });
    for (const id of sectionIds.split(",")) { const el = document.getElementById(`menu-section-${id}`); if (el) observer.observe(el); }
    return () => observer.disconnect();
  }, [sectionIds]);

  const navigateCheckout = (type: OrderChoice | null) => {
    const params = new URLSearchParams();
    if (branch?.code) params.set("branch", branch.code);
    if (type) params.set("type", type);
    const qs = params.toString();
    navigate(`/s/${slug}/checkout${qs ? `?${qs}` : ""}`);
  };

  const choose = (next: OrderChoice) => {
    setStoredChoice(next);
    if (branch) saveChoice(slug, branch.code, next);
    setSheetOpen(false);
    if (pendingCheckout) {
      setPendingCheckout(false);
      navigateCheckout(next);
    }
  };

  const goCheckout = () => {
    setDrawerOpen(false);
    // Prompt for the choice only now, if it is unset/invalid and a real
    // choice exists. Closed/no-ordering states are already explained by
    // the blocked reason, so they never prompt.
    if (!choice && options.some((o) => o.available)) {
      setPendingCheckout(true);
      setSheetOpen(true);
      return;
    }
    navigateCheckout(choice);
  };

  const editLine = (line: CartLine) => {
    const item = menu?.sections.flatMap((s) => s.items).find((i) => i.orderCode === line.orderCode);
    if (!item || itemSoldOut(item)) return;
    setDrawerOpen(false);
    setEditingLine(line);
    setSelectedItem(item);
  };

  const scrollToSection = (idx: number) => {
    setActiveSection(idx);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  const availability = branch?.availability;
  // Footer contact link only ("Message the shop") — never an ordering
  // path. Orders are placed on this page first; WhatsApp then carries
  // the placed order's message. Hidden when no usable number.
  // PS-06: same branch-then-store rule as the order handoff — a shop
  // whose number lives only on the store still shows contact WhatsApp.
  const whatsAppHref = whatsAppLink(
    orderWhatsAppNumber(branch?.whatsAppNumber, profile.whatsAppNumber),
  );
  // PS-02: showHours=false hides clock times everywhere, including the
  // closed banner, cart-drawer reason and order-type sheet. Functional
  // "Closed now" stays; the opening time does not.
  const closedText = theme.showHours ? closedReason(branch) : "Closed now";
  const displayOptions = theme.showHours
    ? options
    : options.map((o) => (o.reason ? { ...o, reason: "Closed now" } : o));
  const noOnlineOrdering = !closed && options.length === 0;
  const phone = branch?.phone ?? null;
  const area = areaOf(branch);

  const soldOutKeys = new Set(
    (menu?.sections.flatMap((s) => s.items) ?? [])
      .filter((i) => itemSoldOut(i))
      .map((i) => i.orderCode),
  );
  // Sold-out lines are flagged immediately, choice or no choice
  // (browse-first makes no-choice a normal state; a returning cart must
  // not hide a sold-out line until checkout). Channel-specific
  // unavailability still needs a chosen type's menu.
  const unavailable =
    menu && !menuLoading
      ? choice
        ? unavailableLines(cart.lines, menu)
        : cart.lines.filter((l) => soldOutKeys.has(l.orderCode))
      : [];
  const unavailableReasons = new Map(
    unavailable.map((l) => [
      l.key,
      soldOutKeys.has(l.orderCode)
        ? "Finished — please remove this item"
        : `Not available for ${choice ? choiceLabel(choice) : "this order type"}`,
    ]),
  );
  const checkoutBlockedReason = closed
    ? `${closedText}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0
        ? unavailable.some((l) => soldOutKeys.has(l.orderCode))
          ? `Remove the finished ${unavailable.length === 1 ? "item" : "items"} from your order to continue.`
          : `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choice ? choiceLabel(choice) : "this order type"}, or switch the order type.`
        : null;
  const addDisabledReason = closed
    ? "Closed now"
    : menuUpdating
      ? "Updating menu…"
      : noOnlineOrdering
        ? "Call the shop to order"
        : null;

  const plainQtyByCode = new Map<string, number>();
  for (const line of cart.lines) {
    if (!line.variantOrderCode && line.modifiers.length === 0 && !line.notes) {
      plainQtyByCode.set(line.orderCode, (plainQtyByCode.get(line.orderCode) ?? 0) + line.quantity);
    }
  }
  const setPlainQty = (item: PublicMenuItem, qty: number) => {
    const line = cart.lines.find((l) => l.orderCode === item.orderCode && !l.variantOrderCode && l.modifiers.length === 0 && !l.notes);
    if (line) cart.setQty(line.key, qty);
  };

  // One open/closed sentence (shopInfo) for the ordering strip and the
  // hours card; clock times drop out when the owner hid hours (PS-02).
  const statusLine = statusLineOf(branch, theme.showHours);

  const deliveryFact = branch?.channels?.delivery && branch.deliveryFeeAmount != null
    ? branch.deliveryFeeAmount === 0
      ? "Free delivery"
      : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}`
    : null;

  const branchesBlock = profile.branches.length > 1 ? (
    <nav aria-label="Branches" className="mt-3 border-t border-line pt-3">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink">
        <MapPin className="h-4 w-4 text-brand" aria-hidden /> Pick your nearest branch
      </p>
      <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
        {profile.branches.map((b) => (
          <Link key={b.code} to={`/s/${slug}/b/${b.code}`} className={cn(
            "flex min-h-touchlg shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-bold transition active:scale-95",
            b.code === branch?.code ? "border-brand bg-brand-soft text-brand" : "border-line bg-warm text-ink hover:border-strong",
          )}>
            {b.code === branch?.code ? <Check className="h-4 w-4" aria-hidden /> : null}
            <OpenDot availability={b.availability} />
            {branchLabel(b)}
            {b.availability ? <span className="sr-only">{b.availability.isOpen ? "(open now)" : "(closed now)"}</span> : null}
          </Link>
        ))}
      </div>
    </nav>
  ) : null;

  const infoCards: Record<string, React.ReactNode> = {
    branches: theme.showBranches && profile.branches.length > 1 ? (
      <div data-section="branches" className="sf-info-card rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line">
        <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Our branches</h2>
        <ul className="space-y-2">
          {profile.branches.map((b) => (
            <li key={b.code}>
              <Link to={`/s/${slug}/b/${b.code}`} className="flex min-h-touchlg items-start gap-2 py-1 font-semibold text-brand">
                <OpenDot availability={b.availability} className="mt-2" />
                <span>
                  {branchLabel(b)}
                  {b.availability ? <span className="ms-2 text-sm font-medium text-muted">{b.availability.isOpen ? "Open now" : "Closed now"}</span> : null}
                  {fullAddress(b) ? <span className="block text-sm font-medium text-muted">{fullAddress(b)}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    ) : null,
    hours: theme.showHours && branch ? (
        <div id="hours" data-section="hours" className="sf-info-card scroll-mt-[9.5rem] rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line">
          <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Opening hours</h2>
          {statusLine ? <p className="flex items-center gap-2 text-base text-ink"><Clock className="h-5 w-5 text-brand" aria-hidden /> {statusLine}</p> : null}
          {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
            <p className="mt-1 text-base text-muted">Today: {availability.todayIntervals.map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`).join(", ")}</p>
          ) : null}
          {(() => {
            const weekly = weeklyHoursOf(branch, formatIntervalTime);
            return weekly ? (
              <table className="mt-3 w-full text-base">
                <caption className="sr-only">Opening hours for the whole week</caption>
                <tbody>
                  {weekly.map((row) => (
                    <tr key={row.dayLabel} className={row.isToday ? "font-extrabold text-ink" : "text-muted"}>
                      <th scope="row" className="py-1 pe-3 text-start font-semibold">
                        {row.dayLabel}{row.isToday ? " (today)" : ""}
                      </th>
                      <td className="py-1 text-end">{row.hoursLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null;
          })()}
          {branch.channels?.dineIn ? (
            <p className="mt-2 flex items-center gap-2 text-base text-ink"><QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden /> Eating here? Scan the QR code on your table to order.</p>
          ) : null}
        </div>
    ) : null,
    contact: (
      <div id="visit" data-section="contact" className="sf-info-card scroll-mt-[9.5rem] rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line sm:col-span-2">
        <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Find us</h2>
        {fullAddress(branch) ? (
          <p className="flex items-start gap-2 text-base text-ink"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden /><span>{fullAddress(branch)}{branch?.address?.landmark ? <span className="block text-sm text-muted">Near {branch.address.landmark}</span> : null}</span></p>
        ) : null}
        {branch?.channels?.delivery ? (
          <p className="mt-2 text-base text-muted">{branch.deliveryFeeAmount != null ? (branch.deliveryFeeAmount === 0 ? "Delivery is free." : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}.`) : null}{branch.deliveryRadiusKm != null ? ` We deliver within ${branch.deliveryRadiusKm} km.` : null}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          <CallLink phone={phone} iconClassName="h-5 w-5" className="flex-1 flex min-h-touchlg items-center justify-center gap-2 rounded-full border border-strong bg-white px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95" />
          {whatsAppHref ? (
            <a href={whatsAppHref} target="_blank" rel="noreferrer" className="flex-1 flex min-h-touchlg items-center justify-center gap-2 rounded-full border border-strong bg-white px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95">
              <MessageCircle className="h-5 w-5" aria-hidden /> WhatsApp us
            </a>
          ) : null}
        </div>
        {whatsAppHref ? <p className="mt-2 text-sm text-muted">WhatsApp is for questions — orders are placed here on this page.</p> : null}
        {profile.websiteUrl && /^https?:\/\//i.test(profile.websiteUrl) ? (
          <p className="mt-3 text-base">
            <a href={profile.websiteUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-touchlg items-center font-extrabold text-brand underline">
              Visit our website
            </a>
          </p>
        ) : null}
      </div>
    ),
    about: theme.showAbout && (profile.descriptionFull || profile.descriptionShort) ? (
        <div id="about" data-section="about" className="sf-info-card scroll-mt-[9.5rem] rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line sm:col-span-3">
          <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">About us</h2>
          <p className="whitespace-pre-line text-base text-ink">{profile.descriptionFull || profile.descriptionShort}</p>
        </div>
    ) : null,
  };
  // H4: true section order — cards before "menu" in the chosen order render
  // before the menu, cards after it render after, each group in order.
  const menuIndex = sectionOrder.indexOf("menu");
  const infoKeysBefore = sectionOrder.filter((k, i) => k !== "menu" && (menuIndex === -1 || i < menuIndex) && infoCards[k]);
  const infoKeysAfter = sectionOrder.filter((k, i) => k !== "menu" && menuIndex !== -1 && i > menuIndex && infoCards[k]);
  // Gloria order tail: delivery facts + how ordering works sit directly
  // before Contact/footer, whatever order the owner chose for the rest.
  // The explainer tells the truth for the shop's CURRENT state: channel
  // booleans are entitled + configured + open-now composed server-side,
  // so a closed shop cannot be told apart from "not offered" — closed
  // wording stays state-neutral and promises no channel. The WhatsApp
  // sentence appears only when WhatsApp ordering is actually available
  // (channel on AND a usable number); otherwise the order simply goes
  // to the shop from this page, and the copy says exactly that.
  const canOrderDelivery = !closed && !!branch?.channels?.delivery;
  const canOrderPickup = !closed && !!branch?.channels?.takeaway;
  const whatsAppOrderingAvailable =
    !!branch?.channels?.whatsAppOrdering &&
    hasOrderWhatsApp(branch?.whatsAppNumber, profile.whatsAppNumber);
  const whatsAppStep = whatsAppOrderingAvailable
    ? ", then WhatsApp opens with your order message — press Send there so the shop also gets it on WhatsApp. Nothing is sent until you press Send."
    : ". Your order goes straight to the shop from this page.";
  const howStep = (n: number, body: React.ReactNode) => (
    <li className="flex gap-2.5">
      <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-deep">{n}</span>
      <span>{body}</span>
    </li>
  );
  const howOrderingWorks = profile.digitalMenuEnabled ? (
    <div data-section="how" className="sf-info-card rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line sm:col-span-2 lg:col-span-3">
      <h2 className="mb-3 text-lg font-extrabold tracking-tight text-ink">How ordering works</h2>
      {closed ? (
        <>
          <p className="mb-3 text-base font-semibold text-ink">
            {closedText}. You can look at the menu now and order here when we open.
          </p>
          <ol className="grid gap-3 text-base text-ink sm:grid-cols-3">
            {howStep(1, <>Look at the menu and pick the food you like.</>)}
            {howStep(2, <>When we open, write your name and mobile number and place the order here on this page.</>)}
            {howStep(3, <>Pay cash — to the rider if we bring your order, or at the counter if you collect it. No online payment.</>)}
          </ol>
        </>
      ) : !canOrderDelivery && !canOrderPickup ? (
        <p className="text-base text-ink">
          This shop does not take online orders for delivery or pickup. Please call the shop to order.
        </p>
      ) : (
        <>
          <ol className="grid gap-3 text-base text-ink sm:grid-cols-3">
            {howStep(1, <>Pick your food from the menu and tap <strong>Add</strong>.</>)}
            {howStep(
              2,
              canOrderDelivery && canOrderPickup ? (
                <>Choose <strong>Delivery</strong> or <strong>Pickup</strong>, write your name and mobile number, and place the order here.</>
              ) : canOrderDelivery ? (
                <>Write your name, mobile number and address, and place the order here. We deliver to you — there is no pickup from this shop.</>
              ) : (
                <>Write your name and mobile number, and place the order here. You collect it from the shop — we do not deliver.</>
              ),
            )}
            {howStep(
              3,
              <>
                {canOrderDelivery && !canOrderPickup
                  ? "Pay cash when your order arrives"
                  : canOrderPickup && !canOrderDelivery
                    ? "Pay cash at the counter when you collect"
                    : "Pay cash — to the rider on delivery, or at the counter on pickup"}
                {whatsAppStep}
              </>,
            )}
          </ol>
          {canOrderDelivery ? (
            <p className="mt-4 flex items-start gap-2 text-base text-muted">
              <Bike className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden />
              <span>
                {branch!.deliveryFeeAmount != null ? (branch!.deliveryFeeAmount === 0 ? "Delivery is free." : `Delivery fee ${money(branch!.deliveryFeeAmount, shopCurrency)}.`) : "Delivery is available."}
                {branch!.deliveryRadiusKm != null ? ` We deliver within ${branch!.deliveryRadiusKm} km of ${branch!.name}.` : ""}
                {" "}<Banknote className="inline h-4 w-4" aria-hidden /> Cash on delivery — no online payment.
              </span>
            </p>
          ) : (
            <p className="mt-4 flex items-start gap-2 text-base text-muted">
              <ShoppingBag className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden />
              <span>Pickup from {branch!.name}{area ? `, ${area}` : ""}. Pay cash at the counter.</span>
            </p>
          )}
        </>
      )}
      {/* R-03: the table-QR hint lives here whenever dine-in is on, so
          single-branch + hours-hidden shops still tell seated guests
          how to order (the strip/hours copies are conditional). */}
      {branch?.channels?.dineIn ? (
        <p className="mt-4 flex items-center gap-2 text-base text-muted">
          <QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden />
          Eating here? Scan the QR code on your table to order.
        </p>
      ) : null}
    </div>
  ) : null;
  const renderInfo = (keys: string[]) => {
    const withHow = keys.includes("contact") && howOrderingWorks
      ? [...keys.slice(0, keys.indexOf("contact")), "how", ...keys.slice(keys.indexOf("contact"))]
      : keys;
    return withHow.length === 0 ? null : (
      <section aria-label="Shop information" className="grid gap-3 pt-10 sm:grid-cols-2 lg:grid-cols-3">
        {withHow.map((k) => (
          <div key={k} className="contents">{k === "how" ? howOrderingWorks : infoCards[k]}</div>
        ))}
      </section>
    );
  };

  const groupNav = (menu?.sections ?? []).map((s, idx) => ({ idx, name: s.name ?? "Menu", count: s.items.length }));

  return (
    <main id="top" className="sf-root w-full" data-template={theme.template} style={themeCssVars(theme) as CSSProperties}>
      <ShopBar profile={profile} phone={phone} cartCount={cart.count} onCart={() => setDrawerOpen(true)} showAbout={!!infoCards.about} showMenu={profile.digitalMenuEnabled} />
      <ShopHero profile={profile} branch={branch} showCover={theme.showCover} showHours={theme.showHours} template={theme.template} phone={phone} />
      <div className="sf-content lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-6">
       <div className="min-w-0">
        {/* Slim ordering strip: branch + open state + delivery facts.
            The order-type choice itself lives ONCE, in the sticky
            Delivery|Pickup control at the menu top (browse-first: no
            popup blocks the menu; the sheet prompts only at checkout
            when no choice exists). Branch picker and delivery facts
            stay reachable here, so removing the duplicate card loses
            nothing. Single-branch shops skip the strip entirely: the
            hero already carries branch + status, and delivery facts
            live in How ordering works / the cart rail / checkout. */}
        {branchesBlock ? (
          <section aria-label="Ordering and location" className="sf-info-panel mb-5">
            {branch ? (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-bold text-ink">
                <OpenDot availability={availability} />
                {branch.name}{area ? ` · ${area}` : ""}
                {statusLine ? <span className="font-semibold text-muted">· {statusLine}</span> : null}
              </p>
            ) : null}
            {deliveryFact && choice === "delivery" ? <p className="mt-1 text-sm text-muted">{deliveryFact}</p> : null}
            {branch?.channels?.dineIn ? <p className="mt-1 flex items-center gap-1.5 text-sm text-muted"><QrCode className="h-4 w-4 shrink-0" aria-hidden /> Eating here? Scan the QR code on your table to order.</p> : null}
            {branchesBlock}
          </section>
        ) : null}

        {infoKeysBefore.length ? renderInfo(infoKeysBefore) : null}
        <section id="menu" aria-labelledby="menu-title" className="sf-menu-section">
          <div className="mb-4">
            <p className="section-kicker">Made here, ordered here</p><h2 id="menu-title" className="sf-section-title">The menu</h2>
          </div>
          {/* Browse-first: order type is a sticky segmented control at
              the menu top, synced with checkout.
              Nothing blocks browsing before a choice exists. */}
          <div className="sf-menu-sticky">
            {options.length > 0 && profile.digitalMenuEnabled ? (
              <OrderTypeSegmented options={displayOptions} current={choice} onChoose={choose} />
            ) : null}
            <CategoryTabs tabs={groupNav} activeSection={activeSection} onSelect={scrollToSection} />
          </div>
          {closed ? <p role="status" className="sf-info-panel mb-4 flex items-center gap-2"><Clock className="h-5 w-5 text-warning" aria-hidden />{closedText}. Browse now and order when we open.</p> : null}
          {noOnlineOrdering && profile.digitalMenuEnabled ? <p role="status" className="sf-info-panel mb-4">This shop does not take online orders for delivery or pickup. Please call the shop to order.</p> : null}
          {unavailable.length > 0 ? <div role="alert" className="sf-info-panel mb-4 border-danger/40"><p className="font-bold">{unavailable.map((l) => `${l.name} (${soldOutKeys.has(l.orderCode) ? "finished" : `not available for ${choice ? choiceLabel(choice) : "this order type"}`})`).join(", ")}. Please remove {unavailable.length === 1 ? "it" : "them"}{choice && unavailable.some((l) => !soldOutKeys.has(l.orderCode)) ? " or switch the order type" : ""} — nothing was removed for you.</p><div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" className="min-h-touchlg" onClick={() => setDrawerOpen(true)}>Review your order</Button>{choice ? <Button variant="outline" className="min-h-touchlg" onClick={() => setSheetOpen(true)}>Change order type</Button> : null}</div></div> : null}
          {(menuLoading || menuUpdating) && choice ? <p role="status" className="mb-3 text-sm font-semibold text-muted">Updating menu for {choiceLabel(choice)}…</p> : null}
          {profile.digitalMenuEnabled && totalItems > 8 ? <div className="relative my-4"><Search className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the menu" className="min-h-12 rounded-full ps-12 pe-12 text-base" aria-label="Search the menu" />{search ? <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute end-1 top-1/2 flex min-h-touchlg min-w-touchlg -translate-y-1/2 items-center justify-center rounded-full text-muted"><X className="h-5 w-5" aria-hidden /></button> : null}</div> : null}
          {search.trim() ? <p role="status" className="mb-3 text-sm text-muted">{filteredSections.reduce((n, f) => n + f.section.items.length, 0)} foods found for “{search.trim()}”</p> : null}
          {!profile.digitalMenuEnabled ? <div className="sf-info-panel my-5"><p>This shop takes orders by phone.</p><CallLink phone={phone} className="sf-add-button mt-4">Call the shop</CallLink></div> : menuLoading && !menu ? <div role="status" aria-label="Loading menu"><MenuSkeleton /></div> : menuMissing || (menuError && !menu) ? <div className="sf-info-panel my-5"><p>The menu is not ready yet. Please call the restaurant.</p><CallLink phone={phone} className="sf-add-button mt-4">Call the shop</CallLink></div> : menu ? filteredSections.length === 0 ? <div className="py-10 text-center"><p className="text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>{search ? <Button variant="outline" className="mt-4 min-h-touchlg" onClick={() => setSearch("")}>See all food</Button> : null}</div> : filteredSections.map(({ section, idx }) => <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className="sf-menu-section"><h3 className="sf-section-title">{section.name ?? "Menu"}</h3><div className="sf-menu-list">{section.items.map((item) => <ItemCard key={item.orderCode} item={item} plainQty={plainQtyByCode.get(item.orderCode) ?? 0} disabledReason={addDisabledReason} onSelect={setSelectedItem} onQuickAdd={(it) => cart.add(buildCartLine(it, { quantity: 1 }))} onPlainQty={setPlainQty} />)}</div></section>) : null}
        </section>
        {infoKeysAfter.length ? renderInfo(infoKeysAfter) : null}
       </div>
       {/* Desktop cart rail (>=lg): persistent, same cart state. Mobile
           keeps the sticky cart bar + drawer below. */}
       <aside className="sticky top-[84px] mt-6 hidden max-h-[calc(100dvh-100px)] overflow-y-auto pb-2 lg:mt-0 lg:block" aria-label="Order summary">
         <CartRail
           lines={cart.lines}
           choice={choice}
           deliveryFee={branch?.deliveryFeeAmount ?? null}
           taxRatePercent={profile.taxRatePercent ?? 0}
           serviceChargeRatePercent={profile.serviceChargeRatePercent ?? 0}
           currency={shopCurrency}
           unavailableKeys={new Set(unavailable.map((l) => l.key))}
           unavailableReasons={unavailableReasons}
           checkoutBlockedReason={checkoutBlockedReason}
           onSetQty={cart.setQty}
           onRemove={cart.remove}
           onEdit={editLine}
           onCheckout={goCheckout}
         />
       </aside>
      </div>
      {/* Footer carries identity only — address, hours and phone live
          once, in the Find us / Opening hours cards above. */}
      <footer className="sf-site-footer mt-10 border-t border-line px-4 py-7 text-center text-sm text-muted">
        <p className="text-base font-extrabold text-ink">{profile.name}</p>
        <p className="mt-1">Order directly from the restaurant · Powered by Dastarkhwan</p>
      </footer>
      <OrderTypeSheet open={sheetOpen} shopName={profile.name} options={displayOptions} current={choice} dineInHint={!!branch?.channels?.dineIn} onChoose={choose} onJustBrowse={() => { setSheetOpen(false); setPendingCheckout(false); }} onClose={() => { setSheetOpen(false); setPendingCheckout(false); }} />
      <ItemSheet item={selectedItem} open={selectedItem !== null} onClose={() => { setSelectedItem(null); setEditingLine(null); }} disabledReason={addDisabledReason} initialLine={editingLine} onAdd={(line) => { if (editingLine) cart.replace(replaceCartLine(cart.lines, editingLine.key, line)); else cart.add(line); setEditingLine(null); }} />
      <div className="lg:hidden">
        <CartBar count={cart.count} total={cart.displayTotal} currency={shopCurrency} onView={() => setDrawerOpen(true)} />
      </div>
      <CartDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} lines={cart.lines} unavailableKeys={new Set(unavailable.map((l) => l.key))} unavailableReasons={unavailableReasons} onSetQty={cart.setQty} onRemove={cart.remove} onEdit={editLine} checkoutBlockedReason={checkoutBlockedReason} onCheckout={goCheckout} checkoutLabel="Continue to checkout" />
    </main>
  );
}

export default function StorefrontPage() {
  const { slug = "", branchCode } = useParams<{ slug: string; branchCode?: string }>();
  const profileQuery = useQuery({ queryKey: ["public", "profile", slug], queryFn: () => getProfile(slug) });
  const profile = profileQuery.data;

  useEffect(() => {
    if (!profile) return;
    return applyShareMeta({
      title: `${profile.name} — order online`,
      description: profile.descriptionShort?.trim() || profile.descriptionFull?.trim() || `See the menu and order from ${profile.name}.`,
      imageUrl: profile.coverUrl || profile.logoUrl,
    });
  }, [profile]);

  const { branch, unknownBranch } = useMemo(() => (profile ? resolveBranch(profile.branches, branchCode) : { branch: undefined, unknownBranch: false }), [profile, branchCode]);

  if (profileQuery.isLoading) return <StorefrontSkeleton />;
  if (profileQuery.isError || !profile) {
    return <main className="mx-auto max-w-3xl p-4"><ErrorState message="We could not find this shop." onRetry={() => void profileQuery.refetch()} /></main>;
  }
  if (unknownBranch) {
    return (
      <main className="sf-root sf-journey mx-auto max-w-3xl p-4" style={themeCssVars(sanitizeConfig(profile.theme)) as CSSProperties}>
        <div role="alert" className="sf-info-panel text-center">
          <h1 className="mb-2 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-base text-ink">We could not find this branch. The link may be old — please pick a branch from the shop page.</p>
          <Link to={`/s/${slug}`} className="mt-4 inline-block"><Button className="min-h-touchlg">Go to the shop page</Button></Link>
        </div>
      </main>
    );
  }

  return (
    <CartProvider slug={slug} branchCode={effectiveBranchCode(profile, branchCode)}>
      <StorefrontInner slug={slug} _branchCode={branchCode} profile={profile} branch={branch} _unknownBranch={unknownBranch} />
    </CartProvider>
  );
}

function effectiveBranchCode(profile: StoreProfile, branchCode: string | undefined): string | null {
  return profile
    ? branchCode
      ? (profile.branches.find((b) => b.code === branchCode)?.code ?? branchCode)
      : (profile.branches.find((b) => b.isMain)?.code ?? profile.branches[0]?.code ?? null)
    : (branchCode ?? null);
}

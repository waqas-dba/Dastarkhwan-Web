import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Bike,
  Check,
  Clock,
  MapPin,
  MessageCircle,
  QrCode,
  Search,
  ShoppingBag,
  ShoppingBasket,
  UtensilsCrossed,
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
import { buildCartLine, CartProvider, useCart } from "./cart";
import {
  CartBar,
  CartDrawer,
  CartLinesList,
  ItemCard,
  ItemSheet,
  OrderTypePill,
  OrderTypeSheet,
} from "./components";
import { CategoryTabs } from "./CategoryTabs";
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
  type OrderChoice,
} from "./orderType";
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
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";
import { orderedSections, sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";

/* ── Loading skeletons (mirror the real layout so data causes ~zero shift) ── */

function ItemRowSkeleton() {
  return (
    <div aria-hidden className="flex gap-3 rounded-[20px] bg-surface p-3 shadow-card sm:flex-col sm:p-0">
      <div className="min-w-0 flex-1 sm:order-2 sm:p-4">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="mt-1 h-5 w-full" />
        <Skeleton className="mt-1 h-5 w-4/5" />
        <Skeleton className="mt-3 h-8 w-40" />
      </div>
      <Skeleton className="aspect-square w-[116px] shrink-0 rounded-2xl sm:order-1 sm:aspect-[16/10] sm:w-full sm:rounded-none" />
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
          <div className="grid gap-3 sm:grid-cols-2">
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
    <main className="w-full pb-28 lg:pb-16" role="status" aria-label="Loading">
      <Skeleton className="h-14 w-full rounded-none" />
      <Skeleton className="h-[264px] w-full rounded-none sm:h-[320px]" />
      <div className="mx-auto w-full max-w-6xl px-4">
        <div className="relative z-10 mx-auto -mt-10 h-[104px] w-full max-w-3xl rounded-[24px] bg-surface shadow-pop ring-1 ring-line">
          <Skeleton className="h-10 w-32 rounded-full" />
          <Skeleton className="mt-3 h-8 w-1/2" />
        </div>
        <div className="pt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
          <MenuSkeleton />
          <div aria-hidden className="hidden lg:block">
            <Skeleton className="h-64 w-full rounded-[24px]" />
          </div>
        </div>
      </div>
    </main>
  );
}

/** A white information card used by the hours / contact / about / branches
 *  sections. */
function InfoCard({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line", className)}>
      <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">{title}</h2>
      {children}
    </div>
  );
}

/** Inner component: needs a CartProvider ancestor (useCart) and does the menu
 *  and order-type logic. */
function StorefrontInner({
  slug,
  profile,
  branch,
}: {
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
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
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);

  useEffect(() => {
    if (!branch) return;
    setStoredChoice(loadChoice(slug, branch.code));
    setChoiceLoadedFor(branch.code);
    setSheetOpen(null);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const choice = choiceStillValid(storedChoice, branch) ? storedChoice : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  const choiceReady = !!branch && choiceLoadedFor === branch.code;
  const autoOpenSheet = choiceReady && !!profile.digitalMenuEnabled && !choice && options.length > 0;
  const showSheet = sheetOpen ?? autoOpenSheet;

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
      .map((section, idx) => ({
        idx,
        section: q
          ? {
              ...section,
              items: section.items.filter(
                (item) =>
                  item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q),
              ),
            }
          : section,
      }))
      .filter(({ section }) => section.items.length > 0);
  }, [menu, search]);

  // The tab for the section being read follows the scroll position.
  const sectionIds = filteredSections.map(({ idx }) => idx).join(",");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !sectionIds) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(Number(entry.target.id.replace("menu-section-", "")));
        }
      },
      { rootMargin: "-120px 0px -65% 0px" },
    );
    for (const id of sectionIds.split(",")) {
      const el = document.getElementById(`menu-section-${id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sectionIds]);

  const choose = (next: OrderChoice) => {
    setStoredChoice(next);
    if (branch) saveChoice(slug, branch.code, next);
    setSheetOpen(false);
  };

  const goCheckout = () => {
    setDrawerOpen(false);
    const params = new URLSearchParams();
    if (branch?.code) params.set("branch", branch.code);
    if (choice) params.set("type", choice);
    const qs = params.toString();
    navigate(`/s/${slug}/checkout${qs ? `?${qs}` : ""}`);
  };

  const scrollToSection = (idx: number) => {
    setActiveSection(idx);
    document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const availability = branch?.availability;
  // "Message the shop" is a contact link only — never an ordering path.
  // Orders are placed on this page first; WhatsApp then carries the placed
  // order's message. Hidden when there is no usable number.
  const whatsAppHref = whatsAppLink(branch?.whatsAppNumber ?? null);
  const noOnlineOrdering = !closed && options.length === 0;
  const phone = branch?.phone ?? null;
  const statusLine = statusLineOf(branch);

  const unavailable = choice && menu && !menuLoading ? unavailableLines(cart.lines, menu) : [];
  const checkoutBlockedReason = closed
    ? `${closedReason(branch)}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0
        ? `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choice ? choiceLabel(choice) : "this order type"}, or switch the order type.`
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

  // Delivery facts come from the branch, once, and are reused by the order
  // choice and the "Find us" card.
  const deliveryOn = !!branch?.channels?.delivery;
  const deliveryFee =
    deliveryOn && branch?.deliveryFeeAmount != null
      ? branch.deliveryFeeAmount === 0
        ? "Free delivery"
        : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}`
      : null;
  const deliveryRadius =
    deliveryOn && branch?.deliveryRadiusKm != null ? `We deliver within ${branch.deliveryRadiusKm} km` : null;

  const branchesBlock =
    profile.branches.length > 1 ? (
      <nav aria-label="Branches" className="mt-3 border-t border-line pt-3">
        <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink">
          <MapPin className="h-4 w-4 text-brand" aria-hidden /> Pick your nearest branch
        </p>
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          {profile.branches.map((b) => (
            <Link
              key={b.code}
              to={`/s/${slug}/b/${b.code}`}
              className={cn(
                "flex min-h-touch shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-bold transition active:scale-95",
                b.code === branch?.code
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-line bg-warm text-ink hover:border-strong",
              )}
            >
              {b.code === branch?.code ? <Check className="h-4 w-4" aria-hidden /> : null}
              <OpenDot open={!!b.availability?.isOpen} />
              {branchLabel(b)}
              <span className="sr-only">{b.availability?.isOpen ? "(open now)" : "(closed now)"}</span>
            </Link>
          ))}
        </div>
      </nav>
    ) : null;

  const infoCards: Record<string, ReactNode> = {
    branches:
      theme.showBranches && profile.branches.length > 1 ? (
        <InfoCard title="Our branches">
          <ul className="space-y-3">
            {profile.branches.map((b) => (
              <li key={b.code}>
                <Link to={`/s/${slug}/b/${b.code}`} className="flex min-h-touch items-center gap-2 font-semibold text-brand">
                  <OpenDot open={!!b.availability?.isOpen} />
                  {b.name}
                  <span className="text-sm font-medium text-muted">
                    {b.availability?.isOpen ? "Open now" : "Closed now"}
                  </span>
                </Link>
                {fullAddress(b) ? <p className="ps-4 text-sm text-muted">{fullAddress(b)}</p> : null}
              </li>
            ))}
          </ul>
        </InfoCard>
      ) : null,
    hours:
      theme.showHours && branch ? (
        <InfoCard title="Opening hours">
          {statusLine ? (
            <p className="flex items-center gap-2 text-base text-ink">
              <Clock className="h-5 w-5 text-brand" aria-hidden /> {statusLine}
            </p>
          ) : null}
          {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
            <p className="mt-1 text-base text-muted">
              Today:{" "}
              {availability.todayIntervals
                .map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`)
                .join(", ")}
            </p>
          ) : null}
          {branch.channels?.dineIn ? (
            <p className="mt-2 flex items-center gap-2 text-base text-ink">
              <QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden /> Eating here? Scan the QR code on your table to order.
            </p>
          ) : null}
        </InfoCard>
      ) : null,
    contact: (
      <InfoCard title="Find us" className="sm:col-span-2">
        {fullAddress(branch) ? (
          <p className="flex items-start gap-2 text-base text-ink">
            <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden />
            <span>
              {fullAddress(branch)}
              {branch?.address?.landmark ? (
                <span className="block text-sm text-muted">Near {branch.address.landmark}</span>
              ) : null}
            </span>
          </p>
        ) : null}
        {deliveryFee || deliveryRadius ? (
          <p className="mt-2 text-base text-muted">{[deliveryFee, deliveryRadius].filter(Boolean).join(" · ")}</p>
        ) : null}
        {phone || whatsAppHref ? (
          <div className="mt-5 flex flex-wrap gap-2">
            {phone ? <CallLink phone={phone} className="flex-1" /> : null}
            {whatsAppHref ? (
              <a
                href={whatsAppHref}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-touch flex-1 items-center justify-center gap-2 rounded-full bg-brand px-4 py-2.5 text-base font-extrabold text-white shadow-card transition active:scale-95"
              >
                <MessageCircle className="h-5 w-5" aria-hidden /> Message the shop
              </a>
            ) : null}
          </div>
        ) : null}
        {profile.websiteUrl && /^https?:\/\//i.test(profile.websiteUrl) ? (
          <p className="mt-3 text-base">
            <a href={profile.websiteUrl} target="_blank" rel="noreferrer" className="font-extrabold text-brand underline">
              Visit our website
            </a>
          </p>
        ) : null}
      </InfoCard>
    ),
    about:
      theme.showAbout && profile.descriptionFull ? (
        <InfoCard title="About us" className="sm:col-span-3">
          <p className="whitespace-pre-line text-base text-ink">{profile.descriptionFull}</p>
        </InfoCard>
      ) : null,
  };
  // True section order: cards before "menu" in the chosen order render before
  // the menu, cards after it render after, each group in order.
  const menuIndex = sectionOrder.indexOf("menu");
  const infoKeysBefore = sectionOrder.filter(
    (k, i) => k !== "menu" && (menuIndex === -1 || i < menuIndex) && infoCards[k],
  );
  const infoKeysAfter = sectionOrder.filter(
    (k, i) => k !== "menu" && menuIndex !== -1 && i > menuIndex && infoCards[k],
  );
  const renderInfo = (keys: string[]) =>
    keys.length === 0 ? null : (
      <div className="mx-auto w-full max-w-6xl px-4">
        <section aria-label="Shop information" className="grid gap-3 pt-10 sm:grid-cols-2 lg:grid-cols-3">
          {keys.map((k) => (
            <div key={k} className="contents">
              {infoCards[k]}
            </div>
          ))}
        </section>
      </div>
    );

  const tabs = (menu?.sections ?? []).map((s, idx) => ({ idx, name: s.name ?? "Menu", count: s.items.length }));
  const unavailableKeys = new Set(unavailable.map((l) => l.key));

  return (
    <main className="sf-root w-full pb-28 lg:pb-0" style={themeCssVars(theme) as CSSProperties}>
      <ShopBar profile={profile} phone={phone} cartCount={cart.count} onCart={() => setDrawerOpen(true)} />
      <ShopHero profile={profile} branch={branch} showCover={theme.showCover} modern={theme.template === "modern"} />

      <div className="mx-auto w-full max-w-6xl px-4">
        {(options.length > 0 && profile.digitalMenuEnabled) || branchesBlock ? (
          <section
            aria-label="How to order"
            className="relative z-10 mx-auto -mt-10 w-full max-w-3xl rounded-[28px] bg-surface p-5 shadow-pop ring-1 ring-line"
          >
            {options.length > 0 && profile.digitalMenuEnabled ? (
              <>
                <p className="mb-2.5 text-sm font-extrabold uppercase tracking-wide text-muted">
                  How do you want your food?
                </p>
                <div className="grid grid-cols-2 gap-3" role="group" aria-label="Order type">
                  {options.map((opt) => {
                    const selected = choice === opt.choice;
                    const Icon = opt.choice === "delivery" ? Bike : ShoppingBag;
                    return (
                      <button
                        key={opt.choice}
                        type="button"
                        disabled={!opt.available}
                        aria-pressed={selected}
                        onClick={() => choose(opt.choice)}
                        className={cn(
                          "flex min-h-[100px] flex-col items-center justify-center gap-2 rounded-[22px] border-2 px-3 py-3.5 text-start transition active:scale-[0.98]",
                          selected
                            ? "border-brand bg-brand-soft text-brand shadow-card"
                            : "border-line bg-white text-ink hover:border-strong",
                          !opt.available && "cursor-not-allowed opacity-50",
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-14 w-14 shrink-0 items-center justify-center rounded-full",
                            selected ? "bg-white text-brand" : "bg-brand-soft text-brand-deep",
                          )}
                        >
                          <Icon className="h-7 w-7" aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-lg font-extrabold leading-tight">
                            {choiceLabel(opt.choice)}
                            {selected ? <Check className="h-5 w-5" aria-hidden /> : null}
                          </span>
                          <span className="block text-[13px] font-semibold leading-tight">
                            {!opt.available
                              ? (opt.reason ?? "Not available now")
                              : opt.choice === "delivery"
                                ? (deliveryFee ?? "To your home")
                                : "Come and take it"}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
            {branchesBlock}
          </section>
        ) : null}
      </div>

      {renderInfo(infoKeysBefore)}

      <div className="mx-auto w-full max-w-6xl px-4 pt-2 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
        <div className="min-w-0">
          <div className="sticky top-14 z-30 -mx-4 bg-warm/80 px-4 py-2.5 backdrop-blur lg:mx-0 lg:px-0">
            <div className="flex items-center gap-2">
              <OrderTypePill choice={choice} onClick={() => setSheetOpen(true)} />
              <CategoryTabs tabs={tabs} active={activeSection} onSelect={scrollToSection} />
            </div>
          </div>

          {closed ? (
            <p
              role="status"
              className="mt-3 flex items-center gap-2.5 rounded-[20px] bg-ink px-4 py-3.5 text-base font-bold text-white shadow-card ring-1 ring-line"
            >
              <Clock className="h-5 w-5 shrink-0 text-accent" aria-hidden /> {closedReason(branch)}. You can see the menu now and order when we open.
            </p>
          ) : noOnlineOrdering && profile.digitalMenuEnabled ? (
            <p
              role="status"
              className="mt-3 rounded-[20px] bg-surface px-4 py-3.5 text-base font-bold text-ink shadow-card ring-1 ring-line"
            >
              This shop does not take online orders for delivery or pickup. Please call the shop to order.
            </p>
          ) : null}

          {unavailable.length > 0 && choice ? (
            <div role="alert" className="mt-3 rounded-[20px] border-2 border-danger/30 bg-danger/5 px-4 py-3.5">
              <p className="text-base font-bold text-ink">
                {unavailable.length === 1 ? "1 item" : `${unavailable.length} items`} in your order{" "}
                {unavailable.length === 1 ? "is" : "are"} not available for {choiceLabel(choice)}:{" "}
                {unavailable.map((l) => l.name).join(", ")}.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button variant="outline" className="rounded-full font-extrabold" onClick={() => setDrawerOpen(true)}>
                  View order
                </Button>
                <Button variant="outline" className="rounded-full font-extrabold" onClick={() => setSheetOpen(true)}>
                  Switch order type
                </Button>
              </div>
            </div>
          ) : null}

          {(menuLoading || menuUpdating) && choice ? (
            <p role="status" className="mt-2 text-sm font-semibold text-muted">
              Updating menu for {choiceLabel(choice)}…
            </p>
          ) : null}

          <div className="pt-3">
            {!profile.digitalMenuEnabled ? (
              <div className="rounded-[24px] border border-line bg-surface p-6 text-center shadow-card ring-1 ring-line">
                <p className="text-base text-ink">This shop takes orders by phone. Please call us to order.</p>
                {phone ? (
                  <div className="mt-5 flex flex-wrap gap-2">
                    <CallLink phone={phone} className="flex-1" />
                  </div>
                ) : null}
              </div>
            ) : menuLoading && !menu ? (
              <div role="status" aria-label="Loading…">
                <MenuSkeleton />
              </div>
            ) : menuMissing || (menuError && !menu) ? (
              <div className="rounded-[24px] border border-line bg-surface p-6 text-center shadow-card ring-1 ring-line">
                <p className="text-base text-ink">The menu is not ready yet. Please call the restaurant.</p>
                {phone ? (
                  <div className="mt-5 flex flex-wrap gap-2">
                    <CallLink phone={phone} className="flex-1" />
                  </div>
                ) : null}
              </div>
            ) : menu ? (
              <>
                {totalItems > 8 ? (
                  <div className="relative mb-3">
                    <Search
                      className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
                      aria-hidden
                    />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search food…"
                      className="min-h-[56px] rounded-full border-line bg-surface ps-12 pe-11 text-base shadow-card"
                      aria-label="Search food…"
                    />
                    {search ? (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        aria-label="Clear search"
                        className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-full text-muted"
                      >
                        <X className="h-5 w-5" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {search.trim() ? (
                  <p role="status" className="py-1 text-sm text-muted">
                    {filteredSections.reduce((n, f) => n + f.section.items.length, 0)} food found for “{search.trim()}”
                  </p>
                ) : null}
                {filteredSections.length === 0 ? (
                  <div className="py-10 text-center">
                    <p className="text-base text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>
                    {search ? (
                      <Button variant="outline" className="mt-4" onClick={() => setSearch("")}>
                        See all food
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  filteredSections.map(({ section, idx }) => (
                    <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className="scroll-mt-32 pt-8">
                      <h2 className="mb-4 flex items-center gap-2.5 text-2xl font-extrabold tracking-tight text-ink">
                        <span aria-hidden className="h-7 w-1.5 shrink-0 rounded-full bg-brand" />
                        {section.name ?? "Menu"}
                      </h2>
                      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
                        {section.items.map((item) => (
                          <ItemCard
                            key={item.orderCode}
                            item={item}
                            plainQty={plainQtyByCode.get(item.orderCode) ?? 0}
                            disabledReason={addDisabledReason}
                            onSelect={setSelectedItem}
                            onQuickAdd={(it) => cart.add(buildCartLine(it, { quantity: 1 }))}
                            onPlainQty={setPlainQty}
                          />
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </>
            ) : null}
          </div>
        </div>

        <aside
          aria-label="Your order"
          className="sticky top-32 hidden overflow-hidden rounded-[28px] bg-surface shadow-pop ring-1 ring-line lg:block"
        >
          <div className="bg-brand px-5 py-4 text-white">
            <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
              <ShoppingBasket className="h-5 w-5" aria-hidden /> Your order
            </h2>
            <p className="mt-0.5 text-sm font-medium text-white/85">
              {choice
                ? choice === "delivery"
                  ? "Delivery — we bring it to your home"
                  : "Pickup — you come and take it"
                : "Choose delivery or pickup to order"}
            </p>
          </div>
          <div className="p-5 pt-2">
            {cart.lines.length === 0 ? (
              <div className="py-8 text-center">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <UtensilsCrossed className="h-8 w-8" aria-hidden />
                </span>
                <p className="mt-3 text-base font-semibold text-muted">Your order is empty. Tap Add on any food you like.</p>
              </div>
            ) : (
              <>
                <CartLinesList
                  lines={cart.lines}
                  unavailableKeys={unavailableKeys}
                  onSetQty={cart.setQty}
                  onRemove={cart.remove}
                />
                <div className="flex items-center justify-between border-t-2 border-dashed border-line pt-3">
                  <span className="text-base font-bold text-ink">Food total</span>
                  <span className="text-2xl font-extrabold tracking-tight text-brand">
                    {money(cart.displayTotal, shopCurrency)}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted">The shop checks the prices and confirms your final total.</p>
                {checkoutBlockedReason ? (
                  <p role="alert" className="mt-2 text-sm font-bold text-danger">
                    {checkoutBlockedReason}
                  </p>
                ) : null}
                <Button
                  size="lg"
                  className="mt-4 min-h-[56px] w-full rounded-full text-lg font-extrabold shadow-card"
                  disabled={!!checkoutBlockedReason}
                  onClick={goCheckout}
                >
                  Place order <ArrowRight className="h-5 w-5" aria-hidden />
                </Button>
              </>
            )}
          </div>
        </aside>
      </div>

      {renderInfo(infoKeysAfter)}

      <footer className="mt-12 bg-brand text-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-8">
          <p className="text-2xl font-extrabold tracking-tight">{profile.name}</p>
          <p className="mt-6 border-t border-white/15 pt-4 text-sm font-medium text-white/70">
            Order directly from {profile.name} — powered by Dastarkhwan
          </p>
        </div>
      </footer>

      <OrderTypeSheet
        open={showSheet}
        shopName={profile.name}
        options={options}
        current={choice}
        deliveryFee={branch?.deliveryFeeAmount ?? undefined}
        dineInHint={!!branch?.channels?.dineIn}
        onChoose={choose}
        onJustBrowse={() => setSheetOpen(false)}
        onClose={() => setSheetOpen(false)}
      />
      <ItemSheet
        item={selectedItem}
        open={selectedItem !== null}
        onClose={() => setSelectedItem(null)}
        disabledReason={addDisabledReason}
        onAdd={(line) => cart.add(line)}
      />
      <div className="lg:hidden">
        <CartBar count={cart.count} total={cart.displayTotal} currency={shopCurrency} onView={() => setDrawerOpen(true)} />
      </div>
      <CartDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        lines={cart.lines}
        unavailableKeys={unavailableKeys}
        onSetQty={cart.setQty}
        onRemove={cart.remove}
        checkoutBlockedReason={checkoutBlockedReason}
        onCheckout={goCheckout}
        checkoutLabel="Place order"
      />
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
      description:
        profile.descriptionShort?.trim() ||
        profile.descriptionFull?.trim() ||
        `See the menu and order from ${profile.name}.`,
      imageUrl: profile.coverUrl || profile.logoUrl,
    });
  }, [profile]);

  const { branch, unknownBranch } = useMemo(
    () =>
      profile
        ? resolveBranch(profile.branches, branchCode)
        : { branch: undefined, unknownBranch: false },
    [profile, branchCode],
  );

  if (profileQuery.isLoading) return <StorefrontSkeleton />;
  if (profileQuery.isError || !profile) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <ErrorState message="We could not find this shop." onRetry={() => void profileQuery.refetch()} />
      </main>
    );
  }
  if (unknownBranch) {
    return (
      <main className="mx-auto max-w-3xl p-4">
        <div role="alert" className="rounded-[24px] border border-line bg-surface p-6 text-center shadow-card ring-1 ring-line">
          <h1 className="mb-2 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-base text-ink">
            We could not find this branch. The link may be old — please pick a branch from the shop page.
          </p>
          <Link to={`/s/${slug}`} className="mt-4 inline-block">
            <Button>Go to the shop page</Button>
          </Link>
        </div>
      </main>
    );
  }

  return (
    <CartProvider slug={slug} branchCode={effectiveBranchCode(profile, branchCode)}>
      <StorefrontInner slug={slug} profile={profile} branch={branch} />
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

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Bike,
  Check,
  ChevronDown,
  Clock,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  Search,
  ShoppingBag,
  ShoppingBasket,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { money } from "@/lib/format";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";
import { applyShareMeta } from "@/lib/shareMeta";
import { cn } from "@/lib/utils";
import { getMenu, getProfile, whatsAppLink } from "./api";
import { buildCartLine, CartProvider, useCart } from "./cart";import {
  CartBar,
  CartDrawer,
  ItemCard,
  ItemSheet,
  OrderTypeSheet,
} from "./components";
import {
  channelName,
  choiceLabel,
  choiceStillValid,
  closedReason,
  formatClock,
  isBranchClosed,
  loadChoice,
  orderOptions,
  resolveBranch,
  saveChoice,
  unavailableLines,
  type OrderChoice,
} from "./orderType";
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";
import { orderedSections, sanitizeConfig, themeCssVars } from "@/features/storefront-theme/theme";

function formatIntervalTime(raw: string | null | undefined): string {
  if (!raw) return "";
  if (raw.includes("T")) return formatClock(raw);
  const [h = "0", m = "00"] = raw.split(":");
  const hour = Number(h);
  if (Number.isNaN(hour)) return raw.slice(0, 5);
  const suffix = hour >= 12 ? "pm" : "am";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${m} ${suffix}`;
}

function branchLabel(branch: PublicBranch): string {
  const parts = [branch.address?.locality, branch.address?.city].filter(Boolean);
  return parts.length > 0 ? `${branch.name} · ${parts.join(", ")}` : branch.name;
}

function fullAddress(branch: PublicBranch | undefined): string {
  const a = branch?.address;
  if (!a) return "";
  return [a.building, a.street, a.locality, a.city, a.district, a.province, a.postalCode]
    .filter(Boolean)
    .join(", ");
}

/* ── Loading skeletons (mirror real layout so data causes ~zero CLS) ─────── */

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
    <main className="sf-root w-full" role="status" aria-label="Loading menu">
      <Skeleton className="h-[68px] w-full rounded-none" />
      <Skeleton className="h-[370px] w-full rounded-none sm:h-[460px]" />
      <div className="sf-content">
        <Skeleton className="h-20 w-full rounded-2xl" />
        <Skeleton className="mt-6 h-12 w-full rounded-full" />
        <MenuSkeleton />
      </div>
    </main>
  );
}

/** Sticky top bar: identity + call + basket, always reachable. */
function ShopBar({ profile, phone, cart, onCart }: { profile: StoreProfile; phone: string | null; cart: ReturnType<typeof useCart>; onCart: () => void }) {
  return (
    <header className="sf-site-header sticky top-0 z-40">
      <div className="mx-auto flex min-h-[68px] w-full max-w-7xl items-center gap-3 px-4 sm:px-7">
        {profile.logoUrl ? (
          <img src={profile.logoUrl} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl object-cover" />
        ) : (
          <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand text-lg font-extrabold text-white">
            {profile.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-base font-extrabold tracking-tight text-ink sm:text-lg">{profile.name}</span>
        <nav aria-label="Restaurant website" className="hidden items-center gap-5 text-sm font-bold text-muted md:flex">
          <a href="#menu" className="hover:text-brand">Menu</a>
          <a href="#visit" className="hover:text-brand">Visit us</a>
        </nav>
        <ThemeToggle className="px-2 text-xs sm:px-3 sm:text-sm" />
        {phone ? (
          <a href={`tel:${phone}`} aria-label={`Call ${profile.name}`} className="hidden min-h-touch items-center gap-2 rounded-full px-3 text-sm font-extrabold text-brand transition hover:bg-brand-soft sm:flex">
            <Phone className="h-5 w-5" aria-hidden />
            <span>Call</span>
          </a>
        ) : null}
        <button type="button" onClick={onCart} aria-label={cart.count > 0 ? `View order, ${cart.count} items` : "Your order is empty"} className="relative flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-white transition active:scale-95">
          <ShoppingBasket className="h-6 w-6" aria-hidden />
          {cart.count > 0 ? (
            <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-extrabold text-brand ring-2 ring-brand">{cart.count}</span>
          ) : null}
        </button>
      </div>
    </header>
  );
}

/** Hero: cover photo (or brand pattern) with shop name, badges, call/WhatsApp. */
function Hero({ profile, branch, showCover, template }: { profile: StoreProfile; branch?: PublicBranch; showCover: boolean; template: "modern" | "classic" }) {
  const availability = branch?.availability;
  const isOpen = availability?.isOpen ?? null;
  const area = [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");

  return (
    <header className={cn("sf-hero", template === "classic" && "sf-hero-classic")} style={!profile.coverUrl || !showCover ? { backgroundImage: `linear-gradient(120deg, var(--sf-deep), var(--sf-primary))` } : undefined}>
      {profile.coverUrl && showCover ? <img src={profile.coverUrl} alt="" width={1800} height={900} fetchPriority="high" /> : null}
      <div className="sf-hero-copy">
        <p className="sf-hero-eyebrow">{isOpen === null ? "Welcome in" : isOpen ? "Open now · taking orders" : "Currently closed · menu is open to browse"}</p>
        <h1>{profile.name}</h1>
        {profile.descriptionShort ? <p className="max-w-xl text-base text-white/90 sm:text-lg">{profile.descriptionShort}</p> : null}
        <a href="#menu" className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-5 font-extrabold text-[#291e1a] shadow-lg transition hover:-translate-y-0.5">Explore the menu <ArrowRight className="h-4 w-4" aria-hidden /></a>
        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-white/90">
          {branch ? <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" aria-hidden />{branch.name}{area ? ` · ${area}` : ""}</span> : null}
          {availability?.todayIntervals?.[0] ? <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden />Today {formatIntervalTime(availability.todayIntervals[0].opensAt)}–{formatIntervalTime(availability.todayIntervals[0].closesAt)}</span> : null}
        </div>
      </div>
    </header>
  );
}

/** Order-type pill in the sticky row (mobile). */
function OrderTypePill({ choice, onClick }: { choice: OrderChoice | null; onClick: () => void }) {
  const Icon = choice === "pickup" ? ShoppingBag : Bike;
  return (
    <button type="button" onClick={onClick} className={cn(
      "flex min-h-touch shrink-0 items-center gap-2 rounded-full px-4 text-sm font-extrabold shadow-card transition active:scale-95",
      choice ? "bg-brand text-white" : "border-2 border-strong bg-white text-brand",
    )} aria-label={choice ? `Order type: ${choiceLabel(choice)}. Tap to change` : "Choose delivery or pickup"}>
      <Icon className="h-5 w-5" aria-hidden />
      {choice ? choiceLabel(choice) : "Delivery or pickup?"}
      <ChevronDown className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** Category photo tiles — wayfinding through the menu shape (OpenMenu style). */
function CategoryTiles({ groupNav, activeSection, scrollToSection }: { groupNav: { idx: number; name: string; count: number; imageUrl: string | null }[]; activeSection: number; scrollToSection: (idx: number) => void }) {
  if (groupNav.length <= 1) return null;
  return (
    <nav aria-label="Menu categories" className="sf-category-rail">
      {groupNav.map(({ idx, name, count }) => (
        <a key={idx} href={`#menu-section-${idx}`} aria-current={activeSection === idx ? "true" : undefined} onClick={(event) => { event.preventDefault(); scrollToSection(idx); }}>
          {name}<span className="ms-2 text-xs opacity-70">{count}</span>
        </a>
      ))}
    </nav>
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
      .map((section, idx) => ({ idx, section: q ? { ...section, items: section.items.filter((item) => item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q)) } : section }))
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
  // Footer contact link only ("Message the shop") — never an ordering
  // path. Orders are placed on this page first; WhatsApp then carries
  // the placed order's message. Hidden when no usable number.
  const whatsAppHref = whatsAppLink(branch?.whatsAppNumber ?? null);
  const noOnlineOrdering = !closed && options.length === 0;
  const phone = branch?.phone ?? null;
  const area = [branch?.address?.locality, branch?.address?.city].filter(Boolean).join(", ");

  const unavailable = choice && menu && !menuLoading ? unavailableLines(cart.lines, menu) : [];
  const checkoutBlockedReason = closed
    ? `${closedReason(branch)}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0 && choice
        ? `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choiceLabel(choice)}, or switch the order type.`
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

  const statusLine = availability ? (
    availability.isOpen ? (
      <>
        Open now
        {availability.nextClosingUtc ? ` · till ${formatClock(availability.nextClosingUtc)}` : null}
      </>
    ) : closedReason(branch)
  ) : null;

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
            "flex min-h-touch shrink-0 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-bold transition active:scale-95",
            b.code === branch?.code ? "border-brand bg-brand-soft text-brand" : "border-line bg-warm text-ink hover:border-strong",
          )}>
            {b.code === branch?.code ? <Check className="h-4 w-4" aria-hidden /> : null}
            <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${b.availability?.isOpen ? "bg-success" : "bg-danger"}`} />
            {branchLabel(b)}
            <span className="sr-only">{b.availability?.isOpen ? "(open now)" : "(closed now)"}</span>
          </Link>
        ))}
      </div>
    </nav>
  ) : null;

  const infoCards: Record<string, React.ReactNode> = {
    branches: theme.showBranches && profile.branches.length > 1 ? (
      <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line">
        <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Our branches</h2>
        <ul className="space-y-2">
          {profile.branches.map((b) => (
            <li key={b.code}>
              <Link to={`/s/${slug}/b/${b.code}`} className="flex min-h-touch items-center gap-2 font-semibold text-brand">
                <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${b.availability?.isOpen ? "bg-success" : "bg-danger"}`} />
                {branchLabel(b)}
                <span className="text-sm font-medium text-muted">{b.availability?.isOpen ? "Open now" : "Closed now"}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    ) : null,
    hours: theme.showHours && branch ? (
        <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line">
          <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Opening hours</h2>
          {statusLine ? <p className="flex items-center gap-2 text-base text-ink"><Clock className="h-5 w-5 text-brand" aria-hidden /> {statusLine}</p> : null}
          {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
            <p className="mt-1 text-base text-muted">Today: {availability.todayIntervals.map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`).join(", ")}</p>
          ) : null}
          {branch.channels?.dineIn ? (
            <p className="mt-2 flex items-center gap-2 text-base text-ink"><QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden /> Eating here? Scan the QR code on your table to order.</p>
          ) : null}
        </div>
    ) : null,
    contact: (
      <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line sm:col-span-2">
        <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">Find us</h2>
        {fullAddress(branch) ? (
          <p className="flex items-start gap-2 text-base text-ink"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden /><span>{fullAddress(branch)}{branch?.address?.landmark ? <span className="block text-sm text-muted">Near {branch.address.landmark}</span> : null}</span></p>
        ) : null}
        {branch?.channels?.delivery ? (
          <p className="mt-2 text-base text-muted">{branch.deliveryFeeAmount != null ? (branch.deliveryFeeAmount === 0 ? "Delivery is free." : `Delivery fee ${money(branch.deliveryFeeAmount, shopCurrency)}.`) : null}{branch.deliveryRadiusKm != null ? ` We deliver within ${branch.deliveryRadiusKm} km.` : null}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          {phone ? (
            <a href={`tel:${phone}`} className="flex-1 flex min-h-touch items-center justify-center gap-2 rounded-full border border-strong bg-white px-4 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95">
              <Phone className="h-5 w-5" aria-hidden /> Call us
            </a>
          ) : null}
        </div>
        {profile.websiteUrl && /^https?:\/\//i.test(profile.websiteUrl) ? (
          <p className="mt-3 text-base">
            <a href={profile.websiteUrl} target="_blank" rel="noreferrer" className="font-extrabold text-brand underline">
              Visit our website
            </a>
          </p>
        ) : null}
      </div>
    ),
    about: theme.showAbout && profile.descriptionFull ? (
        <div className="rounded-[24px] bg-surface p-6 shadow-card ring-1 ring-line sm:col-span-3">
          <h2 className="mb-2 text-lg font-extrabold tracking-tight text-ink">About us</h2>
          <p className="whitespace-pre-line text-base text-ink">{profile.descriptionFull}</p>
        </div>
    ) : null,
  };
  // H4: true section order — cards before "menu" in the chosen order render
  // before the menu, cards after it render after, each group in order.
  const menuIndex = sectionOrder.indexOf("menu");
  const infoKeysBefore = sectionOrder.filter((k, i) => k !== "menu" && (menuIndex === -1 || i < menuIndex) && infoCards[k]);
  const infoKeysAfter = sectionOrder.filter((k, i) => k !== "menu" && menuIndex !== -1 && i > menuIndex && infoCards[k]);
  const renderInfo = (keys: string[]) =>
    keys.length === 0 ? null : (
      <section aria-label="Shop information" className="grid gap-3 pt-10 sm:grid-cols-2 lg:grid-cols-3">
        {keys.map((k) => (
          <div key={k} className="contents">{infoCards[k]}</div>
        ))}
      </section>
    );

  const groupNav = (menu?.sections ?? []).map((s, idx) => ({ idx, name: s.name ?? "Menu", count: s.items.length, imageUrl: s.items.find((i) => i.imageUrl)?.imageUrl ?? null }));

  return (
    <main className="sf-root w-full" style={themeCssVars(theme) as CSSProperties}>
      <ShopBar profile={profile} phone={phone} cart={cart} onCart={() => setDrawerOpen(true)} />
      <Hero profile={profile} branch={branch} showCover={theme.showCover} template={theme.template} />
      <div className="sf-content">
        {(options.length > 0 && profile.digitalMenuEnabled) || branchesBlock ? (
          <section aria-label="Ordering and location" className="sf-order-options sf-info-panel mb-5 grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
            {options.length > 0 && profile.digitalMenuEnabled ? (
              <div>
                <p className="section-kicker mb-2">Choose how you’d like it</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Order type">
                  {options.map((opt) => {
                    const selected = choice === opt.choice;
                    const Icon = opt.choice === "delivery" ? Bike : ShoppingBag;
                    return <button key={opt.choice} type="button" disabled={!opt.available} aria-pressed={selected} onClick={() => choose(opt.choice)} className={cn("inline-flex min-h-12 items-center gap-2 rounded-full border px-4 font-bold transition", selected ? "border-transparent bg-brand text-white" : "border-line bg-warm text-ink hover:border-brand", !opt.available && "cursor-not-allowed opacity-55")}><Icon className="h-4 w-4" aria-hidden /><span>{choiceLabel(opt.choice)}</span>{selected ? <Check className="h-4 w-4" aria-hidden /> : null}</button>;
                  })}
                </div>
                {deliveryFact && choice === "delivery" ? <p className="mt-2 text-sm text-muted">{deliveryFact}</p> : null}
              </div>
            ) : null}
            {branchesBlock}
          </section>
        ) : null}

        {infoKeysBefore.length ? renderInfo(infoKeysBefore) : null}
        <section id="menu" aria-labelledby="menu-title" className="sf-menu-section">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div><p className="section-kicker">Made here, ordered here</p><h2 id="menu-title" className="sf-section-title">The menu</h2></div>
            {choice ? <OrderTypePill choice={choice} onClick={() => setSheetOpen(true)} /> : null}
          </div>
          {groupNav.length > 0 ? <CategoryTiles groupNav={groupNav} activeSection={activeSection} scrollToSection={scrollToSection} /> : null}
          {closed ? <p role="status" className="sf-info-panel mb-4 flex items-center gap-2"><Clock className="h-5 w-5 text-warning" aria-hidden />{closedReason(branch)}. Browse now and order when we open.</p> : null}
          {noOnlineOrdering && profile.digitalMenuEnabled ? <p role="status" className="sf-info-panel mb-4">This shop does not take online orders for delivery or pickup. Please call the shop to order.</p> : null}
          {unavailable.length > 0 && choice ? <div role="alert" className="sf-info-panel mb-4 border-danger/40"><p className="font-bold">{unavailable.length} {unavailable.length === 1 ? "item is" : "items are"} not available for {choiceLabel(choice)}: {unavailable.map((l) => l.name).join(", ")}.</p><div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" onClick={() => setDrawerOpen(true)}>Review your order</Button><Button variant="outline" onClick={() => setSheetOpen(true)}>Change order type</Button></div></div> : null}
          {(menuLoading || menuUpdating) && choice ? <p role="status" className="mb-3 text-sm font-semibold text-muted">Updating menu for {choiceLabel(choice)}…</p> : null}
          {profile.digitalMenuEnabled && totalItems > 8 ? <div className="relative my-4"><Search className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the menu" className="min-h-12 rounded-full ps-12 pe-12 text-base" aria-label="Search the menu" />{search ? <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-full text-muted"><X className="h-5 w-5" aria-hidden /></button> : null}</div> : null}
          {search.trim() ? <p role="status" className="mb-3 text-sm text-muted">{filteredSections.reduce((n, f) => n + f.section.items.length, 0)} foods found for “{search.trim()}”</p> : null}
          {!profile.digitalMenuEnabled ? <div className="sf-info-panel my-5"><p>This shop takes orders by phone.</p>{phone ? <a className="sf-add-button mt-4" href={`tel:${phone}`}><Phone className="h-4 w-4" aria-hidden />Call the shop</a> : null}</div> : menuLoading && !menu ? <div role="status" aria-label="Loading menu"><MenuSkeleton /></div> : menuMissing || (menuError && !menu) ? <div className="sf-info-panel my-5"><p>The menu is not ready yet. Please call the restaurant.</p>{phone ? <a className="sf-add-button mt-4" href={`tel:${phone}`}><Phone className="h-4 w-4" aria-hidden />Call the shop</a> : null}</div> : menu ? filteredSections.length === 0 ? <div className="py-10 text-center"><p className="text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>{search ? <Button variant="outline" className="mt-4" onClick={() => setSearch("")}>See all food</Button> : null}</div> : filteredSections.map(({ section, idx }) => <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className="sf-menu-section"><h3 className="sf-section-title">{section.name ?? "Menu"}</h3><div className="sf-menu-list">{section.items.map((item) => <ItemCard key={item.orderCode} item={item} plainQty={plainQtyByCode.get(item.orderCode) ?? 0} disabledReason={addDisabledReason} onSelect={setSelectedItem} onQuickAdd={(it) => cart.add(buildCartLine(it, { quantity: 1 }))} onPlainQty={setPlainQty} />)}</div></section>) : null}
        </section>
        {infoKeysAfter.length ? renderInfo(infoKeysAfter) : null}
        <section id="visit" className="sf-info-panel mt-8" aria-label="Visit the restaurant">
          <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
            <div><p className="section-kicker">Come by or get in touch</p><h2 className="sf-section-title mt-1">Visit {branch?.name ?? profile.name}</h2>{area ? <p className="mt-2 flex items-start gap-2 text-sm text-muted"><MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{fullAddress(branch) || area}</p> : null}{statusLine ? <p className="mt-2 flex items-start gap-2 text-sm text-muted"><Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{statusLine}</p> : null}</div>
            <div className="flex flex-wrap gap-2">{phone ? <a href={`tel:${phone}`} className="sf-add-button"><Phone className="h-4 w-4" aria-hidden />Call</a> : null}{whatsAppHref ? <a href={whatsAppHref} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center gap-2 rounded-full border border-line px-4 font-bold text-ink hover:bg-warm"><MessageCircle className="h-4 w-4" aria-hidden />WhatsApp</a> : null}</div>
          </div>
        </section>
      </div>
      <footer className="sf-site-footer mt-10 border-t border-line px-4 py-7 text-center text-sm text-muted"><p className="font-bold text-ink">{profile.name}</p><p className="mt-1">Order directly from the restaurant · Powered by Dastarkhwan</p></footer>
      <OrderTypeSheet open={showSheet} shopName={profile.name} options={options} current={choice} deliveryFee={branch?.deliveryFeeAmount ?? undefined} dineInHint={!!branch?.channels?.dineIn} onChoose={choose} onJustBrowse={() => setSheetOpen(false)} onClose={() => setSheetOpen(false)} />
      <ItemSheet item={selectedItem} open={selectedItem !== null} onClose={() => setSelectedItem(null)} disabledReason={addDisabledReason} onAdd={(line) => cart.add(line)} />
      <CartBar count={cart.count} total={cart.displayTotal} currency={shopCurrency} onView={() => setDrawerOpen(true)} />
      <CartDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} lines={cart.lines} unavailableKeys={new Set(unavailable.map((l) => l.key))} onSetQty={cart.setQty} onRemove={cart.remove} checkoutBlockedReason={checkoutBlockedReason} onCheckout={goCheckout} checkoutLabel="Continue to checkout" />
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
          <Link to={`/s/${slug}`} className="mt-4 inline-block"><Button>Go to the shop page</Button></Link>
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

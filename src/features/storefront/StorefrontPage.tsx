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
  Phone,
  QrCode,
  Search,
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
  OrderTypeSheet,
  WhatsAppFloatingButton,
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
  type OrderChoice,
} from "./orderType";
import { ShopNavbar, ShopHero } from "./ShopHeader";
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

/* ── Loading skeletons (mirror real layout) ──────────────────────────── */

function ItemRowSkeleton() {
  return (
    <div aria-hidden className="flex gap-2 items-start rounded-[16px] bg-surface p-2 shadow-sm">
      <div className="min-w-0 flex-1">
        <Skeleton className="h-5 w-3/5" />
        <Skeleton className="mt-1 h-4 w-full" />
        <Skeleton className="mt-1 h-4 w-1/2" />
      </div>
      <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
    </div>
  );
}

function MenuSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="mb-2 h-4 w-1/2 rounded-full" />
      <div className="flex gap-2 py-1">
        <Skeleton className="h-10 w-24 shrink-0 rounded-full" />
        <Skeleton className="h-10 w-20 shrink-0 rounded-full" />
      </div>
      {[0, 1].map((section) => (
        <div key={section} className="pt-4">
          <Skeleton className="mb-2 h-5 w-40" />
          <div className="space-y-2">
            {[0, 1].map((item) => (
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
    <main className="w-full pb-24" role="status" aria-label="Loading">
      <Skeleton className="h-12 w-full rounded-none" />
      <Skeleton className="h-16 w-48 rounded-full mb-4" />
      <Skeleton className="h-6 w-24 rounded-full mb-2" />
      <div className="mx-auto w-full max-w-3xl px-4">
        <MenuSkeleton />
      </div>
    </main>
  );
}

/** Slim info strip — one line per fact, no big padded cards. */
function InfoStrip({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="rounded-[16px] border border-line bg-surface p-2 shadow-sm ring-1 ring-line">
      {title ? <h2 className="mb-1 text-xs font-extrabold tracking-tight text-ink">{title}</h2> : null}
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

/** Dastarkhwan platform badge — repeated across the page so the platform
 *  brand is visible next to every shop. */
function DastarkhwanBadge({ className }: { className?: string }) {
  return (
    <span className={cn("flex min-h-touch items-center justify-center gap-1 rounded-full border border-brand bg-surface px-2 py-0.5 text-[10px] font-bold text-brand", className)}>
      <span className="h-3 w-3 shrink-0 rounded-full bg-brand text-white text-[8px] flex items-center justify-center">
        D
      </span>
      Dastarkhwan
    </span>
  );
}

/** Group branches by city, show city as a header then branch names under it. */
function BranchSelector({
  slug,
  branches,
  selectedBranch,
  onSelect,
}: {
  slug: string;
  branches: PublicBranch[];
  selectedBranch: PublicBranch | undefined;
  onSelect: (code: string) => void;
}) {
  const byCity = useMemo(() => {
    const map = new Map<string, PublicBranch[]>();
    for (const b of branches) {
      const city = b.address?.city ?? "Other";
      const list = map.get(city) ?? [];
      list.push(b);
      map.set(city, list);
    }
    return map;
  }, [branches]);

  return (
    <nav aria-label="Branches" className="mt-2 border-t border-line pt-2 px-2">
      <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-ink">
        <MapPin className="h-3 w-3 text-brand" aria-hidden /> Pick your nearest branch
      </p>
      <div className="space-y-1.5">
        {[...byCity.keys()].map((city) => (
          <div key={city} className="mb-1">
            <p className="mb-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">
              {city}
            </p>
            <div className="no-scrollbar flex gap-1 overflow-x-auto pb-1">
              {byCity.get(city)!.map((b) => (
                <Link
                  key={b.code}
                  to={`/s/${slug}/b/${b.code}`}
                  onClick={() => onSelect(b.code)}
                  className={cn(
                    "flex min-h-touch shrink-0 items-center gap-1 rounded-full border-2 px-2.5 py-1 text-xs font-bold transition active:scale-95",
                    b.code === selectedBranch?.code
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-line bg-warm text-ink hover:border-strong",
                  )}
                >
                  {b.code === selectedBranch?.code ? <Check className="h-3 w-3" aria-hidden /> : null}
                  <OpenDot open={!!b.availability?.isOpen} />
                  {b.name}
                  <span className="sr-only">{b.availability?.isOpen ? "(open now)" : "(closed now)"}</span>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </nav>
  );
}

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
  const [selectedCategoryIdx, setSelectedCategoryIdx] = useState<number | null>(null);
  const [storedChoice, setStoredChoice] = useState<OrderChoice | null>(null);
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);
  const [deliveryLocation, setDeliveryLocation] = useState<string | null>(null);

  useEffect(() => {
    if (!branch) return;
    setStoredChoice(loadChoice(slug, branch.code));
    setChoiceLoadedFor(branch.code);
    setSheetOpen(null);
    setSelectedCategoryIdx(null);
    setDeliveryLocation(branch.name ?? null);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const choice = choiceStillValid(storedChoice, branch) ? storedChoice : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  const choiceReady = !!branch && choiceLoadedFor === branch.code;
  // Auto-open the delivery/pickup popup on first load when no choice exists yet.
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

  const branchesBlock = profile.branches.length > 1 ? (
    <BranchSelector
      slug={slug}
      branches={profile.branches}
      selectedBranch={branch}
      onSelect={(code) => {
        navigate(`/s/${slug}/b/${code}`);
      }}
    />
  ) : null;

  const infoCards: Record<string, React.ReactNode> = {
    branches:
      theme.showBranches && profile.branches.length > 1 ? (
        <InfoStrip title="Our branches">
          <ul className="space-y-1">
            {profile.branches.map((b) => (
              <li key={b.code} className="flex items-start gap-1">
                <Link to={`/s/${slug}/b/${b.code}`} className="flex items-center gap-1 font-semibold text-brand">
                  <OpenDot open={!!b.availability?.isOpen} />
                  {b.name}
                </Link>
                {fullAddress(b) ? <p className="ml-5 text-xs text-muted">{fullAddress(b)}</p> : null}
              </li>
            ))}
          </ul>
        </InfoStrip>
      ) : null,
    hours:
      theme.showHours && branch ? (
        <InfoStrip title="Opening hours">
          {statusLine ? (
            <p className="flex items-center gap-1 text-sm text-ink">
              <Clock className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden /> {statusLine}
            </p>
          ) : null}
          {availability?.todayIntervals && availability.todayIntervals.length > 0 ? (
            <p className="text-xs text-muted">
              Today:{" "}
              {availability.todayIntervals
                .map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`)
                .join(", ")}
            </p>
          ) : null}
          {branch.channels?.dineIn ? (
            <p className="mt-0.5 flex items-center gap-1 text-sm text-ink">
              <QrCode className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden /> Eating here? Scan the QR on your table.
            </p>
          ) : null}
        </InfoStrip>
      ) : null,
    contact: (
      <InfoStrip title="Find us">
        {fullAddress(branch) ? (
          <p className="flex items-start gap-1 text-sm text-ink">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />
            <span>
              {fullAddress(branch)}
              {branch?.address?.landmark ? (
                <span className="block text-xs text-muted">Near {branch.address.landmark}</span>
              ) : null}
            </span>
          </p>
        ) : null}
        {deliveryFeeText(branch, shopCurrency) || deliveryRadiusText(branch) ? (
          <p className="text-xs text-muted">
            {[deliveryFeeText(branch, shopCurrency), deliveryRadiusText(branch)].filter(Boolean).join(" · ")}
          </p>
        ) : null}
        {phone || whatsAppHref ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {phone ? (
              <CallLink phone={phone} className="min-h-touch text-xs px-2 py-1" />
            ) : null}
            {whatsAppHref ? (
              <a
                href={whatsAppHref}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-touch flex-1 items-center justify-center gap-1 rounded-full bg-brand px-2.5 py-1 text-xs font-bold text-white shadow-card transition active:scale-95"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden /> Message the shop
              </a>
            ) : null}
          </div>
        ) : null}
        {profile.websiteUrl && /^https?:\/\//i.test(profile.websiteUrl) ? (
          <p className="mt-1 text-xs">
            <a href={profile.websiteUrl} target="_blank" rel="noreferrer" className="font-bold text-brand underline">
              Visit our website
            </a>
          </p>
        ) : null}
      </InfoStrip>
    ),
    about:
      theme.showAbout && profile.descriptionFull ? (
        <InfoStrip title="About us">
          <p className="whitespace-pre-line text-sm text-ink">{profile.descriptionFull}</p>
        </InfoStrip>
      ) : null,
  };
  const menuIndex = sectionOrder.indexOf("menu");
  const infoKeysBefore = sectionOrder.filter(
    (k, i) => k !== "menu" && (menuIndex === -1 || i < menuIndex) && infoCards[k],
  );
  const infoKeysAfter = sectionOrder.filter(
    (k, i) => k !== "menu" && menuIndex !== -1 && i > menuIndex && infoCards[k],
  );
  const renderInfo = (keys: string[]) =>
    keys.length === 0 ? null : (
      <div className="mx-auto w-full max-w-3xl px-4">
        <section aria-label="Shop information" className="grid gap-2 pt-4 sm:grid-cols-2 lg:grid-cols-3">
          {keys.map((k) => (
            <div key={k} className="contents">{infoCards[k]}</div>
          ))}
        </section>
      </div>
    );

  const unavailableKeys = new Set(unavailable.map((l) => l.key));
  const [viewMode, setViewMode] = useState<"list" | "grid">("grid");

  const deliveryFeeTxt = deliveryFeeText(branch, shopCurrency);
  const deliveryRadiusTxt = deliveryRadiusText(branch);

  return (
    <main className="sf-root w-full pb-24" style={themeCssVars(theme) as CSSProperties}>
      <ShopNavbar
        profile={profile}
        phone={phone}
        cartCount={cart.count}
        onCart={() => setDrawerOpen(true)}
        deliveryLocation={deliveryLocation}
        onChangeDeliveryLocation={setDeliveryLocation}
      />
      <ShopHero profile={profile} />

      {/* Category selector pills below hero */}
      {(menu?.sections ?? []).length > 1 ? (
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-2">
          <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pb-1">
            {(menu?.sections ?? []).map((section, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setSelectedCategoryIdx(idx);
                  setActiveSection(idx);
                  document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
                }}
                className={cn(
                  "shrink-0 whitespace-nowrap px-3 py-2 text-[13px] leading-none capitalize transition-colors font-medium rounded-full border",
                  selectedCategoryIdx === idx || activeSection === idx
                    ? "bg-stone-100 text-stone-800 border-stone-300 font-bold"
                    : "border-transparent text-[#6b7280] hover:bg-stone-50",
                )}
              >
                {section.name ?? "Menu"}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {branchesBlock ? (
        <div className="mx-auto w-full max-w-3xl px-4 pt-2">{branchesBlock}</div>
      ) : null}

      {renderInfo(infoKeysBefore)}

      {closed ? (
          <p
            role="status"
            className="mt-2 flex items-center gap-1 rounded-[14px] bg-ink px-2 py-1.5 text-xs font-bold text-white shadow-card ring-1 ring-line"
          >
            <Clock className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden /> {closedReason(branch)}. Browse and order when we open.
          </p>
        ) : noOnlineOrdering && profile.digitalMenuEnabled ? (
          <p
            role="status"
            className="mt-2 rounded-[14px] bg-surface px-2 py-1.5 text-xs font-bold text-ink shadow-card ring-1 ring-line"
          >
            This shop does not take online orders. Please call us.
          </p>
        ) : null}

        {unavailable.length > 0 && choice ? (
          <div role="alert" className="mt-2 rounded-[14px] border border-danger/30 bg-danger/5 px-2 py-1.5">
            <p className="text-xs font-bold text-ink">
              {unavailable.length === 1 ? "1 item" : `${unavailable.length} items`} not available for {choiceLabel(choice)}:{" "}
              {unavailable.map((l) => l.name).join(", ")}.
            </p>
          </div>
        ) : null}

        {(menuLoading || menuUpdating) && choice ? (
          <p role="status" className="mt-1 text-xs font-semibold text-muted">
            Updating menu for {choiceLabel(choice)}…
          </p>
        ) : null}

        {!profile.digitalMenuEnabled ? (
          <div className="rounded-[16px] border border-line bg-surface p-3 text-center shadow-sm ring-1 ring-line">
            <p className="text-sm text-ink">This shop takes orders by phone. Please call us.</p>
            {phone ? (
              <div className="mt-2 flex justify-center">
                <CallLink phone={phone} className="min-h-touch text-xs px-2 py-1" />
              </div>
            ) : null}
          </div>
        ) : menuLoading && !menu ? (
          <div role="status" aria-label="Loading…">
            <MenuSkeleton />
          </div>
        ) : menuMissing || (menuError && !menu) ? (
          <div className="rounded-[16px] border border-line bg-surface p-3 text-center shadow-sm ring-1 ring-line">
            <p className="text-sm text-ink">The menu is not ready yet. Please call the restaurant.</p>
            {phone ? (
              <div className="mt-2 flex justify-center">
                <CallLink phone={phone} className="min-h-touch text-xs px-2 py-1" />
              </div>
            ) : null}
          </div>
        ) : menu ? (
          <>
            {totalItems > 8 ? (
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute start-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search food…"
                  className="min-h-[44px] rounded-full border-line bg-surface ps-10 text-sm shadow-card"
                  aria-label="Search food…"
                />
                {search ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-full text-muted"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                ) : null}
              </div>
            ) : null}
            {search.trim() ? (
              <p role="status" className="py-0.5 text-xs text-muted">
                {filteredSections.reduce((n, f) => n + f.section.items.length, 0)} food found for “{search.trim()}”
              </p>
            ) : null}
            {filteredSections.length === 0 ? (
              <div className="py-4 text-center">
                <p className="text-sm text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>
                {search ? (
                  <Button variant="outline" size="sm" className="mt-1" onClick={() => setSearch("")}>
                    See all food
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                {/* View toggle: list / grid */}
                <div className="flex items-center justify-between gap-2 mb-3 px-2">
                  <div className="flex items-center gap-1 text-xs font-semibold text-stone-800">
                    <MapPin className="h-3 w-3 shrink-0" aria-hidden />
                    <span className="ml-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-400">Menu view</span>
                  </div>
                  <div className="rounded-full border border-stone-200 bg-stone-50 p-1 flex items-center gap-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setViewMode("grid")}
                      aria-pressed={viewMode === "grid"}
                      className={cn(
                        "flex h-8 min-w-8 items-center justify-center rounded-md transition active:scale-95",
                        viewMode === "grid"
                          ? "bg-white text-stone-800 shadow-[0_2px_8px_rgba(0,0,0,0.18)] ring-1 ring-black/5"
                          : "bg-transparent text-stone-400",
                      )}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="24"
                        height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.25"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4"
                        aria-hidden
                      >
                        <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setViewMode("list")}
                      aria-pressed={viewMode === "list"}
                      className={cn(
                        "flex h-8 min-w-8 items-center justify-center rounded-md transition active:scale-95",
                        viewMode === "list"
                          ? "bg-white text-stone-800 shadow-[0_2px_8px_rgba(0,0,0,0.18)] ring-1 ring-black/5"
                          : "bg-transparent text-stone-400",
                      )}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="24"
                        height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.25"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4"
                        aria-hidden
                      >
                        <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                        <line x1="3" y1="9" x2="21" y2="9" />
                        <line x1="3" x2="21" y1="15" y2="15" />
                      </svg>
                    </button>
                  </div>
                </div>

                {filteredSections.map(({ section, idx }) => (
                  <section
                    key={`${section.name ?? "menu"}-${idx}`}
                    id={`menu-section-${idx}`}
                    className="scroll-mt-[52px] mb-6"
                  >
                    <div className="pt-1">
                      <h4 className="pb-1.5 pt-5 text-[16px] font-extrabold leading-tight tracking-tight text-stone-800">
                        {section.name ?? "Menu"}
                      </h4>
                      <div className="-mx-4">
                        <div className="overflow-x-auto pb-2 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                          <div className="flex w-max gap-2.5 pl-4 pr-4">
                            {section.items.map((item) => (
                              <div
                                key={item.orderCode}
                                className="w-[calc((100vw-2.5rem)/2.35)] max-w-[12rem] shrink-0 sm:w-[11.5rem] sm:max-w-none"
                              >
                                <button
                                  type="button"
                                  onClick={() => setSelectedItem(item)}
                                  className={cn(
                                    "group relative flex h-full w-full flex-col overflow-hidden rounded-xl bg-white text-left ring-1 ring-stone-200/70 transition duration-200 hover:-translate-y-0.5 hover:ring-stone-300 hover:shadow-[0_10px_22px_-16px_rgba(15,23,42,0.35)] active:scale-[0.995]",
                                    addDisabledReason && "opacity-70 cursor-not-allowed",
                                  )}
                                >
                                  <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden bg-stone-100">
                                    {item.imageUrl ? (
                                      <img
                                        src={item.imageUrl}
                                        alt=""
                                        className="absolute inset-0 h-full w-full object-cover object-top transition duration-500 group-hover:scale-105"
                                      />
                                    ) : (
                                      <div className="absolute inset-0 h-full w-full flex items-center justify-center bg-stone-200 text-stone-400">
                                        <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                      </div>
                                    )}
                                    {item.isAvailable === false && (
                                      <span className="pointer-events-none absolute left-1.5 top-1.5 z-[1] rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-white shadow-sm" style={{ backgroundColor: "#d93832" }}>
                                        New
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex min-h-0 flex-1 flex-col justify-between gap-1 px-2.5 pb-2.5 pt-2">
                                    <div className="min-w-0">
                                      <h3 className="line-clamp-2 text-[12px] font-bold leading-snug tracking-tight text-stone-800">
                                        {item.name}
                                      </h3>
                                    </div>
                                    <div className="min-w-0">
                                      {item.price != null ? (
                                        <p className="truncate text-[13px] font-bold tabular-nums text-stone-800">
                                          Rs {money(item.price, item.currency)}
                                        </p>
                                      ) : null}
                                    </div>
                                    {item.description && !addDisabledReason ? (
                                      <p className="mt-[6px] line-clamp-2 text-[13px] font-normal leading-[1.4] text-[#6b7280]">
                                        {item.description}
                                      </p>
                                    ) : null}
                                    {!addDisabledReason ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          cart.add(buildCartLine(item, { quantity: 1 }));
                                        }}
                                        className={cn(
                                          "absolute -bottom-1 -right-1 z-10 flex h-8 min-w-8 items-center justify-center rounded-full bg-white px-1.5 text-stone-800 shadow-[0_2px_8px_rgba(0,0,0,0.18)] ring-1 ring-black/5 transition active:scale-95",
                                          addDisabledReason && "cursor-not-allowed opacity-50",
                                        )}
                                        aria-label={`Add ${item.name} to cart`}
                                        disabled={!!addDisabledReason}
                                      >
                                        <svg
                                          xmlns="http://www.w3.org/2000/svg"
                                          width="24"
                                          height="24"
                                          viewBox="0 0 24 24"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth="2.25"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                          className="lucide lucide-plus h-4 w-4"
                                          aria-hidden
                                        >
                                          <path d="M5 12h14" />
                                          <path d="M12 5v14" />
                                        </svg>
                                      </button>
                                    ) : null}
                                  </div>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>
                ))}
              </>
            )}
          </>
        ) : null}

      {renderInfo(infoKeysAfter)}

      <footer className="mt-4 bg-brand text-white">
        <div className="relative mx-auto max-w-7xl px-4 py-7 md:py-9">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              {profile.logoUrl ? (
                <img
                  src={profile.logoUrl}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-[0.85rem] object-cover ring-1 ring-white/10"
                />
              ) : (
                <span
                  aria-hidden
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.85rem] bg-brand text-[17px] font-extrabold"
                >
                  {profile.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
              )}
              <div className="min-w-0">
                <h3 className="truncate text-[1.05rem] font-extrabold tracking-tight text-ink">
                  {profile.name}
                </h3>
                {profile.descriptionShort ? (
                  <p className="truncate text-[12px] text-stone-400">
                    {profile.descriptionShort}
                  </p>
                ) : null}
              </div>
            </div>
            <nav className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Footer shortcuts">
              {menu?.sections.map((section, idx) => (
                <span key={idx} className="flex items-center">
                  {idx > 0 && <span className="mx-1.5 h-1 w-1 rounded-full bg-stone-600"></span>}
                  <a
                    href={`#menu-section-${idx}`}
                    className="whitespace-nowrap px-1 py-1 text-[12px] font-semibold text-stone-300 transition hover:text-white"
                  >
                    {section.name ?? "Menu"}
                  </a>
                </span>
              ))}
              <span className="flex items-center">
                {(menu?.sections?.length ?? 0) > 0 && <span className="mx-1.5 h-1 w-1 rounded-full bg-stone-600"></span>}
                <a href="#contact" className="whitespace-nowrap px-1 py-1 text-[12px] font-semibold text-stone-300 transition hover:text-white">
                  Contact
                </a>
              </span>
            </nav>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-px overflow-hidden rounded-2xl bg-white/10 sm:grid-cols-3">
            <div className="bg-[#141416] px-4 py-3.5">
              <p className="mb-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-stone-500">
                Contact
              </p>
              <div className="space-y-2">
                {fullAddress(branch) ? (
                  <div className="group flex items-start gap-2.5 text-[13px] leading-snug text-stone-300 transition">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-800/80 text-stone-400 ring-1 ring-white/5 transition group-hover:text-white">
                      <MapPin className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0 pt-0.5 group-hover:text-white">
                      {fullAddress(branch)}
                    </span>
                  </div>
                ) : null}
                {phone ? (
                  <a
                    href={`tel:${phone.replace(/[^0-9+]/g, "")}`}
                    className="group flex items-start gap-2.5 text-[13px] leading-snug text-stone-300 transition hover:text-white"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-800/80 text-stone-400 ring-1 ring-white/5 transition group-hover:text-white">
                      <Phone className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0 pt-0.5 group-hover:text-white">{phone}</span>
                  </a>
                ) : null}
                {profile.websiteUrl && /^https?:\/\//i.test(profile.websiteUrl) ? (
                  <a
                    href={profile.websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-start gap-2.5 text-[13px] leading-snug text-stone-300 transition hover:text-white"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-800/80 text-stone-400 ring-1 ring-white/5 transition group-hover:text-white">
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0 pt-0.5 group-hover:text-white">{profile.websiteUrl}</span>
                  </a>
                ) : null}
              </div>
            </div>
            {branch && branch.availability && (
              <div className="bg-[#141416] px-4 py-3.5">
                <p className="mb-2.5 text-[10px] font-bold uppercase tracking-[0.16em] text-stone-500">
                  Hours
                </p>
                <div className="group flex items-start gap-2.5 text-[13px] leading-snug text-stone-300 transition">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-800/80 text-stone-400 ring-1 ring-white/5 transition group-hover:text-white">
                    <Clock className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <span className="min-w-0 pt-0.5 group-hover:text-white">
                    <span className="whitespace-pre-line">
                      {statusLineOf(branch)}
                    </span>
                    {branch.availability.todayIntervals && branch.availability.todayIntervals.length > 0 && (
                      <>
                        <br />
                        Today:{branch.availability.todayIntervals.map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`).join(", ")}
                      </>
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>
          <div className="mt-5 flex flex-col items-center justify-between gap-2 border-t border-white/5 pt-4 text-[11px] text-stone-500 sm:flex-row">
            <p>© {new Date().getFullYear()} {profile.name}</p>
            <p className="flex items-center gap-1">
              Powered by{" "}
              <a href="https://dastarkhwan.com" target="_blank" rel="noopener noreferrer" className="font-semibold text-stone-300 underline-offset-2 transition hover:underline">
                Dastarkhwan
              </a>
            </p>
          </div>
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
      <WhatsAppFloatingButton phone={phone} />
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
        <div role="alert" className="rounded-[16px] border border-line bg-surface p-3 text-center shadow-sm ring-1 ring-line">
          <h1 className="mb-1 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-sm text-ink">
            We could not find this branch. Pick one from the shop page.
          </p>
          <Link to={`/s/${slug}`} className="mt-1 inline-block">
            <Button size="sm">Go to the shop page</Button>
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

function deliveryFeeText(branch: PublicBranch | undefined, currency?: string | null): string | null {
  if (!branch?.channels?.delivery || branch.deliveryFeeAmount == null) return null;
  return branch.deliveryFeeAmount === 0 ? "Free delivery" : `Delivery fee ${money(branch.deliveryFeeAmount, currency)}`;
}

function deliveryRadiusText(branch: PublicBranch | undefined): string | null {
  if (!branch?.channels?.delivery || branch.deliveryRadiusKm == null) return null;
  return `Delivers within ${branch.deliveryRadiusKm} km`;
}

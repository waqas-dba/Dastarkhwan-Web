import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Bike,
  ChevronDown,
  Clock,
  MapPin,
  Plus,
  Phone,
  Search,
  ShoppingBag,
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
import { getBranches, getMenu, getProfile } from "./api";
import { buildCartLine, CartProvider, publicItemDisplayPrice, useCart } from "./cart";
import { CartBar, CartDrawer, ItemSheet, WhatsAppFloatingButton, itemNeedsChoices } from "./components";
import { LocationSheet } from "./LocationSheet";
import {
  loadLocation,
  saveLocation,
  validateLocation,
  type SavedLocation,
} from "./location";
import {
  channelName,
  choiceLabel,
  choiceStillValid,
  closedReason,
  isBranchClosed,
  orderOptions,
  resolveBranch,
  unavailableLines,
} from "./orderType";
import { resolveMediaUrl } from "@/lib/mediaUrl";
import { ShopNavbar, ShopHero } from "./ShopHeader";
import { areaOf } from "./shopInfo";
import { ShopSections, shopLookOf, shopLookRootProps } from "./shopLook";
import type { PublicBranch, PublicMenuItem, StoreProfile } from "./types";

/* ── Loading skeletons ──────────────────────────────────────────────── */

function ItemRowSkeleton() {
  return (
    <div aria-hidden className="flex items-start gap-2 rounded-[16px] bg-surface p-2 shadow-sm">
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
      <Skeleton className="mb-4 h-16 w-48 rounded-full" />
      <Skeleton className="mb-2 h-6 w-24 rounded-full" />
      <div className="mx-auto w-full max-w-6xl px-4">
        <MenuSkeleton />
      </div>
    </main>
  );
}

/** One category tab in the sticky menu bar, styled like the reference
 *  storefront: plain text, the active one bold and dark. Tapping scrolls
 *  to that menu section. */
function CategoryTab({
  idx,
  name,
  active,
  onSelect,
}: {
  idx: number;
  name: string;
  active: boolean;
  onSelect: (idx: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(idx)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "sf-category-tab flex min-h-touch shrink-0 items-center whitespace-nowrap px-3 text-sm capitalize transition-colors",
        active ? "font-extrabold text-brand-deep" : "font-semibold text-muted",
      )}
    >
      {name}
    </button>
  );
}

const CHOICE_META: Record<"delivery" | "pickup", { title: string; line: string }> = {
  delivery: { title: "Delivery", line: "We bring it to your home" },
  pickup: { title: "Pickup", line: "You come and take it" },
};

/**
 * Sticky Delivery | Pickup + branch strip at the top of the menu. The
 * confirmed method and branch stay visible and switchable while the
 * customer scrolls — switching method keeps the same branch and cart
 * (lines the new channel cannot sell are flagged, never dropped);
 * tapping the branch reopens the location popup. Before a location is
 * confirmed neither side is pressed and tapping either opens the popup
 * to choose a branch first. Closed = both sides disabled with the
 * plain closed reason, never hidden.
 */
function OrderTypeStrip({
  options,
  current,
  branch,
  onChoose,
  onChangeBranch,
}: {
  options: ReturnType<typeof orderOptions>;
  current: "delivery" | "pickup" | null;
  branch: PublicBranch;
  onChoose: (choice: "delivery" | "pickup") => void;
  onChangeBranch: () => void;
}) {
  const area = areaOf(branch);
  return (
    // Phone width: the two choices get the full row as equal halves and
    // the branch selector sits below them full-width. Squeezing all three
    // into one row at 360px wrapped each caption word-by-word and the
    // pill radius turned the tall buttons into overlapping ellipses.
    // From sm up there is room for the single-row strip again.
    <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
      <div
        role="group"
        aria-label="Delivery or pickup"
        className="grid min-w-0 flex-1 gap-1 rounded-[20px] border border-line bg-warm p-1"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => {
          const selected = current === opt.choice;
          const Icon = opt.choice === "delivery" ? Bike : ShoppingBag;
          const meta = CHOICE_META[opt.choice];
          return (
            <button
              key={opt.choice}
              type="button"
              disabled={!opt.available}
              aria-pressed={selected}
              aria-label={
                opt.available
                  ? `${meta.title} — ${meta.line}`
                  : `${meta.title} — ${opt.reason ?? "Not available"}`
              }
              onClick={() => onChoose(opt.choice)}
              className={cn(
                "flex min-h-[60px] min-w-0 items-center gap-2 rounded-[16px] px-3 py-2 text-start transition focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 active:scale-[0.98] sm:min-h-[52px]",
                selected ? "bg-brand text-on-brand shadow-card" : "text-ink hover:bg-brand-soft",
                !opt.available && "cursor-not-allowed opacity-55",
              )}
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="block text-base font-extrabold leading-tight">{meta.title}</span>
                <span
                  className={cn(
                    "block text-[13px] font-semibold leading-tight",
                    selected ? "text-on-brand/85" : "text-muted",
                  )}
                >
                  {opt.available ? meta.line : (opt.reason ?? "Not available")}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onChangeBranch}
        aria-label={`Branch ${branch.name}${area ? `, ${area}` : ""}. Change branch`}
        className="flex min-h-touch w-full items-center gap-2 rounded-[16px] border border-line bg-surface px-3 py-1.5 text-start transition hover:bg-brand-soft active:scale-[0.98] sm:min-h-[52px] sm:w-auto sm:max-w-[34%] sm:shrink-0"
      >
        <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold uppercase tracking-wide text-muted">Branch</span>
          <span className="block truncate text-sm font-extrabold leading-tight text-ink">
            {branch.name}
            {area ? <span className="font-semibold text-muted"> · {area}</span> : null}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </button>
    </div>
  );
}

function StorefrontInner({
  slug,
  profile,
  branch,
  branches,
}: {
  slug: string;
  profile: StoreProfile;
  branch?: PublicBranch;
  /** The one branch list (public branches endpoint, profile fallback). */
  branches: PublicBranch[];
}) {
  const cart = useCart();
  const theme = useMemo(() => shopLookOf(profile), [profile]);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicMenuItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeSection, setActiveSection] = useState(0);
  const [selectedCategoryIdx, setSelectedCategoryIdx] = useState<number | null>(null);
  const [choiceLoadedFor, setChoiceLoadedFor] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState<boolean | null>(null);
  const [savedLocation, setSavedLocation] = useState<SavedLocation | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");

  useEffect(() => {
    if (!branch) return;
    // Saved location is revalidated against the live branch list every
    // visit: a branch that vanished or stopped offering the method reopens
    // the popup with a plain explanation — never a silent stale order.
    const saved = loadLocation(slug);
    const verdict = validateLocation(saved, branches);
    if (saved && verdict.valid && verdict.branch.code === branch.code) {
      setSavedLocation(saved);
      setLocationNotice(null);
    } else {
      setSavedLocation(verdict.valid ? saved : null);
      setLocationNotice(saved && !verdict.valid ? verdict.reason : null);
    }
    setChoiceLoadedFor(branch.code);
    setSheetOpen(null);
    setSelectedCategoryIdx(null);
  }, [slug, branch?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  const locationConfirmed =
    !!savedLocation && !!branch && savedLocation.branchCode === branch.code &&
    choiceStillValid(savedLocation.method, branch);
  const choice = locationConfirmed ? savedLocation.method : null;
  const options = useMemo(() => orderOptions(branch), [branch]);
  const closed = isBranchClosed(branch);
  const choiceReady = !!branch && choiceLoadedFor === branch.code;
  const autoOpenSheet =
    choiceReady && !!profile.digitalMenuEnabled && !locationConfirmed && branches.length > 0;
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

  const confirmLocation = (next: SavedLocation) => {
    // One saved truth: the location carries the method and the branch.
    saveLocation(slug, next);
    setSavedLocation(next);
    setLocationNotice(null);
    setSheetOpen(false);
    // Branch switch goes through the branch URL: that branch's own cart
    // loads and is revalidated against its menu — items are never
    // silently removed or repriced (checkout flags anything unavailable).
    if (branch && next.branchCode !== branch.code) {
      navigate(`/s/${slug}/b/${next.branchCode}`);
    }
  };

  // Sticky strip switch: same branch, new method, cart untouched (the
  // channel menu reload flags anything the new method cannot sell).
  // Without a confirmed location there is no branch to switch on yet,
  // so the popup chooses one first.
  const switchMethod = (next: "delivery" | "pickup") => {
    if (!locationConfirmed || !savedLocation) {
      setSheetOpen(true);
      return;
    }
    if (next === savedLocation.method) return;
    confirmLocation({ ...savedLocation, method: next });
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
    setSelectedCategoryIdx(idx);
    setActiveSection(idx);
    document.getElementById(`menu-section-${idx}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const noOnlineOrdering = !closed && options.length === 0;
  const phone = branch?.phone ?? null;

  const unavailable = choice && menu && !menuLoading ? unavailableLines(cart.lines, menu) : [];
  const checkoutBlockedReason = !locationConfirmed
    ? "Choose delivery or pickup and your branch before ordering."
    : closed
      ? `${closedReason(branch)}. You cannot place an order yet.`
    : noOnlineOrdering
      ? "This shop does not take online orders for delivery or pickup. Please call the shop."
      : unavailable.length > 0
        ? `Remove the ${unavailable.length === 1 ? "item" : "items"} not available for ${choice ? choiceLabel(choice) : "this order type"}, or switch the order type.`
        : null;
  const addDisabledReason = closed
    ? "Closed now"
    : !locationConfirmed
      ? "Choose location first"
      : menuUpdating
        ? "Updating menu…"
        : noOnlineOrdering
          ? "Call the shop to order"
          : null;

  const unavailableKeys = new Set(unavailable.map((l) => l.key));

  return (
    <main className="sf-root w-full pb-24" {...shopLookRootProps(profile)}>
      <ShopNavbar
        profile={profile}
        cartCount={cart.count}
        onCart={() => setDrawerOpen(true)}
        homeHref={branch ? `/s/${slug}/b/${branch.code}` : `/s/${slug}`}
        locationLabel={
          locationConfirmed && branch
            ? `${choiceLabel(savedLocation.method)} · ${branch.name}${areaOf(branch) ? `, ${areaOf(branch)}` : ""}`
            : null
        }
        method={locationConfirmed ? savedLocation.method : null}
        onChangeLocation={() => setSheetOpen(true)}
      />
      <ShopHero profile={profile} branch={branch} config={theme} />

      <div className="mx-auto w-full max-w-6xl px-4">
        {closed ? (
          <p
            role="status"
            className="mt-3 flex items-center gap-2 rounded-[14px] bg-ink px-3 py-2.5 text-sm font-bold text-white shadow-card ring-1 ring-line"
          >
            <Clock className="h-5 w-5 shrink-0 text-accent" aria-hidden /> {closedReason(branch)}. Browse and order when we open.
          </p>
        ) : noOnlineOrdering && profile.digitalMenuEnabled ? (
          <p
            role="status"
            className="mt-3 rounded-[14px] bg-surface px-3 py-2.5 text-sm font-bold text-ink shadow-card ring-1 ring-line"
          >
            This shop does not take online orders. Please call us.
          </p>
        ) : null}

        {unavailable.length > 0 && choice ? (
          <div role="alert" className="mt-3 rounded-[14px] border border-danger/30 bg-danger/5 px-3 py-2.5">
            <p className="text-sm font-bold text-ink">
              {unavailable.length === 1 ? "1 item" : `${unavailable.length} items`} not available for {choiceLabel(choice)}:{" "}
              {unavailable.map((l) => l.name).join(", ")}.
            </p>
          </div>
        ) : null}

        {(menuLoading || menuUpdating) && choice ? (
          <p role="status" className="mt-2 text-sm font-semibold text-muted">
            Updating menu for {choiceLabel(choice)}…
          </p>
        ) : null}

        <ShopSections
          config={theme}
          slug={slug}
          profile={profile}
          branch={branch}
          branches={branches}
          menu={
            <>
      {/* Sticky menu bar: Delivery | Pickup + branch strip, then the
          category tabs (plain text, active one bold and dark) when the
          menu has more than one section. */}
      {(branch && options.length > 0 && profile.digitalMenuEnabled) ||
      (menu?.sections ?? []).length > 1 ? (
        <div className="sticky top-0 z-40 -mx-4 border-b border-line bg-surface px-4 py-2">
          {branch && options.length > 0 && profile.digitalMenuEnabled ? (
            <OrderTypeStrip
              options={options}
              current={choice}
              branch={branch}
              onChoose={switchMethod}
              onChangeBranch={() => setSheetOpen(true)}
            />
          ) : null}
          {(menu?.sections ?? []).length > 1 ? (
            <div className="flex items-center gap-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(menu?.sections ?? []).map((section, idx) => (
                <CategoryTab
                  key={idx}
                  idx={idx}
                  name={section.name ?? "Menu"}
                  active={selectedCategoryIdx === idx || activeSection === idx}
                  onSelect={scrollToSection}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

        <div className="pt-3" id="menu">
          {!profile.digitalMenuEnabled ? (
            <div className="sf-info-card rounded-[16px] border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
              <p className="text-base font-semibold text-ink">This shop takes orders by phone. Please call us.</p>
              {phone ? (
                <a
                  href={`tel:${phone}`}
                  className="mx-auto mt-3 flex min-h-touchlg w-fit items-center gap-2 rounded-full border border-strong bg-surface px-5 text-base font-extrabold text-ink transition hover:bg-brand-soft"
                >
                  <Phone className="h-5 w-5" aria-hidden /> Call {phone}
                </a>
              ) : null}
            </div>
          ) : menuLoading && !menu ? (
            <div role="status" aria-label="Loading…">
              <MenuSkeleton />
            </div>
          ) : menuMissing || (menuError && !menu) ? (
            <div role="alert" className="sf-info-card rounded-[16px] border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
              <p className="text-base font-semibold text-ink">
                {menuMissing
                  ? "The menu is not ready yet. Please try again in a little while, or call the restaurant."
                  : "We could not load the menu. Please check your connection and try again."}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="lg"
                  className="min-h-touchlg rounded-full px-6 font-extrabold"
                  onClick={() => void menuQuery.refetch()}
                  disabled={menuQuery.isFetching}
                >
                  {menuQuery.isFetching ? "Trying again…" : "Try again"}
                </Button>
                {phone ? (
                  <a
                    href={`tel:${phone}`}
                    className="flex min-h-touchlg items-center gap-2 rounded-full border border-strong bg-surface px-5 text-base font-extrabold text-ink transition hover:bg-brand-soft"
                  >
                    <Phone className="h-5 w-5" aria-hidden /> Call us
                  </a>
                ) : null}
              </div>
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
                <p role="status" className="py-1 text-sm text-muted">
                  {filteredSections.reduce((n, f) => n + f.section.items.length, 0)} food found for “{search.trim()}”
                </p>
              ) : null}
              {filteredSections.length === 0 ? (
                <div className="py-4 text-center">
                  <p className="text-base text-muted">{search ? "No food found. Try another word." : "No food on the menu yet."}</p>
                  {search ? (
                    <Button variant="outline" size="sm" className="mt-1" onClick={() => setSearch("")}>
                      See all food
                    </Button>
                  ) : null}
                </div>
              ) : (
                <>
                  {/* View toggle: list / grid */}
                  <div className="mb-3 flex items-center justify-between gap-2 px-2">
                    <span className="text-sm font-semibold text-muted">Menu view</span>
                    <div className="flex items-center gap-1 rounded-full border border-line bg-warm p-1">
                      <button
                        type="button"
                        onClick={() => setViewMode("grid")}
                        aria-pressed={viewMode === "grid"}
                        aria-label="Picture view"
                        className={cn(
                          "flex min-h-touch min-w-touch items-center justify-center rounded-full transition active:scale-95",
                          viewMode === "grid"
                            ? "bg-surface text-brand-deep shadow-card ring-1 ring-line"
                            : "bg-transparent text-muted",
                        )}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                          <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("list")}
                        aria-pressed={viewMode === "list"}
                        aria-label="List view"
                        className={cn(
                          "flex min-h-touch min-w-touch items-center justify-center rounded-full transition active:scale-95",
                          viewMode === "list"
                            ? "bg-surface text-brand-deep shadow-card ring-1 ring-line"
                            : "bg-transparent text-muted",
                        )}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                          <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                          <line x1="3" y1="9" x2="21" y2="9" />
                          <line x1="3" y1="15" x2="21" y2="15" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  {filteredSections.map(({ section, idx }) => (
                    <section key={`${section.name ?? "menu"}-${idx}`} id={`menu-section-${idx}`} className="mb-6 scroll-mt-[190px] sm:scroll-mt-[120px]">
                      <h3 className="sf-section-title pb-2 pt-6 text-xl font-extrabold leading-tight tracking-tight text-ink">
                        {section.name ?? "Menu"}
                      </h3>
                      {viewMode === "list" ? (
                        <div className="sf-menu-grid grid grid-cols-1 gap-0 md:grid-cols-2 md:gap-3 lg:grid-cols-3">
                          {section.items.map((item) => (
                            <div
                              key={item.orderCode}
                              role="button"
                              tabIndex={0}
                              aria-disabled={item.isAvailable === false}
                              aria-label={item.name}
                              onClick={() => setSelectedItem(item)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedItem(item);
                                }
                              }}
                              className={cn(
                                "sf-item-card flex w-full cursor-pointer items-start justify-between gap-3 border-b border-line bg-surface py-4 text-left last:border-b-0 md:gap-3 md:rounded-xl md:border md:border-line md:px-3 md:py-3 md:last:border-b md:shadow-card md:transition md:hover:border-brand",
                                item.isAvailable === false && "opacity-60",
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <h4 className="text-base font-bold leading-snug text-ink">
                                  {item.name}
                                </h4>
                                <p className="mt-1.5 text-base font-semibold tabular-nums leading-none text-brand-deep">
                                  {item.variants.length > 0 ? "Starting " : ""}
                                  {money(publicItemDisplayPrice(item), item.currency)}
                                </p>
                                {item.description ? (
                                  <p className="mt-1.5 line-clamp-2 text-sm font-normal leading-snug text-muted">
                                    {item.description}
                                  </p>
                                ) : null}
                                <ChoiceChips item={item} />
                              </div>
                              <div className="relative h-[96px] w-[96px] shrink-0 md:h-[118px] md:w-[118px]">
                                <div className="relative h-full w-full overflow-hidden rounded-xl bg-warm">
                                  {item.imageUrl ? (
                                    <img
                                      src={resolveMediaUrl(item.imageUrl) ?? undefined}
                                      alt=""
                                      loading="lazy"
                                      className="pointer-events-none h-full w-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                      <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                    </div>
                                  )}
                                </div>
                                {item.isAvailable === false ? (
                                  <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-surface/80 text-sm font-extrabold uppercase tracking-wide text-muted">
                                    Finished
                                  </span>
                                ) : !addDisabledReason ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (itemNeedsChoices(item)) setSelectedItem(item);
                                      else cart.add(buildCartLine(item, { quantity: 1 }));
                                    }}
                                    aria-label={itemNeedsChoices(item) ? `Choose options for ${item.name}` : `Add ${item.name} to cart`}
                                    className="absolute -bottom-2 -right-2 z-10 flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-on-brand shadow-card ring-2 ring-surface transition hover:bg-brand-deep active:scale-95"
                                  >
                                    <Plus className="h-6 w-6" aria-hidden />
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="-mx-4">
                          <div className="overflow-x-auto pb-2 scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                            <div className="flex w-max gap-2.5 pl-4 pr-4">
                              {section.items.map((item) => (
                                <div
                                  key={item.orderCode}
                                  className="w-[calc((100vw-2.5rem)/2.35)] max-w-[12rem] shrink-0 sm:w-[11.5rem] sm:max-w-none"
                                >
                                  <div className="sf-item-card relative flex h-full flex-col overflow-hidden rounded-xl bg-surface text-left ring-1 ring-line transition duration-200 hover:-translate-y-0.5 hover:shadow-card">
                                    <button type="button" onClick={() => setSelectedItem(item)} className="flex min-w-0 flex-1 flex-col text-left">
                                      <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden bg-warm">
                                        {item.imageUrl ? (
                                          <img
                                            src={resolveMediaUrl(item.imageUrl) ?? undefined}
                                            alt=""
                                            loading="lazy"
                                            className="absolute inset-0 h-full w-full object-cover object-top transition duration-500 hover:scale-105"
                                          />
                                        ) : (
                                          <div className="absolute inset-0 flex h-full w-full items-center justify-center bg-brand-soft text-brand-deep">
                                            <UtensilsCrossed className="h-6 w-6" aria-hidden />
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex min-h-0 flex-1 flex-col justify-between gap-1 px-3 pb-12 pt-2.5">
                                        <h4 className="line-clamp-2 text-sm font-bold leading-snug tracking-tight text-ink">
                                          {item.name}
                                        </h4>
                                        <p className="truncate text-sm font-bold tabular-nums text-brand-deep">
                                          {item.variants.length > 0 ? "Starting " : ""}{money(publicItemDisplayPrice(item), item.currency)}
                                        </p>
                                        <ChoiceChips item={item} />
                                        {item.description ? (
                                          <p className="line-clamp-2 text-sm font-normal leading-snug text-muted">
                                            {item.description}
                                          </p>
                                        ) : null}
                                      </div>
                                    </button>
                                    {item.isAvailable === false ? (
                                      <span className="absolute bottom-2 end-2 z-10 rounded-full bg-warm px-3 py-1 text-sm font-extrabold text-muted">
                                        Finished
                                      </span>
                                    ) : !addDisabledReason ? (
                                      <button
                                        type="button"
                                        onClick={() => (itemNeedsChoices(item) ? setSelectedItem(item) : cart.add(buildCartLine(item, { quantity: 1 })))}
                                        aria-label={itemNeedsChoices(item) ? `Choose options for ${item.name}` : `Add ${item.name} to cart`}
                                        className="absolute -bottom-2 -right-2 z-10 flex min-h-touch min-w-touch items-center justify-center rounded-full bg-brand text-on-brand shadow-card ring-2 ring-surface transition hover:bg-brand-deep active:scale-95"
                                      >
                                        <Plus className="h-6 w-6" aria-hidden />
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </section>
                  ))}
                </>
              )}
            </>
          ) : null}
        </div>
            </>
          }
        />
      </div>

      <footer className="sf-shop-footer mt-8">
        <div className="mx-auto max-w-6xl px-4 py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              {profile.logoUrl ? (
                <img src={resolveMediaUrl(profile.logoUrl) ?? undefined} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-white/20" />
              ) : (
                <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-lg font-extrabold">
                  {profile.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-lg font-extrabold tracking-tight">{profile.name}</p>
                {profile.descriptionShort ? (
                  <p className="truncate text-sm text-white/75">{profile.descriptionShort}</p>
                ) : null}
              </div>
            </div>
            <nav className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Menu shortcuts">
              {(menu?.sections ?? []).map((section, idx) => (
                <a
                  key={idx}
                  href={`#menu-section-${idx}`}
                  className="inline-flex min-h-touch shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm font-bold underline-offset-4 transition hover:underline"
                >
                  {section.name ?? "Menu"}
                </a>
              ))}
            </nav>
          </div>
          <div className="mt-4 flex flex-col items-center justify-between gap-1 border-t border-white/15 pt-4 text-sm text-white/70 sm:flex-row">
            <p>© {new Date().getFullYear()} {profile.name}</p>
            <p>Powered by <span className="font-bold text-white">Dastarkhwan</span></p>
          </div>
        </div>
      </footer>

      <LocationSheet
        open={showSheet}
        shopName={profile.name}
        branches={branches}
        current={savedLocation}
        notice={locationNotice}
        onConfirm={confirmLocation}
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


/** Plain chips so sizes/add-ons are visible on the menu itself, not only
 *  after tapping: "2 sizes" / "Add-ons". */
function ChoiceChips({ item }: { item: PublicMenuItem }) {
  if (item.variants.length === 0 && item.modifierGroups.length === 0) return null;
  return (
    <p className="mt-1.5 flex flex-wrap gap-1 text-xs font-bold text-brand-deep">
      {item.variants.length > 0 ? (
        <span className="rounded-full bg-brand-soft px-2 py-0.5">{item.variants.length} {item.variants.length === 1 ? "size" : "sizes"}</span>
      ) : null}
      {item.modifierGroups.length > 0 ? (
        <span className="rounded-full bg-brand-soft px-2 py-0.5">Add-ons</span>
      ) : null}
    </p>
  );
}

export default function StorefrontPage() {
  const { slug = "", branchCode } = useParams<{ slug: string; branchCode?: string }>();
  const profileQuery = useQuery({ queryKey: ["public", "profile", slug], queryFn: () => getProfile(slug) });
  const profile = profileQuery.data;
  // One branch source for the whole page: the dedicated public branches
  // endpoint (no menu or other UI data). The profile's copy is only the
  // fallback while it loads or if it fails.
  const branchesQuery = useQuery({
    queryKey: ["public", "branches", slug],
    queryFn: () => getBranches(slug),
    enabled: !!slug,
  });
  const branches = useMemo(
    () => branchesQuery.data ?? profile?.branches ?? [],
    [branchesQuery.data, profile],
  );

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
    () => (profile ? resolveBranch(branches, branchCode) : { branch: undefined, unknownBranch: false }),
    [profile, branches, branchCode],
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
      <main className="sf-root mx-auto max-w-3xl p-4" {...shopLookRootProps(profile)}>
        <div role="alert" className="sf-info-card rounded-[16px] border border-line bg-surface p-4 text-center shadow-sm ring-1 ring-line">
          <h1 className="mb-1 text-xl font-bold text-ink">{profile.name}</h1>
          <p className="text-base text-ink">We could not find this branch. Pick one from the shop page.</p>
          <Link to={`/s/${slug}`} className="mt-1 inline-block">
            <Button size="sm">Go to the shop page</Button>
          </Link>
        </div>
      </main>
    );
  }

  return (
    <CartProvider slug={slug} branchCode={branch?.code ?? null}>
      <StorefrontInner slug={slug} profile={profile} branch={branch} branches={branches} />
    </CartProvider>
  );
}

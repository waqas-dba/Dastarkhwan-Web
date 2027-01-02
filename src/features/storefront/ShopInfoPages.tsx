import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useShopRoute } from "./shopRoute";
import { shopPagePath } from "./shopLinks";
import { useQuery } from "@tanstack/react-query";
import {
  Clock,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  Search,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { ErrorState, problemMessage } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import { Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { visibleRefetchInterval } from "@/lib/polling";
import { mapTileConfig } from "@/lib/mapConfig";
import { getPublicCustomerPolicy, type CustomerPolicyKind } from "./customerPolicies";
import { getProfile, whatsAppLink, firstPaintRetry } from "./api";
import { applyShopFavicon } from "@/lib/shareMeta";
import {
  areaOf,
  formatIntervalTime,
  branchLabel,
  CallLink,
  channelWords,
  DirectionsLink,
  directionsUrl,
  fullAddress,
  OpenDot,
  selectedBranchFirst,
  ShopLogo,
  statusLineOf,
  telHref,
} from "./shopInfo";
import { AboutSection, aboutConfigured, hoursConfigured, ShopAnnouncement, ShopFooter, shopLookOf, shopLookRootProps, socialLinksOf, WeeklyHours } from "./shopLook";
import { weeklyHoursOf } from "./orderType";
import { ShopNavbar, type InfoPageKey } from "./ShopHeader";
import { ShopBottomNav } from "./BottomNav";
import { LocationSheet } from "./LocationSheet";
import { LocationGate } from "./LocationGate";
import { loadLocation, saveLocation } from "./location";
import { clearStoredCart, noteBranchSwitchCart, storedCartCount, storedCartFoodTotal } from "./cart";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";

/**
 * Separate public shop pages: Contact us, Branches search with a
 * map, and the shop's published Privacy Policy / Ordering Terms
 * (checkpoint customer-policies surface, kept end-to-end in the
 * owner hybrid ruling 2026-12-21). v6 owner ruling: Branches and
 * Hours are SEPARATE pages and About is its own page (never a menu
 * section); Hours/About links and pages exist only when configured
 * (theme toggle + real data), otherwise absent / fall back. Contact/Branches facts come
 * from the one public profile payload (GET /s/{slug}, branches
 * embedded); policy text comes from the public policy read and is
 * never invented — unpublished means the plain not-published state.
 * Nothing is invented, missing data means the element is absent,
 * never a dead button. Plain words, big tap targets, icon + word
 * labels, compact border-over-shadow rows.
 */

function useShop(slug: string) {
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: ({ signal }) => getProfile(slug, signal),
    retry: firstPaintRetry,
    enabled: !!slug,
    staleTime: 60_000,
    // Q-01: live refresh while visible (60s) + on return to the tab,
    // so open/closed, sold-out and prices never go stale on a page
    // left open. TanStack pauses the interval in background tabs.
    refetchInterval: visibleRefetchInterval(60_000),
    refetchOnWindowFocus: true,
  });
  const profile = profileQuery.data;
  const branches = profile?.branches ?? [];
  return { profileQuery, profile, branches };
}

function ShopInfoShell({
  active,
  title,
  requireLocation = true,
  children,
}: {
  active: InfoPageKey;
  title: string;
  /** Policy pages only: a customer must be able to read the shop's
   *  Privacy Policy / Ordering Terms without first picking a city
   *  and branch (owner hybrid ruling 2026-12-21). Contact/Branches
   *  keep the mandatory gate; menu/ordering gating is unchanged,
   *  and contact stays reachable inside the gate sheet. */
  requireLocation?: boolean;
  children: (
    profile: StoreProfile,
    branches: PublicBranch[],
    savedCode: string | null,
    showHours: boolean,
  ) => ReactNode;
}) {
  const { base } = useShopRoute();
  const { slug } = useShopRoute();
  const navigate = useNavigate();
  const { profileQuery, profile, branches } = useShop(slug);
  const [locationOpen, setLocationOpen] = useState(false);
  // Q-12h (L9-12): per-shop page title, restored on leave.
  const shopName = profile?.name;
  const shopLogo = profile?.logoUrl;
  useEffect(() => {
    if (!shopName) return;
    const previous = document.title;
    document.title = `${title} — ${shopName}`;
    const restoreFavicon = applyShopFavicon(shopLogo);
    return () => { document.title = previous; restoreFavicon(); };
  }, [shopName, shopLogo, title]);
  const [saved, setSaved] = useState(() => loadLocation(slug));

  // ONE identical header on every shop page (owner ruling 2026-12-15):
  // name left, page links centered, location + cart at the end — the
  // same ShopNavbar the menu page uses, never a duplicated variant.
  const savedBranch = saved ? branches.find((b) => b.code === saved.branchCode) : undefined;
  const header = profile ? (
    <ShopNavbar
      profile={profile}
      active={active}
      cartCount={storedCartCount(slug, saved?.branchCode)}
      cartTotal={storedCartFoodTotal(slug, saved?.branchCode)}
      statusLabel={savedBranch?.availability ? `${savedBranch.availability.isOpen ? "Open now" : "Closed now"} · ${savedBranch.name}` : null}
      // Q-04 (L2-12): keep the branch segment so the cart that opens
      // is the saved branch's own, not a re-resolved guess.
      onCart={() =>
        navigate(saved ? `${shopPagePath(base, "home")}?cart=1` : `${shopPagePath(base, "home")}?cart=1`)
      }
      homeHref={shopPagePath(base, "home")}
      locationLabel={
        saved && savedBranch
          ? `${saved.method === "delivery" ? "Delivery" : saved.method === "pickup" ? "Pickup" : "Dine-in"} · ${savedBranch.name}${saved.area ? `, ${saved.area}` : ""}`
          : null
      }
      method={saved?.method ?? null}
      onChangeLocation={() => setLocationOpen(true)}
      mobileApp
    />
  ) : (
    <div className="min-h-[64px] bg-surface" aria-hidden />
  );

  if (profileQuery.isLoading && !profile) {
    return (
      <main id="main-content" tabIndex={-1} className="sf-root w-full pb-16 outline-none" aria-busy="true">
        {header}
        <div className="mx-auto w-full max-w-6xl px-4 py-6" role="status" aria-label="Loading…">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="mt-6 h-64 w-full rounded-card" />
        </div>
      </main>
    );
  }
  if (profileQuery.isError || !profile) {
    return (
      <main id="main-content" tabIndex={-1} className="sf-root mx-auto w-full max-w-3xl px-4 py-10 outline-none">
        <ErrorState
          // B-01: name the actual failure (server unreachable /
          // offline / permission), never blame the connection for
          // a server outage.
          message={problemMessage(profileQuery.error)}
          onRetry={() => void profileQuery.refetch()}
        />
      </main>
    );
  }

  const page = (
    <main id="main-content" tabIndex={-1} className="sf-root sf-has-bottom-nav w-full outline-none" {...shopLookRootProps(profile)}>
      {header}
      <ShopAnnouncement profile={profile} />
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <h1 className="pb-2 pt-4 text-xl font-extrabold tracking-tight text-ink sm:text-2xl">{title}</h1>
        {children(
          profile,
          branches,
          // A saved code naming a branch that no longer exists is
          // not a saved branch (policy pages render before any gate
          // validation could clear it).
          savedBranch ? saved!.branchCode : null,
          shopLookOf(profile).showHours,
        )}
      </div>
      {/* The same one shop footer as the menu page, with the
          customer's saved branch facts (no branch guessed before a
          pick — on gated pages a pick normally exists; on policy
          pages the footer is branch-less until one does). */}
      <ShopFooter profile={profile} branch={savedBranch} branchLabelKind="your" />
      <ShopBottomNav
        base={base}
        profile={profile}
        active="more"
        cartCount={storedCartCount(slug, saved?.branchCode)}
        onChangeLocation={() => setLocationOpen(true)}
        locationLabel={saved && savedBranch ? `${saved.method === "delivery" ? "Delivery" : saved.method === "pickup" ? "Pickup" : "Dine-in"} · ${savedBranch.name}` : null}
      />
      <LocationSheet
        open={locationOpen}
        shopName={profile.name}
        branches={branches}
        current={saved}
        cartGuard={
          saved && storedCartCount(slug, saved.branchCode) > 0
            ? {
                branchCode: saved.branchCode,
                branchName: savedBranch?.name ?? saved.branchCode,
                itemCount: storedCartCount(slug, saved.branchCode),
                onStartFresh: () => clearStoredCart(slug, saved.branchCode),
              }
            : null
        }
        onConfirm={(location) => {
          // Same cart-revalidation notice as the menu/gate switch
          // paths: switching branch swaps the per-branch cart, and
          // the destination must say so instead of foods silently
          // appearing/disappearing. A first-ever selection is not a
          // switch and records nothing.
          if (saved && saved.branchCode !== location.branchCode) {
            noteBranchSwitchCart(slug, saved.branchCode, location.branchCode);
          }
          saveLocation(slug, location);
          setSaved(location);
          setLocationOpen(false);
          // Q-04 (L2-12): stay on this info page — changing location
          // updates the header/footer facts here instead of throwing
          // the customer back to the menu mid-read.
        }}
        onJustBrowse={() => setLocationOpen(false)}
        onClose={() => setLocationOpen(false)}
      />
    </main>
  );

  // Mandatory location gate (owner 2026-12-16): Contact/Branches are
  // inside the storefront, so a first visit there asks city+branch
  // first, exactly like the menu — no side door around the gate, and
  // contact (call/WhatsApp) stays reachable inside the gate sheet.
  // The change-location sheet above stays dismissible once inside.
  // Policy pages are the one exemption (requireLocation=false): the
  // shop's Privacy Policy / Ordering Terms must be readable without
  // a location pick; ordering/menu gating is untouched.
  if (!requireLocation) return page;
  return (
    <LocationGate
      slug={slug}
      profile={profile}
      branches={branches}
      branchesLoading={false}
      branchesError={false}
      onRetryBranches={() => void profileQuery.refetch()}
      onConfirmed={(location) => setSaved(location)}
    >
      {() => page}
    </LocationGate>
  );
}

/* ── Shared compact branch row (Contact + Branches) ─────────────────── */

/** One action-button shape for every info-page action: ≥44px tall up
 *  to 1023px, a consistent 40px floor at lg, border over shadow. */
const ACTION_CLASS =
  "flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-3 py-2 text-center text-sm font-extrabold leading-tight text-ink transition hover:bg-brand-soft active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 lg:min-h-10";
const PRIMARY_ACTION_CLASS =
  "flex min-h-touch items-center justify-center gap-2 rounded-control bg-brand px-3 py-2 text-center text-sm font-extrabold leading-tight text-on-brand transition hover:bg-brand-deep active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 lg:min-h-10";
/** Actions sit two-per-row on phones (long labels wrap inside their
 *  cell) instead of stacking one 44px row each; from sm they flow. */
const ACTIONS_GRID_CLASS = "mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap";

function StatusLine({ branch }: { branch: PublicBranch }) {
  const status = statusLineOf(branch);
  if (!status) return null;
  return (
    <p className="flex items-center gap-2 text-sm font-bold text-ink">
      {branch.availability ? <OpenDot open={branch.availability.isOpen} /> : null}
      <Clock className="h-4 w-4 shrink-0 text-brand-deep" aria-hidden />
      {status}
    </p>
  );
}

function WhatsAppButton({
  number,
  label,
  ariaLabel,
}: {
  number: string | null | undefined;
  label: string;
  ariaLabel?: string;
}) {
  const href = whatsAppLink(number);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" aria-label={ariaLabel} className={ACTION_CLASS}>
      <MessageCircle className="h-5 w-5" aria-hidden /> {label}
    </a>
  );
}

function hasCoords(branch: PublicBranch): branch is PublicBranch & { latitude: number; longitude: number } {
  return (
    typeof branch.latitude === "number" &&
    typeof branch.longitude === "number" &&
    Number.isFinite(branch.latitude) &&
    Number.isFinite(branch.longitude) &&
    !(branch.latitude === 0 && branch.longitude === 0)
  );
}

/**
 * The one branch row both info pages list (saved branch first, badged
 * "Your branch"). Every fact/action is configured-only: no number =
 * no call button, no pin = no Directions, no hours data or the
 * owner's showHours toggle off = no Opening hours trigger (the status
 * line itself is never gated). Branch-own numbers are preferred; the
 * shop fallback is labelled "the shop" and is deduped away only when
 * the shop strip above already shows that same number (Contact) — on
 * Branches there is no strip, so the fallback always shows.
 */
function BranchRow({
  profile,
  branch,
  isSaved,
  showHours,
  shopStripShowsCall = false,
  shopStripShowsWhatsApp = false,
  orderLabel,
  shownOnMap = false,
  onShowOnMap,
  showNoPinNote = false,
}: {
  profile: StoreProfile;
  branch: PublicBranch;
  isSaved: boolean;
  showHours: boolean;
  shopStripShowsCall?: boolean;
  shopStripShowsWhatsApp?: boolean;
  orderLabel: string;
  shownOnMap?: boolean;
  onShowOnMap?: () => void;
  showNoPinNote?: boolean;
}) {
  const { base } = useShopRoute();
  const address = fullAddress(branch);
  const channels = channelWords(branch);
  // Q-10c/L8-11: branch contacts are branch-own only in the payload —
  // fall back to the shop number here and label it as the shop's,
  // never as the branch's.
  const branchPhone = telHref(branch.phone) ? branch.phone : null;
  const fallbackPhone =
    !branchPhone && telHref(profile.phone) && !shopStripShowsCall ? profile.phone : null;
  const branchWhatsApp = whatsAppLink(branch.whatsAppNumber) ? branch.whatsAppNumber : null;
  const fallbackWhatsApp =
    !branchWhatsApp && whatsAppLink(profile.whatsAppNumber) && !shopStripShowsWhatsApp
      ? profile.whatsAppNumber
      : null;
  return (
    <li>
      <section
        aria-label={branchLabel(branch)}
        className={cn(
          "sf-info-card rounded-card border bg-surface p-3 transition sm:p-4",
          shownOnMap ? "border-brand ring-2 ring-brand" : "border-line",
        )}
      >
        <h2 className="flex flex-wrap items-center gap-2 text-lg font-extrabold tracking-tight text-ink">
          <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          {branchLabel(branch)}
          {isSaved ? (
            <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-sm font-extrabold text-brand-deep">
              Your branch
            </span>
          ) : null}
          {branch.isMain ? (
            <span className="rounded-badge bg-warm px-2 py-0.5 text-sm font-extrabold text-ink">
              Main branch
            </span>
          ) : null}
          {shownOnMap ? (
            <span className="rounded-badge bg-brand px-2 py-0.5 text-sm font-extrabold text-on-brand">
              Shown on map
            </span>
          ) : null}
        </h2>
        <div className="mt-1 flex flex-wrap items-center gap-x-3">
          <StatusLine branch={branch} />
          {showHours && (branch.weeklyHours?.days?.length ?? 0) > 0 ? (
            <Link
              to={`${base}/hours?branch=${encodeURIComponent(branch.code)}`}
              aria-label={`Hours: ${branchLabel(branch)}`}
              className="inline-flex min-h-touch items-center gap-1.5 rounded-control px-2 text-sm font-semibold text-brand-deep underline-offset-4 hover:underline lg:min-h-10"
            >
              <Clock className="h-4 w-4 shrink-0" aria-hidden />
              Hours
            </Link>
          ) : null}
        </div>
        {address ? <p className="mt-1 text-sm leading-relaxed text-ink">{address}</p> : null}
        {channels.length > 0 ? (
          <p className="mt-1 text-sm font-semibold text-muted">{channels.join(" · ")}</p>
        ) : null}
        {showNoPinNote && !hasCoords(branch) ? (
          <p className="mt-1 text-sm font-semibold text-muted">Map location not set up for this branch yet</p>
        ) : null}
        <div className={ACTIONS_GRID_CLASS}>
          <Link
            to={shopPagePath(base, "home")}
            aria-label={`${orderLabel}: ${branchLabel(branch)}`}
            className={PRIMARY_ACTION_CLASS}
          >
            <UtensilsCrossed className="h-5 w-5" aria-hidden />
            {orderLabel}
          </Link>
          {branchPhone ? (
            <CallLink phone={branchPhone} ariaLabel={`Call ${branchPhone}: ${branch.name}`}>
              Call {branchPhone}
            </CallLink>
          ) : fallbackPhone ? (
            <CallLink phone={fallbackPhone}>Call the shop {fallbackPhone}</CallLink>
          ) : null}
          {branchWhatsApp ? (
            <WhatsAppButton
              number={branchWhatsApp}
              label="WhatsApp"
              ariaLabel={`WhatsApp ${branch.name}`}
            />
          ) : fallbackWhatsApp ? (
            <WhatsAppButton number={fallbackWhatsApp} label="WhatsApp the shop" />
          ) : null}
          {branch.email?.trim() ? (
            <a href={`mailto:${branch.email.trim()}`} className={ACTION_CLASS}>
              <Mail className="h-5 w-5" aria-hidden />
              {branch.email.trim()}
            </a>
          ) : null}
          <DirectionsLink branch={branch} />
          {onShowOnMap && hasCoords(branch) ? (
            <button
              type="button"
              onClick={onShowOnMap}
              aria-pressed={shownOnMap}
              aria-label={`Show on map: ${branchLabel(branch)}`}
              className={ACTION_CLASS}
            >
              <MapPin className="h-5 w-5" aria-hidden />
              Show on map
            </button>
          ) : null}
        </div>
      </section>
    </li>
  );
}

/* ── Contact us ─────────────────────────────────────────────────────── */

export function ShopContactPage() {
  const { base } = useShopRoute();
  return (
    <ShopInfoShell active="contact" title="Contact us">
      {(profile, branches, savedCode, showHours) => {
        const description = profile.descriptionShort?.trim() || null;
        const socials = socialLinksOf(profile);
        const hasShopContact = !!(
          telHref(profile.phone) ||
          whatsAppLink(profile.whatsAppNumber) ||
          profile.websiteUrl ||
          profile.email?.trim() ||
          socials.length > 0
        );
        const hasShopStrip = hasShopContact || !!description;
        const hasBranchContact = branches.some(
          (b) => fullAddress(b) || telHref(b.phone) || whatsAppLink(b.whatsAppNumber),
        );
        const noContactFacts = !hasShopContact && !hasBranchContact;
        return (
          <div className="pb-4">
            {hasShopStrip ? (
              <section
                aria-label={`Contact ${profile.name}`}
                className="sf-info-card rounded-card border border-line bg-surface p-3 sm:p-4"
              >
                <div className="flex items-center gap-3">
                  <ShopLogo
                    logoUrl={profile.logoUrl}
                    name={profile.name}
                    className="h-10 w-10 shrink-0 rounded-card object-cover"
                    fallbackClassName="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-brand-soft text-base font-extrabold text-brand-deep"
                  />
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-extrabold tracking-tight text-ink">
                      {profile.name}
                    </h2>
                    {description ? (
                      <p className="line-clamp-2 text-sm text-muted">{description}</p>
                    ) : null}
                  </div>
                </div>
                {hasShopContact ? (
                  <div className={ACTIONS_GRID_CLASS}>
                    <CallLink phone={profile.phone}>
                      {profile.phone ? `Call ${profile.phone}` : "Call us"}
                    </CallLink>
                    <WhatsAppButton number={profile.whatsAppNumber} label="WhatsApp us" />
                    {profile.websiteUrl ? (
                      <a
                        href={profile.websiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={ACTION_CLASS}
                      >
                        <Globe className="h-5 w-5" aria-hidden />
                        {profile.websiteUrl.replace(/^https?:\/\//, "")}
                      </a>
                    ) : null}
                    {profile.email?.trim() ? (
                      <a href={`mailto:${profile.email.trim()}`} className={ACTION_CLASS}>
                        <Mail className="h-5 w-5" aria-hidden />
                        {profile.email.trim()}
                      </a>
                    ) : null}
                    {socials.map((link) => (
                      <a
                        key={link.label}
                        href={link.href}
                        target="_blank"
                        rel="noreferrer"
                        className={ACTION_CLASS}
                      >
                        {link.label}
                      </a>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {noContactFacts ? (
              <p className="mt-3 rounded-card border border-line bg-surface p-3 text-sm text-ink sm:p-4">
                This shop has not published a phone number or address yet. You can still order
                from the menu.
              </p>
            ) : null}

            {branches.length > 0 ? (
              <ul className="mt-3 grid gap-3 lg:grid-cols-2" aria-label="Branches">
                {selectedBranchFirst(branches, savedCode).map((branch) => (
                  <BranchRow
                    key={branch.code}
                    profile={profile}
                    branch={branch}
                    isSaved={branch.code === savedCode}
                    showHours={showHours}
                    shopStripShowsCall={hasShopStrip && !!telHref(profile.phone)}
                    shopStripShowsWhatsApp={
                      hasShopStrip && !!whatsAppLink(profile.whatsAppNumber)
                    }
                    orderLabel="Order from this branch"
                  />
                ))}
              </ul>
            ) : noContactFacts ? (
              <p className="mt-3">
                <Link to={shopPagePath(base, "home")} className={cn(PRIMARY_ACTION_CLASS, "inline-flex")}>
                  <UtensilsCrossed className="h-5 w-5" aria-hidden />
                  See menu
                </Link>
              </p>
            ) : null}
          </div>
        );
      }}
    </ShopInfoShell>
  );
}

/* ── Branches search + map ──────────────────────────────────────────── */

function branchSearchText(branch: PublicBranch): string {
  const a = branch.address;
  return [
    branch.name,
    a?.locality,
    a?.city,
    a?.district,
    a?.province,
    a?.building,
    a?.street,
    a?.landmark,
    fullAddress(branch),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * Read-only branch map: Leaflet + OpenStreetMap only (free/open-source,
 * owner rule). Leaflet loads dynamically so map code stays out of the
 * other shop bundles; any failure leaves the list fully usable.
 * Rendered only when at least one branch publishes a pin — no empty
 * placeholder box for missing optional data.
 */
function BranchMap({
  branches,
  selectedCode,
  onSelect,
}: {
  branches: PublicBranch[];
  selectedCode: string | null;
  onSelect: (code: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    map: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    markers: Map<string, any>;
  } | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const pinned = useMemo(() => branches.filter(hasCoords), [branches]);
  const pinnedKey = pinned.map((b) => `${b.code}:${b.latitude},${b.longitude}`).join("|");
  // Q-15e (L10-09): Leaflet + tiles load only when the map nears the
  // viewport; the branch list is fully usable before that. Without
  // IntersectionObserver (old browser/jsdom) load immediately.
  const [nearViewport, setNearViewport] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (nearViewport || !containerRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [nearViewport, pinned.length]);

  useEffect(() => {
    if (pinned.length === 0 || !nearViewport) return;
    let cancelled = false;
    void (async () => {
      try {
        const L = (await import("leaflet")).default;
        await import("leaflet/dist/leaflet.css");
        if (cancelled || !containerRef.current) return;
        stateRef.current?.map.remove();
        const map = L.map(containerRef.current, { scrollWheelZoom: false });
        // Tiles from the one configurable provider (mapConfig.ts), like
        // MapPicker/MapEditorDialog — a deployment's own tile server and
        // attribution apply here too, not hardcoded public OSM.
        const tiles = mapTileConfig();
        L.tileLayer(tiles.url, { maxZoom: 19, attribution: tiles.attribution }).addTo(map);
        const markers = new Map<string, ReturnType<typeof L.marker>>();
        const pinIcon = L.divIcon({
          className: "",
          html: '<span style="display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:9999px 9999px 9999px 4px;transform:rotate(-45deg);background:var(--sf-primary,#145A46);border:2px solid #fff;box-shadow:0 2px 8px rgb(0 0 0 / 0.35)"><span style="width:12px;height:12px;border-radius:9999px;background:var(--sf-accent,#D99A2B)"></span></span>',
          iconSize: [34, 34],
          iconAnchor: [17, 32],
          popupAnchor: [0, -30],
        });
        for (const branch of pinned) {
          const marker = L.marker([branch.latitude, branch.longitude], {
            icon: pinIcon,
            title: branchLabel(branch),
            keyboard: true,
          }).addTo(map);
          const area = areaOf(branch);
          const esc = (s: string) =>
            s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          // Q-10a: the popup carries the full address (landmark
          // included) plus Directions/Call — a pin alone cannot be
          // navigated to or phoned. Popup links keep a ≥44px target.
          const address = fullAddress(branch);
          const dir = directionsUrl(branch);
          const tel = telHref(branch.phone);
          const linkStyle =
            'style="display:inline-flex;min-height:44px;align-items:center;padding:0 8px;font-weight:700"';
          const actions = [
            dir ? `<a href="${esc(dir)}" target="_blank" rel="noreferrer" ${linkStyle}>Directions</a>` : "",
            tel ? `<a href="${esc(tel)}" ${linkStyle}>Call branch</a>` : "",
          ].filter(Boolean).join(" · ");
          marker.bindPopup(
            `<strong>${esc(branch.name)}</strong>${area ? `<br/>${esc(area)}` : ""}` +
              `${address ? `<br/>${esc(address)}` : ""}` +
              `${actions ? `<br/>${actions}` : ""}`,
          );
          marker.on("click", () => onSelectRef.current(branch.code));
          markers.set(branch.code, marker);
        }
        if (pinned.length === 1) {
          map.setView([pinned[0]!.latitude, pinned[0]!.longitude], 14);
        } else {
          map.fitBounds(
            L.latLngBounds(pinned.map((b) => [b.latitude, b.longitude] as [number, number])),
            { padding: [36, 36] },
          );
        }
        stateRef.current = { map, markers };
      } catch {
        // Map is a helper, never a blocker: the branch list still works.
      }
    })();
    return () => {
      cancelled = true;
      stateRef.current?.map.remove();
      stateRef.current = null;
    };
    // Rebuild only when the set of pinned branches actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinnedKey, nearViewport]);

  useEffect(() => {
    if (!selectedCode) return;
    const state = stateRef.current;
    const branch = pinned.find((b) => b.code === selectedCode);
    if (!state || !branch) return;
    // Q-13f (L9-18): no animated flight under reduced motion.
    const target: [number, number] = [branch.latitude, branch.longitude];
    const zoom = Math.max(state.map.getZoom(), 14);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      state.map.setView(target, zoom, { animate: false });
    } else {
      state.map.flyTo(target, zoom);
    }
    state.markers.get(selectedCode)?.openPopup();
  }, [selectedCode, pinned]);

  if (pinned.length === 0) {
    return (
      <p className="text-sm font-semibold text-muted">
        None of the branches shown has a map pin yet. The list still shows every branch and its
        address.
      </p>
    );
  }
  return (
    <>
      <p id="branch-map-instructions" className="sr-only">
        Map of branches. Tab to a branch pin and press Enter to see its details. The branch list
        has the same information.
      </p>
      <div
        ref={containerRef}
        role="region"
        aria-label="Map of branches"
        aria-describedby="branch-map-instructions"
        className="z-0 flex h-72 w-full items-center justify-center overflow-hidden rounded-card border border-line bg-warm lg:h-full lg:min-h-[420px]"
      >
        {!nearViewport ? (
          <p className="p-5 text-center text-sm font-semibold text-ink">
            Map loading… the branch list above has every branch and its address.
          </p>
        ) : null}
      </div>
    </>
  );
}

export function ShopBranchesPage() {
  return (
    <ShopInfoShell active="branches" title="Our branches">
      {(profile, branches, savedCode, showHours) => (
        <BranchesSearch
          profile={profile}
          branches={branches}
          savedCode={savedCode}
          showHours={showHours}
        />
      )}
    </ShopInfoShell>
  );
}

/**
 * The shop's own published policy (checkpoint customer-policies
 * surface): version + published date + the exact published text.
 * Unpublished (404) is the plain honest state, never invented text;
 * a real load failure is an error with retry. Readable without a
 * location pick — requireLocation=false keeps it out of the
 * mandatory gate (checkout's "Open full page" link inherits that).
 */
export function ShopPolicyPage({ kind }: { kind: CustomerPolicyKind }) {
  const { slug } = useShopRoute();
  const policy = useQuery({
    queryKey: ["public", "customer-policy", slug, kind],
    queryFn: ({ signal }) => getPublicCustomerPolicy(slug, kind, signal),
    enabled: !!slug,
    retry: firstPaintRetry,
    staleTime: 60_000,
  });
  const title = kind === "PrivacyPolicy" ? "Privacy Policy" : "Ordering Terms";
  return (
    <ShopInfoShell active="policy" title={title} requireLocation={false}>
      {(profile) => policy.isLoading ? (
        <div className="min-h-40 rounded-card border border-line bg-surface p-4 text-sm text-muted" role="status">Loading {title.toLowerCase()}…</div>
      ) : policy.isError && !(policy.error instanceof ApiProblem && policy.error.status === 404) ? (
        <ErrorState message={problemMessage(policy.error)} onRetry={() => void policy.refetch()} />
      ) : !policy.data ? (
        <div className="mb-4 max-w-3xl rounded-card border border-line bg-surface p-4 text-sm text-ink" role="status">
          {title} has not been published by {profile.name} yet. Contact the shop if you need more information.
        </div>
      ) : (
        <article className="mb-4 max-w-3xl rounded-card border border-line bg-surface p-4">
          <p className="mb-3 text-xs text-muted">Version {policy.data.version} · Published {new Date(policy.data.publishedAtUtc).toLocaleString()}</p>
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{policy.data.content}</div>
        </article>
      )}
    </ShopInfoShell>
  );
}

function BranchesSearch({
  profile,
  branches,
  savedCode,
  showHours,
}: {
  profile: StoreProfile;
  branches: PublicBranch[];
  savedCode: string | null;
  showHours: boolean;
}) {
  const { base } = useShopRoute();
  const [query, setQuery] = useState("");
  // The pin shown on the map starts as the customer's saved branch,
  // not an arbitrary pin. Showing a pin never changes the saved
  // ordering branch — that stays in the location sheet.
  const [selectedCode, setSelectedCode] = useState<string | null>(savedCode);
  useEffect(() => {
    setSelectedCode(savedCode);
  }, [savedCode]);
  const q = query.trim().toLowerCase();
  const ordered = useMemo(
    () => selectedBranchFirst(branches, savedCode),
    [branches, savedCode],
  );
  const filtered = useMemo(
    () => (q ? ordered.filter((b) => branchSearchText(b).includes(q)) : ordered),
    [ordered, q],
  );
  const savedBranch = savedCode ? branches.find((b) => b.code === savedCode) : undefined;
  const anyCoords = branches.some(hasCoords);

  if (branches.length === 0) {
    return (
      <div className="pb-4">
        <div className="sf-info-card rounded-card border border-line bg-surface p-3 sm:p-4">
          <p className="text-sm font-semibold text-ink">This shop has no branch to show yet.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to={`${base}/contact`} className={ACTION_CLASS}>
              Contact us
            </Link>
            <Link to={shopPagePath(base, "home")} className={PRIMARY_ACTION_CLASS}>
              <UtensilsCrossed className="h-5 w-5" aria-hidden />
              See menu
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const countText =
    filtered.length === branches.length
      ? branches.length === 1
        ? "1 branch"
        : `${branches.length} branches`
      : `${filtered.length} of ${branches.length} branches`;

  return (
    <div className="pb-4">
      <p role="status" className="text-sm font-semibold text-muted">
        {countText}
        {savedBranch ? ` · Your branch: ${branchLabel(savedBranch)}` : ""}
      </p>
      {(
        <div className="relative mt-3">
          <Search
            className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <label htmlFor="branch-search" className="sr-only">
            Search branches by name, area or city
          </label>
          <input
            id="branch-search"
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search branch, area or city…"
            className="min-h-touch w-full rounded-control border border-line bg-surface py-3 pe-12 ps-12 text-base font-semibold text-ink outline-none transition placeholder:font-medium placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand lg:min-h-10"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute end-1.5 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-control text-ink transition hover:bg-brand-soft active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          ) : null}
        </div>
      )}

      {/* Facts first (review P2-2): on phones the branch list comes
          before the map — search, then branch cards, then the map
          below them; on desktop the list is the left column and the
          sticky map the right. DOM order is the visual order at
          every width (no order-* reshuffle). No pin anywhere = no
          map, one muted summary line after the list instead of a
          placeholder box or a repeated note on every card. */}
      <div className="mt-3 flex flex-col gap-4 lg:grid lg:grid-cols-[420px_1fr] lg:items-start">
        <div>
          {filtered.length === 0 ? (
            <div className="rounded-card border border-line bg-surface p-4 text-center">
              <p className="text-sm font-semibold text-ink">No branch matches your search.</p>
              <p className="mt-1 text-sm text-muted">Try the area or city name instead.</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className={cn(PRIMARY_ACTION_CLASS, "mx-auto mt-3")}
              >
                Show all branches
              </button>
            </div>
          ) : (
            <ul className="grid gap-3" aria-label="Branches">
              {filtered.map((branch) => (
                <BranchRow
                  key={branch.code}
                  profile={profile}
                  branch={branch}
                  isSaved={branch.code === savedCode}
                  showHours={showHours}
                  orderLabel="Order from here"
                  shownOnMap={anyCoords && branch.code === selectedCode && hasCoords(branch)}
                  onShowOnMap={anyCoords ? () => setSelectedCode(branch.code) : undefined}
                  // Per-card no-pin note only when other branches do
                  // have pins; with no pins anywhere the one summary
                  // line below says it (never repeated per card).
                  showNoPinNote={anyCoords}
                />
              ))}
            </ul>
          )}
        </div>
        {anyCoords ? (
          <div className="lg:sticky lg:top-4">
            <BranchMap branches={filtered} selectedCode={selectedCode} onSelect={setSelectedCode} />
          </div>
        ) : (
          <p className="text-sm font-semibold text-muted">
            Map location not set up for these branches yet
          </p>
        )}
      </div>
    </div>
  );
}


/* ── Hours (separate page, v6) ──────────────────────────────────────── */

/**
 * Opening hours on their own page — separate from Branches (owner
 * v6 ruling). Branch selector, open/closed in words, a Today line
 * and the full week with today highlighted. Exists only when hours
 * are configured (owner toggle + a published weekly timetable);
 * otherwise the route falls back to Branches and no Hours link is
 * shown anywhere.
 */
export function ShopHoursPage() {
  const { base } = useShopRoute();
  return (
    <ShopInfoShell active="hours" title="Hours">
      {(profile, branches, savedCode) =>
        hoursConfigured(profile) ? (
          <HoursContent profile={profile} branches={branches} savedCode={savedCode} />
        ) : (
          <Navigate to={`${base}/branches`} replace />
        )
      }
    </ShopInfoShell>
  );
}

function HoursContent({
  branches,
  savedCode,
}: {
  profile: StoreProfile;
  branches: PublicBranch[];
  savedCode: string | null;
}) {
  const { base } = useShopRoute();
  const withHours = branches.filter((b) => (b.weeklyHours?.days?.length ?? 0) > 0);
  // Branch context (review P2-1): a branch row's Hours link carries
  // ?branch=<code>, and that branch — not the saved/first one — is
  // preselected. An unknown code or a branch without published
  // hours falls back to the saved branch, then the first with hours.
  const [searchParams] = useSearchParams();
  const branchParam = searchParams.get("branch");
  const paramCode =
    branchParam && withHours.some((b) => b.code === branchParam) ? branchParam : null;
  const [selectedCode, setSelectedCode] = useState<string | null>(
    paramCode ??
      (savedCode && withHours.some((b) => b.code === savedCode)
        ? savedCode
        : (withHours[0]?.code ?? null)),
  );
  // Honour a changed ?branch= while the page stays mounted; a manual
  // selector tap does not change the param, so it is never overridden.
  useEffect(() => {
    if (paramCode) setSelectedCode(paramCode);
  }, [paramCode]);
  const branch = withHours.find((b) => b.code === selectedCode) ?? withHours[0];
  if (!branch) return <Navigate to={`${base}/branches`} replace />;
  const rows = weeklyHoursOf(branch, formatIntervalTime);
  const today = rows?.find((row) => row.isToday);
  const status = statusLineOf(branch);
  return (
    <div className="pb-4">
      {withHours.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a branch">
          {withHours.map((b) => (
            <button
              key={b.code}
              type="button"
              aria-pressed={b.code === branch.code}
              onClick={() => setSelectedCode(b.code)}
              className={cn(
                "inline-flex min-h-touch items-center rounded-control border px-3 text-sm font-semibold transition active:scale-95 lg:min-h-10",
                b.code === branch.code
                  ? "border-brand bg-brand text-on-brand"
                  : "border-strong bg-surface text-ink hover:bg-brand-soft",
              )}
            >
              {branchLabel(b)}
            </button>
          ))}
        </div>
      ) : null}
      <section
        aria-label={`Hours for ${branchLabel(branch)}`}
        className="sf-info-card mt-3 max-w-3xl rounded-card border border-line bg-surface p-4 sm:p-5"
      >
        <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold tracking-tight text-ink">
          <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
          {branchLabel(branch)}
          {branch.code === savedCode ? (
            <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-sm font-semibold text-brand-deep">
              Your branch
            </span>
          ) : null}
        </h2>
        {branch.availability ? (
          <p className="mt-2 flex items-center gap-2 text-base font-semibold text-ink">
            <OpenDot open={branch.availability.isOpen} />
            {branch.availability.isOpen ? "Open now" : "Closed now"}
            {status && status !== "Open now" ? (
              <span className="font-normal text-muted">· {status}</span>
            ) : null}
          </p>
        ) : null}
        {today ? (
          <p className="mt-1 text-base text-ink">
            Today ({today.dayLabel}): {today.hoursLabel}
          </p>
        ) : null}
        <div className="mt-2">
          <WeeklyHours branch={branch} hideStatus />
        </div>
      </section>
    </div>
  );
}

/* ── About (own page, v6 — never a menu section) ────────────────────── */

export function ShopAboutPage() {
  const { base } = useShopRoute();
  return (
    <ShopInfoShell active="about" title="About">
      {(profile) =>
        aboutConfigured(profile) ? (
          <div className="pb-4">
            <AboutSection profile={profile} />
          </div>
        ) : (
          <Navigate to={shopPagePath(base, "home")} replace />
        )
      }
    </ShopInfoShell>
  );
}

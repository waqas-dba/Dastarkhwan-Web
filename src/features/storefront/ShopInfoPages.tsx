import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Clock,
  Globe,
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
import { getPublicCustomerPolicy, type CustomerPolicyKind } from "./customerPolicies";
import { getProfile, whatsAppLink, firstPaintRetry } from "./api";
import { areaOf, branchLabel, CallLink, DirectionsLink, directionsUrl, fullAddress, OpenDot, selectedBranchFirst, statusLineOf, telHref } from "./shopInfo";
import { ShopFooter, shopLookRootProps } from "./shopLook";
import { ShopNavbar, type InfoPageKey } from "./ShopHeader";
import { LocationSheet } from "./LocationSheet";
import { LocationGate } from "./LocationGate";
import { loadLocation, saveLocation } from "./location";
import { clearStoredCart, storedCartCount } from "./cart";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";

/**
 * Separate public shop pages: Contact us, and Branches search with a
 * map. Opening hours have NO page (owner 2026-12-17 20:03) — they
 * live in the Opening Hours popup in the menu hero. All facts come
 * from the same public profile/branches payloads the shop page uses —
 * nothing is invented, and missing data is said plainly instead of showing
 * dead buttons. Plain words, big tap targets, icon + word labels.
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
  children,
}: {
  active: InfoPageKey;
  title: string;
  children: (profile: StoreProfile, branches: PublicBranch[], savedCode: string | null) => ReactNode;
}) {
  const { slug = "" } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { profileQuery, profile, branches } = useShop(slug);
  const [locationOpen, setLocationOpen] = useState(false);
  // Q-12h (L9-12): per-shop page title, restored on leave.
  const shopName = profile?.name;
  useEffect(() => {
    if (!shopName) return;
    const previous = document.title;
    document.title = `${title} — ${shopName}`;
    return () => { document.title = previous; };
  }, [shopName, title]);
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
      // Q-04 (L2-12): keep the branch segment so the cart that opens
      // is the saved branch's own, not a re-resolved guess.
      onCart={() =>
        navigate(saved ? `/s/${slug}/b/${saved.branchCode}?cart=1` : `/s/${slug}?cart=1`)
      }
      homeHref={`/s/${slug}`}
      locationLabel={
        saved
          ? `${saved.method === "delivery" ? "Delivery" : saved.method === "pickup" ? "Pickup" : "Dine-in"} · ${savedBranch?.name ?? saved.branchCode}${saved.area ? `, ${saved.area}` : ""}`
          : null
      }
      method={saved?.method ?? null}
      onChangeLocation={() => setLocationOpen(true)}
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

  // Mandatory location gate (owner 2026-12-16): shop info pages are
  // inside the storefront, so a first visit here asks city+branch
  // first, exactly like the menu — no side door around the gate.
  // The change-location sheet below stays dismissible once inside.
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
      {() => (
    <main id="main-content" tabIndex={-1} className="sf-root w-full outline-none" {...shopLookRootProps(profile)}>
      {header}
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <h1 className="pb-2 pt-6 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">{title}</h1>
        {children(profile, branches, saved?.branchCode ?? null)}
      </div>
      {/* E-12: the same one shop footer as the menu page, with the
          customer's saved branch facts (main branch before a pick). */}
      <ShopFooter profile={profile} />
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
      )}
    </LocationGate>
  );
}

function StatusLine({ branch }: { branch: PublicBranch }) {
  const status = statusLineOf(branch);
  if (!status) return null;
  return (
    <p className="flex items-center gap-2 text-base font-bold text-ink">
      {branch.availability ? <OpenDot open={branch.availability.isOpen} /> : null}
      <Clock className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
      {status}
    </p>
  );
}

function wallTime(value?: string | null): string {
  if (!value) return "";
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = match[2];
  if (hour > 23) return value;
  return `${hour % 12 || 12}:${minute} ${hour >= 12 ? "pm" : "am"}`;
}

function WeeklyHours({ branch }: { branch: PublicBranch }) {
  const days = branch.weeklyHours?.days;
  if (!days?.length) return null;
  const labels = new Map([[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]]);
  return (
    <details className="mt-2 ps-7 text-sm">
      <summary className="min-h-10 cursor-pointer py-2 font-bold text-brand-deep">Regular opening hours</summary>
      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1 border-t border-line pt-2 text-ink">
        {days.map((day) => (
          <div key={day.day} className="contents">
            <dt className="font-semibold">{labels.get(day.day) ?? "Day"}</dt>
            <dd>{day.isClosed || day.intervals.length === 0 ? "Closed" : day.intervals.map((interval) => {
              const start = wallTime(interval.opensAt);
              const finish = wallTime(interval.closesAt);
              const overnight = !!start && !!finish && interval.closesAt! < interval.opensAt!;
              return `${start}–${finish}${overnight ? " next day" : ""}`;
            }).join(", ")}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted">Times are for this branch. Today’s status above includes any current special hours.</p>
    </details>
  );
}

/* ── Contact us ─────────────────────────────────────────────────────── */

function WhatsAppButton({ number, label }: { number: string | null | undefined; label: string }) {
  const href = whatsAppLink(number);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-5 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95"
    >
      <MessageCircle className="h-5 w-5" aria-hidden /> {label}
    </a>
  );
}

export function ShopContactPage() {
  return (
    <ShopInfoShell active="contact" title="Contact us">
      {(profile) => {
        const hasShopContact = !!(profile.phone || whatsAppLink(profile.whatsAppNumber) || profile.websiteUrl);
        return (
          <div className="max-w-3xl pb-4">
            {hasShopContact ? (
              <section aria-label={`Contact ${profile.name}`} className="sf-info-card rounded-card border border-line bg-surface p-4 shadow-card">
                <h2 className="text-lg font-extrabold tracking-tight text-ink">Contact the shop</h2>
                <p className="mt-1 text-sm text-muted">For help with an order, use a contact option below.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <CallLink phone={profile.phone} className="min-h-touch lg:min-h-10 px-5">
                    {profile.phone ? `Call ${profile.phone}` : "Call the shop"}
                  </CallLink>
                  <WhatsAppButton number={profile.whatsAppNumber} label="WhatsApp us" />
                  {profile.websiteUrl ? (
                    <a href={profile.websiteUrl} target="_blank" rel="noreferrer" className="flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-5 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95">
                      <Globe className="h-5 w-5" aria-hidden />
                      {profile.websiteUrl.replace("https://", "").replace("http://", "")}
                    </a>
                  ) : null}
                </div>
              </section>
            ) : (
              <p className="rounded-card border border-line bg-surface p-4 text-sm text-ink">
                The shop has not added public contact details. You can still browse the menu and place an order.
              </p>
            )}
            <section className="mt-3 rounded-card border border-line bg-surface p-4">
              <h2 className="text-base font-extrabold text-ink">Find the right branch</h2>
              <p className="mt-1 text-sm text-muted">See branch addresses, availability and ordering options.</p>
              <Link to={`/s/${profile.slug}/branches`} className="mt-3 inline-flex min-h-touch items-center justify-center gap-2 rounded-control bg-brand px-4 text-sm font-extrabold text-on-brand transition hover:bg-brand-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                <MapPin className="h-5 w-5" aria-hidden /> Find a branch
              </Link>
            </section>
          </div>
        );
      }}
    </ShopInfoShell>
  );
}
/* ── Branches search + map ──────────────────────────────────────────── */

function hasCoords(branch: PublicBranch): branch is PublicBranch & { latitude: number; longitude: number } {
  return (
    typeof branch.latitude === "number" &&
    typeof branch.longitude === "number" &&
    Number.isFinite(branch.latitude) &&
    Number.isFinite(branch.longitude) &&
    !(branch.latitude === 0 && branch.longitude === 0)
  );
}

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
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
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
          // navigated to or phoned.
          const address = fullAddress(branch);
          const dir = directionsUrl(branch);
          const tel = telHref(branch.phone);
          const actions = [
            dir ? `<a href="${esc(dir)}" target="_blank" rel="noreferrer">Directions</a>` : "",
            tel ? `<a href="${esc(tel)}">Call branch</a>` : "",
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
      <div className="flex h-72 w-full items-center justify-center rounded-card border border-line bg-warm p-5 text-center shadow-card lg:h-full lg:min-h-[420px]">
        <p className="max-w-sm text-base font-semibold text-ink">
          Map pins are not published for these branches yet. The branch list still shows every branch and
          its address.
        </p>
      </div>
    );
  }
  return (
    <div
      ref={containerRef}
      role="application"
      aria-label="Map of branches"
      className="z-0 flex h-72 w-full items-center justify-center overflow-hidden rounded-card border border-line bg-warm shadow-card lg:h-full lg:min-h-[420px]"
    >
      {!nearViewport ? (
        <p className="p-5 text-center text-base font-semibold text-ink">
          The map will load here. The branch list below has every branch and its address.
        </p>
      ) : null}
    </div>
  );
}

export function ShopBranchesPage() {
  return (
    <ShopInfoShell active="branches" title="Our branches">
      {(profile, branches, savedCode) => (
        <BranchesSearch profile={profile} branches={branches} savedCode={savedCode} />
      )}
    </ShopInfoShell>
  );
}

export function ShopPolicyPage({ kind }: { kind: CustomerPolicyKind }) {
  const { slug = "" } = useParams<{ slug: string }>();
  const policy = useQuery({
    queryKey: ["public", "customer-policy", slug, kind],
    queryFn: ({ signal }) => getPublicCustomerPolicy(slug, kind, signal),
    enabled: !!slug,
    retry: firstPaintRetry,
    staleTime: 60_000,
  });
  const title = kind === "PrivacyPolicy" ? "Privacy Policy" : "Ordering Terms";
  return (
    <ShopInfoShell active="policy" title={title}>
      {(profile) => policy.isLoading ? (
        <div className="min-h-40 rounded-card border border-line bg-surface p-4 text-sm text-muted" role="status">Loading {title.toLowerCase()}…</div>
      ) : policy.isError && !(policy.error instanceof ApiProblem && policy.error.status === 404) ? (
        <ErrorState message={problemMessage(policy.error)} onRetry={() => void policy.refetch()} />
      ) : !policy.data ? (
        <div className="rounded-card border border-line bg-surface p-4 text-sm text-ink" role="status">
          {title} has not been published by {profile.name} yet. Contact the shop if you need more information.
        </div>
      ) : (
        <article className="mb-4 max-w-3xl rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="mb-3 text-xs text-muted">Version {policy.data.version} · Published {new Date(policy.data.publishedAtUtc).toLocaleString()}</p>
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{policy.data.content}</div>
        </article>
      )}
    </ShopInfoShell>
  );
}

function BranchesSearch({ profile, branches, savedCode }: { profile: StoreProfile; branches: PublicBranch[]; savedCode: string | null }) {
  const [query, setQuery] = useState("");
  const [showMapOnMobile, setShowMapOnMobile] = useState(false);
  // Q-10c: start on the customer's saved branch, not an arbitrary pin.
  const [selectedCode, setSelectedCode] = useState<string | null>(savedCode);
  const q = query.trim().toLowerCase();
  const ordered = useMemo(
    () => selectedBranchFirst(branches, savedCode),
    [branches, savedCode],
  );
  const filtered = useMemo(
    () => (q ? ordered.filter((b) => branchSearchText(b).includes(q)) : ordered),
    [ordered, q],
  );

  return (
    <div className="pb-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <label htmlFor="branch-search" className="sr-only">
          Search branches by name or area
        </label>
        <input
          id="branch-search"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search branch or area…"
          className="min-h-touch lg:min-h-10 w-full rounded-control border border-line bg-surface py-3 pe-12 ps-12 text-base font-semibold text-ink shadow-card outline-none transition placeholder:font-medium placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute end-1.5 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-control text-ink transition hover:bg-brand-soft active:scale-95"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        ) : null}
      </div>
      <p role="status" className="pt-3 text-base font-semibold text-muted">
        {branches.length === 0
          ? "This shop has no branch to show yet."
          : filtered.length === branches.length
            ? branches.length === 1
              ? "1 branch"
              : `${branches.length} branches`
            : filtered.length === 1
              ? "1 branch matches your search"
              : `${filtered.length} branches match your search`}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2 lg:hidden">
        <button
          type="button"
          onClick={() => setShowMapOnMobile((shown) => !shown)}
          aria-pressed={showMapOnMobile}
          className="inline-flex min-h-touch items-center gap-2 rounded-control border border-line bg-surface px-4 text-sm font-bold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <MapPin className="h-5 w-5" aria-hidden /> {showMapOnMobile ? "Hide map" : "Show map"}
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-4 lg:grid lg:grid-cols-[380px_1fr] lg:items-start">
        <div className={cn("order-1", showMapOnMobile ? "block" : "hidden", "lg:order-2 lg:sticky lg:top-4 lg:block")}>
          <BranchMap branches={filtered} selectedCode={selectedCode} onSelect={setSelectedCode} />
        </div>
        <div className="order-2 lg:order-1">
          {filtered.length === 0 && branches.length > 0 ? (
            <div className="rounded-card border border-line bg-surface p-5 text-center shadow-card">
              <p className="text-base font-semibold text-ink">No branch matches your search.</p>
              <p className="mt-1 text-base text-muted">Try the area or city name instead.</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="mx-auto mt-4 flex min-h-touch items-center justify-center rounded-control bg-brand px-5 text-base font-extrabold text-on-brand shadow-card transition hover:bg-brand-deep active:scale-95"
              >
                Show all branches
              </button>
            </div>
          ) : (
            <ul className="grid gap-3">
              {filtered.map((branch) => {
                const selected = branch.code === selectedCode;
                const address = fullAddress(branch);
                return (
                  <li key={branch.code}>
                    <div
                      className={cn(
                        "sf-info-card rounded-card border bg-surface p-4 shadow-card transition",
                        selected ? "border-brand ring-2 ring-brand" : "border-line",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedCode(branch.code)}
                        aria-pressed={selected}
                        className="block w-full text-start"
                      >
                        <span className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink">
                          <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
                          {branch.name}
                          {areaOf(branch) ? (
                            <span className="min-w-0 truncate text-base font-semibold text-muted">
                              · {areaOf(branch)}
                            </span>
                          ) : null}
                          {selected ? (
                            <span className="rounded-badge bg-brand px-2 py-0.5 text-sm font-extrabold text-on-brand">
                              ✓ Selected
                            </span>
                          ) : null}
                          {branch.code === savedCode ? (
                            <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-sm font-extrabold text-brand-deep">
                              Your branch
                            </span>
                          ) : null}
                        </span>
                        {address ? (
                          <span className="mt-1 block ps-7 text-base leading-relaxed text-ink">{address}</span>
                        ) : null}
                        <span className="mt-2 block ps-7">
                          <StatusLine branch={branch} />
                        </span>
                        <WeeklyHours branch={branch} />
                        <span className="mt-2 flex flex-wrap gap-1.5 ps-7">
                          {branch.channels?.dineIn ? <span className="rounded-control bg-warm px-2 py-1 text-xs font-semibold text-ink">Dine-in</span> : null}
                          {branch.channels?.takeaway ? <span className="rounded-control bg-warm px-2 py-1 text-xs font-semibold text-ink">Pickup</span> : null}
                          {branch.channels?.delivery ? <span className="rounded-control bg-warm px-2 py-1 text-xs font-semibold text-ink">Delivery</span> : null}
                        </span>
                        {!hasCoords(branch) ? (
                          <span className="mt-1 block ps-7 text-sm font-semibold text-muted">
                            No map pin for this branch yet.
                          </span>
                        ) : null}
                        <span className="sr-only"> — show {branchLabel(branch)} on the map</span>
                      </button>
                      <div className="mt-3 ms-7 flex flex-wrap gap-2">
                        <Link
                          to={`/s/${profile.slug}/b/${branch.code}`}
                          className="inline-flex min-h-touch items-center justify-center gap-2 rounded-control bg-brand px-5 text-base font-extrabold text-on-brand shadow-card transition hover:bg-brand-deep active:scale-95"
                        >
                          <UtensilsCrossed className="h-5 w-5" aria-hidden />
                          Order from here
                        </Link>
                        <DirectionsLink branch={branch} className="px-5" />
                        <CallLink
                          phone={branch.phone ?? profile.phone}
                          className="px-5"
                          ariaLabel={`Call ${branch.phone ? branch.name : "the shop"}`}
                        >
                          {branch.phone ? "Call branch" : "Call the shop"}
                        </CallLink>
                        <WhatsAppButton
                          number={branch.whatsAppNumber ?? profile.whatsAppNumber}
                          label={whatsAppLink(branch.whatsAppNumber) ? "WhatsApp branch" : "WhatsApp the shop"}
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

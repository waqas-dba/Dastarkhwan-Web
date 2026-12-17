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
import { ErrorState } from "@/components/shared";
import { Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { getBranches, getProfile, whatsAppLink } from "./api";
import { areaOf, branchLabel, CallLink, formatIntervalTime, fullAddress, OpenDot, statusLineOf } from "./shopInfo";
import { shopLookRootProps } from "./shopLook";
import { mergeBranches } from "./location";
import { ShopNavbar, type InfoPageKey } from "./ShopHeader";
import { LocationSheet } from "./LocationSheet";
import { LocationGate } from "./LocationGate";
import { loadLocation, saveLocation } from "./location";
import { clearStoredCart, storedCartCount } from "./cart";
import type { PublicBranch, StoreProfile } from "./types";
import "./storefront.css";

/**
 * Separate public shop pages (owner directive 2026-12-15): Opening hours
 * (time table), Contact us, and Branches search with a map. All facts come
 * from the same public profile/branches payloads the shop page uses —
 * nothing is invented, and missing data is said plainly instead of showing
 * dead buttons. Plain words, big tap targets, icon + word labels.
 */

function useShop(slug: string) {
  const profileQuery = useQuery({
    queryKey: ["public", "profile", slug],
    queryFn: () => getProfile(slug),
    enabled: !!slug,
    staleTime: 60_000,
  });
  const branchesQuery = useQuery({
    queryKey: ["public", "branches", slug],
    queryFn: () => getBranches(slug),
    enabled: !!slug,
    staleTime: 60_000,
  });
  const profile = profileQuery.data;
  const branches = useMemo(
    () => mergeBranches(branchesQuery.data, profile?.branches),
    [branchesQuery.data, profile],
  );
  return { profileQuery, branchesQuery, profile, branches };
}

function ShopInfoShell({
  active,
  title,
  children,
}: {
  active: InfoPageKey;
  title: string;
  children: (profile: StoreProfile, branches: PublicBranch[]) => ReactNode;
}) {
  const { slug = "" } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { profileQuery, branchesQuery, profile, branches } = useShop(slug);
  const [locationOpen, setLocationOpen] = useState(false);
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
      onCart={() => navigate(`/s/${slug}?cart=1`)}
      homeHref={`/s/${slug}`}
      locationLabel={
        saved
          ? `${saved.method === "delivery" ? "Delivery" : "Pickup"} · ${savedBranch?.name ?? saved.branchCode}${saved.area ? `, ${saved.area}` : ""}`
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
      <main className="sf-root w-full pb-16" aria-busy="true">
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
      <main className="sf-root mx-auto w-full max-w-3xl px-4 py-10">
        <ErrorState
          message="We could not load this shop. Please check your connection and try again."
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
      branchesLoading={branchesQuery.isLoading}
      branchesError={branchesQuery.isError}
      onRetryBranches={() => void branchesQuery.refetch()}
      onConfirmed={(location) => setSaved(location)}
    >
      {() => (
    <main className="sf-root w-full pb-16" {...shopLookRootProps(profile)}>
      {header}
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <h1 className="pb-2 pt-6 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">{title}</h1>
        {children(profile, branches)}
      </div>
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
          navigate(`/s/${slug}`);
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

/* ── Opening hours (time table) ─────────────────────────────────────── */

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first, Sunday last
const DAY_NAMES: Record<number, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

/** Today's .NET DayOfWeek number in the branch's own timezone. */
function todayInZone(timezone: string | undefined): number | null {
  try {
    const weekday = new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      timeZone: timezone || undefined,
    }).format(new Date());
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return map[weekday] ?? null;
  } catch {
    return null;
  }
}

function BranchTimetable({ branch }: { branch: PublicBranch }) {
  const weekly = branch.weeklyHours;
  const today = todayInZone(weekly?.timezone);
  const byDay = new Map((weekly?.days ?? []).map((d) => [d.day, d]));
  return (
    <section
      aria-label={`Opening hours — ${branchLabel(branch)}`}
      className="sf-info-card rounded-card border border-line bg-surface p-4 shadow-card sm:p-5"
    >
      <h2 className="text-xl font-extrabold tracking-tight text-ink">{branchLabel(branch)}</h2>
      <div className="mt-2">
        <StatusLine branch={branch} />
      </div>
      {weekly && weekly.days.length > 0 ? (
        <table className="mt-3 w-full border-collapse text-base">
          <caption className="sr-only">Weekly opening hours for {branch.name}</caption>
          <tbody>
            {DAY_ORDER.map((dayNum) => {
              const day = byDay.get(dayNum);
              const isToday = dayNum === today;
              const closed = !day || day.isClosed || day.intervals.length === 0;
              return (
                <tr
                  key={dayNum}
                  className={cn(
                    "border-b border-line last:border-b-0",
                    isToday && "rounded-control bg-brand-soft font-extrabold text-ink",
                  )}
                >
                  <th scope="row" className="py-2.5 pe-3 ps-2 text-start font-semibold">
                    {DAY_NAMES[dayNum]}
                    {isToday ? (
                      <span className="ms-2 rounded-badge bg-brand px-2 py-0.5 text-xs font-extrabold text-on-brand">
                        Today
                      </span>
                    ) : null}
                  </th>
                  <td className={cn("py-2.5 pe-2 text-end tabular-nums", closed && "font-semibold text-muted")}>
                    {closed
                      ? "Closed"
                      : day.intervals
                          .map((i) => `${formatIntervalTime(i.opensAt)} – ${formatIntervalTime(i.closesAt)}`)
                          .join(", ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="mt-3 text-base text-muted">
          Opening hours are not published for this branch yet. Please call the shop to ask.
        </p>
      )}
    </section>
  );
}

export function ShopHoursPage() {
  return (
    <ShopInfoShell active="hours" title="Opening hours">
      {(_profile, branches) =>
        branches.length === 0 ? (
          <p className="rounded-card border border-line bg-surface p-5 text-base text-ink shadow-card">
            This shop has no branch to show hours for yet.
          </p>
        ) : (
          <div className="grid gap-4 pb-4 lg:grid-cols-2">
            {branches.map((branch) => (
              <BranchTimetable key={branch.code} branch={branch} />
            ))}
          </div>
        )
      }
    </ShopInfoShell>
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
      {(profile, branches) => {
        const hasShopContact = !!(profile.phone || whatsAppLink(profile.whatsAppNumber) || profile.websiteUrl);
        const hasBranchContact = branches.some(
          (b) => fullAddress(b) || b.phone || whatsAppLink(b.whatsAppNumber),
        );
        if (!hasShopContact && !hasBranchContact) {
          return (
            <p className="rounded-card border border-line bg-surface p-5 text-base text-ink shadow-card">
              This shop has not published a phone number or address yet. You can still order from the menu.
            </p>
          );
        }
        return (
          <div className="pb-4">
            {hasShopContact ? (
              <section
                aria-label={`Contact ${profile.name}`}
                className="sf-info-card rounded-card border border-line bg-surface p-4 shadow-card sm:p-5"
              >
                <h2 className="text-xl font-extrabold tracking-tight text-ink">{profile.name}</h2>
                <p className="mt-1 text-base text-muted">Call or message us — we are happy to help.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <CallLink phone={profile.phone} className="min-h-touch sm:min-h-10 px-5">
                    {profile.phone ? `Call ${profile.phone}` : "Call us"}
                  </CallLink>
                  <WhatsAppButton number={profile.whatsAppNumber} label="WhatsApp us" />
                  {profile.websiteUrl ? (
                    <a
                      href={profile.websiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-touch items-center justify-center gap-2 rounded-control border border-strong bg-surface px-5 py-2.5 text-base font-extrabold text-ink transition hover:bg-brand-soft active:scale-95"
                    >
                      <Globe className="h-5 w-5" aria-hidden />
                      {profile.websiteUrl.replace(/^https?:\/\//, "")}
                    </a>
                  ) : null}
                </div>
              </section>
            ) : null}

            {branches.length > 0 ? (
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {branches.map((branch) => {
                  const address = fullAddress(branch);
                  return (
                    <section
                      key={branch.code}
                      aria-label={`Contact — ${branchLabel(branch)}`}
                      className="sf-info-card rounded-card border border-line bg-surface p-4 shadow-card sm:p-5"
                    >
                      <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-ink">
                        <MapPin className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
                        {branchLabel(branch)}
                      </h2>
                      <div className="mt-2">
                        <StatusLine branch={branch} />
                      </div>
                      {address ? <p className="mt-2 text-base leading-relaxed text-ink">{address}</p> : null}
                      <div className="mt-4 flex flex-wrap gap-2">
                        <CallLink phone={branch.phone} className="min-h-touch sm:min-h-10 px-5">
                          {branch.phone ? `Call ${branch.phone}` : "Call us"}
                        </CallLink>
                        <WhatsAppButton number={branch.whatsAppNumber} label="WhatsApp" />
                        <Link
                          to={`/s/${profile.slug}/b/${branch.code}`}
                          className="flex min-h-touch items-center justify-center gap-2 rounded-control bg-brand px-5 py-2.5 text-base font-extrabold text-on-brand shadow-card transition hover:bg-brand-deep active:scale-95"
                        >
                          <UtensilsCrossed className="h-5 w-5" aria-hidden />
                          Order from this branch
                        </Link>
                      </div>
                    </section>
                  );
                })}
              </div>
            ) : null}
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

  useEffect(() => {
    if (pinned.length === 0) return;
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
          marker.bindPopup(
            `<strong>${esc(branch.name)}</strong>${area ? `<br/>${esc(area)}` : ""}`,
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
  }, [pinnedKey]);

  useEffect(() => {
    if (!selectedCode) return;
    const state = stateRef.current;
    const branch = pinned.find((b) => b.code === selectedCode);
    if (!state || !branch) return;
    state.map.flyTo([branch.latitude, branch.longitude], Math.max(state.map.getZoom(), 14));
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
      className="z-0 h-72 w-full overflow-hidden rounded-card border border-line shadow-card lg:h-full lg:min-h-[420px]"
    />
  );
}

export function ShopBranchesPage() {
  return (
    <ShopInfoShell active="branches" title="Our branches">
      {(profile, branches) => <BranchesSearch profile={profile} branches={branches} />}
    </ShopInfoShell>
  );
}

function BranchesSearch({ profile, branches }: { profile: StoreProfile; branches: PublicBranch[] }) {
  const [query, setQuery] = useState("");
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? branches.filter((b) => branchSearchText(b).includes(q)) : branches),
    [branches, q],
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
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search branch or area…"
          className="min-h-touch sm:min-h-10 w-full rounded-control border border-line bg-surface py-3 pe-12 ps-12 text-base font-semibold text-ink shadow-card outline-none transition placeholder:font-medium placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/30"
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

      <div className="mt-3 flex flex-col gap-4 lg:grid lg:grid-cols-[380px_1fr] lg:items-start">
        {/* Map first on mobile, right side on desktop. */}
        <div className="order-1 lg:order-2 lg:sticky lg:top-4">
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
                        selected ? "border-brand ring-2 ring-brand/40" : "border-line",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedCode(branch.code)}
                        aria-pressed={selected}
                        aria-label={`Show ${branchLabel(branch)} on the map`}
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
                        </span>
                        {address ? (
                          <span className="mt-1 block ps-7 text-base leading-relaxed text-ink">{address}</span>
                        ) : null}
                        <span className="mt-2 block ps-7">
                          <StatusLine branch={branch} />
                        </span>
                        {!hasCoords(branch) ? (
                          <span className="mt-1 block ps-7 text-sm font-semibold text-muted">
                            No map pin for this branch yet.
                          </span>
                        ) : null}
                      </button>
                      <Link
                        to={`/s/${profile.slug}/b/${branch.code}`}
                        className="mt-3 ms-7 inline-flex min-h-touch items-center justify-center gap-2 rounded-control bg-brand px-5 text-base font-extrabold text-on-brand shadow-card transition hover:bg-brand-deep active:scale-95"
                      >
                        <UtensilsCrossed className="h-5 w-5" aria-hidden />
                        Order from here
                      </Link>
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

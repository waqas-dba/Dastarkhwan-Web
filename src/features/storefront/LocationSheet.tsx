import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bike, Check, Loader2, LocateFixed, MapPin, MessageCircle, Phone, ShoppingBag, Store, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  formatDistanceKm,
  haversineKm,
  isGeolocationSupported,
  isValidLatLng,
  requestCurrentPosition,
} from "@/lib/geolocation";
import { cn } from "@/lib/utils";
import { useServerDown } from "@/lib/api/useServerDown";
import { branchGateEligible, branchOffers, citiesOf, locationMethodLabel, type LocationMethod, type SavedLocation } from "./location";
import { isBranchClosed } from "./orderType";
import { areaOf, telHref } from "./shopInfo";
import type { PublicBranch } from "./types";

/**
 * §18 Store Location popup: searchable City + Branch, interconnected.
 * City/area come ONLY from real branch addresses (no invented list);
 * branches are filtered to the chosen city and only branches that can
 * take an online order (delivery or pickup) are offered. Changing the
 * city clears the branch. No arbitrary auto-select: a single branch
 * overall preselects (existing rule), a saved location preselects its
 * own city+branch, otherwise the customer picks. Delivery
 * eligibility stays the backend's verdict.
 *
 * Mandatory gate (owner 2026-12-16, reverses close-to-browse): in
 * `mandatory` mode there is no close X, no Cancel/skip, no backdrop
 * or Escape dismissal and the menu is not rendered behind the popup
 * at all (LocationGate) — one Continue button, enabled only with a
 * valid city+branch, is the only way in. A single eligible branch
 * (or a branch named by the link the customer opened) may preselect
 * city+branch, but Continue is still required: no silent bypass.
 * The same sheet in change-location mode (already inside the shop
 * with a valid selection) stays dismissible with Cancel.
 *
 * Current location is OPTIONAL help (owner 2026-12-16): opening
 * this popup NEVER asks the browser for location. Only the
 * customer's tap on "Use My Current Location" requests it. Granted:
 * the nearest branch's city is filled, that city's branches sort by
 * distance with plain labels, and the branch itself is NEVER
 * auto-selected — the nearest is suggested (sorted first, labelled
 * "Nearest") and the customer taps it, then Continue. Denied /
 * device location off / unavailable / timeout: one small
 * non-blocking line, manual city+branch (immediately available,
 * always) continues, and nothing re-prompts automatically.
 * Unsupported browser: the location action is hidden. Coordinates
 * are used in memory for the distance maths and discarded; only
 * per-branch distances are kept while the popup is open, and
 * nothing about the customer's location is stored or tracked.
 * Distances come only from real branch coordinates already in the
 * payload — no geocoding service, no invented city positions.
 * Branches without coordinates stay listed after the distanced
 * ones, with no fake distance.
 */
export function LocationSheet({
  open,
  shopName,
  branches,
  current,
  notice,
  loading,
  mandatory = false,
  preselectBranchCode,
  loadError = false,
  onRetryLoad,
  onConfirm,
  onJustBrowse,
  onClose,
  cartGuard,
  contactPhone,
  contactWhatsAppHref,
}: {
  open: boolean;
  shopName: string;
  branches: PublicBranch[];
  current: SavedLocation | null;
  notice?: string | null;
  /** Branch list still loading. */
  loading?: boolean;
  /** Mandatory first-visit gate: non-dismissible, Continue only. */
  mandatory?: boolean;
  /** Branch named by the opened link (branch URL / checkout param):
   *  preselect its city+branch; Continue is still required. */
  preselectBranchCode?: string | null;
  /** Branch list failed to load and no fallback copy exists. */
  loadError?: boolean;
  onRetryLoad?: () => void;
  onConfirm: (location: SavedLocation) => void;
  onJustBrowse?: () => void;
  onClose: () => void;
  /** E-06 branch-switch cart protection: the customer's saved order
   *  at the branch they are leaving. Switching to a different branch
   *  with items warns in plain words BEFORE confirming — the order
   *  stays saved for its own branch (never silently removed,
   *  repriced or merged), the new branch has its own order, and
   *  "start fresh" clears the old one only on an explicit tap. */
  cartGuard?: {
    branchCode: string;
    branchName: string;
    itemCount: number;
    onStartFresh?: () => void;
  } | null;
  /** E-12: contact stays reachable at the mandatory gate — a customer
   *  who only wants to call/message the shop must not have to complete
   *  the location flow first. Shown in mandatory mode only; each hides
   *  when unconfigured. */
  contactPhone?: string | null;
  contactWhatsAppHref?: string | null;
}) {
  // Banner "Try again now" is the single retry while it shows.
  const serverDown = useServerDown();
  const [method, setMethod] = useState<LocationMethod>(current?.method ?? "delivery");
  const [city, setCity] = useState<string>("");
  const [branchCode, setBranchCode] = useState<string>("");
  // §19: per-branch distance in km (branch code → km) for branches
  // with real coordinates, computed once per locate and kept only
  // while the popup is open. The customer's coordinates themselves
  // are discarded immediately after the maths.
  const [distances, setDistances] = useState<Record<string, number> | null>(null);
  const [nearestCode, setNearestCode] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  // Unsupported browser: hide the location action entirely; the
  // manual city+branch flow is the whole flow then.
  const [geoSupported] = useState(isGeolocationSupported);
  const [locateNote, setLocateNote] = useState<string | null>(null);
  // E-06: "start fresh" is destructive, so it arms first and only a
  // second explicit tap clears the old branch's saved order.
  const [freshArmed, setFreshArmed] = useState(false);
  // A manual city/branch pick always wins over a late locate result.
  const userTouchedRef = useRef(false);
  // Bumped on every open/close: a locate started in a previous open
  // must never apply its result to a later one (a plain open boolean
  // cannot tell the two opens apart).
  const locateGenRef = useRef(0);

  // FA-RW-12: dine-in-only branches are selectable (browse the menu,
  // order at the table) instead of invisible.
  const eligible = useMemo(
    () => branches.filter((b) => branchGateEligible(b)),
    [branches],
  );
  const eligibleRef = useRef(eligible);
  eligibleRef.current = eligible;
  const cities = useMemo(() => citiesOf(eligible), [eligible]);
  const cityMandatory = cities.length > 0;
  const hasCoordBranches = eligible.some((b) => isValidLatLng(b.latitude, b.longitude));
  const cityBranches = useMemo(() => {
    const filtered = cityMandatory
      ? eligible.filter((b) => {
          const branchCity = (b.address?.city ?? "").trim();
          // Legacy branch with no city saved (review fix
          // 2026-12-16): the backend requires a city before a
          // branch can open, so this is only pre-gate data — but
          // it must stay reachable, never silently hidden because
          // other branches have cities. No city is invented for
          // it; it simply stays in the branch list.
          return (
            branchCity === "" ||
            branchCity.toLowerCase() === city.trim().toLowerCase()
          );
        })
      : eligible;
    if (!distances) return filtered;
    // Nearest first; branches without coordinates keep their
    // original order after the distanced ones (stable, explicit).
    return filtered
      .map((branch, index) => ({ branch, index, km: distances[branch.code] }))
      .sort((a, b) => {
        if (a.km != null && b.km != null) return a.km - b.km || a.index - b.index;
        if (a.km != null) return -1;
        if (b.km != null) return 1;
        return a.index - b.index;
      })
      .map((entry) => entry.branch);
  }, [eligible, city, cityMandatory, distances]);

  const locate = useCallback(async () => {
    const generation = locateGenRef.current;
    setLocating(true);
    setLocateNote("Finding your nearest branch…");
    const result = await requestCurrentPosition();
    if (generation !== locateGenRef.current) {
      // Popup closed (and possibly reopened) while locating: drop
      // the result entirely, touch nothing in the new open.
      return;
    }
    setLocating(false);
    if (result.status !== "ok") {
      // Denied / device location off / unavailable / timeout: one
      // small non-blocking line, manual flow unchanged, and never
      // an automatic re-prompt — only another explicit tap asks.
      const pick = citiesOf(eligibleRef.current).length > 0 ? "city and branch" : "branch";
      setLocateNote(
        result.status === "denied"
          ? `Location permission is off. Choose your ${pick}.`
          : result.status === "timeout"
            ? `Finding your location took too long. Choose your ${pick}.`
            : `Location is not available on this device. Choose your ${pick}.`,
      );
      return;
    }
    const dist: Record<string, number> = {};
    let nearest: PublicBranch | null = null;
    let nearestKm = Number.POSITIVE_INFINITY;
    for (const branch of eligibleRef.current) {
      if (!isValidLatLng(branch.latitude, branch.longitude)) continue;
      const km = haversineKm(result.coords, {
        lat: branch.latitude,
        lng: branch.longitude as number,
      });
      dist[branch.code] = km;
      if (km < nearestKm) {
        nearestKm = km;
        nearest = branch;
      }
    }
    // result.coords goes out of scope here — never stored.
    if (!nearest) {
      setLocateNote(
        `Location not available. Choose your ${citiesOf(eligibleRef.current).length > 0 ? "city" : "branch"}.`,
      );
      return;
    }
    setDistances(dist);
    setNearestCode(nearest.code);
    const nearestCity = (nearest.address?.city ?? "").trim();
    if (nearestCity && !userTouchedRef.current) {
      setCity(nearestCity);
      // Keep an existing branch pick only if it belongs to the
      // filled city (legacy no-city branches stay reachable);
      // otherwise clear it — never auto-select the nearest branch.
      setBranchCode((prev) => {
        const picked = eligibleRef.current.find((b) => b.code === prev);
        if (!picked) return "";
        const pickedCity = (picked.address?.city ?? "").trim();
        return pickedCity === "" ||
          pickedCity.toLowerCase() === nearestCity.toLowerCase()
          ? prev
          : "";
      });
      setLocateNote("Nearest city filled. Pick your branch.");
    } else if (
      !nearestCity &&
      !userTouchedRef.current &&
      citiesOf(eligibleRef.current).length > 0
    ) {
      // Nearest branch is legacy no-city data: no city can be filled
      // from it and the branch list stays gated on the city pick, so
      // the note must ask for the city, not the branch.
      setLocateNote("Sorted by distance. Choose your city.");
    } else {
      setLocateNote("Sorted by distance. Pick your branch.");
    }
  }, []);

  useEffect(() => {
    // Any open/close invalidates a locate still in flight.
    locateGenRef.current += 1;
    if (!open) return;
    // Fresh open, fresh locate state: distances from a previous open
    // are not carried over (the customer may have moved).
    userTouchedRef.current = false;
    setFreshArmed(false);
    setDistances(null);
    setNearestCode(null);
    setLocating(false);
    setLocateNote(null);
    setMethod(
      current?.method ??
        (branches.some((b) => branchOffers(b, "delivery"))
          ? "delivery"
          : branches.some((b) => branchOffers(b, "pickup"))
            ? "pickup"
            : "dinein"),
    );
    const preselect = preselectBranchCode
      ? eligible.find((b) => b.code === preselectBranchCode)
      : null;
    const savedBranch = current
      ? eligible.find((b) => b.code === current.branchCode)
      : null;
    if (preselect) {
      setCity(preselect.address?.city?.trim() ?? "");
      setBranchCode(preselect.code);
      if (current && branchOffers(preselect, current.method)) {
        setMethod(current.method);
      } else if (!branchOffers(preselect, method)) {
        setMethod(
          branchOffers(preselect, "delivery")
            ? "delivery"
            : branchOffers(preselect, "pickup")
              ? "pickup"
              : "dinein",
        );
      }
    } else if (savedBranch) {
      setCity(savedBranch.address?.city?.trim() ?? "");
      setBranchCode(savedBranch.code);
    } else if (eligible.length === 1) {
      // Existing rule: the only branch that can take an order
      // preselects (never a branch offering neither method).
      setCity(eligible[0]!.address?.city?.trim() ?? "");
      setBranchCode(eligible[0]!.code);
    } else {
      setCity(cities.length === 1 ? cities[0]! : "");
      setBranchCode("");
    }
    // cities/branches identity changes on refetch must not reset a
    // choice the customer is making; seed only when the popup opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, current]);

  const anyDelivery = branches.some((b) => branchOffers(b, "delivery"));
  const anyPickup = branches.some((b) => branchOffers(b, "pickup"));
  const anyDineIn = branches.some((b) => branchOffers(b, "dinein"));
  // Show the Dine-in choice only when it is needed to reach a branch:
  // no delivery/pickup anywhere, or some branch is dine-in only. A
  // normal delivery/pickup shop's popup is unchanged (locked layout).
  const showDineIn =
    anyDineIn &&
    ((!anyDelivery && !anyPickup) ||
      eligible.some(
        (b) =>
          branchOffers(b, "dinein") &&
          !branchOffers(b, "delivery") &&
          !branchOffers(b, "pickup"),
      ));
  const selected = cityBranches.find((b) => b.code === branchCode) ?? null;
  // City is part of the mandatory selection: when branches carry real
  // cities the chosen city must be present (a legacy branch with no
  // city saved stays confirmable once explicitly preselected/picked).
  const cityOk =
    !cityMandatory || city.trim() !== "" || !(selected?.address?.city ?? "").trim();
  const canConfirm =
    !!selected && cityOk && branchOffers(selected, method) && !loading;

  const pickCity = (next: string) => {
    userTouchedRef.current = true;
    setCity(next);
    setBranchCode(""); // changing city always clears the branch
  };
  const pickBranch = (code: string) => {
    userTouchedRef.current = true;
    setFreshArmed(false);
    setBranchCode(code);
    const branch = eligible.find((b) => b.code === code);
    if (branch && !branchOffers(branch, method)) {
      if (branchOffers(branch, "delivery")) setMethod("delivery");
      else if (branchOffers(branch, "pickup")) setMethod("pickup");
      else if (branchOffers(branch, "dinein")) setMethod("dinein");
    }
  };

  const switchWarning =
    cartGuard && cartGuard.itemCount > 0 && selected && selected.code !== cartGuard.branchCode
      ? cartGuard
      : null;
  const confirmSelected = (startFresh: boolean) => {
    if (!selected || !canConfirm) return;
    if (startFresh) switchWarning?.onStartFresh?.();
    onConfirm({
      method,
      branchCode: selected.code,
      city: selected.address?.city ?? null,
      area: selected.address?.locality ?? null,
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mandatory ? "Choose your location" : "Open Store"}
      size="sm"
      dismissible={!mandatory}
      initialFocusClose={!mandatory}
      footer={
        <div className="flex gap-2">
          {!mandatory ? (
            <Button variant="outline" className="flex-1" onClick={onJustBrowse}>
              Cancel
            </Button>
          ) : null}
          <Button
            className="flex-1"
            disabled={!canConfirm}
            onClick={() => confirmSelected(false)}
          >
            {loading
              ? "Loading…"
              : switchWarning
                ? mandatory
                  ? "Keep my order & continue"
                  : "Keep my order & switch"
                : mandatory
                  ? "Continue"
                  : "Open Store"}
          </Button>
        </div>
      }
    >
      {/* v6 compact gate: same flow/words/search, tighter spacing so
          it fits 320x700 and 390x667 first screens (44px targets kept). */}
      <div className="sf-location-sheet space-y-2">
        <p className="-mt-1 truncate text-sm font-semibold text-muted">{shopName}</p>
        {notice ? (
          <p role="alert" className="rounded-card bg-warm px-3 py-2 text-sm font-semibold text-ink">
            {notice}
          </p>
        ) : null}
        {mandatory ? (
          <p className="text-sm font-semibold text-muted">
            {showDineIn && !anyDelivery && !anyPickup
              ? "Choose your city and branch to see the menu. Ordering is at your table."
              : showDineIn
                ? "Choose delivery, pickup or dine-in, your city and branch to see the menu."
                : "Choose delivery or pickup, your city and branch to see the menu."}
          </p>
        ) : null}
        {mandatory && (contactPhone || contactWhatsAppHref) ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-muted">Just want to talk to us?</span>
            {contactPhone ? (
              <a
                href={telHref(contactPhone) ?? undefined}
                className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-strong bg-surface px-3 text-sm font-extrabold text-ink transition hover:bg-brand-soft"
              >
                <Phone className="h-4 w-4" aria-hidden /> Call {contactPhone}
              </a>
            ) : null}
            {contactWhatsAppHref ? (
              <a
                href={contactWhatsAppHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-touch items-center gap-1.5 rounded-control border border-strong bg-surface px-3 text-sm font-extrabold text-ink transition hover:bg-brand-soft"
              >
                <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
              </a>
            ) : null}
          </div>
        ) : null}
        {loading ? (
          <p role="status" className="flex items-center gap-2 text-sm font-semibold text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading branches…
          </p>
        ) : loadError ? (
          <div role="alert" className="rounded-card bg-warm px-3 py-2">
            <p className="text-sm font-semibold text-ink">
              We could not load the branches. Please check your connection.
            </p>
            {onRetryLoad && !serverDown ? (
              <Button variant="outline" size="sm" className="mt-2" onClick={onRetryLoad}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}
        <div
          className={cn(
            "grid gap-1 rounded-control border border-line bg-warm p-1",
            showDineIn ? "grid-cols-3" : "grid-cols-2",
          )}
          role="group"
          aria-label={showDineIn ? "Delivery, pickup or dine-in" : "Delivery or pickup"}
        >
          {(
            [
              { value: "delivery" as const, label: "Delivery", Icon: Bike, enabled: anyDelivery },
              { value: "pickup" as const, label: "Pickup", Icon: ShoppingBag, enabled: anyPickup },
              ...(showDineIn
                ? [{ value: "dinein" as const, label: "Dine-in", Icon: UtensilsCrossed, enabled: anyDineIn }]
                : []),
            ]
          ).map(({ value, label, Icon, enabled }) => (
            <button
              key={value}
              type="button"
              disabled={!enabled}
              aria-pressed={method === value}
              onClick={() => {
                setMethod(value);
                const picked = eligible.find((b) => b.code === branchCode);
                if (picked && !branchOffers(picked, value)) setBranchCode("");
              }}
              className={cn(
                "flex min-h-touch items-center justify-center gap-2 rounded-control px-3 text-[15px] font-bold transition active:scale-[0.99] lg:min-h-control",
                method === value ? "bg-brand font-extrabold text-on-brand shadow-sm underline underline-offset-4" : "text-ink hover:bg-brand-soft",
                !enabled && "cursor-not-allowed text-muted line-through",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
              {method === value ? <Check className="h-4 w-4" aria-hidden /> : null}
            </button>
          ))}
        </div>
        {selected && !branchOffers(selected, method) ? (
          <p role="alert" className="text-sm font-semibold text-danger">
            {selected.name} does not offer {locationMethodLabel(method).toLowerCase()}.
            Pick another branch, or choose another way above.
          </p>
        ) : null}
        {switchWarning && selected ? (
          <div role="alert" className="rounded-card bg-warm px-3 py-2.5">
            <p className="text-sm font-semibold text-ink">
              You have {switchWarning.itemCount}{" "}
              {switchWarning.itemCount === 1 ? "item" : "items"} in your order for{" "}
              {switchWarning.branchName}. Switching to {selected.name} will not
              remove or change them — they stay saved for {switchWarning.branchName},
              and {selected.name} has its own order. Switch back to{" "}
              {switchWarning.branchName} any time to use them. Prices and
              availability are checked again at {selected.name}; anything not
              available there will be shown to you, never removed for you.
            </p>
            {switchWarning.onStartFresh ? (
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => {
                  if (!freshArmed) {
                    setFreshArmed(true);
                    return;
                  }
                  confirmSelected(true);
                }}
                className="mt-1 min-h-touch px-1 text-sm font-bold text-danger underline disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-10"
              >
                {freshArmed
                  ? `Tap again to clear my ${switchWarning.branchName} order and switch`
                  : `Clear my ${switchWarning.branchName} order and start fresh`}
              </button>
            ) : null}
          </div>
        ) : null}
        {branches.length === 0 && !loading && !loadError ? (
          <p className="text-sm font-semibold text-muted">
            No branch is available right now. Please call the shop to order.
          </p>
        ) : (
          <>
            {hasCoordBranches && geoSupported ? (
              <div>
                <button
                  type="button"
                  onClick={() => void locate()}
                  disabled={locating || loading}
                  aria-busy={locating}
                  aria-label={locating ? "Finding your location…" : "Near me — Use My Current Location"}
                  className="flex min-h-touch w-full items-center justify-center gap-2 rounded-control border border-line bg-surface px-3 text-[15px] font-bold text-brand transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 lg:min-h-control"
                >
                  {locating ? (
                    <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                  ) : (
                    <LocateFixed className="h-5 w-5" aria-hidden />
                  )}
                  {locating ? "Finding your location…" : "Near me"}
                </button>
                {/* Reserved one-line status: locating / found / failed
                    swap text in place, the popup never jumps. */}
                <p
                  role="status"
                  className="mt-1 min-h-5 text-center text-sm font-semibold text-muted"
                >
                  {locateNote ?? "Optional — or choose your city and branch below."}
                </p>
              </div>
            ) : null}
            {!cityMandatory ? (
              <p className="text-sm font-semibold text-muted">
                Choose your branch to continue.
              </p>
            ) : (
            <SearchableSelect
              id="location-city"
              icon={MapPin}
              autoComplete="address-level2"
              label="City"
              value={city}
              onChange={pickCity}
              loading={loading}
              placeholder="Search your city"
              emptyText="No city found."
              options={cities.map((c) => {
                const n = eligible.filter(
                  (b) => (b.address?.city ?? "").trim().toLowerCase() === c.trim().toLowerCase(),
                ).length;
                return { value: c, label: c, sub: `${n} ${n === 1 ? "branch" : "branches"}` };
              })}
            />
            )}
            <SearchableSelect
              id="location-branch"
              icon={Store}
              label="Branch"
              value={branchCode}
              onChange={pickBranch}
              loading={loading}
              disabled={cityMandatory && !city}
              placeholder={cityMandatory && !city ? "Pick a city first" : `Search ${cityBranches.length} ${cityBranches.length === 1 ? "branch" : "branches"}`}
              emptyText={city ? "No branch in this city." : "No branch found."}
              options={cityBranches.map((branch) => {
                const offers = [
                  branchOffers(branch, "delivery") ? "Delivery" : null,
                  branchOffers(branch, "pickup") ? "Pickup" : null,
                  branchOffers(branch, "dinein") ? "Dine-in" : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const km = distances?.[branch.code];
                const sub = [
                  branch.code === nearestCode ? "Nearest" : null,
                  areaOf(branch),
                  branch.availability ? (isBranchClosed(branch) ? "Closed now" : "Open now") : null,
                  offers || null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return {
                  value: branch.code,
                  // Plain distance beside the name ("Main Branch —
                  // 1.2 km"); branches without coordinates get no
                  // invented distance.
                  label:
                    km != null ? `${branch.name} — ${formatDistanceKm(km)}` : branch.name,
                  sub: sub || undefined,
                };
              })}
            />
            {selected ? (
              <p role="status" className="flex items-center gap-2 rounded-control bg-brand-soft px-3 py-2.5 text-sm font-bold text-brand-deep">
                <Check className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">
                  {eligible.length === 1 ? "One branch: " : ""}{locationMethodLabel(method)} · {selected.name}
                  {areaOf(selected) ? `, ${areaOf(selected)}` : ""}
                  {selected.availability
                    ? isBranchClosed(selected)
                      ? " · Closed now"
                      : " · Open now"
                    : ""}
                </span>
              </p>
            ) : city ? (
              <p className="text-center text-sm font-semibold text-muted">
                Pick your branch in {city} to continue.
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}

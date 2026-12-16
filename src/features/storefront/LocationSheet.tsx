import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bike, Loader2, LocateFixed, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  formatDistanceKm,
  haversineKm,
  isValidLatLng,
  requestCurrentPosition,
} from "@/lib/geolocation";
import { cn } from "@/lib/utils";
import { branchOffers, citiesOf, type SavedLocation } from "./location";
import { isBranchClosed, type OrderChoice } from "./orderType";
import { areaOf } from "./shopInfo";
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
 * §19 automatic current location: on the first open of a tab session
 * (only when the customer has no saved location and at least one
 * eligible branch carries real coordinates) the popup transparently
 * asks the browser for the current position ONCE, fills the nearest
 * branch's city, sorts that city's branches by distance and labels
 * each distance plainly. A clear "Use my location" button is always
 * there for an explicit retry. The branch itself is NEVER
 * auto-selected — the nearest is suggested (sorted first, labelled
 * "Nearest") and the customer taps it, then Continue. Denied /
 * unavailable / timeout leaves the manual flow untouched with one
 * plain line. Coordinates are used in memory for the distance maths
 * and discarded; only per-branch distances are kept while the popup
 * is open, and nothing about the customer's location is stored.
 * Distances come only from real branch coordinates already in the
 * payload — no geocoding service, no invented city positions.
 * Branches without coordinates stay listed after the distanced
 * ones, with no fake distance.
 */
const AUTO_LOCATE_SESSION_KEY = "dk.location.autoAttempted";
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
}) {
  const [method, setMethod] = useState<OrderChoice>(current?.method ?? "delivery");
  const [city, setCity] = useState<string>("");
  const [branchCode, setBranchCode] = useState<string>("");
  // §19: per-branch distance in km (branch code → km) for branches
  // with real coordinates, computed once per locate and kept only
  // while the popup is open. The customer's coordinates themselves
  // are discarded immediately after the maths.
  const [distances, setDistances] = useState<Record<string, number> | null>(null);
  const [nearestCode, setNearestCode] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateNote, setLocateNote] = useState<string | null>(null);
  // A manual city/branch pick always wins over a late locate result.
  const userTouchedRef = useRef(false);
  const autoAttemptedRef = useRef(false);
  // Bumped on every open/close: a locate started in a previous open
  // must never apply its result to a later one (a plain open boolean
  // cannot tell the two opens apart).
  const locateGenRef = useRef(0);

  const eligible = useMemo(
    () => branches.filter((b) => branchOffers(b, "delivery") || branchOffers(b, "pickup")),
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
      // Denied / unavailable / timeout: manual flow unchanged, one
      // plain line, nothing blocked.
      setLocateNote(
        `Location not available. Choose your ${citiesOf(eligibleRef.current).length > 0 ? "city" : "branch"}.`,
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
    setDistances(null);
    setNearestCode(null);
    setLocating(false);
    setLocateNote(null);
    setMethod(
      current?.method ??
        (branches.some((b) => branchOffers(b, "delivery")) ? "delivery" : "pickup"),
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
        setMethod(branchOffers(preselect, "delivery") ? "delivery" : "pickup");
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

  // §19 transparent auto-attempt: first open of the tab session
  // only, only for a customer with no saved location, only when a
  // real branch coordinate exists to measure against, and never
  // when the single-branch rule already preselected everything.
  // The session flag stores no location — just "already asked" — so
  // a denial is never re-prompted automatically in this session.
  // The button below remains for an explicit, customer-tapped retry.
  useEffect(() => {
    if (!open || loading || current || autoAttemptedRef.current) return;
    if (eligible.length <= 1 || !hasCoordBranches) return;
    autoAttemptedRef.current = true;
    let alreadyAttempted = false;
    try {
      alreadyAttempted = sessionStorage.getItem(AUTO_LOCATE_SESSION_KEY) === "1";
      if (!alreadyAttempted) sessionStorage.setItem(AUTO_LOCATE_SESSION_KEY, "1");
    } catch {
      // Storage blocked: the mount-level ref above still caps the
      // auto-attempt at once; never loop.
      alreadyAttempted = false;
    }
    if (alreadyAttempted) return;
    // The customer already started picking manually (e.g. branch
    // coordinates arrived late, after a coord-less first render):
    // never interrupt that flow with a permission prompt. The
    // session counts as settled; the button remains for a tap.
    if (userTouchedRef.current) return;
    void locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loading, current, eligible.length, hasCoordBranches]);

  const anyDelivery = branches.some((b) => branchOffers(b, "delivery"));
  const anyPickup = branches.some((b) => branchOffers(b, "pickup"));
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
    setBranchCode(code);
    const branch = eligible.find((b) => b.code === code);
    if (branch && !branchOffers(branch, method)) {
      if (branchOffers(branch, "delivery")) setMethod("delivery");
      else if (branchOffers(branch, "pickup")) setMethod("pickup");
    }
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
            onClick={() =>
              selected &&
              canConfirm &&
              onConfirm({
                method,
                branchCode: selected.code,
                city: selected.address?.city ?? null,
                area: selected.address?.locality ?? null,
              })
            }
          >
            {loading ? "Loading…" : mandatory ? "Continue" : "Open Store"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="-mt-1 truncate text-sm font-semibold text-muted">{shopName}</p>
        {notice ? (
          <p role="alert" className="rounded-xl bg-warm px-3 py-2 text-sm font-semibold text-ink">
            {notice}
          </p>
        ) : null}
        {mandatory ? (
          <p className="text-sm font-semibold text-muted">
            Choose delivery or pickup, your city and branch to see the menu.
          </p>
        ) : null}
        {loading ? (
          <p role="status" className="flex items-center gap-2 text-sm font-semibold text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading branches…
          </p>
        ) : loadError ? (
          <div role="alert" className="rounded-xl bg-warm px-3 py-2">
            <p className="text-sm font-semibold text-ink">
              We could not load the branches. Please check your connection.
            </p>
            {onRetryLoad ? (
              <Button variant="outline" size="sm" className="mt-2" onClick={onRetryLoad}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}
        <div
          className="grid grid-cols-2 gap-1 rounded-full border border-line bg-warm p-1"
          role="group"
          aria-label="Delivery or pickup"
        >
          {(
            [
              { value: "delivery" as const, label: "Delivery", Icon: Bike, enabled: anyDelivery },
              { value: "pickup" as const, label: "Pickup", Icon: ShoppingBag, enabled: anyPickup },
            ]
          ).map(({ value, label, Icon, enabled }) => (
            <button
              key={value}
              type="button"
              disabled={!enabled}
              aria-pressed={method === value}
              onClick={() => setMethod(value)}
              className={cn(
                "flex min-h-touch items-center justify-center gap-2 rounded-full px-3 text-[15px] font-bold transition active:scale-[0.99] sm:min-h-10",
                method === value ? "bg-brand text-on-brand shadow-sm" : "text-ink hover:bg-brand-soft",
                !enabled && "cursor-not-allowed opacity-50",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        {selected && !branchOffers(selected, method) ? (
          <p role="alert" className="text-sm font-semibold text-danger">
            {selected.name} does not offer {method === "delivery" ? "delivery" : "pickup"}.
            Pick another branch, or choose{" "}
            {method === "delivery" ? "Pickup" : "Delivery"} above.
          </p>
        ) : null}
        {branches.length === 0 && !loading && !loadError ? (
          <p className="text-sm font-semibold text-muted">
            No branch is available right now. Please call the shop to order.
          </p>
        ) : (
          <>
            {hasCoordBranches ? (
              <div>
                <button
                  type="button"
                  onClick={() => void locate()}
                  disabled={locating || loading}
                  aria-busy={locating}
                  className="flex min-h-touch w-full items-center justify-center gap-2 rounded-full border border-line bg-surface px-3 text-[15px] font-bold text-brand transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
                >
                  {locating ? (
                    <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                  ) : (
                    <LocateFixed className="h-5 w-5" aria-hidden />
                  )}
                  {locating ? "Finding your location…" : "Use my location"}
                </button>
                {/* Reserved one-line status: locating / found / failed
                    swap text in place, the popup never jumps. */}
                <p
                  role="status"
                  className="mt-1 min-h-5 text-center text-sm font-semibold text-muted"
                >
                  {locateNote ?? "Tap to fill your nearest city."}
                </p>
              </div>
            ) : null}
            <SearchableSelect
              id="location-city"
              label="City"
              value={city}
              onChange={pickCity}
              loading={loading}
              disabled={!cityMandatory}
              placeholder={cityMandatory ? "Search your city" : "City not set"}
              emptyText="No city found."
              options={cities.map((c) => ({ value: c, label: c }))}
            />
            <SearchableSelect
              id="location-branch"
              label="Branch"
              value={branchCode}
              onChange={pickBranch}
              loading={loading}
              disabled={cityMandatory && !city}
              placeholder={cityMandatory && !city ? "Pick a city first" : "Search your branch"}
              emptyText={city ? "No branch in this city." : "No branch found."}
              options={cityBranches.map((branch) => {
                const offers = [
                  branchOffers(branch, "delivery") ? "Delivery" : null,
                  branchOffers(branch, "pickup") ? "Pickup" : null,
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
          </>
        )}
      </div>
    </Dialog>
  );
}

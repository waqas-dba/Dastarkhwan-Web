import { useEffect, useMemo, useState } from "react";
import { Bike, ChevronDown, Search, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { branchOffers, branchesFor, citiesOf, type SavedLocation } from "./location";
import { choiceLabel, isBranchClosed, type OrderChoice } from "./orderType";
import { areaOf, fullAddress, OpenDot } from "./shopInfo";
import type { PublicBranch } from "./types";

/**
 * First-visit / change-location popup, styled like the reference
 * storefront. Two conditions: City / Region, then Branch. Both lists come
 * only from real branch addresses; the customer picks an actual branch.
 * Closing without confirming means browse-only: ordering stays gated
 * until a location is confirmed. Delivery eligibility is still decided
 * by the backend from the address/pin at checkout — never by this label.
 */
export function LocationSheet({
  open,
  shopName,
  branches,
  current,
  notice,
  onConfirm,
  onJustBrowse,
  onClose,
}: {
  open: boolean;
  shopName: string;
  branches: PublicBranch[];
  current: SavedLocation | null;
  /** Plain explanation when a saved location stopped being valid. */
  notice?: string | null;
  onConfirm: (location: SavedLocation) => void;
  onJustBrowse: () => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<OrderChoice>(current?.method ?? "delivery");
  const [city, setCity] = useState<string>(current?.city ?? "");
  const [branchCode, setBranchCode] = useState<string>(current?.branchCode ?? "");

  useEffect(() => {
    if (!open) return;
    setMethod(
      current?.method ??
        (branches.some((b) => branchOffers(b, "delivery")) ? "delivery" : "pickup"),
    );
    setCity(current?.city ?? "");
    setBranchCode(current?.branchCode ?? "");
  }, [open, current, branches]);

  const cities = useMemo(() => citiesOf(branches), [branches]);
  // Condition 2: branches that offer the chosen method in the chosen city.
  const candidates = useMemo(
    () => branchesFor(branches, method, city || null, null),
    [branches, method, city],
  );
  const anyDelivery = branches.some((b) => branchOffers(b, "delivery"));
  const anyPickup = branches.some((b) => branchOffers(b, "pickup"));
  // One candidate needs no extra tap: it IS the answer.
  const selectedCode = candidates.some((b) => b.code === branchCode)
    ? branchCode
    : candidates.length === 1
      ? candidates[0]!.code
      : "";
  const selected = candidates.find((b) => b.code === selectedCode) ?? null;

  const pickMethod = (next: OrderChoice) => {
    setMethod(next);
    setBranchCode("");
  };

  const fieldClass =
    "relative flex w-full items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 text-sm transition hover:border-stone-300";
  const selectClass =
    "min-h-[46px] w-full min-w-0 appearance-none bg-transparent pe-6 text-stone-900 outline-none";

  return (
    <Dialog open={open} onClose={onClose} title={`Order from ${shopName}`} initialFocusClose>
      <div className="space-y-4">
        {/* Centred shop mark + heading, like the reference popup */}
        <div className="mb-5 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-stone-50 ring-1 ring-stone-200">
            <span className="flex h-full w-full items-center justify-center text-lg font-extrabold text-stone-500">
              {shopName.trim().charAt(0).toUpperCase() || "?"}
            </span>
          </div>
          <h2 className="mx-auto max-w-[20rem] px-2 text-center text-base font-bold leading-snug tracking-tight text-stone-900 sm:text-lg">
            Choose delivery or pickup, then select your location.
          </h2>
        </div>

        {notice ? (
          <p role="alert" className="rounded-xl bg-warm p-3 text-sm font-semibold text-ink">
            {notice}
          </p>
        ) : null}

        {/* Delivery / Pickup toggle */}
        <div
          className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1"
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
              onClick={() => pickMethod(value)}
              className={cn(
                "flex min-h-touch items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors active:scale-[0.99]",
                method === value
                  ? "bg-brand text-on-brand shadow-sm"
                  : "bg-white text-stone-600 hover:bg-white/70",
                !enabled && "cursor-not-allowed opacity-50",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        {!anyDelivery && !anyPickup ? (
          <p className="text-sm text-muted">
            This shop does not take online orders for delivery or pickup. Please call the shop to order.
          </p>
        ) : null}

        {/* Condition 1: City / Region */}
        {cities.length >= 1 ? (
          <div>
            <label htmlFor="loc-city" className="mb-1.5 block text-xs font-semibold text-stone-700">
              City / Region
            </label>
            <div className={fieldClass}>
              <Search className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
              <select
                id="loc-city"
                value={city}
                onChange={(e) => {
                  setCity(e.target.value);
                  setBranchCode("");
                }}
                className={selectClass}
              >
                <option value="">{cities.length === 1 ? cities[0] : "All cities"}</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute end-3 h-4 w-4 text-stone-400" aria-hidden />
            </div>
          </div>
        ) : null}

        {/* Condition 2: Branch */}
        <div>
          <label htmlFor="loc-branch" className="mb-1.5 block text-xs font-semibold text-stone-700">
            Branch
          </label>
          <div className={fieldClass}>
            <Search className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
            <select
              id="loc-branch"
              value={selectedCode}
              onChange={(e) => setBranchCode(e.target.value)}
              disabled={candidates.length === 0}
              className={cn(selectClass, "disabled:cursor-not-allowed")}
            >
              {candidates.length === 0 ? <option value="">No branch available</option> : null}
              {candidates.length > 1 ? <option value="">Choose a branch</option> : null}
              {candidates.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                  {areaOf(b) ? ` · ${areaOf(b)}` : ""}
                  {isBranchClosed(b) ? " (closed now)" : ""}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute end-3 h-4 w-4 text-stone-400" aria-hidden />
          </div>
          {candidates.length === 0 ? (
            <p className="mt-1 text-xs text-muted">
              No branch offers {choiceLabel(method).toLowerCase()} here. Try the other choice or another city.
            </p>
          ) : null}
          {/* The chosen branch's live facts, from the same public data. */}
          {selected ? (
            <div className="mt-2 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-600 ring-1 ring-stone-200">
              <p className="flex items-center gap-1 font-semibold text-stone-800">
                <OpenDot open={!!selected.availability?.isOpen} />
                {selected.availability
                  ? selected.availability.isOpen
                    ? "Open now"
                    : "Closed now"
                  : "Hours not published"}
              </p>
              {method === "delivery" && selected.deliveryFeeAmount != null ? (
                <p className="mt-0.5">
                  {selected.deliveryFeeAmount === 0
                    ? "Free delivery"
                    : `Delivery fee Rs ${selected.deliveryFeeAmount}`}
                  {selected.deliveryRadiusKm != null ? ` · within ${selected.deliveryRadiusKm} km` : ""}
                </p>
              ) : null}
              {fullAddress(selected) ? <p className="mt-0.5">{fullAddress(selected)}</p> : null}
            </div>
          ) : null}
        </div>

        <Button
          size="lg"
          className="mt-5 w-full rounded-xl py-3.5 text-sm font-bold transition hover:brightness-[1.03] active:scale-[0.99]"
          disabled={!selected}
          onClick={() =>
            selected &&
            onConfirm({
              method,
              branchCode: selected.code,
              city: selected.address?.city ?? (city || null),
              area: selected.address?.locality ?? null,
            })
          }
        >
          Confirm location
        </Button>
        <button
          type="button"
          onClick={onJustBrowse}
          className="flex min-h-touch w-full items-center justify-center text-sm font-bold text-brand-deep underline"
        >
          Just see the menu
        </button>
      </div>
    </Dialog>
  );
}

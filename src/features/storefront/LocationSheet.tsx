import { useEffect, useMemo, useState } from "react";
import { Bike, ChevronDown, MapPin, Search, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { areasOf, branchOffers, branchesFor, citiesOf, type SavedLocation } from "./location";
import { choiceLabel, closedReason, isBranchClosed, type OrderChoice } from "./orderType";
import { areaOf, fullAddress } from "./shopInfo";
import type { PublicBranch } from "./types";

/**
 * First-visit / change-location popup, styled like the reference
 * storefront: centred shop mark, "Choose delivery or pickup, then select
 * your location", a delivery/pickup toggle, City / Region and Area /
 * Sub-region pickers and one Confirm location button.
 *
 * City and area options come only from real branch addresses; the
 * customer picks an actual branch. Closing without confirming means
 * browse-only: ordering stays gated until a location is confirmed.
 * Delivery eligibility is still decided by the backend from the
 * address/pin at checkout — never by this label.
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
  const [area, setArea] = useState<string>(current?.area ?? "");
  const [branchCode, setBranchCode] = useState<string>(current?.branchCode ?? "");

  useEffect(() => {
    if (!open) return;
    setMethod(
      current?.method ??
        (branches.some((b) => branchOffers(b, "delivery")) ? "delivery" : "pickup"),
    );
    setCity(current?.city ?? "");
    setArea(current?.area ?? "");
    setBranchCode(current?.branchCode ?? "");
  }, [open, current, branches]);

  const cities = useMemo(() => citiesOf(branches), [branches]);
  const areas = useMemo(() => areasOf(branches, city || null), [branches, city]);
  const candidates = useMemo(
    () => branchesFor(branches, method, city || null, area || null),
    [branches, method, city, area],
  );
  const anyDelivery = branches.some((b) => branchOffers(b, "delivery"));
  const anyPickup = branches.some((b) => branchOffers(b, "pickup"));
  // One candidate needs no radio list: it IS the answer.
  const selected =
    candidates.find((b) => b.code === branchCode) ?? (candidates.length === 1 ? candidates[0]! : null);

  const pickMethod = (next: OrderChoice) => {
    setMethod(next);
    setBranchCode("");
  };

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

        {/* City / Region */}
        {cities.length >= 1 ? (
          <div className="relative">
            <label htmlFor="loc-city" className="mb-1.5 block text-xs font-semibold text-stone-700">
              City / Region
            </label>
            <div className="flex w-full items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 text-sm transition hover:border-stone-300">
              <Search className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
              <select
                id="loc-city"
                value={city}
                onChange={(e) => {
                  setCity(e.target.value);
                  setArea("");
                  setBranchCode("");
                }}
                className="min-h-[46px] w-full min-w-0 appearance-none bg-transparent pe-6 text-stone-900 outline-none"
              >
                <option value="">{cities.length === 1 ? cities[0] : "All cities"}</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute bottom-[13px] end-3 h-4 w-4 text-stone-400" aria-hidden />
            </div>
          </div>
        ) : null}

        {/* Area / Sub-region */}
        {areas.length >= 1 ? (
          <div className="relative">
            <label htmlFor="loc-area" className="mb-1.5 block text-xs font-semibold text-stone-700">
              Area / Sub-region
            </label>
            <div className="flex w-full items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 text-sm transition hover:border-stone-300">
              <Search className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
              <select
                id="loc-area"
                value={area}
                onChange={(e) => {
                  setArea(e.target.value);
                  setBranchCode("");
                }}
                className="min-h-[46px] w-full min-w-0 appearance-none bg-transparent pe-6 text-stone-900 outline-none"
              >
                <option value="">{areas.length === 1 ? areas[0] : "All areas"}</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute bottom-[13px] end-3 h-4 w-4 text-stone-400" aria-hidden />
            </div>
          </div>
        ) : null}

        {/* Branch picker: only when the city/area still leaves a real choice */}
        {candidates.length === 0 ? (
          <p className="rounded-xl bg-warm p-3 text-sm text-ink">
            No branch offers {choiceLabel(method).toLowerCase()} here. Try the other choice or another area.
          </p>
        ) : candidates.length > 1 ? (
          <fieldset>
            <legend className="mb-1.5 text-xs font-semibold text-stone-700">
              {method === "delivery" ? "Branch that will deliver" : "Branch you will pick up from"}
            </legend>
            <ul className="space-y-1.5">
              {candidates.map((b) => {
                const closed = isBranchClosed(b);
                const checked = selected?.code === b.code;
                return (
                  <li key={b.code}>
                    <label
                      className={cn(
                        "flex min-h-touch cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-sm transition",
                        checked ? "border-brand bg-brand-soft" : "border-stone-200 bg-white",
                      )}
                    >
                      <input
                        type="radio"
                        name="location-branch"
                        value={b.code}
                        checked={checked}
                        onChange={() => setBranchCode(b.code)}
                        className="mt-1 h-4 w-4 shrink-0 accent-[var(--sf-primary,#145a46)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-bold text-ink">
                          {b.name}
                          {areaOf(b) ? <span className="font-semibold text-muted"> · {areaOf(b)}</span> : null}
                        </span>
                        {fullAddress(b) ? (
                          <span className="mt-0.5 flex items-start gap-1 text-xs text-muted">
                            <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                            {fullAddress(b)}
                          </span>
                        ) : null}
                        <span className="mt-0.5 block text-xs font-semibold text-ink">
                          {closed
                            ? closedReason(b)
                            : method === "delivery"
                              ? b.deliveryFeeAmount != null
                                ? b.deliveryFeeAmount > 0
                                  ? `Delivery fee ${money(b.deliveryFeeAmount, "PKR")}`
                                  : "Free delivery"
                                : "Open now"
                              : "Open now"}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ) : null}

        <Button
          size="lg"
          className={cn(
            "mt-5 w-full rounded-xl py-3.5 text-sm font-bold transition hover:brightness-[1.03] active:scale-[0.99]",
          )}
          disabled={!selected}
          onClick={() =>
            selected &&
            onConfirm({
              method,
              branchCode: selected.code,
              city: selected.address?.city ?? (city || null),
              area: selected.address?.locality ?? (area || null),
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

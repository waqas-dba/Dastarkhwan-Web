import { useEffect, useMemo, useState } from "react";
import { Bike, MapPin, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/input";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { areasOf, branchOffers, branchesFor, citiesOf, type SavedLocation } from "./location";
import { choiceLabel, closedReason, isBranchClosed, type OrderChoice } from "./orderType";
import { areaOf, fullAddress } from "./shopInfo";
import type { PublicBranch } from "./types";

/**
 * First-visit / change-location popup. City and area options come only
 * from real branch addresses; the customer picks an actual branch.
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
  const selected = candidates.find((b) => b.code === branchCode) ?? null;

  const pickMethod = (next: OrderChoice) => {
    setMethod(next);
    setBranchCode("");
  };

  return (
    <Dialog open={open} onClose={onClose} title={`Order from ${shopName}`} initialFocusClose>
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-extrabold text-ink">Where should we send your food?</h2>
          <p className="mt-1 text-base text-muted">
            Choose delivery or pickup and your branch. You can look at the menu first if you like.
          </p>
          {notice ? (
            <p role="alert" className="mt-2 rounded-xl bg-warm p-3 text-base font-semibold text-ink">
              {notice}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Delivery or pickup">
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
                "flex min-h-touchxl items-center justify-center gap-2 rounded-2xl border-2 px-3 text-lg font-extrabold transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50",
                method === value
                  ? "border-brand bg-brand text-on-brand"
                  : "border-line bg-surface text-ink",
              )}
            >
              <Icon className="h-6 w-6" aria-hidden /> {label}
            </button>
          ))}
        </div>
        {!anyDelivery && !anyPickup ? (
          <p className="text-base text-muted">
            This shop does not take online orders for delivery or pickup. Please call the shop to order.
          </p>
        ) : null}

        {cities.length > 1 ? (
          <label className="block">
            <span className="mb-1 block text-base font-bold text-ink">City</span>
            <Select
              aria-label="City"
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                setArea("");
                setBranchCode("");
              }}
              className="min-h-touchlg w-full text-base"
            >
              <option value="">All cities</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        {areas.length > 1 ? (
          <label className="block">
            <span className="mb-1 block text-base font-bold text-ink">Area</span>
            <Select
              aria-label="Area"
              value={area}
              onChange={(e) => {
                setArea(e.target.value);
                setBranchCode("");
              }}
              className="min-h-touchlg w-full text-base"
            >
              <option value="">All areas</option>
              {areas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </label>
        ) : null}

        <fieldset>
          <legend className="mb-1 text-base font-bold text-ink">
            {method === "delivery" ? "Branch that will deliver" : "Branch you will pick up from"}
          </legend>
          {candidates.length === 0 ? (
            <p className="rounded-xl bg-warm p-3 text-base text-ink">
              No branch offers {choiceLabel(method).toLowerCase()} here. Try the other choice or another area.
            </p>
          ) : (
            <ul className="space-y-2">
              {candidates.map((b) => {
                const closed = isBranchClosed(b);
                const checked = branchCode === b.code;
                return (
                  <li key={b.code}>
                    <label
                      className={cn(
                        "flex min-h-touchxl cursor-pointer items-start gap-3 rounded-2xl border-2 p-3 transition",
                        checked ? "border-brand bg-brand-soft" : "border-line bg-surface",
                      )}
                    >
                      <input
                        type="radio"
                        name="location-branch"
                        value={b.code}
                        checked={checked}
                        onChange={() => setBranchCode(b.code)}
                        className="mt-1.5 h-5 w-5 shrink-0 accent-[var(--sf-primary,#145a46)]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-lg font-extrabold text-ink">
                          {b.name}
                          {areaOf(b) ? <span className="font-semibold text-muted"> · {areaOf(b)}</span> : null}
                        </span>
                        {fullAddress(b) ? (
                          <span className="mt-0.5 flex items-start gap-1 text-base text-muted">
                            <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                            {fullAddress(b)}
                          </span>
                        ) : null}
                        <span className="mt-0.5 block text-base font-semibold text-ink">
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
          )}
        </fieldset>

        <div className="space-y-2">
          <Button
            size="lg"
            className="min-h-touchxl w-full text-lg"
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
            {selected ? `Order ${choiceLabel(method).toLowerCase()} from ${selected.name}` : "Choose a branch"}
          </Button>
          <button
            type="button"
            onClick={onJustBrowse}
            className="flex min-h-touchlg w-full items-center justify-center text-base font-bold text-brand-deep underline"
          >
            Just see the menu
          </button>
        </div>
      </div>
    </Dialog>
  );
}

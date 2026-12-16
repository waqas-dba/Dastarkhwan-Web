import { useEffect, useMemo, useState } from "react";
import { Bike, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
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
 * own city+branch, otherwise the customer picks. Closing without
 * confirming means browse-only; ordering stays gated until a location
 * is confirmed. Delivery eligibility stays the backend's verdict.
 */
export function LocationSheet({
  open,
  shopName,
  branches,
  current,
  notice,
  loading,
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
  onConfirm: (location: SavedLocation) => void;
  onJustBrowse: () => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<OrderChoice>(current?.method ?? "delivery");
  const [city, setCity] = useState<string>("");
  const [branchCode, setBranchCode] = useState<string>("");

  const eligible = useMemo(
    () => branches.filter((b) => branchOffers(b, "delivery") || branchOffers(b, "pickup")),
    [branches],
  );
  const cities = useMemo(() => citiesOf(eligible), [eligible]);
  const cityMandatory = cities.length > 0;
  const cityBranches = useMemo(
    () =>
      cityMandatory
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
        : eligible,
    [eligible, city, cityMandatory],
  );

  useEffect(() => {
    if (!open) return;
    setMethod(
      current?.method ??
        (branches.some((b) => branchOffers(b, "delivery")) ? "delivery" : "pickup"),
    );
    const savedBranch = current
      ? eligible.find((b) => b.code === current.branchCode)
      : null;
    if (savedBranch) {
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
  const selected = cityBranches.find((b) => b.code === branchCode) ?? null;
  const canConfirm = !!selected && branchOffers(selected, method) && !loading;

  const pickCity = (next: string) => {
    setCity(next);
    setBranchCode(""); // changing city always clears the branch
  };
  const pickBranch = (code: string) => {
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
      title="Open Store"
      size="sm"
      initialFocusClose
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onJustBrowse}>
            Cancel
          </Button>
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
            {loading ? "Loading…" : "Open Store"}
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
        {branches.length === 0 && !loading ? (
          <p className="text-sm font-semibold text-muted">
            No branch is available right now. Please call the shop to order.
          </p>
        ) : (
          <>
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
                const sub = [
                  areaOf(branch),
                  branch.availability ? (isBranchClosed(branch) ? "Closed now" : "Open now") : null,
                  offers || null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return { value: branch.code, label: branch.name, sub: sub || undefined };
              })}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}

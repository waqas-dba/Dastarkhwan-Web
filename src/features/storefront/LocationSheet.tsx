import { useEffect, useState } from "react";
import { Bike, Check, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { branchOffers, type SavedLocation } from "./location";
import { isBranchClosed, type OrderChoice } from "./orderType";
import { areaOf, OpenDot } from "./shopInfo";
import type { PublicBranch } from "./types";

/**
 * Delivery/pickup + branch popup (owner redesign 2026-12-15): compact,
 * rounded on all sides, fits without scrolling, no irrelevant text.
 * ALL branches associated with the store are listed dynamically — the
 * method choice never hides a branch; picking a branch that does not
 * offer the chosen method switches the method to the one it offers.
 * One method is always selected (mandatory) and a branch must be
 * chosen before Confirm enables. Closing without confirming means
 * browse-only; ordering stays gated until a location is confirmed.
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
  notice?: string | null;
  onConfirm: (location: SavedLocation) => void;
  onJustBrowse: () => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<OrderChoice>(current?.method ?? "delivery");
  const [branchCode, setBranchCode] = useState<string>(current?.branchCode ?? "");

  useEffect(() => {
    if (!open) return;
    setMethod(
      current?.method ??
        (branches.some((b) => branchOffers(b, "delivery")) ? "delivery" : "pickup"),
    );
    setBranchCode(current?.branchCode ?? (branches.length === 1 ? branches[0]!.code : ""));
  }, [open, current, branches]);

  const anyDelivery = branches.some((b) => branchOffers(b, "delivery"));
  const anyPickup = branches.some((b) => branchOffers(b, "pickup"));
  const selected = branches.find((b) => b.code === branchCode) ?? null;
  const canConfirm = !!selected && branchOffers(selected, method);

  const pickBranch = (branch: PublicBranch) => {
    setBranchCode(branch.code);
    if (!branchOffers(branch, method)) {
      if (branchOffers(branch, "delivery")) setMethod("delivery");
      else if (branchOffers(branch, "pickup")) setMethod("pickup");
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={`Order from ${shopName}`} initialFocusClose rounded>
      <div className="space-y-3">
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
                "flex min-h-touch items-center justify-center gap-2 rounded-full px-3 text-base font-bold transition active:scale-[0.99]",
                method === value ? "bg-brand text-on-brand shadow-sm" : "text-ink hover:bg-brand-soft",
                !enabled && "cursor-not-allowed opacity-50",
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        {branches.length === 0 ? (
          <p className="text-sm font-semibold text-muted">
            No branch is available right now. Please call the shop to order.
          </p>
        ) : (
          <div
            role="radiogroup"
            aria-label="Choose a branch"
            className="max-h-[42dvh] space-y-1.5 overflow-y-auto pe-0.5"
          >
            {branches.map((branch) => {
              const offersDelivery = branchOffers(branch, "delivery");
              const offersPickup = branchOffers(branch, "pickup");
              const usable = offersDelivery || offersPickup;
              const isSelected = branch.code === branchCode;
              const closed = isBranchClosed(branch);
              return (
                <button
                  key={branch.code}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={!usable}
                  onClick={() => pickBranch(branch)}
                  className={cn(
                    "flex min-h-touchlg w-full items-center gap-2.5 rounded-2xl border px-3 py-2 text-start transition active:scale-[0.99]",
                    isSelected
                      ? "border-brand bg-brand-soft ring-1 ring-brand"
                      : "border-line bg-surface hover:border-brand",
                    !usable && "cursor-not-allowed opacity-50",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2",
                      isSelected ? "border-brand bg-brand text-on-brand" : "border-line text-transparent",
                    )}
                  >
                    <Check className="h-4 w-4" strokeWidth={3} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-extrabold leading-tight text-ink">
                      {branch.name}
                      {areaOf(branch) ? (
                        <span className="font-semibold text-muted"> · {areaOf(branch)}</span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] font-semibold text-muted">
                      <span className="inline-flex items-center gap-1">
                        <OpenDot open={!!branch.availability?.isOpen} />
                        {branch.availability ? (closed ? "Closed now" : "Open now") : "Hours not published"}
                      </span>
                      {offersDelivery ? <span>Delivery</span> : null}
                      {offersPickup ? <span>Pickup</span> : null}
                      {!usable ? <span>Not taking online orders</span> : null}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <Button
          size="lg"
          className="min-h-[52px] w-full rounded-full text-base font-extrabold transition hover:brightness-[1.03] active:scale-[0.99]"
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
          {selected ? `Confirm · ${selected.name}` : "Choose a branch"}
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

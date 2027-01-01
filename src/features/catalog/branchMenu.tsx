import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, InlineField, SuccessNote, problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import {
  catalogApi,
  publishAffectedMenus,
  publishAffectedMenusForProducts,
  publishOutcomeNote,
  type BranchOverrideDto,
  type MenuItemDto,
  type ProductDto,
} from "./api";
import { builderHasVariants, builderPriceLeg, parseMoney } from "./menuLogic";
import { AvailabilitySwitch, invalidateCatalogAndStorefront, useZeroPriceConfirm } from "./catalogUi";

/**
 * Shared menu, branch difference only where needed (owner
 * 2027-01-01). One menu for every branch; a branch exception is
 * "Not sold here" or a different "Price here". Branch sold/price
 * changes are daily operation: they save and go live straight away
 * ("Customers see it now"), with Undo and a plain confirm for a
 * large price jump. Menu structure stays draft → Put live now.
 * Plain words only — never "override" owner-facing.
 */

/** More than 50% away from the shared price needs a plain confirm. */
export function isLargePriceJump(shared: number | null | undefined, next: number): boolean {
  if (shared == null || !Number.isFinite(shared) || shared <= 0) return false;
  return next > shared * 1.5 || next < shared * 0.5;
}

export interface OverrideState {
  price: number | null;
  isAvailable: boolean;
}

/** Write one branch exception; the normal state (menu price, sold
 *  here) clears the exception instead of storing a copy of it. */
export async function writeBranchOverride(
  menuId: string,
  itemId: string,
  branchId: string,
  next: OverrideState,
  existing?: BranchOverrideDto,
): Promise<void> {
  if (next.price == null && next.isAvailable) {
    if (existing) await catalogApi.clearBranchOverride(menuId, itemId, branchId, existing.concurrencyStamp);
    return;
  }
  await catalogApi.setBranchOverride(menuId, itemId, branchId, {
    price: next.price,
    isAvailable: next.isAvailable,
    ...(existing?.concurrencyStamp ? { concurrencyStamp: existing.concurrencyStamp } : {}),
  });
}

type PublishScope =
  | { kind: "menu"; menuId: string }
  | { kind: "products"; productIds: readonly string[] }
  | { kind: "none"; note: string };

export interface BranchChangeRequest {
  write: () => Promise<void>;
  ok: string;
  scope: PublishScope;
  /** Reverse write restoring the previous state; omit when the
   *  change cannot be undone from here (group bulk). */
  undoWrite?: () => Promise<void>;
  undoOk?: string;
}

/**
 * Auto-live branch change runner: write → republish the affected
 * live menu(s) → plain outcome. Failure is never silent: the error
 * stays with a Retry; success keeps an Undo that restores the
 * previous exception state and republishes.
 */
export function useBranchChange() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ run: () => Promise<void>; label: string } | null>(null);
  const [retry, setRetry] = useState<{ run: () => Promise<void>; label: string } | null>(null);

  const publish = async (scope: PublishScope): Promise<string> => {
    if (scope.kind === "none") return scope.note;
    const outcome =
      scope.kind === "menu"
        ? await publishAffectedMenus({ onlyMenuIds: [scope.menuId] })
        : await publishAffectedMenusForProducts(scope.productIds);
    if (outcome.failed.length > 0) throw new Error(publishOutcomeNote(outcome));
    return publishOutcomeNote(outcome);
  };

  const apply = async (req: BranchChangeRequest): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setRetry(null);
    try {
      await req.write();
    } catch (e) {
      setErr(`That change did not save. ${problemMessage(e)}`);
      setRetry({ run: () => apply(req), label: "Try again" });
      setUndo(null);
      await invalidateCatalogAndStorefront(queryClient);
      busyRef.current = false;
      setBusy(false);
      return;
    }
    try {
      const note = await publish(req.scope);
      setMsg(`${req.ok} ${note}`);
      setUndo(
        req.undoWrite
          ? {
              label: "Undo",
              run: () =>
                apply({
                  write: req.undoWrite as () => Promise<void>,
                  ok: req.undoOk ?? "Change undone.",
                  scope: req.scope,
                }),
            }
          : null,
      );
    } catch (e) {
      // Saved but not live: say so plainly, retry only the publish.
      setErr(`${req.ok} But customers do not see it yet. ${problemMessage(e)}`);
      setRetry({
        label: "Put live now",
        run: async () => {
          if (busyRef.current) return;
          busyRef.current = true;
          setBusy(true);
          try {
            const note = await publish(req.scope);
            setErr(null);
            setRetry(null);
            setMsg(`${req.ok} ${note}`);
          } catch (e2) {
            setErr(`${req.ok} But customers do not see it yet. ${problemMessage(e2)}`);
          } finally {
            await invalidateCatalogAndStorefront(queryClient);
            busyRef.current = false;
            setBusy(false);
          }
        },
      });
      setUndo(
        req.undoWrite
          ? {
              label: "Undo",
              run: () =>
                apply({
                  write: req.undoWrite as () => Promise<void>,
                  ok: req.undoOk ?? "Change undone.",
                  scope: req.scope,
                }),
            }
          : null,
      );
    } finally {
      await invalidateCatalogAndStorefront(queryClient);
      busyRef.current = false;
      setBusy(false);
    }
  };

  return { busy, msg, err, undo, retry, apply, setMsg, setErr };
}

export function BranchChangeFeedback({
  change,
}: {
  change: ReturnType<typeof useBranchChange>;
}) {
  return (
    <>
      {change.msg ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SuccessNote>{change.msg}</SuccessNote>
          {change.undo ? (
            <Button size="compact" variant="outline" disabled={change.busy} onClick={() => void change.undo?.run()}>
              {change.undo.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      {change.err ? (
        <div className="mb-3">
          <ErrorState message={change.err} />
          <span className="mt-2 flex flex-wrap gap-2">
            {change.retry ? (
              <Button size="compact" disabled={change.busy} onClick={() => void change.retry?.run()}>
                {change.retry.label}
              </Button>
            ) : null}
            {change.undo ? (
              <Button size="compact" variant="outline" disabled={change.busy} onClick={() => void change.undo?.run()}>
                {change.undo.label}
              </Button>
            ) : null}
          </span>
        </div>
      ) : null}
    </>
  );
}

/**
 * Foods-list branch truth + daily controls for one food at one
 * branch: Selling here toggle, Price here quick edit, Use menu
 * price. Rendered only in a branch view with 2+ branches; controls
 * only with permission to change that branch (absent otherwise,
 * the truth badges stay readable).
 */
export function BranchFoodControls({
  menuId,
  item,
  product,
  branch,
  override,
  canChange,
  ready,
  change,
}: {
  menuId: string;
  item: MenuItemDto;
  product: ProductDto;
  branch: { id: string; name: string };
  override?: BranchOverrideDto;
  canChange: boolean;
  ready: boolean;
  change: ReturnType<typeof useBranchChange>;
}) {
  const [editing, setEditing] = useState(false);
  const [priceText, setPriceText] = useState("");
  const [jump, setJump] = useState<number | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const soldHere = override?.isAvailable ?? true;
  const branchPrice = override?.price ?? null;
  const sharedPrice = builderPriceLeg(item, product.basePrice);
  const sized = builderHasVariants(item, item.variantFromPrice);
  const prev: OverrideState = { price: branchPrice, isAvailable: soldHere };

  const applyState = (next: OverrideState, ok: string) => {
    void change.apply({
      write: () => writeBranchOverride(menuId, item.id, branch.id, next, override),
      ok,
      scope: { kind: "menu", menuId },
      undoWrite: () => writeBranchOverride(menuId, item.id, branch.id, prev, undefined),
      undoOk: `${item.productName} at ${branch.name} is back how it was.`,
    });
  };

  const savePrice = (value: number) => {
    setEditing(false);
    applyState(
      { price: value, isAvailable: soldHere },
      `${item.productName} at ${branch.name} is now ${money(value, item.currency)}.`,
    );
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5" data-branch-controls>
      {branchPrice != null && !sized ? (
        <span className="text-sm font-medium">
          {branch.name} price {money(branchPrice, item.currency)}
          {sharedPrice != null ? (
            <span className="font-normal text-muted"> · shared {money(sharedPrice, item.currency)}</span>
          ) : null}{" "}
          <Badge tone="info">Different price</Badge>
        </span>
      ) : null}
      {!soldHere ? <Badge tone="warning">Not sold at {branch.name}</Badge> : null}
      {canChange ? (
        <>
          <AvailabilitySwitch
            checked={soldHere}
            subject={`${item.productName} at ${branch.name}`}
            onLabel="Selling here"
            offLabel="Not sold here"
            disabled={!ready || change.busy}
            onToggle={() =>
              applyState(
                { price: branchPrice, isAvailable: !soldHere },
                soldHere
                  ? `${item.productName} is not sold at ${branch.name}. Other branches still sell it.`
                  : `${item.productName} is sold at ${branch.name} again.`,
              )
            }
          />
          {sized ? (
            <span className="text-sm text-muted">
              Priced by sizes — set each size price in{" "}
              <Link
                to={`/app/menu/branch-prices?branchId=${branch.id}&menuId=${menuId}&q=${encodeURIComponent(item.productName)}`}
                className="font-semibold text-brand underline"
              >
                Prices
              </Link>
              .
            </span>
          ) : editing ? (
            <span className="flex flex-wrap items-end gap-1">
              <InlineField
                label={`Price here for ${item.productName} at ${branch.name} (${currencyLabel(item.currency)})`}
                htmlFor={`foods-branch-price-${branch.id}-${item.id}`}
              >
                <Input
                  id={`foods-branch-price-${branch.id}-${item.id}`}
                  type="text"
                  inputMode="decimal"
                  value={priceText}
                  onChange={(e) => setPriceText(e.target.value)}
                  className="max-w-28"
                  autoFocus
                />
              </InlineField>
              <Button
                size="compact"
                disabled={
                  !ready || change.busy || priceText.trim() === "" ||
                  "error" in parseMoney(priceText, { label: "branch price" })
                }
                onClick={() => {
                  const parsed = parseMoney(priceText, { label: "branch price" });
                  if ("error" in parsed || parsed.value == null) return;
                  const value = parsed.value;
                  if (value === 0) {
                    confirmZero(`${item.productName} will be free at ${branch.name}. Is that right?`, () =>
                      savePrice(0),
                    );
                    return;
                  }
                  if (isLargePriceJump(sharedPrice, value)) {
                    setJump(value);
                    return;
                  }
                  savePrice(value);
                }}
              >
                Save price here
              </Button>
              <Button size="compact" variant="ghost" onClick={() => setEditing(false)}>
                Go back
              </Button>
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-1">
              <Button
                size="compact"
                variant="ghost"
                disabled={!ready || change.busy}
                aria-label={`Set price here for ${item.productName} at ${branch.name}`}
                onClick={() => {
                  setPriceText(String(branchPrice ?? sharedPrice ?? ""));
                  setEditing(true);
                }}
              >
                Price here
              </Button>
              {branchPrice != null ? (
                <Button
                  size="compact"
                  variant="ghost"
                  disabled={!ready || change.busy}
                  onClick={() =>
                    applyState(
                      { price: null, isAvailable: soldHere },
                      `${item.productName} at ${branch.name} is back to the menu price.`,
                    )
                  }
                >
                  Use menu price
                </Button>
              ) : null}
            </span>
          )}
        </>
      ) : null}
      <ConfirmDialog
        open={jump != null}
        title="That is a big price change"
        body={
          jump != null
            ? `${item.productName} is ${sharedPrice != null ? money(sharedPrice, item.currency) : "the menu price"} at other branches. At ${branch.name} it will be ${money(jump, item.currency)}, and customers there will see it now. Is that right?`
            : ""
        }
        confirmLabel="Yes, use this price"
        onClose={() => setJump(null)}
        onConfirm={() => {
          const value = jump;
          setJump(null);
          if (value != null) savePrice(value);
        }}
      />
      {zeroDialog}
    </div>
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, ErrorState, SuccessNote, problemMessage } from "@/components/shared";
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
 *  here) clears the exception instead of storing a copy of it.
 *  `forceClear` is for Undo of a change that created the exception
 *  row after this screen loaded: the row exists on the server even
 *  though no `existing` snapshot was captured, so the clear must
 *  still be sent (Prices easy undo, 2027-01-02). */
export async function writeBranchOverride(
  menuId: string,
  itemId: string,
  branchId: string,
  next: OverrideState,
  existing?: BranchOverrideDto,
  forceClear = false,
): Promise<void> {
  if (next.price == null && next.isAvailable) {
    if (existing || forceClear)
      await catalogApi.clearBranchOverride(menuId, itemId, branchId, existing?.concurrencyStamp);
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
 * Foods arranged cells (owner approved 2027-01-01, prototype
 * prototype-foods-branch-arranged.html): one aligned grid —
 * Food | Selling (here) | Price (here) | Change/Delete — controls
 * on one baseline, 36px desktop / 44px tablet-phone, price in an
 * Rs box with a reserved note slot under it (rows never jump),
 * sized foods as one compact "Rs 800 from · 3 sizes / Sizes ›" cell.
 * Branch truth is preserved exactly: Selling here / Price here save
 * and go live straight away, with Undo (BranchChangeFeedback) and a
 * plain confirm for a >50% price jump or a free price.
 */

const cellControlCls = "min-h-[44px] lg:min-h-[36px]";

/** Selling toggle cell. No permission = plain truth word, no switch
 *  the server would refuse (cashier sees no controls). */
export function SellingCell({
  checked,
  subject,
  canChange,
  busy = false,
  disabled = false,
  onToggle,
}: {
  checked: boolean;
  subject: string;
  canChange: boolean;
  busy?: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  if (!canChange) {
    return (
      <span className={`flex items-center gap-2 text-[14px] font-semibold ${cellControlCls} ${checked ? "text-brand-deep" : "text-warning"}`}>
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${checked ? "bg-success" : "bg-warning"}`} />
        {checked ? "Selling" : "Not selling"}
      </span>
    );
  }
  return (
    <AvailabilitySwitch
      checked={checked}
      subject={subject}
      onLabel="Selling"
      offLabel="Not selling"
      disabled={disabled}
      busy={busy}
      onToggle={onToggle}
      className={`${cellControlCls} lg:min-h-[36px] [&_span]:text-[14px]`}
    />
  );
}

/** Rs price box + reserved note slot. Commit on Enter or leaving
 *  the box; Escape puts the old price back. The caller owns the
 *  write (branch override or shared one-price) and its confirms. */
export function PriceBox({
  value,
  currency,
  label,
  canChange,
  busy = false,
  note,
  onCommit,
}: {
  value: number | null;
  currency?: string | null;
  label: string;
  canChange: boolean;
  busy?: boolean;
  note?: ReactNode;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!editing) setText(value == null ? "" : String(value));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    if (text.trim() === (value == null ? "" : String(value))) return;
    const parsed = parseMoney(text, { label: "price" });
    if ("error" in parsed || parsed.value == null) {
      setError("Write the price in rupees, like 450.");
      setText(value == null ? "" : String(value));
      return;
    }
    setError(null);
    onCommit(parsed.value);
  };

  return (
    <div className="relative min-w-0">
      <label
        className={`flex w-full items-center gap-1.5 rounded-control border border-strong/50 bg-surface px-2.5 text-[14px] font-semibold text-muted ${cellControlCls} ${
          canChange ? "focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgb(var(--color-brand)/.2)]" : "bg-warm/60"
        }`}
      >
        {currencyLabel(currency)}
        <input
          type="text"
          inputMode="decimal"
          aria-label={label}
          value={text}
          disabled={!canChange || busy}
          placeholder="—"
          onFocus={() => setEditing(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              setText(value == null ? "" : String(value));
              setEditing(false);
              (e.target as HTMLInputElement).blur();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[15px] font-bold text-ink outline-none disabled:opacity-80"
        />
      </label>
      {/* Reserved note slot: different-price / error words swap in
          place, the row height never jumps. */}
      <div className="absolute left-0 top-[calc(100%+2px)] flex min-h-[18px] flex-wrap items-center gap-x-2 text-[13px] font-semibold leading-snug">
        {error ? (
          <span role="alert" className="text-danger">{error}</span>
        ) : (
          note
        )}
      </div>
    </div>
  );
}

/** Sized food price cell: one compact button, from-price + size
 *  count + Sizes › — never a cramped editable box for size money. */
export function SizedPriceCell({
  fromPrice,
  currency,
  sizeCount,
  subject,
  to,
  note,
}: {
  fromPrice: number | null;
  currency?: string | null;
  sizeCount?: number;
  subject: string;
  to: string;
  note?: ReactNode;
}) {
  return (
    <div className="relative min-w-0">
      <Link
        to={to}
        aria-label={`Size prices for ${subject}${fromPrice != null ? `, from ${money(fromPrice, currency)}` : ""}${sizeCount ? `, ${sizeCount} sizes` : ""}`}
        className={`flex w-full items-center justify-between gap-2 rounded-control border border-strong/50 bg-surface py-1 pe-1.5 ps-2.5 text-ink hover:border-brand/60 ${cellControlCls}`}
      >
        <span className="min-w-0 leading-tight">
          <span className="block whitespace-nowrap text-[15px] font-bold">
            {fromPrice != null ? money(fromPrice, currency) : "By sizes"}
          </span>
          <span className="block whitespace-nowrap text-[10.5px] font-semibold text-muted">
            from{sizeCount ? ` · ${sizeCount} ${sizeCount === 1 ? "size" : "sizes"}` : ""}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[5px] bg-brand-soft py-1 pe-1 ps-2 text-[12.5px] font-bold text-brand-deep">
          Sizes <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </span>
      </Link>
      <div className="absolute left-0 top-[calc(100%+2px)] flex min-h-[18px] flex-wrap items-center gap-x-2 text-[13px] font-semibold leading-snug">
        {note}
      </div>
    </div>
  );
}

export interface BranchCellsProps {
  menuId: string;
  item: MenuItemDto;
  product: ProductDto;
  branch: { id: string; name: string };
  override?: BranchOverrideDto;
  canChange: boolean;
  ready: boolean;
  change: ReturnType<typeof useBranchChange>;
}

function useBranchCells({ menuId, item, product, branch, override, canChange, ready, change }: BranchCellsProps) {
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
      undoWrite: () => writeBranchOverride(menuId, item.id, branch.id, prev, undefined, true),
      undoOk: `${item.productName} at ${branch.name} is back how it was.`,
    });
  };

  const savePrice = (value: number) => {
    applyState(
      { price: value, isAvailable: soldHere },
      `${item.productName} at ${branch.name} is now ${money(value, item.currency)}.`,
    );
  };

  const commitPrice = (value: number) => {
    if (value === (branchPrice ?? sharedPrice)) return;
    if (value === 0) {
      confirmZero(`${item.productName} will be free at ${branch.name}. Is that right?`, () => savePrice(0));
      return;
    }
    if (isLargePriceJump(sharedPrice, value)) {
      setJump(value);
      return;
    }
    savePrice(value);
  };

  const dialogs = (
    <>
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
    </>
  );

  return { soldHere, branchPrice, sharedPrice, sized, applyState, commitPrice, dialogs, canChange, ready, change };
}

/** Selling here cell for one food at one branch. */
export function BranchSellingCell(props: BranchCellsProps) {
  const c = useBranchCells(props);
  const { item, branch } = props;
  return (
    <>
      <SellingCell
        checked={c.soldHere}
        subject={`${item.productName} at ${branch.name}`}
        canChange={c.canChange}
        busy={c.change.busy}
        disabled={!c.ready}
        onToggle={() =>
          c.applyState(
            { price: c.branchPrice, isAvailable: !c.soldHere },
            c.soldHere
              ? `${item.productName} is not sold at ${branch.name}. Other branches still sell it.`
              : `${item.productName} is sold at ${branch.name} again.`,
          )
        }
      />
      {c.dialogs}
    </>
  );
}

/** Price here cell: Rs box (different-price note + Use shared in
 *  the reserved slot) or the compact Sizes cell for sized foods. */
export function BranchPriceCell(props: BranchCellsProps) {
  const c = useBranchCells(props);
  const { menuId, item, product, branch } = props;
  if (c.sized) {
    return (
      <>
        <SizedPriceCell
          fromPrice={product.variantFromPrice ?? item.variantFromPrice ?? null}
          currency={item.currency ?? product.currency}
          sizeCount={product.variantCount}
          subject={item.productName}
          to={`/app/menu/branch-prices?branchId=${branch.id}&menuId=${menuId}&q=${encodeURIComponent(item.productName)}`}
          note={
            c.branchPrice != null ? (
              <span className="text-warning">Different size prices here</span>
            ) : undefined
          }
        />
        {c.dialogs}
      </>
    );
  }
  const different = c.branchPrice != null && c.branchPrice !== c.sharedPrice;
  return (
    <>
      <PriceBox
        value={c.branchPrice ?? c.sharedPrice}
        currency={item.currency ?? product.currency}
        label={`Price here for ${item.productName} at ${branch.name} (${currencyLabel(item.currency ?? product.currency)})`}
        canChange={c.canChange && c.ready}
        busy={c.change.busy}
        onCommit={c.commitPrice}
        note={
          different ? (
            <>
              <span className="text-warning">
                Different{c.sharedPrice != null ? ` · shared ${money(c.sharedPrice, item.currency)}` : ""}
              </span>
              {c.canChange ? (
                <button
                  type="button"
                  disabled={!c.ready || c.change.busy}
                  onClick={() =>
                    c.applyState(
                      { price: null, isAvailable: c.soldHere },
                      `${item.productName} at ${branch.name} is back to the shared price.`,
                    )
                  }
                  className="min-h-[24px] font-bold text-brand underline max-lg:min-h-[44px]"
                >
                  Use shared
                </button>
              ) : null}
            </>
          ) : c.branchPrice != null ? (
            <span className="text-muted">Same as shared</span>
          ) : undefined
        }
      />
      {c.dialogs}
    </>
  );
}

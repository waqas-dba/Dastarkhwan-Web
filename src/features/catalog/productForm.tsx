import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Switch } from "@/components/ui/misc";
import { problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import {
  catalogApi,
  publishAffectedMenus,
  publishAffectedMenusForProduct,
  publishOutcomeNote,
  type ProductDto,
  type PublishOutcome,
} from "./api";
import {
  CATALOG_LIMITS,
  discountBadgeLabel,
  discountedPreview,
  isProductHasOrdersError,
  type DiscountDraft,
} from "./menuLogic";

/**
 * Shared product-management pieces (owner directive 2026-12-15): the
 * discount fields and the delete flow are ONE implementation used by
 * Menu Builder, All foods and the product editor, so the surfaces can
 * never diverge. Validation lives in menuLogic.validateProductFields.
 */

/** Small "-20%" / "-Rs 100" badge on product rows. Real data only. */
export function DiscountBadge({ product }: { product?: ProductDto | null }) {
  const label = discountBadgeLabel(product, product?.currency);
  if (!label) return null;
  return (
    <Badge tone="brand" className="font-extrabold">
      {label}
    </Badge>
  );
}

/**
 * Description is OPTIONAL (owner 2026-12-15): empty saves fine and
 * cards/popup show nothing. Stored in full (max 50 characters, owner ruling 2026-12-15);
 * cards display only the first ~2 lines, the popup shows it all —
 * display-side clamp only, never stored truncation.
 */
export function DescriptionField({
  id,
  value,
  onChange,
  error,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <div className="mb-3">
      <label htmlFor={id} className="mb-1 block text-[15px] font-semibold text-ink">
        Description <span className="ms-1 font-normal text-muted">(optional)</span>
      </label>
      <Textarea
        id={id}
        maxLength={CATALOG_LIMITS.description}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. Crispy chicken, cheese and our special sauce"
        className="text-base"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-error` : `${id}-help`}
      />
      <span className="mt-1 flex items-start justify-between gap-2">
        {error ? (
          <span id={`${id}-error`} role="alert" className="text-sm font-medium text-danger">{error}</span>
        ) : (
          <span id={`${id}-help`} className="text-sm text-muted">
            Short is best — customers see the first 2 lines on the card, and the full text when they
            tap the food. Leave empty if you like.
          </span>
        )}
        <span className="shrink-0 text-xs text-muted" aria-label={`${value.length} of ${CATALOG_LIMITS.description} characters used`}>
          {value.length} / {CATALOG_LIMITS.description}
        </span>
      </span>
    </div>
  );
}

export function DiscountFields({
  idPrefix,
  draft,
  onChange,
  error,
  usualPrice,
  currency,
  disabled = false,
}: {
  idPrefix: string;
  draft: DiscountDraft;
  onChange: (next: DiscountDraft) => void;
  error?: string;
  /** Known usual price for the live preview; null when priced by sizes. */
  usualPrice: number | null;
  currency?: string | null;
  disabled?: boolean;
}) {
  const preview = discountedPreview(usualPrice, draft);
  const valueId = `${idPrefix}-discount-value`;
  const chip = (active: boolean) =>
    `min-h-touchlg flex-1 rounded-xl border px-4 text-base font-bold transition active:scale-95 disabled:opacity-50 ${
      active ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
    }`;
  return (
    <div className="mb-4 rounded-2xl border border-line p-3">
      <Switch
        label="Discount"
        checked={draft.enabled}
        disabled={disabled}
        onChange={(enabled) =>
          onChange({
            ...draft,
            enabled,
            // Picking a type is required; % off is the usual choice, so
            // turning Discount on preselects it instead of dead-ending.
            type: enabled ? (draft.type ?? "Percentage") : draft.type,
          })
        }
      />
      {draft.enabled ? (
        <div className="mt-2">
          <div className="flex gap-2" role="group" aria-label="Discount kind">
            <button
              type="button"
              aria-pressed={draft.type === "Percentage"}
              disabled={disabled}
              className={chip(draft.type === "Percentage")}
              onClick={() => onChange({ ...draft, type: "Percentage" })}
            >
              % off
            </button>
            <button
              type="button"
              aria-pressed={draft.type === "FixedAmount"}
              disabled={disabled}
              className={chip(draft.type === "FixedAmount")}
              onClick={() => onChange({ ...draft, type: "FixedAmount" })}
            >
              {currencyLabel(currency)} off
            </button>
          </div>
          <label htmlFor={valueId} className="mb-1 mt-3 block text-[15px] font-semibold text-ink">
            {draft.type === "FixedAmount"
              ? `How many ${currencyLabel(currency)} off?`
              : "How much % off?"}
          </label>
          <Input
            id={valueId}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            max={draft.type === "Percentage" ? 100 : undefined}
            value={draft.valueText}
            disabled={disabled}
            placeholder={draft.type === "FixedAmount" ? "e.g. 100" : "e.g. 20"}
            className="min-h-touchlg max-w-[200px] text-base"
            aria-invalid={!!error || undefined}
            aria-describedby={error ? `${valueId}-error` : undefined}
            onChange={(e) => onChange({ ...draft, valueText: e.target.value })}
          />
          {error ? (
            <p id={`${valueId}-error`} role="alert" className="mt-1 text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}
          {preview != null && usualPrice != null ? (
            <p className="mt-2 text-base" role="status">
              Usual price {money(usualPrice, currency)} → customers pay{" "}
              <span className="font-extrabold text-brand-deep">{money(preview, currency)}</span>
            </p>
          ) : usualPrice == null ? (
            <p className="mt-2 text-sm text-muted">
              The discount comes off the price customers pay, including size prices. Add-on prices stay
              the same.
            </p>
          ) : null}
          <p className="mt-1 text-sm text-muted">Customers see discount after you Put live.</p>
        </div>
      ) : null}
    </div>
  );
}

export interface DeleteProductResult {
  kind: "deleted" | "turnedOff";
  message: string;
  isError: boolean;
  outcome: PublishOutcome;
}

/**
 * Delete one food, honestly: plain-words consequences up front; a food
 * that was ordered before (409 catalog.product_has_orders) cannot be
 * deleted, so the same dialog offers "Turn off product" instead.
 * Live menus that showed the food are republished so customers stop
 * seeing it; the caller refreshes its lists and shows the message.
 * Render only for catalog.manage — callers gate the button.
 */
export function DeleteProductDialog({
  product,
  onClose,
  onDone,
}: {
  product: { id: string; name: string; isActive?: boolean } | null;
  onClose: () => void;
  onDone: (result: DeleteProductResult) => void;
}) {
  const [busy, setBusy] = useState<"delete" | "turnOff" | null>(null);
  const busyRef = useRef(false);
  const [hasOrders, setHasOrders] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBusy(null);
    busyRef.current = false;
    setHasOrders(false);
    setError(null);
  }, [product?.id]);

  if (!product) return null;

  const doDelete = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("delete");
    setError(null);
    try {
      // Capture the menus showing it BEFORE deleting: afterwards the
      // placements are gone and those live menus would keep serving
      // the old snapshot until someone republishes them.
      let menuIds: string[] = [];
      try {
        menuIds = (await catalogApi.listMenusContainingProduct(product.id)).map((m) => m.id);
      } catch {
        menuIds = [];
      }
      await catalogApi.deleteProduct(product.id);
      const outcome = await publishAffectedMenus({ onlyMenuIds: menuIds });
      const failed = outcome.failed.length > 0;
      onDone({
        kind: "deleted",
        isError: failed,
        outcome,
        message: failed
          ? `“${product.name}” deleted. ${publishOutcomeNote(outcome)}`
          : `“${product.name}” deleted.${
              outcome.published.length > 0 ? " Customers no longer see it on the live menu." : ""
            }`,
      });
      onClose();
    } catch (e) {
      if (isProductHasOrdersError(e)) {
        setHasOrders(true);
      } else {
        setError(problemMessage(e));
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const doTurnOff = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("turnOff");
    setError(null);
    try {
      await catalogApi.deactivateProduct(product.id);
      const outcome = await publishAffectedMenusForProduct(product.id);
      const failed = outcome.failed.length > 0;
      onDone({
        kind: "turnedOff",
        isError: failed,
        outcome,
        message:
          `“${product.name}” is turned off. ${publishOutcomeNote(outcome)}` +
          (failed ? " Until putting it live succeeds, customers can still order it." : ""),
      });
      onClose();
    } catch (e) {
      setError(problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title={hasOrders ? `“${product.name}” cannot be deleted` : `Delete “${product.name}”?`}
    >
      {hasOrders ? (
        <p className="mb-4 text-base text-ink">
          This food was ordered before, so it cannot be deleted — your old orders must stay correct.
          Turn it off instead: customers will stop seeing it and cannot order it. You can turn it back
          on any time.
        </p>
      ) : (
        <p className="mb-4 text-base text-ink">
          “{product.name}” will be removed from your menus, with its sizes and add-ons. This cannot be
          undone. If this food was ordered before, it cannot be deleted — turn it off instead.
        </p>
      )}
      {error ? (
        <p role="alert" className="mb-4 rounded-xl border border-danger/40 bg-danger/10 p-3 text-base text-ink">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" className="min-h-touchlg flex-1" disabled={!!busy} onClick={onClose}>
          Go back
        </Button>
        {hasOrders ? (
          <Button className="min-h-touchlg flex-1" disabled={!!busy} onClick={() => void doTurnOff()}>
            {busy === "turnOff"
              ? "Turning off…"
              : product.isActive === false
                ? "Keep it turned off"
                : "Turn off product"}
          </Button>
        ) : (
          <Button
            variant="destructive"
            className="min-h-touchlg flex-1"
            disabled={!!busy}
            onClick={() => void doDelete()}
          >
            {busy === "delete" ? "Deleting…" : "Yes, delete it"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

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
  componentUnitPrice,
  DEAL_MAX_COMPONENT_QUANTITY,
  dealComponentsSummary,
  dealSavingsPreview,
  discountBadgeLabel,
  discountedPreview,
  isProductHasOrdersError,
  isProductInDealError,
  type DealComponentDraft,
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

/** "Deal" badge on product rows. Real data only. */
export function DealBadge({ product }: { product?: ProductDto | null }) {
  if (!product?.isDeal) return null;
  return (
    <Badge tone="info" className="font-extrabold">
      Deal
    </Badge>
  );
}

/** Components summary line under a deal ("Burger ×1 · Chips ×1"). */
export function DealComponentsLine({ product }: { product?: ProductDto | null }) {
  if (!product?.isDeal) return null;
  const summary = dealComponentsSummary(product.dealComponents);
  if (!summary) return null;
  return <span className="line-clamp-2 break-words text-sm font-normal text-muted">{summary}</span>;
}

/**
 * The deal's foods: search existing standard foods (never another deal,
 * never the deal itself), add, change how many (1..20), remove. Live
 * savings preview only when every component price is known; "Save"
 * only when it is really positive. One implementation for Menu Builder
 * and the product editor.
 */
export function DealComponentsEditor({
  idPrefix,
  components,
  onChange,
  products,
  error,
  dealPrice,
  discount,
  currency,
  disabled = false,
  excludeProductId,
}: {
  idPrefix: string;
  components: DealComponentDraft[];
  onChange: (next: DealComponentDraft[]) => void;
  /** Candidate foods (all products; deals/self/already-added filtered here). */
  products: ProductDto[];
  error?: string;
  /** Typed deal price for the savings preview; null when not written yet. */
  dealPrice: number | null;
  discount?: DiscountDraft | null;
  currency?: string | null;
  disabled?: boolean;
  excludeProductId?: string | null;
}) {
  const [search, setSearch] = useState("");
  const chosenIds = new Set(components.map((c) => c.componentProductId));
  const byId = new Map(products.map((p) => [p.id, p]));
  const candidates = products
    .filter((p) => !p.isDeal && p.id !== excludeProductId && !chosenIds.has(p.id))
    .filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()))
    .slice(0, 20);
  const preview = dealSavingsPreview(
    components.map((c) => ({ quantity: c.quantity, unitPrice: componentUnitPrice(byId.get(c.componentProductId)) })),
    dealPrice,
    discount,
  );
  const searchId = `${idPrefix}-deal-search`;
  const stepperBtn =
    "flex min-h-touchlg min-w-touchlg items-center justify-center rounded-xl border border-line bg-surface text-lg font-extrabold text-ink transition active:scale-95 disabled:opacity-40";
  return (
    <div className="mb-4 rounded-2xl border border-line p-3">
      <p className="mb-1 text-[15px] font-semibold text-ink">Foods in this deal</p>
      <p className="mb-3 text-sm text-muted">
        Pick foods you already sell. Together they must be at least 2 items. Deals cannot have sizes
        or add-ons.
      </p>
      {components.length > 0 ? (
        <ul className="mb-3 space-y-2">
          {components.map((c) => {
            const prod = byId.get(c.componentProductId);
            const name = c.componentName ?? prod?.name ?? "Food";
            const unit = componentUnitPrice(prod);
            return (
              <li
                key={c.componentProductId}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2"
              >
                <span className="min-w-0 flex-1 basis-32">
                  <span className="block break-words text-base font-semibold text-ink">{name}</span>
                  <span className="block text-sm text-muted">
                    {unit != null ? `${money(unit, prod?.currency ?? currency)} each` : "Price not known"}
                    {prod && !prod.isActive ? " · not selling anywhere" : ""}
                  </span>
                </span>
                <span className="flex items-center gap-1" role="group" aria-label={`How many ${name}`}>
                  <button
                    type="button"
                    className={stepperBtn}
                    disabled={disabled || c.quantity <= 1}
                    aria-label={`One less ${name}`}
                    onClick={() =>
                      onChange(
                        components.map((x) =>
                          x.componentProductId === c.componentProductId
                            ? { ...x, quantity: Math.max(1, x.quantity - 1) }
                            : x,
                        ),
                      )
                    }
                  >
                    −
                  </button>
                  <span className="min-w-9 text-center text-base font-extrabold tabular-nums" aria-live="polite">
                    ×{c.quantity}
                  </span>
                  <button
                    type="button"
                    className={stepperBtn}
                    disabled={disabled || c.quantity >= DEAL_MAX_COMPONENT_QUANTITY}
                    aria-label={`One more ${name}`}
                    onClick={() =>
                      onChange(
                        components.map((x) =>
                          x.componentProductId === c.componentProductId
                            ? { ...x, quantity: Math.min(DEAL_MAX_COMPONENT_QUANTITY, x.quantity + 1) }
                            : x,
                        ),
                      )
                    }
                  >
                    +
                  </button>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-touchlg text-danger"
                  disabled={disabled}
                  aria-label={`Remove ${name} from the deal`}
                  onClick={() => onChange(components.filter((x) => x.componentProductId !== c.componentProductId))}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mb-3 text-base text-muted">No foods in the deal yet. Add foods below.</p>
      )}
      {error ? (
        <p id={`${searchId}-error`} role="alert" className="mb-3 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
      <label htmlFor={searchId} className="mb-1 block text-[15px] font-semibold text-ink">
        Add a food to the deal
      </label>
      <Input
        id={searchId}
        value={search}
        disabled={disabled}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Find a food you already sell…"
        className="min-h-touchlg max-w-[320px] text-base"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${searchId}-error` : undefined}
      />
      {candidates.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {candidates.map((p) => {
            const unit = componentUnitPrice(p);
            return (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
                <span className="min-w-0">
                  <span className="break-words text-base font-semibold text-ink">{p.name}</span>{" "}
                  <span className="text-sm text-muted">
                    {unit != null ? money(unit, p.currency) : "No price yet"}
                    {!p.isActive ? " · not selling anywhere" : ""}
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="min-h-touchlg shrink-0"
                  disabled={disabled}
                  aria-label={`Add ${p.name} to the deal`}
                  onClick={() =>
                    onChange([...components, { componentProductId: p.id, componentName: p.name, quantity: 1 }])
                  }
                >
                  Add
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted">
          {search.trim()
            ? "No food with that name. Deals are made from foods you already sell — add the food first, then make the deal."
            : "No more foods to add. Deals are made from foods you already sell — add the food first, then make the deal."}
        </p>
      )}
      {components.length > 0 ? (
        preview ? (
          <p className="mt-3 text-base" role="status">
            These foods alone cost {money(preview.componentsTotal, currency)}. Deal price{" "}
            {money(preview.dealPayable, currency)}
            {preview.savings > 0 ? (
              <>
                {" "}— customers{" "}
                <span className="font-extrabold text-brand-deep">Save {money(preview.savings, currency)}</span>
              </>
            ) : (
              <> — customers do not save money on this deal yet. Lower the deal price if you want them to save.</>
            )}
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted" role="status">
            {dealPrice == null
              ? "Write the deal price to see how much customers save."
              : "How much customers save cannot be worked out yet, because one of these foods has no known price."}
          </p>
        )
      ) : null}
    </div>
  );
}

/**
 * Description is OPTIONAL (owner 2026-12-15): empty saves fine and
 * cards/popup show nothing. Stored in full (max 100 characters, owner ruling 2026-12-15, supersedes 50);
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
              Price {money(usualPrice, currency)} → customers pay{" "}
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
  product: { id: string; name: string; isActive?: boolean; isDeal?: boolean } | null;
  onClose: () => void;
  onDone: (result: DeleteProductResult) => void;
}) {
  const [busy, setBusy] = useState<"delete" | "turnOff" | null>(null);
  const busyRef = useRef(false);
  const [hasOrders, setHasOrders] = useState(false);
  const [inDeal, setInDeal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBusy(null);
    busyRef.current = false;
    setHasOrders(false);
    setInDeal(false);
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
      } else if (isProductInDealError(e)) {
        setInDeal(true);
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
      title={hasOrders || inDeal ? `“${product.name}” cannot be deleted` : `Delete “${product.name}”?`}
    >
      {inDeal ? (
        <p className="mb-4 text-base text-ink">
          This food is part of a deal, so it cannot be deleted. Take it out of the deal first — open
          the deal, remove this food, and save — then you can delete it.
        </p>
      ) : hasOrders ? (
        <p className="mb-4 text-base text-ink">
          This food was ordered before, so it cannot be deleted — your old orders must stay correct.
          Turn it off instead: customers will stop seeing it and cannot order it. You can turn it back
          on any time.
        </p>
      ) : product.isDeal ? (
        <p className="mb-4 text-base text-ink">
          The deal “{product.name}” will be removed from your menus. The foods inside it are kept and
          keep selling on their own. This cannot be undone. If this deal was ordered before, it
          cannot be deleted — turn it off instead.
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
        {inDeal ? null : hasOrders ? (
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

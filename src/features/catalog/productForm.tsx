import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Switch } from "@/components/ui/misc";
import { problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { catalogApi, type ProductDto, type PublishOutcome } from "./api";
import {
  CATALOG_LIMITS,
  componentUnitPrice,
  DEAL_MAX_COMPONENT_QUANTITY,
  dealComponentsSummary,
  dealSavingsPreview,
  discountBadgeLabel,
  discountedPreview,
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
    "flex min-h-touch min-w-touch items-center justify-center rounded-xl border border-line bg-surface text-lg font-extrabold text-ink transition active:scale-95 disabled:opacity-40 sm:min-h-10 sm:min-w-10";
  return (
    <div className="mb-3 rounded-2xl border border-line p-3">
      <p className="mb-1 text-[15px] font-semibold text-ink">Foods in this deal</p>
      <p className="mb-2 text-sm text-muted">Pick foods you already sell (at least 2 items).</p>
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
                  <span className="block break-words text-[15px] font-semibold text-ink">{name}</span>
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
                  className="text-danger"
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
        <p className="mb-2 text-sm text-muted">No foods yet. Add foods below.</p>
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
        className="max-w-sm"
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
                  <span className="break-words text-[15px] font-semibold text-ink">{p.name}</span>{" "}
                  <span className="text-sm text-muted">
                    {unit != null ? money(unit, p.currency) : "No price yet"}
                    {!p.isActive ? " · not selling anywhere" : ""}
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="shrink-0"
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
            ? "No food with that name."
            : "No more foods to add."}
        </p>
      )}
      {components.length > 0 ? (
        preview ? (
          <p className="mt-3" role="status">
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
    <div className="mb-2.5">
      <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
        Description <span className="ms-1 font-normal text-muted">(optional)</span>
      </label>
      <Textarea
        id={id}
        maxLength={CATALOG_LIMITS.description}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. Crispy chicken, cheese and our special sauce"
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      <span className="mt-1 flex items-start justify-between gap-2">
        {error ? (
          <span id={`${id}-error`} role="alert" className="text-sm font-medium text-danger">{error}</span>
        ) : (
          <span />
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
    `min-h-touch flex-1 rounded-xl border px-4 text-[15px] font-bold transition active:scale-95 disabled:opacity-50 sm:min-h-10 ${
      active ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
    }`;
  return (
    <div className={draft.enabled ? "mb-3 rounded-2xl border border-line p-3" : "mb-1"}>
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
            className="max-w-[200px]"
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
            <p className="mt-2 text-[15px]" role="status">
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
  kind: "deleted";
  message: string;
  isError: boolean;
  outcome: PublishOutcome;
}

/**
 * Delete one product permanently (owner ruling 2026-12-16): simple
 * confirm, no history explanation. Ordered products delete too — the
 * backend keeps old orders correct from their snapshots. The one
 * refusal left is product_in_deal, shown as the server's plain message.
 * Turn off stays its own availability action elsewhere; it is never
 * offered here as a deletion fallback.
 * No republish after deleting (review fix 2026-12-16): the backend
 * live-check already removes the food from the public menu, staff
 * menu and order validation immediately. Republishing would push any
 * other unpublished draft changes live as a side effect, and a failed
 * republish (e.g. last sellable food deleted) would falsely tell the
 * owner customers still see the previous menu exactly as it was.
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
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBusy(false);
    busyRef.current = false;
    setError(null);
  }, [product?.id]);

  if (!product) return null;

  const doDelete = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await catalogApi.deleteProduct(product.id);
      onDone({
        kind: "deleted",
        isError: false,
        outcome: { published: [], failed: [], notLive: [], warnings: [] },
        message: `\u201c${product.name}\u201d deleted.`,
      });
      onClose();
    } catch (e) {
      // Short plain error; product_in_deal carries the server's own
      // actionable wording naming the deal.
      setError(problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      size="sm"
      onClose={busy ? () => undefined : onClose}
      title={product.isDeal ? "Delete deal?" : "Delete product?"}
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={busy}
            onClick={() => void doDelete()}
          >
            {busy ? "Deleting\u2026" : "Delete"}
          </Button>
        </div>
      }
    >
      <p className="text-[15px] leading-snug text-ink">
        This product will be permanently removed from your menu.
      </p>
      {error ? (
        <p role="alert" className="mt-3 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-ink">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}

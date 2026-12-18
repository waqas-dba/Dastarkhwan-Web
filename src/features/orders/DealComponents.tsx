import type { OrderItem } from "./api";

/**
 * Deal composition on staff surfaces (MVP-07): what is inside a deal
 * line, from the order-time snapshot (`dealComponents` — component name
 * + quantity per deal, as sold), so kitchen/detail/receipt agree with
 * the customer receipt even after the deal is edited or deleted.
 *
 * Two readings of the same snapshot:
 * - "contents" (order detail, staff receipt): per-deal contents, the
 *   same words the customer sees — "In this deal: Burger ×2 · Drink ×2".
 * - "cook" (kitchen board): the total to make for the whole line —
 *   3 deals × 2 burgers = "Make: 6 × Burger" — because the cook counts
 *   food, not deals.
 *
 * Renders nothing for a standard line. The snapshot's presence is the
 * truth (the backend sets isDeal from it), so a payload carrying
 * components without the flag still shows them rather than hiding food
 * the kitchen must make.
 */
export function DealComponentsLine({
  item,
  mode,
  className,
}: {
  item: Pick<OrderItem, "quantity" | "isDeal" | "dealComponents">;
  mode: "contents" | "cook";
  className?: string;
}) {
  const components = item.dealComponents ?? [];
  if (components.length === 0) return null;
  if (mode === "cook") {
    return (
      <span className={className ?? "block ps-6 text-base font-medium text-ink"}>
        In this deal — make:{" "}
        {components
          .map((c) => `${c.quantity * item.quantity} × ${c.componentName}`)
          .join(" · ")}
      </span>
    );
  }
  return (
    <p className={className ?? "text-sm font-medium text-brand-deep"}>
      In this deal{item.quantity > 1 ? " (each)" : ""}:{" "}
      {components.map((c) => `${c.componentName} ×${c.quantity}`).join(" · ")}
    </p>
  );
}

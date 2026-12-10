import { Link } from "react-router-dom";
import { CheckCircle2, Circle } from "lucide-react";
import { checklistComplete, type ChecklistItem } from "./completeness";

/**
 * "Before you open" checklist (owner directive 2026-12-10): every backend
 * requirement before the shop/branch can go public, done or missing, each
 * missing item linking to where it is fixed. Shown while Draft/Suspended;
 * the Open button stays disabled until the backend-gated items are done.
 */
export function BeforeYouOpen({
  items,
  onFixTab,
}: {
  items: ChecklistItem[];
  onFixTab?: (tab: string) => void;
}) {
  const complete = checklistComplete(items);
  return (
    <section
      className="mb-6 rounded-xl border border-line bg-surface p-5"
      aria-label="Before you open"
    >
      <h2 className="mb-1 text-lg font-semibold">Before you open</h2>
      <p className="mb-3 text-sm text-muted">
        {complete
          ? "Everything is ready. You can open now."
          : "Your shop opens for customers only when everything below is done. Finish the missing things first."}
      </p>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
            {item.done ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
            ) : (
              <Circle className="h-5 w-5 shrink-0 text-warning" aria-hidden />
            )}
            <span className={item.done ? "text-muted" : "font-medium text-ink"}>
              {item.label}
              {item.done ? " — done" : " — still needed"}
            </span>
            {!item.done && item.fixHref ? (
              <Link className="font-semibold text-brand" to={item.fixHref}>
                {item.fixLabel ?? "Fix it"}
              </Link>
            ) : null}
            {!item.done && item.fixTab && onFixTab ? (
              <button
                type="button"
                className="min-h-touch font-semibold text-brand"
                onClick={() => onFixTab(item.fixTab!)}
              >
                Fix in “{item.fixTab}”
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

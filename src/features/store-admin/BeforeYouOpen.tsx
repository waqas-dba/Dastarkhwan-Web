import { Link } from "react-router-dom";
import { ArrowRight, Check, Circle, HelpCircle } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { checklistComplete, type ChecklistItem } from "./completeness";

/**
 * "Before you open" setup guide (styled to match the Platform plan
 * creation wizard): numbered step bar + compact rows showing what is
 * done, what is still needed, and the direct link to fix each step.
 * Optional `setupHref` links directly into the guided /onboarding wizard.
 * Shown while Draft/Suspended; the Open button stays disabled until the
 * backend-gated items are done.
 */
export function BeforeYouOpen({
  items,
  onFixTab,
  setupHref,
  setupLabel = "Continue guided setup",
}: {
  items: ChecklistItem[];
  onFixTab?: (tab: string) => void;
  setupHref?: string;
  setupLabel?: string;
}) {
  const complete = checklistComplete(items);
  const hasMissing = items.some((i) => !i.done && !i.unknown);
  const doneCount = items.filter((i) => i.done).length;
  const percent = items.length > 0 ? Math.round((doneCount / items.length) * 100) : 0;
  const next = items.find((i) => !i.done && !i.unknown);
  return (
    <section
      className="mb-4 rounded-card border border-line bg-surface p-4 shadow-card"
      aria-label="Before you open"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">Before you open</h2>
            <Badge tone={complete ? "success" : hasMissing ? "warning" : "neutral"}>
              {doneCount} of {items.length} done
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted">
            {complete
              ? "Everything is ready. You can open now."
              : hasMissing
                ? `Next: ${next?.label ?? ""}. Your shop opens for customers only when everything below is done.`
                : "Some things below could not be checked yet, so this list cannot say if everything is ready to open."}
          </p>
        </div>
        {!complete && setupHref ? (
          <Link to={setupHref} className={buttonClasses({ size: "sm" })}>
            {setupLabel} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : null}
      </div>

      <div
        className="mb-3 h-1.5 rounded-full bg-line/70"
        role="progressbar"
        aria-label={`Before you open: ${doneCount} of ${items.length} done`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="h-1.5 rounded-full bg-brand transition-all" style={{ width: `${percent}%` }} />
      </div>

      <ol className="divide-y divide-line/60 rounded-card border border-line">
        {items.map((item, i) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-xs font-bold ${
                  item.done
                    ? "bg-success/10 text-success"
                    : item.unknown
                      ? "bg-line/60 text-muted"
                      : "bg-warning/10 text-warning"
                }`}
                aria-hidden
              >
                {item.done ? (
                  <Check className="h-3.5 w-3.5" />
                ) : item.unknown ? (
                  <HelpCircle className="h-3.5 w-3.5" />
                ) : (
                  i + 1
                )}
              </span>
              <span className={item.done || item.unknown ? "text-muted" : "font-medium text-ink"}>
                {item.label}
                <span className="sr-only">
                  {item.done
                    ? " — done"
                    : item.unknown
                      ? " — could not check yet"
                      : " — still needed"}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {item.done ? (
                <span className="text-xs font-semibold text-success">Done</span>
              ) : item.unknown ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted">
                  <Circle className="h-3 w-3" aria-hidden /> Unchecked
                </span>
              ) : null}
              {!item.done && item.fixHref ? (
                <Link
                  className={buttonClasses({ variant: item.unknown ? "outline" : "outline", size: "compact" })}
                  to={item.fixHref}
                >
                  {item.unknown ? "Check it" : (item.fixLabel ?? "Fix")}
                </Link>
              ) : null}
              {!item.done && !item.unknown && item.fixTab && onFixTab ? (
                <button
                  type="button"
                  className={buttonClasses({ variant: "outline", size: "compact" })}
                  onClick={() => onFixTab(item.fixTab!)}
                >
                  Fix in “{item.fixTab}”
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

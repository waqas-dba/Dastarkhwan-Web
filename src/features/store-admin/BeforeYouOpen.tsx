import { Link } from "react-router-dom";
import { SectionCard } from "@/components/shared";
import { ArrowRight } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { Checklist, ChecklistSummary, type ChecklistItem as GuidanceItem } from "@/components/shared/guidance";
import { checklistComplete, type ChecklistItem } from "./completeness";

/**
 * "Before you open" setup guide — Phase 1 shared-Checklist consumer
 * (research 00 D2b: one readiness truth, one next action). Facts come
 * from completeness.ts (backend-gate mirror); this shell only maps
 * them onto the shared Checklist/ChecklistSummary so shop overview,
 * branch readiness and onboarding finish cannot disagree. Unreadable
 * facts stay "unknown" (Could not check) — never claimed missing, never
 * silently ready. Callers retire it once the shop/branch is open
 * (D2c): The Shop setup strip shows it only while Draft/Suspended.
 */
export function BeforeYouOpen({
  items,
  onFixTab,
  setupHref,
  setupLabel = "Continue guided setup",
  onRetry,
}: {
  items: ChecklistItem[];
  onFixTab?: (tab: string) => void;
  setupHref?: string;
  setupLabel?: string;
  /** Re-read the facts behind unknown items (UX-SM-01: unknown is
   *  "Could not check" + Retry, never Needed and never Done, and it
   *  blocks Start/Re-open until it can be read). */
  onRetry?: () => void;
}) {
  const complete = checklistComplete(items);
  const hasMissing = items.some((i) => !i.done && !i.unknown);
  const guidanceItems: GuidanceItem[] = items.map((item) => ({
    id: item.id,
    label: item.label,
    state: item.done ? "done" : item.unknown ? "unknown" : "blocked",
    consequence: item.unknown
      ? "This could not be checked yet, so this list cannot say if it is ready."
      : undefined,
    action:
      item.unknown && onRetry ? (
        <button
          type="button"
          className={buttonClasses({ variant: "outline", size: "compact" })}
          onClick={onRetry}
        >
          Retry
        </button>
      ) : !item.done && item.fixHref ? (
        <Link className={buttonClasses({ variant: "outline", size: "compact" })} to={item.fixHref}>
          {item.unknown ? "Check it" : (item.fixLabel ?? "Fix")}
        </Link>
      ) : !item.done && !item.unknown && item.fixTab && onFixTab ? (
        <button
          type="button"
          className={buttonClasses({ variant: "outline", size: "compact" })}
          onClick={() => onFixTab(item.fixTab!)}
        >
          Fix in “{item.fixTab}”
        </button>
      ) : undefined,
  }));
  return (
    <SectionCard ariaLabel="Before you open" className="mb-4">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">Before you open</h2>
          <ChecklistSummary items={guidanceItems} className="mt-1" />
          <p className="mt-1 text-sm text-muted">
            {complete
              ? "Everything is ready. You can open now."
              : hasMissing
                ? "Your shop opens for customers only when everything below is done."
                : "Some things below could not be checked yet, so this list cannot say if everything is ready to open."}
          </p>
        </div>
        {!complete && setupHref ? (
          <Link to={setupHref} className={buttonClasses({ size: "sm" })}>
            {setupLabel} <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : null}
      </div>
      <Checklist label="Before you open" items={guidanceItems} />
    </SectionCard>
  );
}

import { ArrowRight, BellRing, Check, ChefHat, PackageCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shared ops-dashboard header (prototype-ops-dashboards.html):
 * one "Next:" strip naming the single next job, a numbered 4-step
 * guide (2×2 on phone, one row from 640px — never a scrolling tab
 * strip), and 4 KPI cards (2×2 on phone/tablet, one row on wide).
 * Icon + words everywhere, no shadows, ≥44px rows, min-w-0 +
 * break-words so 320px never overflows. Values are the caller's
 * real counts — this component invents nothing.
 */
export interface OpsKpi {
  label: string;
  value: string | number;
  urgent?: boolean;
  /** Small honest sub-line under the value, e.g. "oldest 12 min". */
  hint?: string;
  icon?: LucideIcon;
}

const KPI_ICONS: LucideIcon[] = [BellRing, ChefHat, PackageCheck, TriangleAlert];

export function OpsDashboardHeader({
  next,
  guide,
  kpis,
}: {
  next: string;
  guide: string[];
  kpis: OpsKpi[];
}) {
  return (
    <div className="mb-4 min-w-0 space-y-2.5">
      <p className="flex min-h-touch flex-wrap items-center gap-x-2 gap-y-1 rounded-card bg-brand-fixed px-3.5 py-2 text-sm text-white shadow-none">
        <ArrowRight className="h-5 w-5 shrink-0 text-accent" aria-hidden />
        <b className="shrink-0">Next:</b>
        <span className="min-w-0 break-words">{next}</span>
      </p>
      <ol aria-label="How this job goes" className="grid min-w-0 grid-cols-2 gap-2 min-[640px]:grid-cols-4">
        {guide.map((step, i) => (
          <li
            key={`${i}-${step}`}
            className="flex min-h-touch min-w-0 items-center gap-2 rounded-control border border-line bg-surface px-2.5 py-2 text-sm font-semibold text-ink shadow-none"
          >
            <span
              aria-hidden
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-extrabold text-brand-deep"
            >
              {i + 1}
            </span>
            <span className="min-w-0 break-words">{step}</span>
          </li>
        ))}
      </ol>
      <div className="grid min-w-0 grid-cols-2 gap-2.5 xl:grid-cols-4">
        {kpis.map((kpi, i) => {
          const Icon = kpi.icon ?? KPI_ICONS[i % KPI_ICONS.length] ?? BellRing;
          return (
            <div
              key={`${i}-${kpi.label}`}
              className={cn(
                "min-w-0 rounded-card border p-3 shadow-none",
                kpi.urgent ? "border-danger bg-danger-soft" : "border-line bg-surface",
              )}
            >
              <p className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-muted">
                <Icon className={cn("h-4 w-4 shrink-0", kpi.urgent && "text-danger")} aria-hidden />
                <span className="min-w-0 break-words">{kpi.label}</span>
              </p>
              <p
                className={cn(
                  "mt-0.5 break-words text-2xl font-extrabold leading-8 tabular-nums",
                  kpi.urgent ? "text-danger" : "text-ink",
                )}
              >
                {kpi.value}
              </p>
              {kpi.hint ? <p className="break-words text-xs text-muted">{kpi.hint}</p> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The one order journey, same words on every ops screen. */
export const ORDER_STAGE_LABELS = ["New", "Accept", "Cook", "Ready", "Done"] as const;
export type OrderStage = 0 | 1 | 2 | 3 | 4;

/** Backend order status (number or name) → stepper stage.
 *  Refused/Cancelled/unknown have no stage: null, show no stepper. */
export function orderStage(status: string | number): OrderStage | null {
  const names = ["PendingConfirmation", "Confirmed", "Preparing", "Ready", "Completed"];
  const n = typeof status === "number" ? status : names.indexOf(status);
  return n >= 0 && n <= 4 ? (n as OrderStage) : null;
}

/** Plain "Now:" sentence for a stage — what is true right now. */
export function nowLineText(stage: OrderStage): string {
  switch (stage) {
    case 0: return "New order — waiting for your answer.";
    case 1: return "Accepted. Kitchen will start cooking.";
    case 2: return "Kitchen is cooking this order.";
    case 3: return "Food is ready. Give it out now.";
    case 4: return "Done.";
  }
}

export function NowLine({ stage, text, className }: { stage?: OrderStage; text?: string; className?: string }) {
  const line = text ?? (stage !== undefined ? nowLineText(stage) : "");
  if (!line) return null;
  return (
    <p className={cn("min-w-0 break-words text-[12.5px] leading-[18px] text-ink", className)}>
      <b className="text-brand-deep">Now:</b> {line}
    </p>
  );
}

/**
 * Compact tracking stepper: New → Accept → Cook → Ready → Done.
 * Done steps are green ticks, the current step is a larger saffron
 * disc with dark text (never white on saffron), later steps are
 * quiet numbers. Labels stay visible at 320px; connectors shrink.
 */
export function OrderStepper({ stage, className }: { stage: OrderStage; className?: string }) {
  return (
    <ol
      aria-label={`Order progress: step ${stage + 1} of 5, ${ORDER_STAGE_LABELS[stage]}`}
      className={cn("flex min-w-0 items-center gap-1", className)}
    >
      {ORDER_STAGE_LABELS.map((label, i) => {
        const done = i < stage;
        const here = i === stage;
        return (
          <li key={label} className="flex min-w-0 items-center gap-1" aria-current={here ? "step" : undefined}>
            {i > 0 ? (
              <span aria-hidden className={cn("h-0.5 min-w-[2px] flex-1 rounded-full", done || here ? "bg-brand" : "bg-line")} />
            ) : null}
            <span
              aria-hidden
              className={cn(
                "grid shrink-0 place-items-center rounded-full text-[10px] font-extrabold",
                here
                  ? "h-[22px] w-[22px] bg-accent text-accent-foreground"
                  : done
                    ? "h-[18px] w-[18px] bg-brand text-on-brand"
                    : "h-[18px] w-[18px] bg-brand-soft text-muted",
              )}
            >
              {done ? <Check className="h-3 w-3" aria-hidden /> : i + 1}
            </span>
            <span
              className={cn(
                "whitespace-nowrap text-[10px] leading-4 min-[400px]:text-[11px]",
                here ? "font-extrabold text-ink" : done ? "font-semibold text-brand-deep" : "text-muted",
              )}
            >
              {label}
              <span className="sr-only">{done ? " (done)" : here ? " (you are here)" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}


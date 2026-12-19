import { AlertTriangle, CheckCircle2, Clock, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StatusPanel, StatusPanelCtaAction } from "./model";

/**
 * Status + next-action panel at the top of Plan & bills (spec §7.2):
 * "Is my shop active? Which plan? What do I do next?" in one glance,
 * with one primary action. All wording comes from deriveStatusPanel in
 * model.ts (backend state only); this component only renders it.
 * Status is never colour alone — icon + words — and changes are
 * announced politely to screen readers.
 */
const TONE_STYLES: Record<StatusPanel["tone"], { box: string; icon: typeof Info }> = {
  success: { box: "border-success/40 bg-success/10", icon: CheckCircle2 },
  warning: { box: "border-warning/50 bg-warning/10", icon: AlertTriangle },
  danger: { box: "border-danger/40 bg-danger/10", icon: AlertTriangle },
  info: { box: "border-info/40 bg-info/10", icon: Clock },
};

export function SubscriptionStatusPanel({
  panel,
  onCta,
  contactHref,
}: {
  panel: StatusPanel;
  onCta: (action: StatusPanelCtaAction) => void;
  /** tel:/wa.me link when a verified support contact is configured. */
  contactHref?: string | null;
}) {
  const { box, icon: Icon } = TONE_STYLES[panel.tone];
  return (
    <section
      aria-label="Your plan status"
      aria-live="polite"
      className={`mb-4 rounded-card border p-4 sm:p-4 ${box}`}
    >
      <h2 className="flex items-start gap-2 text-base font-semibold">
        <Icon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">{panel.heading}</span>
      </h2>
      <p className="mt-1 text-base">{panel.body}</p>
      {panel.cta ? (
        panel.cta.action === "contact" && contactHref ? (
          <a
            href={contactHref}
            className="mt-3 inline-flex min-h-touch lg:min-h-control items-center rounded-control bg-brand px-4 text-sm font-semibold text-on-brand"
          >
            {panel.cta.label}
          </a>
        ) : panel.cta.action !== "contact" ? (
          <Button className="mt-3" onClick={() => onCta(panel.cta!.action)}>
            {panel.cta.label}
          </Button>
        ) : null
      ) : null}
    </section>
  );
}

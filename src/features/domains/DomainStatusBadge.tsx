import { AlertTriangle, CheckCircle2, Clock, Globe } from "lucide-react";
import { Badge } from "@/components/ui/misc";
import { domainStatusView, type DomainStatusKey } from "./status";

const STATUS_ICON: Record<DomainStatusKey, typeof Clock> = {
  waiting: Clock,
  ready: CheckCircle2,
  live: Globe,
  problem: AlertTriangle,
};

const STATUS_TONE: Record<DomainStatusKey, "warning" | "info" | "success" | "danger"> = {
  waiting: "warning",
  ready: "info",
  live: "success",
  problem: "danger",
};

/** Domain status as icon + word — never colour alone. Shared by the tenant
 *  settings page and the platform oversight page. */
export function DomainStatusBadge({ status }: { status: unknown }) {
  const view = domainStatusView(status);
  const Icon = STATUS_ICON[view.key];
  return (
    <Badge tone={STATUS_TONE[view.key]}>
      <Icon className="h-3.5 w-3.5" aria-hidden /> {view.label}
    </Badge>
  );
}

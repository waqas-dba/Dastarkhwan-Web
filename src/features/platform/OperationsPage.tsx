import { useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { ErrorState, PageHeader } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { getOperationsHealth, type Dict } from "./api";
import { Card, KeyValueGrid, pick, str } from "./shared";

function healthTone(value: string): "success" | "warning" | "danger" | "neutral" {
  const v = value.toLowerCase();
  if (v.includes("health") || v === "ok" || v.includes("up")) return "success";
  if (v.includes("degrad")) return "warning";
  if (v.includes("unhealth") || v.includes("down") || v.includes("fail")) return "danger";
  return "neutral";
}

/** Aggregate operations health, rendered defensively: the overall status, a
 *  per-check list when the payload carries one, and every scalar field. */
export default function OperationsPage() {
  const query = useQuery({ queryKey: ["platform", "operations", "health"], queryFn: getOperationsHealth });
  const data = query.data;
  const overall = str(pick(data, "status", "overallStatus", "state"));
  const checksRaw = pick(data, "checks", "entries", "components", "results");
  const checks: Dict[] = Array.isArray(checksRaw) ? (checksRaw as Dict[]) : [];

  return (
    <div className="space-y-4">
      <PageHeader title="Operations" subtitle="Live health of the platform services." />
      {query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <ErrorState message="Health could not be loaded." onRetry={() => void query.refetch()} />
      ) : (
        <>
          <Card title="Overall status" action={<Activity className="h-5 w-5 text-muted" aria-hidden />}>
            <Badge tone={healthTone(overall)}>{overall}</Badge>
          </Card>
          {checks.length > 0 ? (
            <Card title="Checks">
              <div className="space-y-2">
                {checks.map((c, i) => {
                  const st = str(pick(c, "status", "state"));
                  return (
                    <div key={i} className="flex items-center justify-between gap-3 border-b border-line/60 pb-2 last:border-0">
                      <div>
                        <p className="text-sm font-medium text-ink">{str(pick(c, "name", "key", "component"))}</p>
                        <p className="text-xs text-muted">{str(pick(c, "description", "detail", "error"))}</p>
                      </div>
                      <Badge tone={healthTone(st)}>{st}</Badge>
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : null}
          <Card title="Details">
            <KeyValueGrid data={data} exclude={["checks", "entries", "components", "results"]} />
          </Card>
        </>
      )}
    </div>
  );
}

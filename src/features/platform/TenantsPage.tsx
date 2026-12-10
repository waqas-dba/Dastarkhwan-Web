import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { EmptyState, ErrorState, PageHeader } from "@/components/shared";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { listTenants } from "./api";
import { TableShell, pick, str, tdCls, thCls } from "./shared";

function statusTone(status: string): "success" | "warning" | "danger" | "neutral" {
  const s = status.toLowerCase();
  if (s.includes("active")) return "success";
  if (s.includes("suspend")) return "danger";
  if (s.includes("archiv")) return "neutral";
  return "warning";
}

/** Tenant list with client-side search + status filter (the list endpoint is
 *  the platform's full tenant list; filtering here keeps it simple). */
export default function TenantsPage() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const query = useQuery({ queryKey: ["platform", "tenants"], queryFn: listTenants });

  const statuses = useMemo(() => {
    const set = new Set<string>();
    for (const t of query.data?.items ?? []) set.add(str(pick(t, "status", "state")));
    return [...set].filter((s) => s !== "—").sort();
  }, [query.data]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (query.data?.items ?? []).filter((t) => {
      if (status !== "all" && str(pick(t, "status", "state")) !== status) return false;
      if (!q) return true;
      const hay = [t.name, pick(t, "slug"), pick(t, "ownerEmail", "email"), pick(t, "ownerName")]
        .map((v) => str(v).toLowerCase())
        .join(" ");
      return hay.includes(q);
    });
  }, [query.data, search, status]);

  return (
    <div>
      <PageHeader title="Tenants" subtitle="Every business on the platform. Open one for support detail and actions." />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search tenants"
            placeholder="Search by name, slug or owner email"
            className="ps-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select aria-label="Filter by status" className="sm:w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </div>

      {query.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState message="Tenants could not be loaded." onRetry={() => void query.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="No tenants found" body="Try a different search or filter." />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Business</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>Owner</th>
              <th className={thCls}>Joined</th>
              <th className={thCls}>Open</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const st = str(pick(t, "status", "state"));
              return (
                <tr key={t.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{str(t.name)}</span>
                    <span className="block text-xs text-muted">{str(pick(t, "slug"))}</span>
                  </td>
                  <td className={tdCls}>
                    <Badge tone={statusTone(st)}>{st}</Badge>
                  </td>
                  <td className={tdCls}>{str(pick(t, "ownerEmail", "email", "ownerName"))}</td>
                  <td className={tdCls}>{formatDate(str(pick(t, "createdAtUtc", "createdAt")) === "—" ? undefined : String(pick(t, "createdAtUtc", "createdAt")))}</td>
                  <td className={tdCls}>
                    <Link to={`/platform/tenants/${t.id}`} className="font-medium text-brand underline">
                      View
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
    </div>
  );
}

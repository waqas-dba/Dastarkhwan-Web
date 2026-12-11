import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Globe, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ErrorState, PageHeader } from "@/components/shared";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { listAllPlatformDomains } from "./api";
import { Button } from "@/components/ui/button";
import { domainStatusView, shortId } from "./contract";
import { TableShell, tdCls, thCls } from "./shared";

/** Platform oversight of tenant custom domains — read-only. Row carries
 *  storeSlug + tenantId (no store/tenant names) and a NUMERIC status (P-14);
 *  the badge is mapped here because the shared domain helper only matched
 *  string names. */
export default function PlatformDomainsPage() {
  // B8: the endpoint is paged now; page through ALL of it so search
  // covers every domain, then page the display.
  const domains = useQuery({ queryKey: ["platform", "domains"], queryFn: listAllPlatformDomains });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const all = domains.data?.items ?? [];
  const q = search.trim().toLowerCase();
  const filtered = q
    ? all.filter((d) => d.host.toLowerCase().includes(q) || d.storeSlug.toLowerCase().includes(q))
    : all;
  const PAGE = 50;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE));
  const safePage = Math.min(page, pageCount);
  const items = filtered.slice((safePage - 1) * PAGE, safePage * PAGE);
  return (
    <div>
      <PageHeader title="Domains" subtitle="Custom web addresses tenants have connected to their shops. Read-only — tenants manage these themselves." />
      {all.length > 0 ? (
        <div className="relative mb-4">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Search domains" placeholder="Search by web address or shop slug" className="ps-9"
            value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
      ) : null}
      {domains.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading">
          <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
        </div>
      ) : domains.isError ? (
        <ErrorState message="Could not load domains." onRetry={() => void domains.refetch()} />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-strong/50 bg-surface p-6 text-center">
          <Globe className="mx-auto mb-2 h-8 w-8 text-muted" aria-hidden />
          <p className="text-base text-ink">{all.length === 0 ? "No custom domains yet." : "No domains match your search."}</p>
          <p className="mt-1 text-sm text-muted">When a tenant connects their own address, it will appear here.</p>
        </div>
      ) : (
        <TableShell>
          <thead><tr className="border-b border-line">
            <th className={thCls}>Web address</th><th className={thCls}>Store</th><th className={thCls}>Tenant</th>
            <th className={thCls}>Status</th><th className={thCls}>Added</th>
          </tr></thead>
          <tbody>
            {items.map((d) => {
              const view = domainStatusView(d.status);
              return (
                <tr key={d.id} className="border-b border-line/60">
                  <td className={`${tdCls} font-medium`}>
                    <bdi>{d.host}</bdi>
                    {d.isPrimary ? <span className="ms-2 text-xs font-semibold text-brand-deep">Main</span> : null}
                  </td>
                  <td className={tdCls}>{d.storeSlug}</td>
                  <td className={tdCls}><Link className="font-mono text-xs text-brand underline" to={`/platform/tenants/${d.tenantId}`}>{shortId(d.tenantId)}</Link></td>
                  <td className={tdCls}><Badge tone={view.tone}>{view.label}</Badge>
                    {d.verifiedAtUtc ? <span className="block text-xs text-muted">Verified {formatDate(d.verifiedAtUtc)}</span> : null}</td>
                  <td className={tdCls}>{formatDate(d.createdAtUtc)}</td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}
      {filtered.length > PAGE ? (
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Showing {(safePage - 1) * PAGE + 1}–{Math.min(safePage * PAGE, filtered.length)} of {filtered.length} domains
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>Next</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

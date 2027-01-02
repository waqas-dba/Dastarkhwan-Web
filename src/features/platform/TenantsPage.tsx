import { useState, type FormEvent } from "react";
import { EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, SectionCard, ListCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Plus, Search, Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { formatDate } from "@/lib/format";
import { createTenant, listTenants, type PlatformUserDto } from "./api";
import { UserPicker, userLabel } from "./pickers";
import { TENANT_STATUS } from "./contract";
import { P, tenantNameError, usePlatformAccess } from "./platformAccess";
import { Feedback, errText } from "./shared";

function statusTone(status: string): "success" | "warning" | "danger" | "neutral" {
  const s = status.toLowerCase();
  if (s.includes("active")) return "success";
  if (s.includes("suspend")) return "danger";
  if (s.includes("archiv")) return "neutral";
  return "warning";
}

/** Tenant list. B9 (UX-048): owner / shop slug / plan columns are
 *  enriched server-side on this list; search (business name or exact
 *  tenant id), status and sort all run on the server (P-15) so paging
 *  stays truthful — owner/slug/plan are shown, not searched, and the
 *  placeholder says exactly what search covers.
 *  Search/status/page live in the URL (UX-067) so opening a tenant and
 *  coming Back — browser Back or the detail page's "All tenants" link,
 *  which receives this URL in its ?from= param — restores the exact list the
 *  admin left instead of a reset first page. */
export default function TenantsPage() {
  const { can } = usePlatformAccess();
  const canCreate = can(P.tenantsCreate);
  const canPickOwner = can(P.usersRead);
  const canOpenDetail = can(P.supportRead);
  const qc = useQueryClient();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("q") ?? "";
  const statusParam = searchParams.get("status") ?? "all";
  const status = statusParam === "all" || (TENANT_STATUS as readonly string[]).includes(statusParam)
    ? statusParam : "all";
  const pageParam = Number(searchParams.get("page"));
  const page = Number.isInteger(pageParam) && pageParam > 1 ? pageParam : 1;
  const sortParam = searchParams.get("sort") ?? "name";
  const sort = ["name", "name-desc", "joined", "joined-desc", "status"].includes(sortParam)
    ? sortParam : "name";
  // Replace (never push) so typing does not flood browser history; the
  // detail link carries this URL so its back link restores the list.
  function updateListState(patch: { q?: string; status?: string; page?: number; sort?: string }) {
    const params = new URLSearchParams(searchParams);
    const next = { q: search, status, page, sort, ...patch };
    if (next.q) params.set("q", next.q); else params.delete("q");
    if (next.status !== "all") params.set("status", next.status); else params.delete("status");
    if (next.page > 1) params.set("page", String(next.page)); else params.delete("page");
    if (next.sort !== "name") params.set("sort", next.sort); else params.delete("sort");
    setSearchParams(params, { replace: true });
  }
  const setSearch = (v: string) => updateListState({ q: v, page: 1 });
  const setStatus = (v: string) => updateListState({ status: v, page: 1 });
  const setPage = (v: number) => updateListState({ page: v });
  const setSort = (v: string) => updateListState({ sort: v, page: 1 });
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [activate, setActivate] = useState(true);
  const [owner, setOwner] = useState<PlatformUserDto | null>(null);

  const query = useQuery({
    queryKey: ["platform", "tenants", search.trim(), status, page, sort],
    queryFn: () => listTenants({
      search: search.trim() || undefined,
      status: status === "all" ? undefined : status,
      page, pageSize: 50,
      sort: sort.replace("-desc", ""),
      desc: sort.endsWith("-desc"),
    }),
  });
  const rows = query.data?.items ?? [];
  const total = query.data?.totalCount ?? 0;

  const nameError = tenantNameError(newName);
  const createMut = useMutation({
    mutationFn: () => createTenant({ name: newName.trim(), activateImmediately: activate, ownerUserId: owner?.id }),
    onSuccess: (t) => {
      setSuccess(owner ? `Tenant "${t.name}" created with ${userLabel(owner)} (${owner.email}) as owner.` : `Tenant "${t.name}" created with no owner yet.`);
      setError(null); setShowCreate(false); setNewName(""); setOwner(null);
      void qc.invalidateQueries({ queryKey: ["platform", "tenants"] });
    },
    onError: (e) => setError(errText(e)),
  });

  return (
    <div className="space-y-4">
      <PageHeader icon={<Building2 />} title="Tenants" subtitle="Every business on the platform. Open one for support detail and actions."
        action={canCreate ? <Button size="sm" variant="outline" onClick={() => setShowCreate((v) => !v)}><Plus className="h-4 w-4" aria-hidden /> New tenant</Button> : undefined} />
      <Feedback success={success} error={error} />
      {showCreate && canCreate ? (
        <SectionCard title="Create a tenant">
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); createMut.mutate(); }}>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              <Field label="Business name" htmlFor="tn-name" error={newName ? nameError ?? undefined : undefined}>
                <Input id="tn-name" value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={200} />
              </Field>
              {canPickOwner ? (
                <UserPicker
                  idPrefix="tn-owner"
                  label="Owner"
                  optional
                  helper="Search and pick the person — they become the first owner and member. Leave empty to create with no owner yet."
                  value={owner}
                  onChange={setOwner}
                />
              ) : (
                <p className="text-sm text-muted">
                  Owner (optional): your role cannot search user accounts, so this tenant will be
                  created with no owner. An administrator who can view users can add the owner
                  afterwards.
                </p>
              )}
            </div>
            <Switch checked={activate} onChange={setActivate} label="Activate immediately (off = created as Pending)" />
            <div className="mt-3">
              <Button size="sm" type="submit" disabled={createMut.isPending || !!nameError}>
                {createMut.isPending ? "Creating…" : "Create tenant"}
              </Button>
            </div>
          </form>
        </SectionCard>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Search tenants" placeholder="Search by business name or tenant id" className="ps-9"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Filter by status" className="sm:w-48" value={status}
          onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          {TENANT_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <Select aria-label="Sort tenants" className="sm:w-48" value={sort}
          onChange={(e) => setSort(e.target.value)}>
          <option value="name">Sort: name A–Z</option>
          <option value="name-desc">Sort: name Z–A</option>
          <option value="joined-desc">Sort: newest first</option>
          <option value="joined">Sort: oldest first</option>
          <option value="status">Sort: status</option>
        </Select>
      </div>
      {query.isLoading ? (
        <div className="space-y-3"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
      ) : query.isError ? (
        <ErrorState message="Tenants could not be loaded." onRetry={() => void query.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState kind="filtered" title="No tenants found" body="Clear the search and filter to see every business." action={<Button variant="outline" onClick={() => updateListState({ q: "", status: "", page: 1 })}>Clear filters</Button>} />
      ) : (
        <>
          {/* Mobile stacked cards (<768px) — desktop table below is unchanged. */}
          <ul className="space-y-3 md:hidden">
            {rows.map((t) => (
              <ListCard key={t.id} as="li" divide={false} className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{t.name}</p>
                    <p className="truncate font-mono text-xs text-muted">{t.id}</p>
                  </div>
                  <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                </div>
                {t.statusReason ? <p className="mt-1 text-xs text-muted">{t.statusReason}</p> : null}
                <dl className="mt-2.5 grid grid-cols-1 gap-1.5 border-t border-line/60 pt-2.5 text-sm">
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-muted">Owner</dt>
                    <dd className="min-w-0 break-words text-end font-medium text-ink">
                      {t.ownerDisplayName || t.ownerEmail || <span className="font-normal text-muted">No owner yet</span>}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-muted">Shop</dt>
                    <dd className="font-mono text-xs text-ink">{t.storeSlug ?? <span className="font-sans text-sm text-muted">No shop yet</span>}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-muted">Plan</dt>
                    <dd className="text-ink">{t.planName ?? "—"}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-muted">Joined</dt>
                    <dd className="text-ink">{formatDate(t.createdAt)}</dd>
                  </div>
                </dl>
                {canOpenDetail ? (
                  <div className="mt-3 flex justify-end border-t border-line/60 pt-2.5">
                    <Link
                      to={`/platform/tenants/${t.id}?from=${encodeURIComponent(`${location.pathname}${location.search}`)}`}
                      className="inline-flex min-h-touch items-center rounded-control border border-strong bg-surface px-4 text-sm font-semibold text-brand hover:bg-brand-soft"
                    >
                      View tenant
                    </Link>
                  </div>
                ) : null}
              </ListCard>
            ))}
          </ul>
          <TableShell className="hidden md:block" minWidthClassName="min-w-[700px]">
            <thead><tr className="border-b border-line">
              <th className={thCls}>Business</th><th className={thCls}>Owner</th>
              <th className={thCls}>Shop</th><th className={thCls}>Plan</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>Joined</th><th className={thCls}>Open</th>
            </tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{t.name}</span>
                    <span className="block font-mono text-xs text-muted">{t.id}</span>
                    {t.statusReason ? <span className="block text-xs text-muted">{t.statusReason}</span> : null}
                  </td>
                  <td className={tdCls}>
                    {t.ownerDisplayName || t.ownerEmail ? (
                      <>
                        <span className="font-medium">{t.ownerDisplayName ?? t.ownerEmail}</span>
                        {t.ownerDisplayName && t.ownerEmail
                          ? <span className="block text-xs text-muted">{t.ownerEmail}</span> : null}
                      </>
                    ) : <span className="text-muted">No owner yet</span>}
                  </td>
                  <td className={tdCls}>{t.storeSlug
                    ? <span className="font-mono text-xs">{t.storeSlug}</span>
                    : <span className="text-muted">No shop yet</span>}</td>
                  <td className={tdCls}>{t.planName ?? <span className="text-muted">—</span>}</td>
                  <td className={tdCls}><Badge tone={statusTone(t.status)}>{t.status}</Badge></td>
                  <td className={tdCls}>{formatDate(t.createdAt)}</td>
                  <td className={tdCls}>{canOpenDetail ? <Link to={`/platform/tenants/${t.id}?from=${encodeURIComponent(`${location.pathname}${location.search}`)}`} className="font-medium text-brand underline">View</Link> : <span className="text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
          <Pager page={page} pageSize={50} totalCount={total} onPage={setPage} noun="tenants" />
        </>
      )}
    </div>
  );
}

import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Plus, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { env } from "@/lib/env";
import { networkFailureProblem } from "@/lib/api/problem";
import { getTenantSession } from "@/lib/auth/session";
import { pkr } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { catalogApi, publishAffectedMenus, publishOutcomeNote } from "./api";
import { isArchivedMenu } from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";

export default function ProductsPage() {
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  // Writes pause without the plan's online-menu feature (D-146F); saving
  // a copy (export) is exempt server-side and stays available.
  const canManage = can("catalog.manage") && !planBlocked;
  const canExport = can("catalog.manage");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", search, page],
    queryFn: () => catalogApi.listProducts(search, page),
  });
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const [exportMenuId, setExportMenuId] = useState<string>("");

  const run = async (fn: () => Promise<unknown>, ok: string, opts?: { noLiveClaim?: boolean }) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      const outcome = await publishAffectedMenus();
      const note = opts?.noLiveClaim && outcome.failed.length === 0 ? ok : `${ok} ${publishOutcomeNote(outcome)}`;
      if (outcome.failed.length > 0) setErr(note);
      else setMsg(note);
      await queryClient.invalidateQueries({ queryKey: ["catalog"] });
    } catch (e) {
      setErr(problemMessage(e));
    }
  };

  const exportCsv = async () => {
    const token = getTenantSession()?.accessToken;
    let res: Response;
    try {
      const menuParam = exportMenuId ? `?menuId=${encodeURIComponent(exportMenuId)}` : "";
      res = await fetch(`${env.apiBaseUrl}/catalog/export.csv${menuParam}`, {
        headers: { "X-Requested-With": "DastarkhwanWeb", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: "include",
      });
    } catch {
      setErr(problemMessage(networkFailureProblem()));
      return;
    }
    if (!res.ok) {
      setErr("Could not download the file.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "menu.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <PageHeader
        title="Your foods"
        subtitle="Everything you sell. Your menu screen is the easy way to add and arrange foods."
        action={
          <div className="flex flex-wrap gap-2">
            {canManage ? (
              <Link to="/app/menu/import">
                <Button variant="outline">
                  <Upload className="h-5 w-5" aria-hidden /> Bring in a list
                </Button>
              </Link>
            ) : null}
            {canExport ? (
              <>
                <Select aria-label="Which menu to save a copy of" value={exportMenuId} onChange={(e) => setExportMenuId(e.target.value)} className="max-w-[220px]">
                  <option value="">Main menu</option>
                  {(menus.data ?? []).filter((m) => !m.isDefault && !isArchivedMenu(m.status)).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </Select>
                <Button variant="outline" onClick={() => void exportCsv()}>
                  <Download className="h-5 w-5" aria-hidden /> Save a copy of this menu
                </Button>
              </>
            ) : null}
            {canManage ? (
              <Link to="/app/menu/products/new">
                <Button>
                  <Plus className="h-5 w-5" aria-hidden /> Add food
                </Button>
              </Link>
            ) : null}
          </div>
        }
      />
      <PlanMenuNote />
      {canExport ? (
        <p className="mb-4 text-sm text-muted">
          A saved copy carries groups, foods, prices, sizes and extras. It does not carry photos, branch prices,
          or which foods are on or off — bringing it back in will not restore those.
        </p>
      ) : null}
      <div className="relative mb-4">
        <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
        <Input
          aria-label="Find a food"
          placeholder="Find a food…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="ps-10"
        />
      </div>
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}
      {products.isLoading ? <SkeletonPage /> : null}
      {products.isError ? <ErrorState message={problemMessage(products.error)} onRetry={() => void products.refetch()} /> : null}
      {products.data && products.data.items.length === 0 ? (
        <EmptyState
          title="No foods yet"
          body="Add your first food — its name and price are enough to start."
          action={
            canManage ? (
              <Link to="/app/menu/products/new">
                <Button>
                  <Plus className="h-5 w-5" aria-hidden /> Add food
                </Button>
              </Link>
            ) : undefined
          }
        />
      ) : null}
      <ul className="space-y-3">
        {(products.data?.items ?? []).map((p) => (
          <li key={p.id} className="flex gap-3 rounded-xl border border-line bg-surface p-3">
            {p.imageUrl ? (
              <img src={p.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" loading="lazy" width={64} height={64} />
            ) : (
              <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-xl font-bold text-brand-deep">
                {p.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/app/menu/products/${p.id}`} className="font-semibold text-ink">
                  {p.name}
                </Link>
                {p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}
              </div>
              <p className="text-sm text-muted">{p.basePrice != null ? `Usual price ${pkr(p.basePrice)}` : "No usual price — priced on its menu or by sizes"}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link to={`/app/menu/products/${p.id}`}>
                  <Button size="sm" variant="outline">Change</Button>
                </Link>
                {canManage ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void run(() => (p.isActive ? catalogApi.deactivateProduct(p.id) : catalogApi.activateProduct(p.id)), p.isActive ? "Food stopped selling." : "Food is selling again.", { noLiveClaim: p.isActive })}
                    >
                      {p.isActive ? "Stop selling" : "Start selling"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void run(() => catalogApi.copyProduct(p.id), "Food copied, with its menu places copied too. The copy is not selling yet — open it and start it selling when you are ready.", { noLiveClaim: true })}>
                      <Copy className="h-4 w-4" aria-hidden /> Copy
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleteId(p.id)}>
                      Delete
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {products.data && products.data.totalCount > products.data.pageSize ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="text-sm text-muted">Page {page}</span>
          <Button
            variant="outline"
            disabled={page * products.data.pageSize >= products.data.totalCount}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={deleteId !== null}
        title="Delete this food?"
        body="You can only delete a food that was never ordered. If it was ordered before, stop selling it instead."
        confirmLabel="Delete food"
        destructive
        onClose={() => setDeleteId(null)}
        onConfirm={() => {
          const id = deleteId;
          setDeleteId(null);
          if (id) void run(() => catalogApi.deleteProduct(id), "Food deleted.", { noLiveClaim: true });
        }}
      />
    </div>
  );
}

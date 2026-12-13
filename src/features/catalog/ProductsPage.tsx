import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Plus, Search, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage } from "@/components/shared";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { catalogApi, publishAffectedMenus, publishAffectedMenusForProduct, publishOutcomeNote } from "./api";
import { isArchivedMenu } from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import { invalidateCatalogAndStorefront, SeeAsCustomerLink } from "./catalogUi";

export default function ProductsPage() {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  // Writes pause without the plan's online-menu feature (D-146F); saving
  // a copy (export) is exempt server-side and stays available.
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  const canExport = canTenant(PERM.catalogManage);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [republishProductId, setRepublishProductId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", debouncedSearch, page],
    queryFn: () => catalogApi.listProducts(debouncedSearch, page),
    placeholderData: keepPreviousData,
  });
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const [exportMenuId, setExportMenuId] = useState<string>("");

  const run = async (
    fn: () => Promise<unknown>,
    ok: string,
    opts?: { noLiveClaim?: boolean; productId?: string; availability?: boolean },
  ) => {
    if (busyRef.current) return; // FE-02 double-tap guard (copy/delete/stop)
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setRepublishProductId(null);
    try {
      await fn();
      const outcome = opts?.productId
        ? await publishAffectedMenusForProduct(opts.productId)
        : await publishAffectedMenus();
      let note = opts?.noLiveClaim && outcome.failed.length === 0 ? ok : `${ok} ${publishOutcomeNote(outcome)}`;
      if (outcome.failed.length > 0 && opts?.availability) {
        note += " Until putting it live succeeds, customers can still order it.";
        if (opts.productId) setRepublishProductId(opts.productId);
      }
      if (outcome.failed.length > 0) setErr(note);
      else setMsg(note);
      await invalidateCatalogAndStorefront(queryClient);
    } catch (e) {
      setErr(problemMessage(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const republish = async (productId: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const outcome = await publishAffectedMenusForProduct(productId);
      const note = publishOutcomeNote(outcome);
      if (outcome.failed.length > 0) {
        setErr(`${note} Until putting it live succeeds, customers can still order it.`);
      } else {
        setErr(null);
        setMsg(note);
        setRepublishProductId(null);
      }
      await invalidateCatalogAndStorefront(queryClient);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const blob = await catalogApi.exportCsv(exportMenuId || null);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "menu.csv";
      a.click();
      URL.revokeObjectURL(url);
      setMsg("Menu copy saved.");
    } catch (e) {
      setErr(`Could not download the file. ${problemMessage(e)}`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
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
                <Button variant="outline" className="min-h-touchlg">
                  <Upload className="h-5 w-5" aria-hidden /> Bring in a list
                </Button>
              </Link>
            ) : null}
            {canExport ? (
              <>
                <Select aria-label="Which menu to save a copy of" value={exportMenuId} onChange={(e) => setExportMenuId(e.target.value)} className="min-h-touchlg max-w-[220px] text-base">
                  <option value="">Main menu</option>
                  {(menus.data ?? []).filter((m) => !m.isDefault && !isArchivedMenu(m.status)).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </Select>
                <Button variant="outline" className="min-h-touchlg" disabled={busy} onClick={() => void exportCsv()}>
                  <Download className="h-5 w-5" aria-hidden /> Save a copy of this menu
                </Button>
              </>
            ) : null}
            {canManage ? (
              <Link to="/app/menu/products/new">
                <Button size="lg" className="min-h-touchxl">
                  <Plus className="h-5 w-5" aria-hidden /> Add food
                </Button>
              </Link>
            ) : null}
          </div>
        }
      />
      <PlanMenuNote />
      <div className="mb-4"><SeeAsCustomerLink /></div>
      {canExport ? (
        <details className="mb-4 rounded-2xl border border-line bg-surface p-4 text-sm text-muted">
          <summary className="flex min-h-touchlg cursor-pointer items-center text-base font-semibold text-ink">
            What a saved copy does not bring back
          </summary>
          <p className="mt-2">
            A saved copy carries groups, foods, prices, sizes and extras. It is <strong>not</strong> a full backup.
            Bringing it back in will <strong>not</strong> restore:
          </p>
          <ul className="mt-1 list-disc ps-5">
            <li>photos</li>
            <li>branch prices, or which foods are sold at which branch</li>
            <li>which branches show the menu</li>
            <li>whether a food or group is on, off, hidden, or not selling</li>
            <li>
              the order foods and groups already on the menu appear in — brought-in foods and groups are added
              after the existing ones, in the order they appear in the file
            </li>
            <li>where customers can order each food (table, takeaway, delivery, WhatsApp)</li>
            <li>kitchen notes and menu-only wording for a food</li>
            <li>sizes or extras that are turned off, and price changes to sizes/extras that already exist</li>
            <li>whether a price was the usual price or a price on this menu only</li>
            <li>the currency (prices come back in the shop's usual currency)</li>
          </ul>
        </details>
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
          className="min-h-touchlg ps-10 text-base"
        />
      </div>
      {!canManage && !planBlocked ? (
        <p className="mb-4 rounded-2xl border border-line bg-surface p-4 text-base text-muted">
          You can look at your foods here. Adding or changing foods needs menu permission — ask the owner if
          something needs changing.
        </p>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {republishProductId ? (
            <Button className="mt-2 min-h-touchlg" disabled={busy} onClick={() => void republish(republishProductId)}>
              Put live now
            </Button>
          ) : null}
        </div>
      ) : null}
      {products.isLoading ? <SkeletonPage /> : null}
      {products.isError ? <ErrorState message={problemMessage(products.error)} onRetry={() => void products.refetch()} /> : null}
      {products.data && products.data.items.length === 0 && debouncedSearch ? (
        <EmptyState
          title={`No food matches “${debouncedSearch}”`}
          body="Check the spelling, or clear the search to see all your foods."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                setDebouncedSearch("");
                setPage(1);
              }}
            >
              Clear search
            </Button>
          }
        />
      ) : null}
      {products.data && products.data.items.length === 0 && !debouncedSearch ? (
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
          <li key={p.id} className={`flex gap-3 rounded-2xl border border-line bg-surface p-3 ${p.isActive ? "" : "opacity-75"}`}>
            {p.imageUrl ? (
              <img src={p.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" loading="lazy" decoding="async" width={64} height={64} />
            ) : (
              <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-xl font-bold text-brand-deep">
                {p.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/app/menu/products/${p.id}`} className="flex min-h-touchlg items-center text-base font-bold text-ink">
                  {p.name}
                </Link>
                {p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}
              </div>
              <p className="text-base text-muted">{p.basePrice != null ? `Usual price ${money(p.basePrice, p.currency)}` : "No usual price — priced on its menu or by sizes"}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link to={`/app/menu/products/${p.id}`}>
                  <Button className="min-h-touchlg" variant="outline">{canManage ? "Change" : "View"}</Button>
                </Link>
                {canManage ? (
                  <>
                    <Button
                      className="min-h-touchlg"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => (p.isActive ? catalogApi.deactivateProduct(p.id) : catalogApi.activateProduct(p.id)),
                          p.isActive ? "Food stopped selling." : "Food is selling again.",
                          { noLiveClaim: p.isActive, productId: p.id, availability: p.isActive },
                        )
                      }
                    >
                      {p.isActive ? "Stop selling" : "Start selling"}
                    </Button>
                    <Button className="min-h-touchlg" variant="ghost" disabled={busy} onClick={() => void run(() => catalogApi.copyProduct(p.id), "Food copied, with its menu places copied too. The copy is not selling yet — open it and start it selling when you are ready.", { noLiveClaim: true })}>
                      <Copy className="h-4 w-4" aria-hidden /> Copy
                    </Button>
                    <Button className="min-h-touchlg" variant="ghost" disabled={busy} onClick={() => setDeleteId(p.id)}>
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
          if (id) void run(() => catalogApi.deleteProduct(id), "Food deleted.", { noLiveClaim: true, productId: id, availability: true });
        }}
      />
    </div>
  );
}

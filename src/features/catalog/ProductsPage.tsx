import { useEffect, useRef, useState } from "react";
import { PERM } from "@/lib/permissions";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, LayoutGrid, List, Plus, Search, Table2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, SuccessNote, problemMessage } from "@/components/shared";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { catalogApi, publishAffectedMenus, publishAffectedMenusForProduct, publishOutcomeNote, type ProductDto } from "./api";
import { isArchivedMenu } from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import { invalidateCatalogAndStorefront, SeeAsCustomerLink } from "./catalogUi";
import { DealBadge, DealComponentsLine, DeleteProductDialog, DiscountBadge } from "./productForm";
import { resolveMediaUrl } from "@/lib/mediaUrl";


/** Sizes/add-ons summary from the list read + direct link into the
 *  editor sections, so functionality is visible from All foods. */
function SizesAddonsSummary({ p }: { p: ProductDto }) {
  if (p.isDeal) {
    return (
      <span className="mt-1 block">
        <DealComponentsLine product={p} />
      </span>
    );
  }
  const sizes = p.variantCount ?? 0;
  const groups = p.modifierGroupCount ?? 0;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-bold text-brand-deep">
      {sizes > 0 ? (
        <span className="rounded-full bg-brand-soft px-2 py-0.5">
          {sizes} {sizes === 1 ? "size" : "sizes"}{p.variantFromPrice != null ? ` from ${money(p.variantFromPrice, p.currency)}` : ""}
        </span>
      ) : null}
      {groups > 0 ? <span className="rounded-full bg-brand-soft px-2 py-0.5">{groups} add-on {groups === 1 ? "group" : "groups"}</span> : null}
      <Link to={`/app/menu/products/${p.id}#sizes`} className="inline-flex min-h-touch items-center font-bold text-brand underline">
        Sizes &amp; add-ons
      </Link>
    </span>
  );
}

export default function ProductsPage() {
  const queryClient = useQueryClient();
  const { can, canTenant } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  // Writes pause without the plan's online-menu feature (D-146F); saving
  // a copy (export) is exempt server-side and stays available.
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  // Export is a read: the backend gates it on catalog.view at effective
  // scope (a branch-only grant passes), so view-only and branch staff
  // can save a copy too (manage alone does not pass that gate).
  const canExport = can(PERM.catalogView);
  // Search/filter/sort/page live in the URL (back-button safe, shareable);
  // the view choice is a device preference.
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(params.get("search") ?? "");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const statusFilter = params.get("status") ?? ""; // "" | "selling" | "off"
  const sort = params.get("sort") ?? "name";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };
  const setPage = (next: number) => setParam("page", next > 1 ? String(next) : "");
  type ViewMode = "list" | "grid" | "table";
  const [view, setView] = useState<ViewMode>(() => {
    try {
      const raw = localStorage.getItem("dk.productsView");
      return raw === "grid" || raw === "table" ? raw : "list";
    } catch {
      return "list";
    }
  });
  const chooseView = (next: ViewMode) => {
    setView(next);
    try {
      localStorage.setItem("dk.productsView", next);
    } catch {
      /* preference only */
    }
  };
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [republishProductId, setRepublishProductId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductDto | null>(null);
  const products = useQuery({
    queryKey: ["catalog", "products", debouncedSearch, page, statusFilter, sort],
    queryFn: () =>
      catalogApi.listProducts(debouncedSearch, page, {
        isActive: statusFilter === "selling" ? true : statusFilter === "off" ? false : null,
        sort,
      }),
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
              <Link to="/app/menu/products/new?deal=1">
                <Button size="lg" variant="outline" className="min-h-touchxl">
                  <Plus className="h-5 w-5" aria-hidden /> Add deal
                </Button>
              </Link>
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
      {!canExport ? (
        <p className="mb-4 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          You can see these foods, but saving a copy of the menu needs permission to see the
          menu. Ask the shop owner if you need a copy.
        </p>
      ) : null}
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
            <li>whether a menu had a different price from the one price</li>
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
            setParam("search", e.target.value.trim());
          }}
          className="min-h-touchlg ps-10 text-base"
        />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="Show foods">
          {[
            { value: "", label: "All foods" },
            { value: "selling", label: "Selling" },
            { value: "off", label: "Not selling" },
          ].map((chip) => (
            <button
              key={chip.value || "all"}
              type="button"
              aria-pressed={statusFilter === chip.value}
              onClick={() => setParam("status", chip.value)}
              className={`min-h-touch rounded-full border px-4 text-base font-bold transition active:scale-95 ${
                statusFilter === chip.value
                  ? "border-brand bg-brand text-on-brand"
                  : "border-line bg-surface text-ink"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <Select
          aria-label="Sort foods"
          value={sort}
          onChange={(e) => setParam("sort", e.target.value === "name" ? "" : e.target.value)}
          className="min-h-touch max-w-[200px] text-base"
        >
          <option value="name">Name A–Z</option>
          <option value="priceAsc">Price: low to high</option>
          <option value="priceDesc">Price: high to low</option>
        </Select>
        <div className="ms-auto flex gap-1" role="group" aria-label="View">
          {(
            [
              { value: "list" as const, label: "List view", Icon: List },
              { value: "grid" as const, label: "Picture view", Icon: LayoutGrid },
              { value: "table" as const, label: "Table view", Icon: Table2 },
            ]
          ).map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={view === value}
              onClick={() => chooseView(value)}
              className={`flex min-h-touch min-w-touch items-center justify-center rounded-full border transition active:scale-95 ${
                view === value ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden />
            </button>
          ))}
        </div>
      </div>
      {menus.isError ? (
        <div className="mb-4">
          <ErrorState message="Your menus could not be loaded, so saving a copy may miss some menus." onRetry={() => void menus.refetch()} />
        </div>
      ) : null}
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
                setParam("search", "");
              }}
            >
              Clear search
            </Button>
          }
        />
      ) : null}
      {products.data && products.data.items.length === 0 && !debouncedSearch && status === "all" ? (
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
      {view === "grid" ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {(products.data?.items ?? []).map((p) => (
            <li key={p.id} className={`overflow-hidden rounded-2xl border border-line bg-surface ${p.isActive ? "" : "opacity-75"}`}>
              {p.imageUrl ? (
                <img src={resolveMediaUrl(p.imageUrl) ?? undefined} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" decoding="async"  referrerPolicy="no-referrer"/>
              ) : (
                <span aria-hidden className="flex aspect-[4/3] w-full items-center justify-center bg-brand-soft text-3xl font-bold text-brand-deep">
                  {p.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
              )}
              <div className="p-3">
                <Link to={`/app/menu/products/${p.id}`} className="flex min-h-touch items-center gap-2 text-base font-bold text-ink">
                  {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
                </Link>
                {p.description ? <p className="line-clamp-2 text-sm text-muted">{p.description}</p> : null}
                <p className="text-base text-muted">
                  {p.basePrice != null ? money(p.basePrice, p.currency) : p.variantFromPrice != null ? `From ${money(p.variantFromPrice, p.currency)}` : "Priced by sizes"}
                </p>
                <SizesAddonsSummary p={p} />
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}
                  <Link to={`/app/menu/products/${p.id}`}>
                    <Button className="min-h-touch" variant="outline">{canManage ? "Change" : "View"}</Button>
                  </Link>
                  {canManage ? (
                    <Button className="min-h-touch" variant="ghost" disabled={busy} aria-label={`Delete ${p.name}`} onClick={() => setDeleteTarget(p)}>
                      Delete
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : view === "table" ? (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[560px] text-start text-base">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="p-3 text-start font-bold">Food</th>
                <th className="p-3 text-start font-bold">Price</th>
                <th className="p-3 text-start font-bold">Selling?</th>
                <th className="p-3 text-start font-bold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(products.data?.items ?? []).map((p) => (
                <tr key={p.id} className={`border-b border-line last:border-0 ${p.isActive ? "" : "opacity-75"}`}>
                  <td className="p-3">
                    <Link to={`/app/menu/products/${p.id}`} className="flex min-h-touch items-center gap-2 font-bold text-ink">
                      {p.imageUrl ? (
                        <img src={resolveMediaUrl(p.imageUrl) ?? undefined} alt="" className="h-10 w-10 rounded-lg object-cover" loading="lazy" decoding="async" width={40} height={40}  referrerPolicy="no-referrer"/>
                      ) : null}
                      {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
                    </Link>
                    {p.description ? <span className="line-clamp-1 text-sm text-muted">{p.description}</span> : null}
                  </td>
                  <td className="p-3 text-muted">
                    {p.basePrice != null ? money(p.basePrice, p.currency) : p.variantFromPrice != null ? `From ${money(p.variantFromPrice, p.currency)}` : "By sizes"}
                    <SizesAddonsSummary p={p} />
                  </td>
                  <td className="p-3">{p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}</td>
                  <td className="p-3">
                    <span className="flex flex-wrap gap-1">
                      <Link to={`/app/menu/products/${p.id}`}>
                        <Button className="min-h-touch" variant="outline">{canManage ? "Change" : "View"}</Button>
                      </Link>
                      {canManage ? (
                        <Button className="min-h-touch" variant="ghost" disabled={busy} aria-label={`Delete ${p.name}`} onClick={() => setDeleteTarget(p)}>
                          Delete
                        </Button>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
      <ul className="space-y-3">
        {(products.data?.items ?? []).map((p) => (
          <li key={p.id} className={`flex gap-3 rounded-2xl border border-line bg-surface p-3 ${p.isActive ? "" : "opacity-75"}`}>
            {p.imageUrl ? (
              <img src={resolveMediaUrl(p.imageUrl) ?? undefined} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" loading="lazy" decoding="async" width={64} height={64}  referrerPolicy="no-referrer"/>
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
                <DealBadge product={p} />
                <DiscountBadge product={p} />
              </div>
              {p.description ? <p className="line-clamp-2 text-sm text-muted">{p.description}</p> : null}
              <p className="text-base text-muted">{p.basePrice != null ? `${p.isDeal ? "Deal price" : "Price"} ${money(p.basePrice, p.currency)}` : p.variantFromPrice != null ? `Sizes from ${money(p.variantFromPrice, p.currency)}` : "No price yet — priced by sizes"}</p>
              <SizesAddonsSummary p={p} />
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
                    <Button className="min-h-touchlg" variant="ghost" disabled={busy} aria-label={`Delete ${p.name}`} onClick={() => setDeleteTarget(p)}>
                      Delete
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      )}
      {products.data && products.data.totalCount > products.data.pageSize ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm text-muted">Page {page}</span>
          <Button
            variant="outline"
            disabled={page * products.data.pageSize >= products.data.totalCount}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      ) : null}
      <DeleteProductDialog
        product={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDone={(result) => {
          if (result.isError) {
            setErr(result.message);
            setMsg(null);
            if (result.kind === "turnedOff" && deleteTarget) setRepublishProductId(deleteTarget.id);
          } else {
            setMsg(result.message);
            setErr(null);
          }
          void invalidateCatalogAndStorefront(queryClient);
        }}
      />
    </div>
  );
}

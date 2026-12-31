import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, LayoutGrid, List, Plus, Search, Table2, Upload } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, SuccessNote, problemMessage, TableShell, thCls, tdCls, Pager, FilterBar, FilterField, ListCard, Alert } from "@/components/shared";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { catalogApi, publishAffectedMenus, publishAffectedMenusForProduct, publishOutcomeNote, type ProductDto } from "./api";
import { isArchivedMenu } from "./menuLogic";
import { PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import { TabTools } from "@/components/shared";
import { invalidateCatalogAndStorefront, SeeAsCustomerLink } from "./catalogUi";
import { DealBadge, DealComponentsLine, DeleteProductDialog, DiscountBadge } from "./productForm";
import { extraChoiceNamesByProduct } from "./extraChoices";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";


/** Sizes/add-ons summary from the list read + direct link into the
 *  editor sections, so functionality is visible from All foods. */
function SizesAddonsSummary({ p, extraChoiceNames }: { p: ProductDto; extraChoiceNames?: string[] }) {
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
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">
          {sizes} {sizes === 1 ? "size" : "sizes"}{p.variantFromPrice != null ? ` from ${money(p.variantFromPrice, p.currency)}` : ""}
        </span>
      ) : null}
      {extraChoiceNames && extraChoiceNames.length > 0 ? (
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">
          Extra choices: {extraChoiceNames.join(", ")}
        </span>
      ) : groups > 0 ? (
        <span className="rounded-badge bg-brand-soft px-2 py-0.5">{groups} extra choices</span>
      ) : null}
      <Link to={`/app/menu/products/${p.id}#sizes`} className="inline-flex min-h-touch items-center font-bold text-brand underline">
        Sizes &amp; extra choices
      </Link>
    </span>
  );
}

export default function ProductsPage() {
  const t = useT(workflowMessages);
  const queryClient = useQueryClient();
  const { can, canTenant } = usePermissions();
  // Backend catalog writes require catalog.manage; anything else
  // must not render actions the server would refuse.
  const planBlocked = useMenuPlanBlocked();
  // Writes pause without the plan's online-menu feature (D-146F); saving
  // a copy (export) is exempt server-side and stays available.
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  // catalog.deals: adding/copying a deal pauses when the plan is known
  // to exclude deals; existing deals stay changeable.
  const dealsNotEntitled = useDealsNotEntitled();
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
  // Success note carried from Save & close in the food editor.
  const location = useLocation();
  const [msg, setMsg] = useState<string | null>(
    (location.state as { savedNote?: string } | null)?.savedNote ?? null,
  );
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
  // Extra-choices names under each food (reuse made visible). If this
  // read is refused, the count from the food list still shows.
  const modifierGroups = useQuery({
    queryKey: ["catalog", "modifier-groups"],
    queryFn: catalogApi.listModifierGroups,
    retry: false,
  });
  const extraNamesByProduct = extraChoiceNamesByProduct(modifierGroups.data ?? []);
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
      // Defer revoke so downloads are not cancelled in browsers that read asynchronously.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg(
        "Menu copy saved. Deals and discounts are not in this file — bringing it back in makes plain foods at full price.",
      );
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
        title={t("catalog.foodsTitle")}
        scope={t("catalog.scope")}
        subtitle={t("catalog.foodsSubtitle")}
        action={
          <>
            <SeeAsCustomerLink />
            {canManage ? (
              <Link to="/app/menu/products/new" className={buttonClasses({ size: "sm" })}>
                <Plus className="h-5 w-5" aria-hidden /> Add food
              </Link>
            ) : null}
          </>
        }
      />
      <TabTools>
        {canManage ? (
          <Link to="/app/menu/import" className={buttonClasses({ variant: "ghost", size: "compact" })}>
            <Upload className="h-4 w-4" aria-hidden /> {t("catalog.bringList")}
          </Link>
        ) : null}
        {canExport ? (
          <>
            <Select aria-label="Which menu to save a copy of" value={exportMenuId} onChange={(e) => setExportMenuId(e.target.value)} className="min-h-touch max-w-36 lg:min-h-button">
              <option value="">Main menu</option>
              {(menus.data ?? []).filter((m) => !m.isDefault && !isArchivedMenu(m.status)).map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
            <Button variant="ghost" size="compact" disabled={busy} onClick={() => void exportCsv()}>
              <Download className="h-4 w-4" aria-hidden /> {t("catalog.saveMenuCopy")}
            </Button>
          </>
        ) : null}
        {canManage && !dealsNotEntitled ? (
          <Link to="/app/menu/products/new?deal=1" className={buttonClasses({ variant: "ghost", size: "compact" })}>
            <Plus className="h-4 w-4" aria-hidden /> {t("catalog.addDeal")}
          </Link>
        ) : null}
      </TabTools>
      <PlanMenuNote />
      {!canExport ? (
        <p className="mb-4 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          You can see these foods, but saving a copy of the menu needs permission to see the
          menu. Ask the shop owner if you need a copy.
        </p>
      ) : null}
      <FilterBar label="Find foods">
        <FilterField label="Find a food" htmlFor="productsSearch" className="relative min-w-0 flex-1 basis-52">
        <Search className="absolute start-3 top-9 h-5 w-5 text-muted" aria-hidden />
        <Input
          id="productsSearch"
          placeholder="Find a food…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setParam("search", e.target.value.trim());
          }}
          className="ps-10"
        />
        </FilterField>
        <div>
          <p className="mb-1 text-label text-ink" id="productsShowLabel">Show</p>
          <div className="flex gap-1" role="group" aria-labelledby="productsShowLabel">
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
              className={`min-h-touch rounded-control border px-3 text-sm lg:min-h-button font-bold transition active:scale-95 ${
                statusFilter === chip.value
                  ? "border-brand bg-brand text-on-brand"
                  : "border-line bg-surface text-ink"
              }`}
            >
              {chip.label}
            </button>
          ))}
          </div>
        </div>
        <FilterField label="Sort foods" htmlFor="productsSort">
        <Select
          id="productsSort"
          value={sort}
          onChange={(e) => setParam("sort", e.target.value === "name" ? "" : e.target.value)}
          className="min-h-touch max-w-52"
        >
          <option value="name">Name A–Z</option>
          <option value="priceAsc">Price: low to high</option>
          <option value="priceDesc">Price: high to low</option>
        </Select>
        </FilterField>
        <div className="ms-auto">
          <p className="mb-1 text-label text-ink" id="productsViewLabel">View</p>
          <div className="flex gap-1" role="group" aria-labelledby="productsViewLabel">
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
              className={`flex min-h-touch min-w-touch items-center justify-center rounded-control border transition active:scale-95 ${
                view === value ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden />
            </button>
          ))}
          </div>
        </div>
      </FilterBar>
      {menus.isError ? (
        <div className="mb-4">
          <ErrorState message="Your menus could not be loaded, so saving a copy may miss some menus." onRetry={() => void menus.refetch()} />
        </div>
      ) : null}
      {!canManage && !planBlocked ? (
        <Alert tone="info" className="mb-2">
          You can look here. Changing needs menu permission.
        </Alert>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? (
        <div className="mb-4">
          <ErrorState message={err} />
          {republishProductId ? (
            <Button className="mt-2" disabled={busy} onClick={() => void republish(republishProductId)}>
              Put live now
            </Button>
          ) : null}
        </div>
      ) : null}
      {products.isLoading ? <SkeletonPage /> : null}
      {products.isError ? <ErrorState message={problemMessage(products.error)} onRetry={() => void products.refetch()} /> : null}
      {products.data && products.data.items.length === 0 && debouncedSearch ? (
        <EmptyState
          kind="filtered" title={`No food matches “${debouncedSearch}”`}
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
      {products.data && products.data.items.length === 0 && !debouncedSearch && !statusFilter ? (
        <EmptyState
          kind="first-run" title="No foods yet"
          body="Add your first food item — its name, group and price are enough to start."
          action={
            canManage ? (
              <Link to="/app/menu/products/new" className={buttonClasses()}>
                <Plus className="h-5 w-5" aria-hidden /> Add your first food
              </Link>
            ) : undefined
          }
        />
      ) : null}
      {products.data && products.data.items.length === 0 && !debouncedSearch && statusFilter ? (
        <EmptyState
          kind="filtered" title={statusFilter === "selling" ? "No foods are selling right now" : "No paused foods"}
          body={
            statusFilter === "selling"
              ? "Switch to All foods to see paused items and start selling them."
              : "Every food is currently selling."
          }
          action={
            <Button variant="outline" onClick={() => setParam("status", "")}>
              Show all foods
            </Button>
          }
        />
      ) : null}
      {view === "grid" ? (
        <ul className="grid grid-cols-1 gap-3 min-[430px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
          {(products.data?.items ?? []).map((p) => (
            <li key={p.id} className={`overflow-hidden rounded-card border border-line bg-surface ${p.isActive ? "" : "opacity-75"}`}>
              {p.imageUrl ? (
                <img src={resolveMediaUrl(p.imageUrl) ?? undefined} srcSet={mediaSrcSet(p.imageUrl)} sizes="320px" alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" decoding="async"  referrerPolicy="no-referrer"/>
              ) : (
                <span aria-hidden className="flex aspect-[4/3] w-full items-center justify-center bg-brand-soft text-3xl font-bold text-brand-deep">
                  {p.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
              )}
              <div className="px-3 py-2">
                <Link to={`/app/menu/products/${p.id}`} className="flex min-h-touch items-center gap-2 text-base font-bold text-ink">
                  {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
                </Link>
                {p.description ? <p className="line-clamp-2 text-sm text-muted">{p.description}</p> : null}
                <p className="text-sm text-muted">
                  {p.basePrice != null ? money(p.basePrice, p.currency) : p.variantFromPrice != null ? `From ${money(p.variantFromPrice, p.currency)}` : "Priced by sizes"}
                </p>
                <SizesAddonsSummary p={p} extraChoiceNames={extraNamesByProduct.get(p.id)} />
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}
                  <Link to={`/app/menu/products/${p.id}`} className={buttonClasses({ variant: "outline", className: "min-h-touch" })}>
                    {canManage ? "Change" : "View"}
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
        <>
        {/* Tables→cards ≤1023px: table view becomes cards on a phone,
            never sideways scrolling. */}
        <ul className="space-y-2 lg:hidden">
          {(products.data?.items ?? []).map((p) => (
            <ListCard key={p.id} as="li" divide={false} className={`p-3 ${p.isActive ? "" : "opacity-75"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/app/menu/products/${p.id}`} className="flex min-h-touch items-center gap-2 font-bold text-ink">
                  {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
                </Link>
                {p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}
              </div>
              <p className="text-sm text-muted">
                {p.basePrice != null ? money(p.basePrice, p.currency) : p.variantFromPrice != null ? `From ${money(p.variantFromPrice, p.currency)}` : "By sizes"}
              </p>
              <SizesAddonsSummary p={p} extraChoiceNames={extraNamesByProduct.get(p.id)} />
              <Link to={`/app/menu/products/${p.id}`} className={buttonClasses({ variant: "outline", className: "mt-1 min-h-touch" })}>
                {canManage ? "Change" : "View"}
              </Link>
            </ListCard>
          ))}
        </ul>
        <div className="hidden lg:block">
        <TableShell caption="Your foods">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={thCls}>Food</th>
                <th scope="col" className={thCls}>Price</th>
                <th scope="col" className={thCls}>Selling?</th>
                <th scope="col" className={thCls}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(products.data?.items ?? []).map((p) => (
                <tr key={p.id} className={`border-b border-line last:border-0 ${p.isActive ? "" : "opacity-75"}`}>
                  <td className={tdCls}>
                    <Link to={`/app/menu/products/${p.id}`} className="flex min-h-touch items-center gap-2 font-bold text-ink">
                      {p.imageUrl ? (
                        <img src={resolveMediaUrl(p.imageUrl) ?? undefined} srcSet={mediaSrcSet(p.imageUrl)} sizes="320px" alt="" className="h-10 w-10 rounded-control object-cover" loading="lazy" decoding="async" width={40} height={40}  referrerPolicy="no-referrer"/>
                      ) : null}
                      {p.name} <DealBadge product={p} /> <DiscountBadge product={p} />
                    </Link>
                    {p.description ? <span className="line-clamp-1 text-sm text-muted">{p.description}</span> : null}
                  </td>
                  <td className={`${tdCls} text-muted`}>
                    {p.basePrice != null ? money(p.basePrice, p.currency) : p.variantFromPrice != null ? `From ${money(p.variantFromPrice, p.currency)}` : "By sizes"}
                    <SizesAddonsSummary p={p} extraChoiceNames={extraNamesByProduct.get(p.id)} />
                  </td>
                  <td className={tdCls}>{p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}</td>
                  <td className={tdCls}>
                    <span className="flex flex-wrap gap-1">
                      <Link to={`/app/menu/products/${p.id}`} className={buttonClasses({ variant: "outline", className: "min-h-touch" })}>
                        {canManage ? "Change" : "View"}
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
        </TableShell>
        </div>
        </>
      ) : (
      <ul className="space-y-3">
        {(products.data?.items ?? []).map((p) => (
          <li key={p.id} className={`flex gap-3 rounded-card border border-line bg-surface p-3 ${p.isActive ? "" : "opacity-75"}`}>
            {p.imageUrl ? (
              <img src={resolveMediaUrl(p.imageUrl) ?? undefined} srcSet={mediaSrcSet(p.imageUrl)} sizes="320px" alt="" className="h-16 w-16 shrink-0 rounded-card object-cover" loading="lazy" decoding="async" width={64} height={64}  referrerPolicy="no-referrer"/>
            ) : (
              <span aria-hidden className="flex h-16 w-16 shrink-0 items-center justify-center rounded-card bg-brand-soft text-xl font-bold text-brand-deep">
                {p.name.trim().charAt(0).toUpperCase() || "?"}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/app/menu/products/${p.id}`} className="flex items-center text-base font-bold text-ink">
                  {p.name}
                </Link>
                {p.isActive ? <Badge tone="success">Selling</Badge> : <Badge tone="neutral">Not selling</Badge>}
                <DealBadge product={p} />
                <DiscountBadge product={p} />
              </div>
              {p.description ? <p className="line-clamp-2 text-sm text-muted">{p.description}</p> : null}
              <p className="text-sm text-muted">{p.basePrice != null ? `${p.isDeal ? "Deal price" : "Price"} ${money(p.basePrice, p.currency)}` : p.variantFromPrice != null ? `Sizes from ${money(p.variantFromPrice, p.currency)}` : "No price yet — priced by sizes"}</p>
              <SizesAddonsSummary p={p} extraChoiceNames={extraNamesByProduct.get(p.id)} />
              <div className="mt-2 flex flex-wrap gap-2">
                <Link to={`/app/menu/products/${p.id}`} className={buttonClasses({ variant: "outline" })}>
                  {canManage ? "Change" : "View"}
                </Link>
                {canManage ? (
                  <>
                    <Button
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
                    {!(p.isDeal && dealsNotEntitled) ? (
                    <Button variant="ghost" disabled={busy} onClick={() => void run(() => catalogApi.copyProduct(p.id), "Food copied, with its menu places copied too. The copy is not selling yet — open it and start it selling when you are ready.", { noLiveClaim: true })}>
                      <Copy className="h-4 w-4" aria-hidden /> Copy
                    </Button>
                    ) : null}
                    <Button variant="ghost" disabled={busy} aria-label={`Delete ${p.name}`} onClick={() => setDeleteTarget(p)}>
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
      {products.data ? (
        <Pager
          page={page}
          pageSize={products.data.pageSize}
          totalCount={products.data.totalCount}
          shownCount={products.data.items.length}
          noun="foods"
          onPage={setPage}
        />
      ) : null}
      <DeleteProductDialog
        product={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDone={(result) => {
          if (result.isError) {
            setErr(result.message);
            setMsg(null);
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

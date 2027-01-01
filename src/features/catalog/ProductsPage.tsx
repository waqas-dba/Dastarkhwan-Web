import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/messages/messages";
import { workflowMessages } from "@/lib/messages/workflows";
import { PERM } from "@/lib/permissions";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Copy, Download, LayoutGrid, List, MapPin, Plus, Search, Table2 } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { PageHeader, ErrorState, EmptyState, SuccessNote, ConfirmDialog, problemMessage, TableShell, thCls, tdCls, Pager, ListCard, Alert } from "@/components/shared";
import { money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { catalogApi, publishAffectedMenus, publishAffectedMenusForProduct, publishOutcomeNote, type ProductDto } from "./api";
import { isArchivedMenu, primaryPublishedMenuId } from "./menuLogic";
import { useBranch } from "@/lib/branch/BranchContext";
import { isClosedBranchStatus } from "@/lib/branch/branchState";
import { PlanMenuNote, useDealsNotEntitled, useMenuPlanBlocked } from "./PlanMenuNote";
import { TabTools } from "@/components/shared";
import { ContextPicker, invalidateCatalogAndStorefront, SeeAsCustomerLink } from "./catalogUi";
import { DealBadge, DealComponentsLine, DeleteProductDialog, DiscountBadge } from "./productForm";
import { extraChoiceNamesByProduct } from "./extraChoices";
import { BranchChangeFeedback, BranchFoodControls, useBranchChange } from "./branchMenu";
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
  const { can, canTenant, canInBranch } = usePermissions();
  const navigate = useNavigate();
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
  // Editing context (owner 2027-01-01: Menu + Branch dropdowns
  // ALWAYS shown, even 1 menu / 1 branch). The foods list itself is
  // shop-wide (the API has no menu/branch filter and this page does
  // not claim one); the selected menu is the real placement context
  // for Add group / Add food / Add deal (editor menuId = groups,
  // placement and publish scope) and for the export-only Save a
  // copy. The branch picker is the workspace working branch — the
  // same context the shell selector shows, never a second truth.
  const branchCtx = useBranch();
  // Owner 2027-01-01: single branch = no copy-the-menu UI anywhere.
  // Only a known count of one hides it; unknown/loading stays visible.
  const singleBranch = !branchCtx.isLoading && branchCtx.branches.length === 1;
  // Branch context (owner 2027-01-01 shared menu): default "All
  // branches" = shared editing. Picking a branch shows that
  // branch's truth (its price, Not sold there) with Selling here /
  // Price here controls. Options are only branches this person may
  // access; All branches only when their role spans all — a branch
  // manager lands on their own branch with no All. Single-branch
  // shops show the one branch and no branch controls at all.
  const [lookingAtId, setLookingAtId] = useState<string | null>(params.get("branchId"));
  const multiBranch = branchCtx.branches.length > 1;
  const lookingAt = multiBranch
    ? (branchCtx.branches.find((b) => b.branchId === lookingAtId) ??
      (!branchCtx.hasTenantWideAccess ? branchCtx.branches[0] : undefined))
    : !branchCtx.hasTenantWideAccess && branchCtx.branches.length === 1
      ? // Branch manager in a multi-branch shop: one accessible
        // branch is their branch context, not a single-branch shop.
        branchCtx.branches[0]
      : undefined;
  const chooseBranch = (branchId: string) => {
    setLookingAtId(branchId || null);
    const next = new URLSearchParams(params);
    if (branchId) next.set("branchId", branchId);
    else next.delete("branchId");
    setParams(next, { replace: true });
  };
  const branchChange = useBranchChange();
  const [addWarn, setAddWarn] = useState<string | null>(null);
  const [selectedMenuId, setSelectedMenuId] = useState<string | null>(params.get("menuId"));
  const menuList = menus.data ?? [];
  const effectiveMenuId =
    (selectedMenuId && menuList.some((m) => m.id === selectedMenuId) ? selectedMenuId : null) ??
    menuList.find((m) => m.isDefault && !isArchivedMenu(m.status))?.id ??
    menuList.find((m) => !isArchivedMenu(m.status))?.id ??
    menuList[0]?.id ??
    null;
  const chooseMenu = (menuId: string) => {
    setSelectedMenuId(menuId);
    const next = new URLSearchParams(params);
    if (menuId) next.set("menuId", menuId);
    else next.delete("menuId");
    setParams(next, { replace: true });
  };
  // Truthful Live chip from the primary published menu (the one
  // customers are served first): clean = Live, published with
  // unpublished changes = Changes not live yet, none published =
  // Not live yet. Loading/error = no chip, never a guess.
  const primaryMenu = menuList.find((m) => m.id === primaryPublishedMenuId(menuList));
  const menuChip =
    menus.isLoading || menus.isError || !menus.data ? undefined : primaryMenu && !primaryMenu.hasUnpublishedChanges ? (
      <>
        <span aria-hidden className="h-2 w-2 rounded-full bg-success" />
        Live
      </>
    ) : primaryMenu ? (
      "Changes not live yet"
    ) : (
      "Not live yet"
    );
  // Extra-choices names under each food (reuse made visible). If this
  // read is refused, the count from the food list still shows.
  const modifierGroups = useQuery({
    queryKey: ["catalog", "modifier-groups"],
    queryFn: catalogApi.listModifierGroups,
    retry: false,
  });
  const extraNamesByProduct = extraChoiceNamesByProduct(modifierGroups.data ?? []);
  // Branch truth needs the selected menu's placements + every branch
  // exception on it (one call). Only in a branch view, 2+ branches.
  const menuDetail = useQuery({
    queryKey: ["catalog", "menu", effectiveMenuId],
    queryFn: () => catalogApi.getMenu(effectiveMenuId as string),
    enabled: !!lookingAt && !!effectiveMenuId,
  });
  const branchOverrides = useQuery({
    queryKey: ["catalog", "menu-branch-overrides", effectiveMenuId],
    queryFn: () => catalogApi.listMenuBranchOverrides(effectiveMenuId as string),
    enabled: !!lookingAt && !!effectiveMenuId,
  });
  const itemByProduct = new Map<string, NonNullable<typeof menuDetail.data>["items"][number]>();
  for (const item of menuDetail.data?.items ?? [])
    if (!itemByProduct.has(item.productId)) itemByProduct.set(item.productId, item);
  const overrideOf = (itemId: string) =>
    (branchOverrides.data ?? []).find((o) => o.menuItemId === itemId && o.branchId === lookingAt?.branchId);
  const menuShownHere =
    !menuDetail.data || menuDetail.data.branchIds.length === 0 ||
    (!!lookingAt && menuDetail.data.branchIds.includes(lookingAt.branchId));
  const canChangeBranch =
    !!lookingAt && canInBranch(PERM.catalogManage, lookingAt.branchId) && !planBlocked;
  const branchControlsFor = (p: ProductDto) => {
    if (!lookingAt || !effectiveMenuId) return null;
    const item = itemByProduct.get(p.id);
    if (menuDetail.isLoading || branchOverrides.isLoading)
      return <p className="mt-2 text-sm text-muted" role="status">Loading {lookingAt.name} prices…</p>;
    if (menuDetail.isError || branchOverrides.isError)
      return (
        <p className="mt-2 text-sm font-medium text-warning" role="alert">
          {lookingAt.name} prices could not be loaded, so branch changes are paused.{" "}
          <button type="button" className="font-semibold underline" onClick={() => { void menuDetail.refetch(); void branchOverrides.refetch(); }}>
            Try again
          </button>
        </p>
      );
    if (!item)
      return (
        <p className="mt-2 text-sm text-muted">
          Not on this menu yet — put it on the menu first, then branch changes can be made here.
        </p>
      );
    return (
      <BranchFoodControls
        menuId={effectiveMenuId}
        item={item}
        product={p}
        branch={{ id: lookingAt.branchId, name: lookingAt.name }}
        override={overrideOf(item.id)}
        canChange={canChangeBranch}
        ready={menuShownHere}
        change={branchChange}
      />
    );
  };
  const branchDimmed = (p: ProductDto) => {
    if (!lookingAt) return false;
    const item = itemByProduct.get(p.id);
    return !!item && overrideOf(item.id)?.isAvailable === false;
  };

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
      const blob = await catalogApi.exportCsv(effectiveMenuId);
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
        compact
        title={t("catalog.menuTitle")}
        subtitle={t("catalog.foodsSubtitle")}
        chip={menuChip}
      />
      <TabTools>
        {/* Slim second row (owner 2027-01-01): Menu + Branch
            dropdowns ALWAYS, even one menu / one branch — the
            owner always sees which menu + branch he is editing.
            Single option = the one real name, no fake choices. */}
        <div data-pickers className="me-auto flex min-w-0 items-center gap-2 pe-1 max-sm:w-full max-sm:basis-full sm:w-[18rem] sm:max-w-full">
          <ContextPicker
            icon={BookOpen}
            ariaLabel="Which menu are you changing?"
            value={effectiveMenuId ?? ""}
            disabled={menus.isLoading || menus.isError || menuList.length === 0}
            onChange={chooseMenu}
          >
            {menuList.length === 0 ? (
              <option value="">{menus.isError ? "Menus could not be loaded" : "Loading menus…"}</option>
            ) : (
              menuList.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {menuList.length > 1 && m.isDefault && !/main/i.test(m.name) ? " (main menu)" : ""}
                  {isArchivedMenu(m.status) ? " (closed)" : ""}
                </option>
              ))
            )}
          </ContextPicker>
          <ContextPicker
            icon={MapPin}
            ariaLabel="Which branch are you editing?"
            value={
              branchCtx.branches.length === 1
                ? branchCtx.branches[0]!.branchId
                : (lookingAt?.branchId ?? "")
            }
            disabled={branchCtx.isLoading || branchCtx.branches.length === 0}
            onChange={chooseBranch}
          >
            {branchCtx.branches.length === 0 ? (
              <option value="">{branchCtx.isLoading ? "Loading branches…" : "No branch yet"}</option>
            ) : (
              <>
                {branchCtx.branches.length > 1 && branchCtx.hasTenantWideAccess ? (
                  <option value="">All branches</option>
                ) : null}
                {branchCtx.branches.map((b) => (
                  <option key={b.branchId} value={b.branchId} disabled={isClosedBranchStatus(b.status)}>
                    {b.name}
                    {branchCtx.branches.length > 1 && b.isMain ? " (main)" : ""}
                  </option>
                ))}
              </>
            )}
          </ContextPicker>
        </div>
        {/* Tools in logical order (owner 2026-12-31): See as
            customer, Add group, Add food (the ONE green primary),
            Add deal; shell Import & export follows last. Bring in
            a list / Save a copy live inside Import & export for
            managers — no duplicates in this row. */}
        <SeeAsCustomerLink shortOnPhone size="tool" className="[&_svg]:max-sm:hidden" />
        {canManage ? (
          <Link
            to={`/app/menu/builder?addGroup=1${effectiveMenuId ? `&menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`}
            aria-label="Add group"
            className={buttonClasses({ variant: "outline", size: "tool" })}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden" aria-hidden>Add group</span>
            <span className="sm:hidden" aria-hidden>Group</span>
          </Link>
        ) : null}
        {canManage ? (
          <Link
            to={`/app/menu/products/new${effectiveMenuId ? `?menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`}
            aria-label="Add food"
            onClick={(e) => {
              if (lookingAt) {
                e.preventDefault();
                setAddWarn(`/app/menu/products/new${effectiveMenuId ? `?menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`);
              }
            }}
            className={buttonClasses({ size: "tool" })}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden" aria-hidden>Add food</span>
            <span className="sm:hidden" aria-hidden>Food</span>
          </Link>
        ) : null}
        {canManage && !dealsNotEntitled ? (
          <Link
            to={`/app/menu/products/new?deal=1${effectiveMenuId ? `&menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`}
            aria-label="Add deal"
            onClick={(e) => {
              if (lookingAt) {
                e.preventDefault();
                setAddWarn(`/app/menu/products/new?deal=1${effectiveMenuId ? `&menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`);
              }
            }}
            className={buttonClasses({ variant: "outline", size: "tool" })}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden />
            <span className="max-sm:hidden" aria-hidden>Add deal</span>
            <span className="sm:hidden" aria-hidden>Deal</span>
          </Link>
        ) : null}
        {/* Contract exception: view/export-only users cannot open
            Import & export (catalog.manage), so Save a copy stays
            here for them only — of the menu picked above. Single
            branch hides it too (owner: do not copy the menu); the
            backup download then lives only behind Import & export. */}
        {canExport && !canTenant(PERM.catalogManage) && !singleBranch ? (
          <Button variant="ghost" size="tool" disabled={busy || menus.isLoading} onClick={() => void exportCsv()}>
            <Download className="h-4 w-4 shrink-0" aria-hidden /> {t("catalog.saveMenuCopy")}
          </Button>
        ) : null}
      </TabTools>
      <PlanMenuNote />
      {multiBranch || lookingAt ? (
        <p className="mb-2 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          {lookingAt ? (
            <>
              <span className="font-semibold">Looking at: {lookingAt.name}.</span> Changes here are
              only for {lookingAt.name} — Selling here and Price here go live straight away.
              {!menuShownHere
                ? ` This menu is not shown at ${lookingAt.name}, so its customers do not see these foods. Tick ${lookingAt.name} in Menu → Change which branches show this menu.`
                : ""}
            </>
          ) : (
            <>
              <span className="font-semibold">Looking at: All branches.</span> This is the shared
              menu — every branch sells these foods at these prices. Pick a branch above to change
              only that branch.
            </>
          )}
        </p>
      ) : null}
      <BranchChangeFeedback change={branchChange} />
      {!canExport ? (
        <p className="mb-4 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
          {singleBranch
            ? "You can see these foods, but downloading the foods list needs permission to see the menu. Ask the shop owner if you need the file."
            : "You can see these foods, but saving a copy of the menu needs permission to see the menu. Ask the shop owner if you need a copy."}
        </p>
      ) : null}
      {/* Slim filters (owner 2026-12-31 compact prototype): no
          visible label row — aria-labels carry the names. One row
          on desktop/tablet (search flex, Show, Sort, View); phone
          390 search+view / show+sort; 320 search / show /
          sort+view. Heights 40px lg, 44px below. */}
      <div
        role="group"
        aria-label="Find foods"
        data-products-filters
        className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 [grid-template-areas:'search_search'_'show_show'_'sort_view'] min-[360px]:[grid-template-areas:'search_view'_'show_sort'] min-[820px]:grid-cols-[minmax(150px,1fr)_auto_150px_auto] min-[820px]:[grid-template-areas:'search_show_sort_view']"
      >
        <div className="relative min-w-0 [grid-area:search]">
          <Search className="absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            id="productsSearch"
            aria-label="Find a food"
            placeholder="Find a food…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setParam("search", e.target.value.trim());
            }}
            className="dk-slim-control ps-10"
          />
        </div>
        <div
          role="group"
          aria-label="Show"
          className="flex overflow-hidden rounded-control border border-line bg-surface [grid-area:show] max-[819px]:grid max-[819px]:grid-flow-col max-[819px]:auto-cols-fr"
        >
          {[
            { value: "", label: "All foods" },
            { value: "selling", label: "Selling" },
            { value: "off", label: "Not selling" },
          ].map((chip, i) => (
            <button
              key={chip.value || "all"}
              type="button"
              aria-pressed={statusFilter === chip.value}
              onClick={() => setParam("status", chip.value)}
              className={`min-h-touch whitespace-nowrap px-0.5 text-xs font-semibold sm:px-2.5 sm:text-sm transition active:scale-95 lg:min-h-10 ${i > 0 ? "border-s border-line" : ""} ${
                statusFilter === chip.value ? "bg-brand font-bold text-on-brand" : "text-ink hover:bg-brand-soft"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="min-w-0 [grid-area:sort]">
          <Select
            id="productsSort"
            aria-label="Sort foods"
            value={sort}
            onChange={(e) => setParam("sort", e.target.value === "name" ? "" : e.target.value)}
            className="dk-slim-control w-full min-w-0 max-[819px]:w-[8.5rem]"
          >
            <option value="name">Name A–Z</option>
            <option value="priceAsc">Price: low to high</option>
            <option value="priceDesc">Price: high to low</option>
          </Select>
        </div>
        <div
          role="group"
          aria-label="View"
          className="flex overflow-hidden rounded-control border border-line bg-surface [grid-area:view]"
        >
          {(
            [
              { value: "list" as const, label: "List view", Icon: List },
              { value: "grid" as const, label: "Picture view", Icon: LayoutGrid },
              { value: "table" as const, label: "Table view", Icon: Table2 },
            ]
          ).map(({ value, label, Icon }, i) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              aria-pressed={view === value}
              onClick={() => chooseView(value)}
              className={`flex min-h-touch min-w-touch items-center justify-center transition active:scale-95 lg:min-h-10 lg:min-w-10 ${i > 0 ? "border-s border-line" : ""} ${
                view === value ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden />
            </button>
          ))}
        </div>
      </div>
      {menus.isError ? (
        <div className="mb-4">
          <ErrorState message="Your menus could not be loaded, so the menu picker and Live state cannot be shown. Your foods below are still correct." onRetry={() => void menus.refetch()} />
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
              <Link to={`/app/menu/products/new${effectiveMenuId ? `?menuId=${encodeURIComponent(effectiveMenuId)}` : ""}`} className={buttonClasses()}>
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
            <li key={p.id} className={`overflow-hidden rounded-card border border-line bg-surface ${p.isActive && !branchDimmed(p) ? "" : "opacity-75"}`}>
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
                {branchControlsFor(p)}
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
            <ListCard key={p.id} as="li" divide={false} className={`p-3 ${p.isActive && !branchDimmed(p) ? "" : "opacity-75"}`}>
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
              {branchControlsFor(p)}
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
                    {branchControlsFor(p)}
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
          <li key={p.id} className={`flex gap-3 rounded-card border border-line bg-surface p-3 ${p.isActive && !branchDimmed(p) ? "" : "opacity-75"}`}>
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
              {branchControlsFor(p)}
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
      <ConfirmDialog
        open={addWarn != null}
        title="New food sells at all branches"
        body={
          lookingAt
            ? `You are looking at ${lookingAt.name}, but a new food goes on the shared menu and sells at every branch at the same price. After saving, come back here, pick a branch, and turn it Not sold there or set its Price here if that branch is different.`
            : ""
        }
        confirmLabel="Add it anyway"
        onClose={() => setAddWarn(null)}
        onConfirm={() => {
          const to = addWarn;
          setAddWarn(null);
          if (to) navigate(to);
        }}
      />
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
